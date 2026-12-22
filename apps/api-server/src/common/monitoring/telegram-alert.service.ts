import * as fs from 'node:fs';
import * as os from 'node:os';
import { Injectable, Logger } from '@nestjs/common';
import {
  classifySystemErrorCategory,
  explainSystemErrorPlainVi,
  getSystemErrorCategoryMeta,
  getSystemErrorImpactHint,
  isZodVersionMismatchMessage,
  type SystemErrorCategory,
} from '@fnb/shared';
import { redactSensitiveUrl } from '../security/redact.util';

export type MonitoringFetchFn = typeof fetch;

export interface MonitoringConfig {
  botToken: string;
  chatId: string;
  errorBotToken: string;
  errorChatId: string;
  errorThreadId?: number;
  publicAppUrl: string;
  projectName: string;
  sourceName: string;
  envLabel: string;
  slowMs: number;
  ramDiffMb: number;
  cpuDiffMs: number;
  cooldownMs: number;
}

export type TrackedErrorAlertType = 'NEW' | 'REOPENED' | 'REPEAT' | 'STAFF_NOTE';

export interface TrackedErrorAlertInput {
  alertType: TrackedErrorAlertType;
  fingerprint: string;
  issueId?: string;
  eventId?: string;
  source: 'API' | 'WEB_STAFF' | 'WEB_QR' | 'PROCESS';
  severity: 'FATAL' | 'ERROR' | 'WARNING';
  statusCode?: number | null;
  errorCode?: string | null;
  prismaCode?: string | null;
  method?: string | null;
  route: string;
  handler?: string | null;
  errorMessage: string;
  actorSummary: string;
  actorKey?: string | null;
  qrTableName?: string | null;
  category?: SystemErrorCategory;
  requestId?: string | null;
  occurrenceCount: number;
  affectedActorCount?: number;
  staffNote?: string | null;
  staffNoteBy?: string | null;
  dbDegraded?: boolean;
}

export interface RequestMetricInput {
  method: string;
  url: string;
  handler: string;
  durationMs: number;
  ramDiffMb: number;
  cpuDiffMs: number;
  clientIp: string;
  requestId?: string;
}

export interface ServerErrorAlertInput {
  statusCode: number;
  method: string;
  url: string;
  handler: string;
  errorSummary: string;
  clientIp: string;
  requestId?: string;
}

export interface InternalMetricsSnapshot {
  status: 'ok';
  uptimeSeconds: number;
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  loadAvg1m: number;
  loadAvg5m: number;
  windowStartedAt: string;
  windowRequests: number;
  windowSlowCount: number;
  window5xxCount: number;
}

interface CooldownEntry {
  lastSentAt: number;
  suppressedCount: number;
}

interface NoiseWindowEntry {
  events: Array<{ at: number; actorKey: string }>;
}

const DEFAULT_SLOW_MS = 3000;
const DEFAULT_RAM_DIFF_MB = 64;
const DEFAULT_CPU_DIFF_MS = 2000;
const DEFAULT_COOLDOWN_MS = 300_000;
const MAX_COOLDOWN_KEYS = 500;
const NOISE_WINDOW_MS = 10 * 60 * 1000;
const NOISE_THRESHOLD_COUNT = 5;
const NOISE_THRESHOLD_ACTORS = 2;
const TTS_NOISE_THRESHOLD_COUNT = 3;
const MAX_NOISE_WINDOW_KEYS = 500;
const TELEGRAM_SEND_TIMEOUT_MS = 8000;
const MAX_SINGLE_LINE_LEN = 160;

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function parseOptionalPositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const num = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

