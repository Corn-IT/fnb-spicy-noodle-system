import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export interface TtsVoiceServiceOptions {
  cacheDir?: string;
  maxRamCache?: number;
  maxDiskCacheFiles?: number;
  upstreamTimeoutMs?: number;
  maxUpstreamAttempts?: number;
  retryDelayMs?: number;
  fetchFn?: typeof fetch;
}

const DEFAULT_MAX_RAM_CACHE = 300;
const DEFAULT_MAX_DISK_CACHE_FILES = 500;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 1800;
const DEFAULT_MAX_UPSTREAM_ATTEMPTS = 2;
const DEFAULT_RETRY_DELAY_MS = 150;

export function normalizeTtsText(rawText: string | undefined): string {
  return (rawText ?? '')
    .trim()
    .replace(/\b0+(\d+)\b/g, '$1')
    .slice(0, 180);
}

function isValidAudioBuffer(buffer: Buffer): boolean {
  if (buffer.length === 0) return false;
  const headPreview = buffer.subarray(0, 16).toString('utf8').trimStart();
  return !headPreview.startsWith('<');
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class TtsVoiceService {
  private readonly logger = new Logger(TtsVoiceService.name);
  private readonly ramCache = new Map<string, Buffer>();
  private readonly inFlight = new Map<string, Promise<Buffer>>();
  private maxRamCache = DEFAULT_MAX_RAM_CACHE;
  private maxDiskCacheFiles = DEFAULT_MAX_DISK_CACHE_FILES;
  private upstreamTimeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS;
  private maxUpstreamAttempts = DEFAULT_MAX_UPSTREAM_ATTEMPTS;
  private retryDelayMs = process.env.NODE_ENV === 'test' ? 0 : DEFAULT_RETRY_DELAY_MS;
  private fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);
  private cacheDir: string | null;
  private diskWriteDisabled = false;
  private diskWarned = false;

  constructor() {
    const rawDir = (process.env.FNB_TTS_CACHE_DIR ?? '').trim();
    this.cacheDir = rawDir || null;
  }

  static createForTests(options: TtsVoiceServiceOptions): TtsVoiceService {
    return new TtsVoiceService().configureForTests(options);
  }

  configureForTests(options: TtsVoiceServiceOptions): this {
    if (options.cacheDir !== undefined) {
      const rawDir = options.cacheDir.trim();
      this.cacheDir = rawDir || null;
      this.diskWriteDisabled = false;
      this.diskWarned = false;
    }
    if (options.maxRamCache !== undefined) this.maxRamCache = options.maxRamCache;
    if (options.maxDiskCacheFiles !== undefined) this.maxDiskCacheFiles = options.maxDiskCacheFiles;
    if (options.upstreamTimeoutMs !== undefined) this.upstreamTimeoutMs = options.upstreamTimeoutMs;
    if (options.maxUpstreamAttempts !== undefined) {
      this.maxUpstreamAttempts = Math.max(1, options.maxUpstreamAttempts);
    }
    if (options.retryDelayMs !== undefined) this.retryDelayMs = options.retryDelayMs;
    if (options.fetchFn !== undefined) this.fetchFn = options.fetchFn;
    return this;
  }

  clearCacheForTests(): void {
    this.ramCache.clear();
    this.inFlight.clear();
    this.diskWriteDisabled = false;
    this.diskWarned = false;
  }

  async synthesize(rawText: string | undefined): Promise<Buffer> {
    const cleaned = normalizeTtsText(rawText);
    if (!cleaned) {
      throw new BadRequestException({ message: 'Nội dung phát thanh không được để trống' });
    }

    const cacheKey = cleaned.toLowerCase();
    const ramHit = this.getFromRamCache(cacheKey);
    if (ramHit) return ramHit;

    const existingFlight = this.inFlight.get(cacheKey);
    if (existingFlight) return existingFlight;

    const work = this.loadOrFetchAudio(cacheKey, cleaned).finally(() => {
      this.inFlight.delete(cacheKey);
    });
    this.inFlight.set(cacheKey, work);
    return work;
  }

  private getFromRamCache(cacheKey: string): Buffer | null {
    const hit = this.ramCache.get(cacheKey);
    if (!hit) return null;
    // Refresh LRU position
    this.ramCache.delete(cacheKey);
    this.ramCache.set(cacheKey, hit);
    return hit;
  }

  private setInRamCache(cacheKey: string, audioBuffer: Buffer): void {
    if (this.ramCache.has(cacheKey)) {
      this.ramCache.delete(cacheKey);
    } else if (this.ramCache.size >= this.maxRamCache) {
      const oldestKey = this.ramCache.keys().next().value;
      if (oldestKey) this.ramCache.delete(oldestKey);
    }
    this.ramCache.set(cacheKey, audioBuffer);
  }

  private getDiskFilePath(cacheKey: string): string | null {
    if (!this.cacheDir) return null;
    const hash = createHash('sha256').update(cacheKey).digest('hex');
    return path.join(this.cacheDir, `${hash}.mp3`);
  }

  private async readFromDiskCache(cacheKey: string): Promise<Buffer | null> {
    const filePath = this.getDiskFilePath(cacheKey);
    if (!filePath || this.diskWriteDisabled) return null;

    try {
      const buf = await fs.readFile(filePath);
      if (!isValidAudioBuffer(buf)) {
        await fs.unlink(filePath).catch(() => undefined);
        return null;
      }
      return buf;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code && code !== 'ENOENT') {
        this.warnDiskOnce(`TTS disk cache read skipped (${code})`);
      }
      return null;
    }
  }

  private async writeToDiskCache(cacheKey: string, audioBuffer: Buffer): Promise<void> {
    const filePath = this.getDiskFilePath(cacheKey);
    if (!filePath || !this.cacheDir || this.diskWriteDisabled) return;

    const tmpPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await fs.mkdir(this.cacheDir, { recursive: true });
      await fs.writeFile(tmpPath, audioBuffer);
      await fs.rename(tmpPath, filePath);
      await this.evictOldDiskCacheFiles();
    } catch (error) {
      await fs.unlink(tmpPath).catch(() => undefined);
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'EACCES' || code === 'EROFS' || code === 'EPERM') {
        this.diskWriteDisabled = true;
        this.warnDiskOnce(
          `TTS disk cache disabled due to ${code} on ${this.cacheDir}; falling back to RAM-only cache`,
        );
      } else {
        this.warnDiskOnce(`TTS disk cache write skipped (${code ?? 'unknown'})`);
      }
    }
  }

  private async evictOldDiskCacheFiles(): Promise<void> {
    if (!this.cacheDir || this.maxDiskCacheFiles <= 0) return;
    try {
      const entries = await fs.readdir(this.cacheDir);
      const mp3Files = entries.filter((name) => name.endsWith('.mp3'));
      if (mp3Files.length <= this.maxDiskCacheFiles) return;

      const withStats = await Promise.all(
        mp3Files.map(async (name) => {
          const fullPath = path.join(this.cacheDir!, name);
          try {
            const stat = await fs.stat(fullPath);
            return { fullPath, mtimeMs: stat.mtimeMs };
          } catch {
            return null;
          }
        }),
      );
      const valid = withStats
        .filter((item): item is { fullPath: string; mtimeMs: number } => item !== null)
        .sort((a, b) => a.mtimeMs - b.mtimeMs);

      const excess = valid.length - this.maxDiskCacheFiles;
      for (let i = 0; i < excess; i += 1) {
        await fs.unlink(valid[i]!.fullPath).catch(() => undefined);
      }
    } catch {
      // Never fail TTS synthesis on eviction errors
    }
  }

  private warnDiskOnce(message: string): void {
    if (this.diskWarned) return;
    this.diskWarned = true;
    this.logger.warn(message);
  }

  private async loadOrFetchAudio(cacheKey: string, cleanedText: string): Promise<Buffer> {
    const diskHit = await this.readFromDiskCache(cacheKey);
    if (diskHit) {
      this.setInRamCache(cacheKey, diskHit);
      return diskHit;
    }

    const fetched = await this.fetchFromUpstreamWithRetry(cleanedText);
    this.setInRamCache(cacheKey, fetched);
    await this.writeToDiskCache(cacheKey, fetched);
    return fetched;
  }

  private async fetchFromUpstreamWithRetry(cleanedText: string): Promise<Buffer> {
    const ttsUrl = new URL('https://translate.googleapis.com/translate_tts');
    ttsUrl.searchParams.set('ie', 'UTF-8');
    ttsUrl.searchParams.set('q', cleanedText);
    ttsUrl.searchParams.set('tl', 'vi');
    ttsUrl.searchParams.set('client', 'tw-ob');

    for (let attempt = 1; attempt <= this.maxUpstreamAttempts; attempt += 1) {
      try {
        const upstream = await this.fetchFn(ttsUrl.toString(), {
          signal: AbortSignal.timeout(this.upstreamTimeoutMs),
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
          },
        });
        if (!upstream.ok) {
          throw new Error(`TTS upstream HTTP ${upstream.status}`);
        }
        const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
        if (contentType && !contentType.includes('audio/') && !contentType.includes('octet-stream')) {
          throw new Error(`TTS upstream unexpected content-type: ${contentType}`);
        }
        const arrayBuf = await upstream.arrayBuffer();
        const candidateBuffer = Buffer.from(arrayBuf);
        if (!isValidAudioBuffer(candidateBuffer)) {
          throw new Error(
            candidateBuffer.length === 0
              ? 'TTS upstream returned empty payload'
              : 'TTS upstream returned HTML/XML payload',
          );
        }
        return candidateBuffer;
      } catch {
        if (attempt < this.maxUpstreamAttempts) {
          await sleep(this.retryDelayMs);
        }
      }
    }

    throw new ServiceUnavailableException({
      code: 'TTS_UPSTREAM_UNAVAILABLE',
      message: 'Không thể kết nối dịch vụ tổng hợp giọng nói trực tuyến',
    });
  }
}
