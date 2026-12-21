import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TelegramAlertService, type TrackedErrorAlertInput } from '../telegram-alert.service';

const baseRefreshNoise: TrackedErrorAlertInput = {
  alertType: 'NEW',
  fingerprint: 'fp-refresh-401',
  source: 'API',
  severity: 'WARNING',
  statusCode: 401,
  errorCode: 'AUTH_SESSION_REVOKED',
  method: 'POST',
  route: '/api/v1/auth/refresh',
  handler: 'IamController.refresh',
  errorMessage: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  actorSummary: 'Khách / IP 1.54.210.252',
  actorKey: 'ip:1.54.210.252',
  occurrenceCount: 1,
};

describe('TelegramAlertService sliding-window noise thresholding & formatting', () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T03:00:00.000Z'));
    process.env.FNB_TELEGRAM_ERROR_BOT_TOKEN = 'test-bot-token';
    process.env.FNB_TELEGRAM_ERROR_CHAT_ID = '-100123456';
    process.env.FNB_PUBLIC_APP_URL = 'https://pos.anvattran.com';
  });

  afterEach(() => {
    process.env = { ...prevEnv };
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('thresholds noisy auth/refresh 401 until N=5 hits (or 2 actors) in 10m, respects cooldown, and resets after 10m', async () => {
    const fetchFn = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const service = new TelegramAlertService();
    service.configureForTests({ fetchFn: fetchFn as typeof fetch, forceEnabled: true });

    // Hits 1..4 from the SAME actor -> suppressed
    for (let i = 0; i < 4; i += 1) {
      await service.sendTrackedErrorAlert({ ...baseRefreshNoise, occurrenceCount: i + 1 });
    }
    expect(fetchFn).toHaveBeenCalledTimes(0);

    // Hit 5 -> crosses threshold -> sends EXACTLY 1 Telegram alert
    await service.sendTrackedErrorAlert({ ...baseRefreshNoise, occurrenceCount: 5 });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Hit 6 within cooldown -> suppressed
    await service.sendTrackedErrorAlert({ ...baseRefreshNoise, occurrenceCount: 6 });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Advance 10m + 1s -> window + cooldown expired; 1st hit alone is below threshold again
    vi.advanceTimersByTime(10 * 60 * 1000 + 1000);
    await service.sendTrackedErrorAlert({ ...baseRefreshNoise, occurrenceCount: 7 });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // 2nd distinct actor within window -> crosses actor threshold (>= 2) -> sends 2nd alert!
    await service.sendTrackedErrorAlert({
      ...baseRefreshNoise,
      actorKey: 'ip:116.98.222.74',
      actorSummary: 'Khách / IP 116.98.222.74',
      occurrenceCount: 8,
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('always dispatches high-priority & write NETWORK_ERROR alerts immediately on the 1st occurrence', async () => {
    const fetchFn = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const service = new TelegramAlertService();
    service.configureForTests({ fetchFn: fetchFn as typeof fetch, forceEnabled: true });

    // 1. Write NETWORK_ERROR bypasses threshold
    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-net-write',
      source: 'WEB_STAFF',
      severity: 'WARNING',
      statusCode: 408,
      errorCode: 'NETWORK_ERROR',
      method: 'CLIENT',
      route: '/pos',
      errorMessage: 'POST /api/v1/pos/orders — timeout',
      actorSummary: 'thungan',
      actorKey: 'staff:3',
      occurrenceCount: 1,
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // 2. Read NETWORK_ERROR is thresholded (does NOT fire on 1st occurrence)
    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-net-read',
      source: 'WEB_STAFF',
      severity: 'WARNING',
      statusCode: 408,
      errorCode: 'NETWORK_ERROR',
      method: 'CLIENT',
      route: '/pos',
      errorMessage: 'GET /api/v1/pos/tables — timeout',
      actorSummary: 'admin02',
      actorKey: 'staff:2',
      occurrenceCount: 1,
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // 3. QR_GUEST error bypasses threshold AND formats Zod unrecognized_keys in plain Vietnamese
    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-qr-zod',
      source: 'WEB_QR',
      severity: 'ERROR',
      errorCode: 'DATA_VALIDATION_ERROR',
      method: 'CLIENT',
      route: '/q/[redacted]',
      errorMessage: '[{"code":"unrecognized_keys","keys":["groupJoinWindowEndsAt"]}]',
      actorSummary: 'Khách QR',
      qrTableName: 'Bàn 05',
      occurrenceCount: 1,
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    const bodyText = String((fetchFn.mock.calls[1] as unknown as [string, RequestInit])[1]?.body ?? '');
    expect(bodyText).toContain('Tab QR cũ trên máy khách lệch phiên bản sau deploy');

    // 4. AUTH_CREDENTIALS_INVALID bypasses threshold
    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-auth-bad-pw',
      source: 'API',
      severity: 'WARNING',
      statusCode: 401,
      errorCode: 'AUTH_CREDENTIALS_INVALID',
      method: 'POST',
      route: '/api/v1/auth/login',
      errorMessage: 'Sai mật khẩu',
      actorSummary: 'admin',
      occurrenceCount: 1,
    });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('caps noise sliding window Map at 500 keys to prevent VPS memory leaks', async () => {
    const fetchFn = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const service = new TelegramAlertService();
    service.configureForTests({ fetchFn: fetchFn as typeof fetch, forceEnabled: true });

    for (let i = 0; i < 650; i += 1) {
      await service.sendTrackedErrorAlert({
        ...baseRefreshNoise,
        fingerprint: `fp-noise-${i}`,
      });
    }
    expect(service.getNoiseWindowSizeForTests()).toBeLessThanOrEqual(500);
    expect(fetchFn).toHaveBeenCalledTimes(0);
  });
});