function resolvePublicAppUrl(env: NodeJS.ProcessEnv): string {
  const explicit = (env.FNB_PUBLIC_APP_URL ?? '').trim();
  const corsFirst = (env.FNB_CORS_ORIGIN ?? env.CORS_ORIGIN ?? '').split(',')[0]?.trim() ?? '';
  const candidate = explicit || corsFirst;
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function readMonitoringConfig(env: NodeJS.ProcessEnv = process.env): MonitoringConfig {
  const nodeEnv = (env.NODE_ENV ?? 'development').trim().toUpperCase();
  const botToken = (env.FNB_TELEGRAM_BOT_TOKEN ?? '').trim();
  const chatId = (env.FNB_TELEGRAM_CHAT_ID ?? '').trim();
  const errorBotToken = (env.FNB_TELEGRAM_ERROR_BOT_TOKEN ?? '').trim() || botToken;
  const errorChatId = (env.FNB_TELEGRAM_ERROR_CHAT_ID ?? '').trim() || chatId;
  return {
    botToken,
    chatId,
    errorBotToken,
    errorChatId,
    errorThreadId: parseOptionalPositiveInt(env.FNB_TELEGRAM_ERROR_THREAD_ID),
    publicAppUrl: resolvePublicAppUrl(env),
    projectName: (env.FNB_ALERT_PROJECT_NAME ?? '').trim() || 'Ăn Vặt Tran',
    sourceName: (env.FNB_ALERT_SOURCE_NAME ?? '').trim() || 'FNB_POS_API',
    envLabel: nodeEnv || 'PRODUCTION',
    slowMs: parsePositiveNumber(env.FNB_ALERT_SLOW_MS, DEFAULT_SLOW_MS),
    ramDiffMb: parsePositiveNumber(env.FNB_ALERT_RAM_DIFF_MB, DEFAULT_RAM_DIFF_MB),
    cpuDiffMs: parsePositiveNumber(env.FNB_ALERT_CPU_DIFF_MS, DEFAULT_CPU_DIFF_MS),
    cooldownMs: parsePositiveNumber(env.FNB_ALERT_COOLDOWN_MS, DEFAULT_COOLDOWN_MS),
  };
}

export function escapeTelegramHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function sanitizeSingleLine(raw: string, maxLen = MAX_SINGLE_LINE_LEN): string {
  const cleaned = raw.replace(/[\r\n\t\u0000-\u001f]+/g, ' ').trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

export function formatVnTimestamp(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${byType.hour}:${byType.minute}:${byType.second} ${byType.day}/${byType.month}/${byType.year}`;
}

function toMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function scrubFatalSecrets(raw: string): string {
  return raw
    .replace(/bot\d{5,}:[A-Za-z0-9_-]{10,}/gi, 'bot***')
    .replace(/(postgresql:\/\/[^:\s/]+:)[^@\s]+(@)/gi, '$1***$2')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***');
}

export interface ContainerResourceStats {
  ramLabel: string;
  ramUsedMb: number;
  ramLimitMb: number;
  ramPercent: number;
  cpuCores: number;
}

export interface VpsHostStats {
  ramUsedMb: number;
  ramTotalMb: number;
  ramPercent: number;
  diskUsedGb: number | null;
  diskTotalGb: number | null;
  diskPercent: number | null;
  cpuPercent: number | null;
}

interface ProcCpuSample {
  total: number;
  idle: number;
}

const UNLIMITED_CGROUP_BYTES = 8 * 1024 * 1024 * 1024 * 1024; // 8 TiB threshold

function readNumericFileSync(filePath: string): number | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw || raw === 'max') return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function parseProcMeminfoText(raw: string): { ramUsedMb: number; ramTotalMb: number; ramPercent: number } | null {
  let memTotalKb = 0;
  let memAvailableKb = -1;
  let memFreeKb = 0;

  for (const line of raw.split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const valKb = Number.parseInt(line.slice(idx + 1).trim(), 10);
    if (!Number.isFinite(valKb)) continue;
    if (key === 'MemTotal') memTotalKb = valKb;
    else if (key === 'MemAvailable') memAvailableKb = valKb;
    else if (key === 'MemFree') memFreeKb = valKb;
  }

  if (memTotalKb <= 0) return null;
  const availKb = memAvailableKb >= 0 ? memAvailableKb : memFreeKb;
  const usedKb = Math.max(0, memTotalKb - availKb);
  return {
    ramUsedMb: Number((usedKb / 1024).toFixed(1)),
    ramTotalMb: Number((memTotalKb / 1024).toFixed(0)),
    ramPercent: Number(((usedKb / memTotalKb) * 100).toFixed(1)),
  };
}

export function parseProcStatCpuSample(raw: string): ProcCpuSample | null {
  const firstLine = raw.split('\n')[0]?.trim() ?? '';
  if (!firstLine.startsWith('cpu ')) return null;
  const parts = firstLine
    .slice(3)
    .trim()
    .split(/\s+/)
    .map(Number)
    .filter((n) => Number.isFinite(n));
  if (parts.length < 4) return null;
  const idle = (parts[3] ?? 0) + (parts[4] ?? 0);
  const total = parts.reduce((acc, n) => acc + n, 0);
  return total > 0 ? { total, idle } : null;
}

export function computeCpuPercentFromSamples(prev: ProcCpuSample | null, curr: ProcCpuSample | null): number | null {
  if (!prev || !curr) return null;
  const totalDelta = curr.total - prev.total;
  const idleDelta = curr.idle - prev.idle;
  if (totalDelta <= 0) return null;
  const pct = 100 * (1 - idleDelta / totalDelta);
  return Number(Math.min(100, Math.max(0, pct)).toFixed(1));
}

export function readVpsHostStats(options?: {
  prevCpuSample?: ProcCpuSample | null;
  readText?: (path: string) => string | null;
  statDisk?: (path: string) => { blocks: number; bfree: number; bavail: number; bsize: number } | null;
}): { stats: VpsHostStats; nextCpuSample: ProcCpuSample | null } {
  const readText =
    options?.readText ??
    ((filePath: string) => {
      try {
        return fs.readFileSync(filePath, 'utf8');
      } catch {
        return null;
      }
    });

  const statDisk =
    options?.statDisk ??
    ((targetPath: string) => {
      try {
        return fs.statfsSync(targetPath);
      } catch {
        return null;
      }
    });

  const procMem = readText('/proc/meminfo');
  const parsedMem = procMem ? parseProcMeminfoText(procMem) : null;
  const fallbackTotal = Math.max(1, os.totalmem());
  const fallbackUsed = Math.max(0, fallbackTotal - os.freemem());

  const ramUsedMb = parsedMem?.ramUsedMb ?? Number(toMb(fallbackUsed).toFixed(1));
  const ramTotalMb = parsedMem?.ramTotalMb ?? Number(toMb(fallbackTotal).toFixed(0));
  const ramPercent = parsedMem?.ramPercent ?? Number(((fallbackUsed / fallbackTotal) * 100).toFixed(1));

  const rawStat = readText('/proc/stat');
  const currCpuSample = rawStat ? parseProcStatCpuSample(rawStat) : null;
  const cpuPercent = computeCpuPercentFromSamples(options?.prevCpuSample ?? null, currCpuSample);

  const fsStats = statDisk('/');
  let diskUsedGb: number | null = null;
  let diskTotalGb: number | null = null;
  let diskPercent: number | null = null;
  if (fsStats && fsStats.blocks > 0 && fsStats.bsize > 0) {
    const usedBlocks = Math.max(0, fsStats.blocks - fsStats.bfree);
    const dfTotalBlocks = usedBlocks + Math.max(0, fsStats.bavail);
    diskUsedGb = Number(((usedBlocks * fsStats.bsize) / 1024 ** 3).toFixed(1));
    diskTotalGb = Number(((fsStats.blocks * fsStats.bsize) / 1024 ** 3).toFixed(1));
    diskPercent = dfTotalBlocks > 0 ? Number(((usedBlocks / dfTotalBlocks) * 100).toFixed(1)) : 0;
  }

  return {
    stats: {
      ramUsedMb,
      ramTotalMb,
      ramPercent,
      diskUsedGb,
      diskTotalGb,
      diskPercent,
      cpuPercent,
    },
    nextCpuSample: currCpuSample,
  };
}

export function readContainerResourceStats(
  readFileNum: (path: string) => number | null = readNumericFileSync,
): ContainerResourceStats {
  const cpuCores = Math.max(1, os.cpus()?.length || 1);
  const cgroupV2Used = readFileNum('/sys/fs/cgroup/memory.current');
  const cgroupV2Max = readFileNum('/sys/fs/cgroup/memory.max');
  const cgroupV1Used = cgroupV2Used === null ? readFileNum('/sys/fs/cgroup/memory/memory.usage_in_bytes') : null;
  const cgroupV1Max = cgroupV2Max === null ? readFileNum('/sys/fs/cgroup/memory/memory.limit_in_bytes') : null;

  const cgUsed = cgroupV2Used ?? cgroupV1Used;
  const cgMax = cgroupV2Max ?? cgroupV1Max;

  if (cgUsed !== null && cgMax !== null && cgMax < UNLIMITED_CGROUP_BYTES) {
    const usedMb = toMb(cgUsed);
    const limitMb = toMb(cgMax);
    const pct = limitMb > 0 ? Number(((usedMb / limitMb) * 100).toFixed(1)) : 0;
    return {
      ramLabel: 'Container RAM',
      ramUsedMb: usedMb,
      ramLimitMb: limitMb,
      ramPercent: pct,
      cpuCores,
    };
  }

  const totalBytes = Math.max(1, os.totalmem());
  const usedBytes = Math.max(0, totalBytes - os.freemem());
  const usedMb = toMb(usedBytes);
  const limitMb = toMb(totalBytes);
  const pct = Number(((usedBytes / totalBytes) * 100).toFixed(1));
  return {
    ramLabel: 'Host RAM',
    ramUsedMb: usedMb,
    ramLimitMb: limitMb,
    ramPercent: pct,
    cpuCores,
  };
}

export function isLoopbackSocketAddress(rawAddress?: string | null): boolean {
  if (typeof rawAddress !== 'string') return false;
  const trimmed = rawAddress.trim().toLowerCase();
  return trimmed === '127.0.0.1' || trimmed === '::1' || trimmed === '::ffff:127.0.0.1';
}

/** Excludes AI Assistant routes from Telegram slow-request & 5xx alerts because external LLM latency/availability is third-party dependent. */
export function isAiAssistantMonitoringExcludedPath(urlOrPath: string, handler?: string): boolean {
  const cleanPath = (urlOrPath.split('?')[0] ?? '').trim().toLowerCase();
  if (cleanPath === '/api/v1/ai-assistant' || cleanPath.startsWith('/api/v1/ai-assistant/')) {
    return true;
  }
  return Boolean(handler && /^AiAssistant(?:Controller)?(?:\.|$)/.test(handler.trim()));
}

@Injectable()
export class TelegramAlertService {
  private readonly logger = new Logger(TelegramAlertService.name);
  private readonly cooldowns = new Map<string, CooldownEntry>();
  private readonly noiseWindows = new Map<string, NoiseWindowEntry>();
  private readonly hostId = os.hostname();
  private windowStartedAt = new Date().toISOString();
  private windowRequests = 0;
  private windowSlowCount = 0;
  private window5xxCount = 0;
  private lastCpuSample: ProcCpuSample | null = null;
  private isReportingFatal = false;
  private forceEnabledInTest = false;
  private fetchFn: MonitoringFetchFn = globalThis.fetch;

  constructor() {
    try {
      const initialStat = fs.readFileSync('/proc/stat', 'utf8');
      this.lastCpuSample = parseProcStatCpuSample(initialStat);
    } catch {
      this.lastCpuSample = null;
    }
  }

  /**
   * Test hook to exercise Telegram HTTP dispatch safely inside Vitest without network side effects.
   */
  configureForTests(options: { fetchFn?: MonitoringFetchFn; forceEnabled?: boolean }): void {
    if (options.fetchFn) this.fetchFn = options.fetchFn;
    if (typeof options.forceEnabled === 'boolean') this.forceEnabledInTest = options.forceEnabled;
  }

  getNoiseWindowSizeForTests(): number {
    return this.noiseWindows.size;
  }

  clearAlertStateForTests(): void {
    this.cooldowns.clear();
    this.noiseWindows.clear();
  }

  recordRequestMetric(metric: RequestMetricInput): void {
    const cleanPath = (metric.url.split('?')[0] ?? '').trim();
    if (cleanPath === '/internal/metrics') {
      return;
    }

    if (isAiAssistantMonitoringExcludedPath(metric.url, metric.handler)) {
      return;
    }

    if (cleanPath !== '/api/v1/health' && !cleanPath.startsWith('/internal/')) {
      this.windowRequests += 1;
    }

    const config = readMonitoringConfig();
    const issues: string[] = [];
    if (metric.durationMs >= config.slowMs) issues.push('🐢 Chậm');
    if (metric.ramDiffMb >= config.ramDiffMb) issues.push('💾 RAM tăng');
    if (metric.cpuDiffMs >= config.cpuDiffMs) issues.push('⚙️ CPU cao');

    if (issues.length === 0) {
      return;
    }

    this.windowSlowCount += 1;
    if (!this.isAlertDispatchEnabled(config)) {
      return;
    }

    const cooldownResult = this.consumeCooldown(`perf:${metric.method.toUpperCase()}:${cleanPath}`, config.cooldownMs);
    if (!cooldownResult.shouldSend) {
      return;
    }

    const message = this.formatAlertMessage({
      header: `🚀 <b>[${escapeTelegramHtml(config.projectName)}] CẢNH BÁO HIỆU NĂNG</b>`,
      issueLine: escapeTelegramHtml(issues.join(' · ')),
      method: metric.method,
      url: metric.url,
      handler: metric.handler,
      clientIp: metric.clientIp,
      requestId: metric.requestId,
      suppressedCount: cooldownResult.suppressedCount,
      metricsLines: [
        `• Thời gian: <b>${metric.durationMs.toFixed(2)}ms</b> / ${config.slowMs}ms`,
        `• RAM tăng: <b>${metric.ramDiffMb.toFixed(2)}MB</b> / ${config.ramDiffMb}MB`,
        `• CPU dùng: <b>${metric.cpuDiffMs.toFixed(2)}ms</b> / ${config.cpuDiffMs}ms`,
      ],
      config,
    });

    void this.dispatchTelegramMessage(config, message);
  }

  reportServerError(input: ServerErrorAlertInput): void {
    if (input.statusCode < 500) {
      return;
    }
    if (isAiAssistantMonitoringExcludedPath(input.url, input.handler)) {
      return;
    }

    this.window5xxCount += 1;
    const config = readMonitoringConfig();
    if (!this.isAlertDispatchEnabled(config)) {
      return;
    }

    const cleanPath = (input.url.split('?')[0] ?? '').trim();
    const cooldownResult = this.consumeCooldown(
      `5xx:${input.statusCode}:${input.method.toUpperCase()}:${cleanPath}`,
      config.cooldownMs,
    );
    if (!cooldownResult.shouldSend) {
      return;
    }

    const safeError = escapeTelegramHtml(
      sanitizeSingleLine(input.errorSummary || 'Lỗi máy chủ nội bộ', 180),
    );
    const message = this.formatAlertMessage({
      header: `🔥 <b>[${escapeTelegramHtml(config.projectName)}] LỖI SERVER HTTP ${input.statusCode}</b>`,
      issueLine: `🔥 HTTP ${input.statusCode} — ${safeError}`,
      method: input.method,
      url: input.url,
      handler: input.handler,
      clientIp: input.clientIp,
      requestId: input.requestId,
      suppressedCount: cooldownResult.suppressedCount,
      metricsLines: [],
      config,
    });

    void this.dispatchTelegramMessage(config, message);
  }

  /** Sends a single startup/restart notification after app.listen() completes (0% idle overhead). */
  async reportApiStarted(port?: number | string): Promise<void> {
    const config = readMonitoringConfig();
    if (!this.isAlertDispatchEnabled(config)) {
      return;
    }

    const mem = process.memoryUsage();
    const { stats: vpsStats, nextCpuSample } = readVpsHostStats({ prevCpuSample: this.lastCpuSample });
    if (nextCpuSample) {
      this.lastCpuSample = nextCpuSample;
    }
    const portSuffix = port !== undefined && String(port).trim() ? ` (cổng <code>${escapeTelegramHtml(String(port).trim())}</code>)` : '';
    const text = [
      `🟢 <b>[${escapeTelegramHtml(config.projectName)}] API SERVER ĐÃ SẴN SÀNG</b>`,
      '────────────────',
      `• Môi trường: ${escapeTelegramHtml(config.envLabel)} (<code>${escapeTelegramHtml(config.sourceName)}</code>)`,
      `• Container: <code>${escapeTelegramHtml(this.hostId)}</code>`,
      `• Trạng thái: Khởi động / tái khởi động hoàn tất${portSuffix}`,
      `• API RSS / Heap: ${toMb(mem.rss).toFixed(1)} / ${toMb(mem.heapUsed).toFixed(1)} MB`,
      `• VPS RAM: ${vpsStats.ramUsedMb.toFixed(0)} / ${vpsStats.ramTotalMb.toFixed(0)} MB (${vpsStats.ramPercent}%)`,
      `• Lúc: ${formatVnTimestamp()}`,
    ].join('\n');

    await this.dispatchTelegramMessage(config, text);
  }

  /** Reports uncaughtException / unhandledRejection immediately with recursion guard & secret scrubbing. */
  async reportFatalProcessError(
    kind: 'uncaughtException' | 'unhandledRejection',
    error: unknown,
  ): Promise<void> {
    if (this.isReportingFatal) {
      return;
    }
    this.isReportingFatal = true;
    try {
      const config = readMonitoringConfig();
      if (!this.isAlertDispatchEnabled(config)) {
        return;
      }

      const rawSummary =
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : typeof error === 'string'
            ? error
            : 'Lỗi tiến trình Node.js không xác định';
      const safeSummary = escapeTelegramHtml(
        sanitizeSingleLine(scrubFatalSecrets(redactSensitiveUrl(rawSummary)), 220),
      );
      const rawStack =
        error instanceof Error && error.stack
          ? error.stack.split('\n').slice(1, 3).join(' | ')
          : '';
      const safeStack = rawStack
        ? escapeTelegramHtml(sanitizeSingleLine(scrubFatalSecrets(redactSensitiveUrl(rawStack)), 220))
        : null;

      const mem = process.memoryUsage();
      const lines = [
        `🚨 <b>[${escapeTelegramHtml(config.projectName)}] LỖI NGHIÊM TRỌNG TIẾN TRÌNH API</b>`,
        '────────────────',
        `• Môi trường: ${escapeTelegramHtml(config.envLabel)} (<code>${escapeTelegramHtml(config.sourceName)}</code>)`,
        `• Container: <code>${escapeTelegramHtml(this.hostId)}</code>`,
        `• Sự kiện: <code>${escapeTelegramHtml(kind)}</code>`,
        `• Chi tiết: <b>${safeSummary}</b>`,
        ...(safeStack ? [`• Stack: <code>${safeStack}</code>`] : []),
        `• API RSS / Heap: ${toMb(mem.rss).toFixed(1)} / ${toMb(mem.heapUsed).toFixed(1)} MB`,
        `• Lúc: ${formatVnTimestamp()}`,
      ];

      await Promise.race([
        this.dispatchTelegramMessage(config, lines.join('\n')),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
    } finally {
      this.isReportingFatal = false;
    }
  }

  getMetricsSnapshot(resetWindow = false): InternalMetricsSnapshot {
    const mem = process.memoryUsage();
    const [loadAvg1m = 0, loadAvg5m = 0] = os.loadavg();
    const snapshot: InternalMetricsSnapshot = {
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      rssMb: toMb(mem.rss),
      heapUsedMb: toMb(mem.heapUsed),
      heapTotalMb: toMb(mem.heapTotal),
      loadAvg1m: Number(loadAvg1m.toFixed(2)),
      loadAvg5m: Number(loadAvg5m.toFixed(2)),
      windowStartedAt: this.windowStartedAt,
      windowRequests: this.windowRequests,
      windowSlowCount: this.windowSlowCount,
      window5xxCount: this.window5xxCount,
    };

    if (resetWindow) {
      this.windowStartedAt = new Date().toISOString();
      this.windowRequests = 0;
      this.windowSlowCount = 0;
      this.window5xxCount = 0;
    }

    return snapshot;
  }

  increment5xxWindowCount(): void {
    this.window5xxCount += 1;
  }

  async sendTrackedErrorAlert(input: TrackedErrorAlertInput): Promise<void> {
    const config = readMonitoringConfig();
    if (!this.isErrorAlertDispatchEnabled(config)) {
      return;
    }

    const category =
      input.category ??
      classifySystemErrorCategory({
        source: input.source,
        route: input.route,
        errorCode: input.errorCode,
        statusCode: input.statusCode,
        qrTableName: input.qrTableName,
      });
    const categoryMeta = getSystemErrorCategoryMeta(category);
    const noiseRule = getNoiseAlertThresholdRule(input, category);
    const thresholdedNoise = noiseRule !== null;

    if (noiseRule) {
      const windowResult = this.recordNoiseWindowAndCheckThreshold(
        `noise:${input.fingerprint}`,
        input.actorKey || input.actorSummary || 'unknown',
        noiseRule,
      );
      if (!windowResult.shouldAlert) {
        return;
      }
    }

    const bypassCooldown =
      !thresholdedNoise &&
      (input.alertType === 'REOPENED' ||
        input.alertType === 'STAFF_NOTE' ||
        category === 'SECURITY_AUTH');
    const cooldownWindowMs = thresholdedNoise
      ? NOISE_WINDOW_MS
      : input.statusCode === 429
        ? 900_000
        : input.errorCode === 'WEB_PUSH_DELIVERY_FAILED' && input.severity === 'WARNING'
          ? 1_800_000
          : category === 'REALTIME_PUSH'
            ? 120_000
            : input.severity === 'FATAL' || input.severity === 'ERROR' || category === 'HARDWARE_PRINT'
              ? 60_000
              : 300_000;

    let suppressedCount = 0;
    if (!bypassCooldown) {
      const cooldownResult = this.consumeCooldown(`tracked:${input.fingerprint}`, cooldownWindowMs);
      if (!cooldownResult.shouldSend) {
        return;
      }
      suppressedCount = cooldownResult.suppressedCount;
    }

    const effectiveAlertType: TrackedErrorAlertType =
      input.alertType === 'NEW' && suppressedCount > 0 ? 'REPEAT' : input.alertType;

    const statusBadge = input.statusCode
      ? `HTTP ${input.statusCode}`
      : input.errorCode || input.severity;

    const safeTableName = input.qrTableName ? sanitizeSingleLine(input.qrTableName, 40) : null;
    const domainLabel =
      category === 'QR_GUEST' && safeTableName
        ? `KHÁCH QR (${safeTableName})`
        : categoryMeta.label;
    const escapedProject = escapeTelegramHtml(config.projectName);
    const escapedDomain = escapeTelegramHtml(domainLabel);
    const escapedBadge = escapeTelegramHtml(statusBadge);

    const headerTitle =
      effectiveAlertType === 'REOPENED'
        ? `🚨 <b>[${escapedProject}] TÁI PHÁT SAU KHI ĐÃ SỬA · ${escapedDomain} · ${escapedBadge}</b>`
        : effectiveAlertType === 'STAFF_NOTE'
          ? `💬 <b>[${escapedProject}] GHI CHÚ MỚI TỪ NHÂN VIÊN · ${escapedDomain} · ${escapedBadge}</b>`
          : effectiveAlertType === 'REPEAT' || (input.occurrenceCount > 1 && suppressedCount > 0)
            ? `${categoryMeta.icon} <b>[${escapedProject}] ${escapedDomain} · LỖI LẶP LẠI (+${Math.max(1, suppressedCount)} lần) · ${escapedBadge}</b>`
            : `${categoryMeta.icon} <b>[${escapedProject}] ${escapedDomain} · LỖI MỚI · ${escapedBadge}</b>`;

    const sourceLabel =
      input.source === 'API' || input.source === 'PROCESS'
        ? config.sourceName
        : input.source === 'WEB_QR'
          ? 'FNB_WEB_QR'
          : 'FNB_WEB_APP';

    const routeDisplay = input.method
      ? `${input.method.toUpperCase()} ${redactSensitiveUrl(input.route)}`
      : redactSensitiveUrl(input.route);

    const scrubbedMessage = scrubFatalSecrets(redactSensitiveUrl(input.errorMessage || 'Lỗi không xác định'));
    const displayMessage = isZodVersionMismatchMessage(scrubbedMessage)
      ? explainSystemErrorPlainVi({
          source: input.source,
          route: input.route,
          errorCode: input.errorCode,
          statusCode: input.statusCode,
          errorMessage: scrubbedMessage,
          qrTableName: safeTableName,
        }).headline
      : scrubbedMessage;
    const errorDetailLine = input.prismaCode
      ? `[Prisma ${input.prismaCode}] ${displayMessage}`
      : input.errorCode
        ? `[${input.errorCode}] ${displayMessage}`
        : displayMessage;

    const impactHint = getSystemErrorImpactHint({
      category,
      errorCode: input.errorCode,
      statusCode: input.statusCode,
      qrTableName: safeTableName,
      errorMessage: scrubbedMessage,
    });

    const deepLink =
      input.eventId && config.publicAppUrl
        ? `${config.publicAppUrl}/system-errors?id=${encodeURIComponent(input.eventId)}`
        : null;

    const lines = [
      headerTitle,
      '────────────────',
      `• Dự án: ${escapedProject} (${escapeTelegramHtml(config.envLabel)})`,
      `• Nguồn: <code>${escapeTelegramHtml(sourceLabel)}</code>${input.dbDegraded ? ' <b>[DB tạm gián đoạn]</b>' : ''}`,
      `• Đường dẫn: <code>${escapeTelegramHtml(sanitizeSingleLine(routeDisplay, 160))}</code>`,
      ...(input.handler ? [`• Handler: <code>${escapeTelegramHtml(sanitizeSingleLine(input.handler, 100))}</code>`] : []),
      `• Lỗi: <b>${escapeTelegramHtml(sanitizeSingleLine(errorDetailLine, 240))}</b>`,
      `• Người thao tác: ${escapeTelegramHtml(sanitizeSingleLine(input.actorSummary || 'Ẩn danh', 120))}`,
      `• Tác động &amp; Gợi ý: ${escapeTelegramHtml(sanitizeSingleLine(impactHint, 240))}`,
      ...(input.occurrenceCount > 1
        ? [
            `• Tần suất: <b>${input.occurrenceCount} lần</b>${
              input.affectedActorCount && input.affectedActorCount > 1
                ? ` · ${input.affectedActorCount} người/bàn`
                : ''
            }`,
          ]
        : []),
      ...(input.staffNote
        ? [
            `• Ghi chú${input.staffNoteBy ? ` (${escapeTelegramHtml(sanitizeSingleLine(input.staffNoteBy, 40))})` : ''}: <i>"${escapeTelegramHtml(sanitizeSingleLine(input.staffNote, 240))}"</i>`,
          ]
        : []),
      ...(input.requestId ? [`• Request ID: <code>${escapeTelegramHtml(sanitizeSingleLine(input.requestId, 40))}</code>`] : []),
      ...(deepLink ? [`• Chi tiết: ${escapeTelegramHtml(deepLink)}`] : []),
      `• Lúc: ${formatVnTimestamp()}`,
    ];

    await this.dispatchTelegramMessage(config, lines.join('\n'), {
      botToken: config.errorBotToken,
      chatId: config.errorChatId,
      threadId: config.errorThreadId,
    });
  }

  private isAlertDispatchEnabled(config: MonitoringConfig): boolean {
    if (!config.botToken || !config.chatId) {
      return false;
    }
    if (process.env.NODE_ENV === 'test' && !this.forceEnabledInTest) {
      return false;
    }
    return true;
  }

  private isErrorAlertDispatchEnabled(config: MonitoringConfig): boolean {
    if (!config.errorBotToken || !config.errorChatId) {
      return false;
    }
    if (process.env.NODE_ENV === 'test' && !this.forceEnabledInTest) {
      return false;
    }
    return true;
  }

  private consumeCooldown(key: string, cooldownMs: number): { shouldSend: boolean; suppressedCount: number } {
    const now = Date.now();
    const existing = this.cooldowns.get(key);
    if (existing && now - existing.lastSentAt < cooldownMs) {
      existing.suppressedCount += 1;
      return { shouldSend: false, suppressedCount: 0 };
    }

    if (!existing && this.cooldowns.size >= MAX_COOLDOWN_KEYS) {
      const oldestKey = this.cooldowns.keys().next().value;
      if (oldestKey !== undefined) {
        this.cooldowns.delete(oldestKey);
      }
    }

    const suppressedCount = existing?.suppressedCount ?? 0;
    this.cooldowns.set(key, { lastSentAt: now, suppressedCount: 0 });
    return { shouldSend: true, suppressedCount };
  }

  private recordNoiseWindowAndCheckThreshold(
    key: string,
    actorKey: string,
    rule: NoiseAlertThresholdRule,
  ): { shouldAlert: boolean; windowCount: number; distinctActors: number } {
    const now = Date.now();
    const cutoff = now - NOISE_WINDOW_MS;
    let entry = this.noiseWindows.get(key);
    if (!entry) {
      if (this.noiseWindows.size >= MAX_NOISE_WINDOW_KEYS) {
        const oldestKey = this.noiseWindows.keys().next().value;
        if (oldestKey !== undefined) {
          this.noiseWindows.delete(oldestKey);
        }
      }
      entry = { events: [] };
      this.noiseWindows.set(key, entry);
    }

    entry.events = entry.events.filter((ev) => ev.at >= cutoff);
    entry.events.push({ at: now, actorKey });
    if (entry.events.length > 50) {
      entry.events.splice(0, entry.events.length - 50);
    }

    const distinctActors = new Set(entry.events.map((ev) => ev.actorKey)).size;
    const windowCount = entry.events.length;
    const shouldAlert =
      windowCount >= rule.minCount ||
      (rule.minDistinctActors !== null && distinctActors >= rule.minDistinctActors);

    return { shouldAlert, windowCount, distinctActors };
  }

  private formatAlertMessage(params: {
    header: string;
    issueLine: string;
    method: string;
    url: string;
    handler: string;
    clientIp: string;
    requestId?: string;
    suppressedCount: number;
    metricsLines: string[];
    config: MonitoringConfig;
  }): string {
    const mem = process.memoryUsage();
    const [loadAvg1m = 0] = os.loadavg();
    const containerStats = readContainerResourceStats();
    const { stats: vpsStats, nextCpuSample } = readVpsHostStats({ prevCpuSample: this.lastCpuSample });
    if (nextCpuSample) {
      this.lastCpuSample = nextCpuSample;
    }
    const safeRoute = escapeTelegramHtml(
      sanitizeSingleLine(`${params.method.toUpperCase()} ${redactSensitiveUrl(params.url)}`),
    );
    const safeHandler = escapeTelegramHtml(sanitizeSingleLine(params.handler || 'UnknownHandler', 100));
    const safeIp = escapeTelegramHtml(sanitizeSingleLine(params.clientIp || 'unknown', 64));
    const safeReq = params.requestId
      ? escapeTelegramHtml(sanitizeSingleLine(params.requestId, 36))
      : null;
    const repeatSuffix =
      params.suppressedCount > 0 ? `\n• Lặp lại: +${params.suppressedCount} lần trong 5 phút qua` : '';

    const sections = [
      params.header,
      '────────────────',
      '<b>1. Ngữ cảnh sự cố</b>',
      `• Môi trường: ${escapeTelegramHtml(params.config.envLabel)} (<code>${escapeTelegramHtml(params.config.sourceName)}</code>)`,
      `• Container: <code>${escapeTelegramHtml(this.hostId)}</code>`,
      `• Vấn đề: <b>${params.issueLine}</b>`,
      `• Route: <code>${safeRoute}</code>`,
      `• Handler: <code>${safeHandler}</code>${repeatSuffix}`,
    ];

    let sectionNo = 2;
    if (params.metricsLines.length > 0) {
      sections.push('', `<b>${sectionNo}. Chỉ số thực thi (Chênh lệch)</b>`, ...params.metricsLines);
      sectionNo += 1;
    }

    const cpuLine =
      vpsStats.cpuPercent !== null
        ? `• VPS CPU (${containerStats.cpuCores} vCPU): <b>${vpsStats.cpuPercent}%</b> · Load ${loadAvg1m.toFixed(2)}`
        : `• VPS Load (1m): ${loadAvg1m.toFixed(2)} (${containerStats.cpuCores} vCPU)`;
    const vpsRamLine = `• VPS RAM: <b>${vpsStats.ramUsedMb.toFixed(0)} / ${vpsStats.ramTotalMb.toFixed(0)} MB (${vpsStats.ramPercent}%)</b>`;
    const vpsDiskLine =
      vpsStats.diskUsedGb !== null && vpsStats.diskTotalGb !== null && vpsStats.diskPercent !== null
        ? [`• VPS Ổ đĩa (/): ${vpsStats.diskUsedGb} / ${vpsStats.diskTotalGb} GB (${vpsStats.diskPercent}%)`]
        : [];

    sections.push(
      '',
      `<b>${sectionNo}. Tài nguyên API &amp; Toàn VPS</b>`,
      `• API RSS / Heap: ${toMb(mem.rss).toFixed(1)} / ${toMb(mem.heapUsed).toFixed(1)} MB`,
      `• ${containerStats.ramLabel}: ${containerStats.ramUsedMb.toFixed(1)} / ${containerStats.ramLimitMb.toFixed(0)} MB (${containerStats.ramPercent}%)`,
      cpuLine,
      vpsRamLine,
      ...vpsDiskLine,
      '',
      `<b>${sectionNo + 1}. Truy vết</b>`,
      `• Client IP: <code>${safeIp}</code>`,
      ...(safeReq ? [`• Request ID: <code>${safeReq}</code>`] : []),
      `• Lúc: ${formatVnTimestamp()}`,
    );

    return sections.join('\n');
  }

  private async dispatchTelegramMessage(
    config: MonitoringConfig,
    text: string,
    target?: { botToken?: string; chatId?: string; threadId?: number },
  ): Promise<void> {
    const botToken = target?.botToken || config.botToken;
    const chatId = target?.chatId || config.chatId;
    if (!botToken || !chatId) return;

    try {
      const payload: Record<string, unknown> = {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      };
      if (target?.threadId) {
        payload.message_thread_id = target.threadId;
      }

      const response = await this.fetchFn(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TELEGRAM_SEND_TIMEOUT_MS),
      });

      if (!response.ok) {
        this.logger.warn(`Telegram alert HTTP ${response.status}`);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Telegram alert dispatch failed: ${msg}`);
    }
  }
}

