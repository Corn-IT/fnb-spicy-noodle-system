import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeTtsText, TtsVoiceService } from '../tts-voice.service';

const VALID_MP3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10]);

describe('TtsVoiceService', () => {
  const tempDirs: string[] = [];

  async function makeTempCacheDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fnb-tts-cache-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    for (const dir of tempDirs.splice(0, tempDirs.length)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it('normalizes whitespace, strips leading zeroes, caps length at 180, and rejects blank input', async () => {
    expect(normalizeTtsText('  Bàn 05 có đơn mới  ')).toBe('Bàn 5 có đơn mới');
    expect(normalizeTtsText('a'.repeat(250)).length).toBe(180);

    const svc = new TtsVoiceService({ fetchFn: vi.fn() });
    await expect(svc.synthesize('   ')).rejects.toThrow(BadRequestException);
  });

  it('deduplicates concurrent in-flight requests (single-flight) and caches in RAM with LRU', async () => {
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const fetchFn = vi.fn(async () => {
      await gate;
      return new Response(VALID_MP3, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    });

    const svc = new TtsVoiceService({ fetchFn, maxRamCache: 2, retryDelayMs: 0 });
    const pending = Promise.all([
      svc.synthesize('Đơn mang về số 1 có đơn mới'),
      svc.synthesize('Đơn mang về số 01 có đơn mới'),
      svc.synthesize('đơn mang về số 1 có đơn mới'),
      svc.synthesize('  Đơn mang về số 1 có đơn mới  '),
      svc.synthesize('Đơn mang về số 1 có đơn mới'),
    ]);

    releaseFetch();
    const results = await pending;
    expect(fetchFn).toHaveBeenCalledTimes(1);
    for (const buf of results) {
      expect(buf.equals(VALID_MP3)).toBe(true);
    }

    // RAM LRU check (maxRamCache = 2): populate #2, touch #1, add #3 -> evicts #2, keeps #1
    await svc.synthesize('Câu số 2');
    await svc.synthesize('Đơn mang về số 1 có đơn mới');
    await svc.synthesize('Câu số 3');
    expect(fetchFn).toHaveBeenCalledTimes(3);

    await svc.synthesize('Đơn mang về số 1 có đơn mới'); // still in RAM
    expect(fetchFn).toHaveBeenCalledTimes(3);
    await svc.synthesize('Câu số 2'); // evicted -> refetch
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it('persists cache to disk across service instances, recovers from corrupt disk files, and evicts oldest', async () => {
    const cacheDir = await makeTempCacheDir();
    const fetchFn = vi.fn(async () =>
      new Response(VALID_MP3, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      }),
    );

    // Instance 1 fetches and persists to disk
    const svc1 = new TtsVoiceService({ cacheDir, maxDiskCacheFiles: 2, retryDelayMs: 0, fetchFn });
    const first = await svc1.synthesize('Đơn mang về số 5 có đơn mới');
    expect(first.equals(VALID_MP3)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Instance 2 (simulating deploy/restart with empty RAM) reads from disk -> 0 upstream calls
    const svc2 = new TtsVoiceService({ cacheDir, maxDiskCacheFiles: 2, retryDelayMs: 0, fetchFn });
    const second = await svc2.synthesize('Đơn mang về số 5 có đơn mới');
    expect(second.equals(VALID_MP3)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Corrupt existing disk file with HTML -> next fresh instance deletes it and refetches
    const files = (await fs.readdir(cacheDir)).filter((f) => f.endsWith('.mp3'));
    expect(files).toHaveLength(1);
    await fs.writeFile(path.join(cacheDir, files[0]!), '<html>corrupt</html>');

    const svc3 = new TtsVoiceService({ cacheDir, maxDiskCacheFiles: 2, retryDelayMs: 0, fetchFn });
    const repaired = await svc3.synthesize('Đơn mang về số 5 có đơn mới');
    expect(repaired.equals(VALID_MP3)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // Eviction when exceeding maxDiskCacheFiles = 2
    await svc3.synthesize('Đơn mang về số 6 có đơn mới');
    await new Promise((r) => setTimeout(r, 15));
    await svc3.synthesize('Đơn mang về số 7 có đơn mới');
    const remainingFiles = (await fs.readdir(cacheDir)).filter((f) => f.endsWith('.mp3'));
    expect(remainingFiles.length).toBeLessThanOrEqual(2);
  });

  it('retries once on transient failure, throws TTS_UPSTREAM_UNAVAILABLE after 2 failures, and never caches errors', async () => {
    const fetchFn = vi
      .fn()
      // 1st call: fails once then succeeds on retry
      .mockResolvedValueOnce(new Response('Temporary error', { status: 503 }))
      .mockResolvedValueOnce(new Response(VALID_MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } }))
      // 2nd phrase: fails twice (HTML + empty) -> 503 TTS_UPSTREAM_UNAVAILABLE
      .mockResolvedValueOnce(
        new Response('<html>captcha</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array(0), { status: 200 }))
      // 3rd attempt on 2nd phrase recovers
      .mockResolvedValueOnce(new Response(VALID_MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } }));

    const svc = new TtsVoiceService({ fetchFn, retryDelayMs: 0 });
    const ok = await svc.synthesize('Nhắc lại: Bàn 4, Bàn 8 đang chờ xác nhận đơn');
    expect(ok.equals(VALID_MP3)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    try {
      await svc.synthesize('Câu bị lỗi tạm');
      expect.unreachable('Should throw ServiceUnavailableException');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as ServiceUnavailableException).getResponse()).toEqual({
        code: 'TTS_UPSTREAM_UNAVAILABLE',
        message: 'Không thể kết nối dịch vụ tổng hợp giọng nói trực tuyến',
      });
    }
    expect(fetchFn).toHaveBeenCalledTimes(4);

    // Retry again later -> not poisoned by failed attempt
    const recovered = await svc.synthesize('Câu bị lỗi tạm');
    expect(recovered.equals(VALID_MP3)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(5);
  });

  it('gracefully degrades to RAM-only when cacheDir is unwritable', async () => {
    // Use a regular file path as cacheDir so mkdir fails deterministically
    const tempDir = await makeTempCacheDir();
    const blockerFile = path.join(tempDir, 'not-a-dir');
    await fs.writeFile(blockerFile, 'file');

    const fetchFn = vi.fn(async () =>
      new Response(VALID_MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    );
    const svc = new TtsVoiceService({ cacheDir: blockerFile, fetchFn, retryDelayMs: 0 });
    const res1 = await svc.synthesize('Đơn mang về số 9 có đơn mới');
    const res2 = await svc.synthesize('Đơn mang về số 9 có đơn mới');
    expect(res1.equals(VALID_MP3)).toBe(true);
    expect(res2.equals(VALID_MP3)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
