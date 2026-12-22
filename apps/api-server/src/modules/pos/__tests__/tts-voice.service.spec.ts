import { BadRequestException, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlobalExceptionFilter } from '../../../common/filters/global-exception.filter';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RbacGuard } from '../../../common/guards/rbac.guard';
import { TelegramAlertService } from '../../../common/monitoring/telegram-alert.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ErrorTrackingService } from '../../system-errors/error-tracking.service';
import { PosController } from '../pos.controller';
import { PosService } from '../pos.service';
import { normalizeTtsText, TtsVoiceService } from '../tts-voice.service';

const VALID_MP3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10]);

function createInMemoryErrorPrisma() {
  const issues = new Map<string, Record<string, unknown>>();
  const events = new Map<string, Record<string, unknown>>();
  return {
    _issues: issues,
    _events: events,
    errorIssue: {
      findUnique: vi.fn(async ({ where }: { where: { fingerprint?: string; id?: string } }) => {
        if (where.id) return issues.get(where.id) ?? null;
        for (const item of issues.values()) {
          if (item.fingerprint === where.fingerprint) return item;
        }
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const id = `issue-${issues.size + 1}`;
        const row = {
          id,
          occurrenceCount: 1,
          affectedActorCount: 1,
          affectedActorKeys: [],
          status: 'OPEN',
          ...data,
        };
        issues.set(id, row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const current = issues.get(where.id)!;
        const inc = (data.occurrenceCount as { increment?: number } | undefined)?.increment ?? 0;
        const next = {
          ...current,
          ...data,
          occurrenceCount: Number(current.occurrenceCount ?? 0) + (inc || 0),
        };
        issues.set(where.id, next);
        return next;
      }),
    },
    errorEvent: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const id = String(data.id ?? `event-${events.size + 1}`);
        const row = { ...data, id };
        events.set(id, row);
        return row;
      }),
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    diningTable: {
      findFirst: vi.fn(async () => null),
    },
  };
}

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

    const svc = TtsVoiceService.createForTests({ fetchFn: vi.fn() });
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

    const svc = TtsVoiceService.createForTests({ fetchFn, maxRamCache: 2, retryDelayMs: 0 });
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
    const svc1 = TtsVoiceService.createForTests({ cacheDir, maxDiskCacheFiles: 2, retryDelayMs: 0, fetchFn });
    const first = await svc1.synthesize('Đơn mang về số 5 có đơn mới');
    expect(first.equals(VALID_MP3)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Instance 2 (simulating deploy/restart with empty RAM) reads from disk -> 0 upstream calls
    const svc2 = TtsVoiceService.createForTests({ cacheDir, maxDiskCacheFiles: 2, retryDelayMs: 0, fetchFn });
    const second = await svc2.synthesize('Đơn mang về số 5 có đơn mới');
    expect(second.equals(VALID_MP3)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Corrupt existing disk file with HTML -> next fresh instance deletes it and refetches
    const files = (await fs.readdir(cacheDir)).filter((f) => f.endsWith('.mp3'));
    expect(files).toHaveLength(1);
    await fs.writeFile(path.join(cacheDir, files[0]!), '<html>corrupt</html>');

    const svc3 = TtsVoiceService.createForTests({ cacheDir, maxDiskCacheFiles: 2, retryDelayMs: 0, fetchFn });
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

    const svc = TtsVoiceService.createForTests({ fetchFn, retryDelayMs: 0 });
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
    const tempDir = await makeTempCacheDir();
    const blockerFile = path.join(tempDir, 'not-a-dir');
    await fs.writeFile(blockerFile, 'file');

    const fetchFn = vi.fn(async () =>
      new Response(VALID_MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    );
    const svc = TtsVoiceService.createForTests({ cacheDir: blockerFile, fetchFn, retryDelayMs: 0 });
    const res1 = await svc.synthesize('Đơn mang về số 9 có đơn mới');
    const res2 = await svc.synthesize('Đơn mang về số 9 có đơn mới');
    expect(res1.equals(VALID_MP3)).toBe(true);
    expect(res2.equals(VALID_MP3)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('boots via real NestJS DI, persists disk cache across app restarts, and wires 503 TTS_UPSTREAM_UNAVAILABLE through GlobalExceptionFilter -> ErrorTrackingService -> TelegramAlertService', async () => {
    const cacheDir = await makeTempCacheDir();
    const prevCacheDir = process.env.FNB_TTS_CACHE_DIR;
    const prevBot = process.env.FNB_TELEGRAM_BOT_TOKEN;
    const prevChat = process.env.FNB_TELEGRAM_CHAT_ID;
    const prevErrBot = process.env.FNB_TELEGRAM_ERROR_BOT_TOKEN;
    const prevErrChat = process.env.FNB_TELEGRAM_ERROR_CHAT_ID;

    process.env.FNB_TTS_CACHE_DIR = cacheDir;
    process.env.FNB_TELEGRAM_BOT_TOKEN = '111111:TEST';
    process.env.FNB_TELEGRAM_CHAT_ID = '-100111';
    delete process.env.FNB_TELEGRAM_ERROR_BOT_TOKEN;
    delete process.env.FNB_TELEGRAM_ERROR_CHAT_ID;

    const telegramFetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const upstreamFetchMock = vi.fn(async () =>
      new Response(VALID_MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    );
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://translate.googleapis.com')) {
        return upstreamFetchMock();
      }
      return originalFetch(input, init);
    });

    const createApp = async () => {
      const prisma = createInMemoryErrorPrisma();
      const telegram = new TelegramAlertService();
      telegram.configureForTests({ forceEnabled: true, fetchFn: telegramFetchMock });
      const errorTracking = new ErrorTrackingService(prisma as never, telegram);

      class RealDiTtsModule {}
      Module({
        controllers: [PosController],
        providers: [
          { provide: PosService, useValue: {} },
          { provide: JwtService, useValue: {} },
          { provide: PrismaService, useValue: prisma },
          { provide: JwtAuthGuard, useValue: { canActivate: () => true } },
          { provide: RbacGuard, useValue: { canActivate: () => true } },
          Reflector,
          TtsVoiceService,
        ],
      })(RealDiTtsModule);

      const app = await NestFactory.create(RealDiTtsModule, { logger: false, abortOnError: false });
      app.useGlobalFilters(new GlobalExceptionFilter(telegram, undefined, errorTracking));
      await app.listen(0, '127.0.0.1');
      const addr = app.getHttpServer().address() as { port: number };
      return { app, baseUrl: `http://127.0.0.1:${addr.port}`, prisma, telegram, errorTracking };
    };

    try {
      // App 1: boots with real NestJS DI, fetches upstream once, writes MP3 to disk
      const inst1 = await createApp();
      try {
        const res1 = await originalFetch(
          `${inst1.baseUrl}/api/v1/public/tts?text=${encodeURIComponent('Đơn mang về số 12 có đơn mới')}`,
        );
        expect(res1.status).toBe(200);
        expect(res1.headers.get('content-type')).toContain('audio/mpeg');
        expect(upstreamFetchMock).toHaveBeenCalledTimes(1);
        expect((await fs.readdir(cacheDir)).filter((f) => f.endsWith('.mp3'))).toHaveLength(1);
      } finally {
        await inst1.app.close();
      }

      // App 2: fresh NestJS DI instance simulating deploy/restart -> serves from disk with 0 upstream calls
      const inst2 = await createApp();
      try {
        const res2 = await originalFetch(
          `${inst2.baseUrl}/api/v1/public/tts?text=${encodeURIComponent('Đơn mang về số 12 có đơn mới')}`,
        );
        expect(res2.status).toBe(200);
        expect(upstreamFetchMock).toHaveBeenCalledTimes(1);

        // Now force upstream failures -> 3 consecutive 503 responses
        upstreamFetchMock.mockImplementation(async () => new Response('down', { status: 503 }));
        for (let i = 1; i <= 3; i += 1) {
          const failRes = await originalFetch(
            `${inst2.baseUrl}/api/v1/public/tts?text=${encodeURIComponent('Câu động đang lỗi')}`,
          );
          expect(failRes.status).toBe(503);
          const payload = (await failRes.json()) as { code?: string };
          expect(payload.code).toBe('TTS_UPSTREAM_UNAVAILABLE');
          await inst2.errorTracking.waitForQueueDrain();
          if (i < 3) {
            expect(telegramFetchMock).toHaveBeenCalledTimes(0);
          }
        }

        // Recorded as WARNING, window5xxCount stays 0, Telegram fired ONLY on 3rd occurrence
        expect(inst2.telegram.getMetricsSnapshot().window5xxCount).toBe(0);
        expect(inst2.prisma._issues.size).toBe(1);
        const issue = Array.from(inst2.prisma._issues.values())[0];
        expect(issue?.severity).toBe('WARNING');
        expect(issue?.errorCode).toBe('TTS_UPSTREAM_UNAVAILABLE');
        expect(telegramFetchMock).toHaveBeenCalledTimes(1);
      } finally {
        await inst2.app.close();
      }
    } finally {
      vi.unstubAllGlobals();
      if (prevCacheDir === undefined) delete process.env.FNB_TTS_CACHE_DIR;
      else process.env.FNB_TTS_CACHE_DIR = prevCacheDir;
      if (prevBot === undefined) delete process.env.FNB_TELEGRAM_BOT_TOKEN;
      else process.env.FNB_TELEGRAM_BOT_TOKEN = prevBot;
      if (prevChat === undefined) delete process.env.FNB_TELEGRAM_CHAT_ID;
      else process.env.FNB_TELEGRAM_CHAT_ID = prevChat;
      if (prevErrBot === undefined) delete process.env.FNB_TELEGRAM_ERROR_BOT_TOKEN;
      else process.env.FNB_TELEGRAM_ERROR_BOT_TOKEN = prevErrBot;
      if (prevErrChat === undefined) delete process.env.FNB_TELEGRAM_ERROR_CHAT_ID;
      else process.env.FNB_TELEGRAM_ERROR_CHAT_ID = prevErrChat;
    }
  });
});
