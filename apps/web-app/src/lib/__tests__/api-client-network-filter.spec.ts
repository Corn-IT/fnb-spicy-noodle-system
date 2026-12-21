import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  apiClient,
  markDocumentVisibleForTests,
  resetNetworkFilterStateForTests,
} from '@/lib/api-client';
import { setClientTelemetryEnabledInTests } from '@/lib/error-telemetry';
import { useAuthStore } from '@/stores/auth.store';

describe('api-client network & timeout noise filtering', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T03:00:00.000Z'));
    resetNetworkFilterStateForTests();
    setClientTelemetryEnabledInTests(true);
    useAuthStore.getState().setAuth({
      accessToken: 'staff-token',
      user: {
        id: 2,
        employeeId: 2,
        username: 'admin02',
        fullName: 'Quản lý',
        isSuperAdmin: false,
        permissions: {},
      } as never,
    });
  });

  afterEach(() => {
    setClientTelemetryEnabledInTests(false);
    resetNetworkFilterStateForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('suppresses passive background GET/heartbeat timeouts even after wake-up grace', async () => {
    const telemetryCalls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/telemetry/client-error')) {
        telemetryCalls.push({ url, body: String(init?.body ?? '') });
        return new Response(JSON.stringify({ accepted: true }), { status: 201 });
      }
      return new Promise<Response>(() => undefined);
    }));

    const passivePromises = [
      apiClient.get('/api/v1/public/store-settings', { timeoutMs: 100 }).catch(() => undefined),
      apiClient.get('/api/v1/store-messages', { timeoutMs: 100 }).catch(() => undefined),
      apiClient.get('/api/v1/profile', { timeoutMs: 100 }).catch(() => undefined),
      apiClient.post('/api/v1/auth/session/activity', {}, { timeoutMs: 100 }).catch(() => undefined),
    ];
    await vi.advanceTimersByTimeAsync(150);
    await Promise.all(passivePromises);

    expect(telemetryCalls).toHaveLength(0);
  });

  it('suppresses GET timeouts inside 4.9s wake-up grace, reports POST writes immediately, and reports repeated GETs after 5.1s', async () => {
    const telemetryPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/telemetry/client-error')) {
        telemetryPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ accepted: true }), { status: 201 });
      }
      return new Promise<Response>(() => undefined);
    }));

    // Document just woke up from mobile sleep
    markDocumentVisibleForTests(Date.now());

    // At 4.9s after wake-up: GET suppressed, POST reported immediately!
    await vi.advanceTimersByTimeAsync(4_800);
    const getWake = apiClient.get('/api/v1/pos/tables', { timeoutMs: 100 }).catch(() => undefined);
    const postWake = apiClient.post('/api/v1/pos/orders', { tableId: 1 }, { timeoutMs: 100 }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([getWake, postWake]);

    expect(telemetryPayloads).toHaveLength(1);
    expect(String(telemetryPayloads[0]?.errorMessage)).toMatch(/^POST \/api\/v1\/pos\/orders/);

    // Advance past 5s wake-up grace (now at 5.1s+)
    await vi.advanceTimersByTimeAsync(300);

    // 1st GET timeout on /pos/orders/776 -> suppressed (requires repeat within 30s)
    const get1 = apiClient.get('/api/v1/pos/orders/776', { timeoutMs: 100 }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(100);
    await get1;
    expect(telemetryPayloads).toHaveLength(1);

    // 2nd GET timeout on /pos/orders/399 (normalized to /pos/orders/:id) within 30s -> reported!
    await vi.advanceTimersByTimeAsync(1_000);
    const get2 = apiClient.get('/api/v1/pos/orders/399', { timeoutMs: 100 }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(100);
    await get2;
    expect(telemetryPayloads).toHaveLength(2);
    expect(String(telemetryPayloads[1]?.errorMessage)).toMatch(/^GET \/api\/v1\/pos\/orders\/399/);
  });
});