interface NoiseAlertThresholdRule {
  minCount: number;
  minDistinctActors: number | null;
}

function getNoiseAlertThresholdRule(
  input: TrackedErrorAlertInput,
  category: SystemErrorCategory,
): NoiseAlertThresholdRule | null {
  if (
    input.alertType === 'REOPENED' ||
    input.alertType === 'STAFF_NOTE' ||
    input.severity === 'FATAL'
  ) {
    return null;
  }

  const code = (input.errorCode ?? '').trim().toUpperCase();
  const route = (input.route ?? '').trim().toLowerCase();
  const message = (input.errorMessage ?? '').trim();

  // Check TTS upstream outage BEFORE generic statusCode >= 500 guard:
  // clients automatically fall back to offline MP3s, so only alert Telegram
  // when upstream TTS fails >= 3 times within 10 minutes.
  if (
    code === 'TTS_UPSTREAM_UNAVAILABLE' ||
    (input.statusCode === 503 && route === '/api/v1/public/tts')
  ) {
    return { minCount: TTS_NOISE_THRESHOLD_COUNT, minDistinctActors: null };
  }

  if (input.statusCode !== null && input.statusCode !== undefined && input.statusCode >= 500) {
    return null;
  }

  if (
    code === 'AUTH_CREDENTIALS_INVALID' ||
    code === 'AUTH_MFA_INVALID' ||
    code === 'AUTH_TOKEN_INVALID' ||
    code === 'AUTH_SESSION_COOKIE_MISMATCH'
  ) {
    return null;
  }

  if (
    category === 'SYSTEM' ||
    category === 'QR_GUEST' ||
    category === 'HARDWARE_PRINT' ||
    category === 'MEDIA_UPLOAD' ||
    category === 'AI_ASSISTANT'
  ) {
    return null;
  }

  if (code === 'AUTH_SESSION_REVOKED' && route.includes('/auth/refresh')) {
    return { minCount: NOISE_THRESHOLD_COUNT, minDistinctActors: NOISE_THRESHOLD_ACTORS };
  }

  if (input.source === 'WEB_STAFF' && code === 'POS_SOCKET_DISCONNECTED') {
    return { minCount: NOISE_THRESHOLD_COUNT, minDistinctActors: NOISE_THRESHOLD_ACTORS };
  }

  if (input.source === 'WEB_STAFF' && code === 'NETWORK_ERROR') {
    const isWriteOp =
      /^(POST|PUT|PATCH|DELETE)\s+/i.test(message) &&
      !/\/api\/v1\/auth\/session\/activity/i.test(message);
    return isWriteOp
      ? null
      : { minCount: NOISE_THRESHOLD_COUNT, minDistinctActors: NOISE_THRESHOLD_ACTORS };
  }

  return null;
}

/** Attaches zero-overhead process-level uncaughtException & unhandledRejection Telegram reporters. */
export function registerProcessFatalHandlers(
  telegramAlert: Pick<TelegramAlertService, 'reportFatalProcessError'>,
  options?: {
    onExit?: (code: number) => void;
    targetProcess?: Pick<NodeJS.Process, 'on'>;
  },
): {
  handleUncaughtException: (err: unknown) => Promise<void>;
  handleUnhandledRejection: (reason: unknown) => Promise<void>;
} {
  const onExit = options?.onExit ?? ((code: number) => process.exit(code));
  const target = options?.targetProcess ?? process;

  const handleUncaughtException = async (err: unknown): Promise<void> => {
    try {
      await telegramAlert.reportFatalProcessError('uncaughtException', err);
    } finally {
      onExit(1);
    }
  };

  const handleUnhandledRejection = async (reason: unknown): Promise<void> => {
    await telegramAlert.reportFatalProcessError('unhandledRejection', reason);
  };

  target.on('uncaughtException', (err: unknown) => {
    void handleUncaughtException(err);
  });
  target.on('unhandledRejection', (reason: unknown) => {
    void handleUnhandledRejection(reason);
  });

  return { handleUncaughtException, handleUnhandledRejection };
}
