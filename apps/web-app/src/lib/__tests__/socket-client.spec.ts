import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectPosSocket,
  disconnectPosSocket,
  getPosSocket,
} from '@/lib/socket-client';

const telemetryMock = vi.hoisted(() => ({
  reportClientError: vi.fn(async () => undefined),
}));

const ioState = vi.hoisted(() => {
  type Handler = (...args: unknown[]) => void;
  const created: Array<{
    url: string;
    opts: Record<string, unknown>;
    connected: boolean;
    disconnect: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    emitMock: (event: string, ...args: unknown[]) => void;
  }> = [];
  const ioMock = vi.fn((url: string, opts: Record<string, unknown>) => {
    const handlers = new Map<string, Handler[]>();
    const inst = {
      url,
      opts,
      connected: false,
      disconnect: vi.fn(),
      on: vi.fn((event: string, handler: Handler) => {
        const list = handlers.get(event) ?? [];
        list.push(handler);
        handlers.set(event, list);
        return inst;
      }),
      emitMock: (event: string, ...args: unknown[]) => {
        for (const handler of handlers.get(event) ?? []) {
          handler(...args);
        }
      },
    };
    created.push(inst);
    return inst;
  });
  return { created, ioMock };
});

vi.mock('socket.io-client', () => ({
  io: ioState.ioMock,
}));

vi.mock('@/lib/error-telemetry', () => ({
  reportClientError: telemetryMock.reportClientError,
}));

function setVisibilityAndOnline(visibility: DocumentVisibilityState, online: boolean): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: visibility,
  });
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value: online,
  });
}

describe('socket-client', () => {
  beforeEach(() => {
    ioState.created.length = 0;
    ioState.ioMock.mockClear();
    telemetryMock.reportClientError.mockClear();
    setVisibilityAndOnline('visible', true);
    disconnectPosSocket();
  });

  afterEach(() => {
    vi.useRealTimers();
    setVisibilityAndOnline('visible', true);
    disconnectPosSocket();
  });

  it('connects and replaces staff socket, evaluates auth callback, and queries getPosSocket', () => {
    expect(getPosSocket()).toBeNull();
    expect(getPosSocket('staff')).toBeNull();
    expect(getPosSocket('qr_guest')).toBeNull();

    let latestToken: string | null = 'tok-1';
    const first = connectPosSocket({
      mode: 'staff',
      token: 'fallback-tok',
      getToken: () => latestToken,
    });
    expect(getPosSocket('staff')).toBe(first);
    expect(getPosSocket()).toBe(first);

    const authCb = ioState.created[0]?.opts.auth as (cb: (data: Record<string, unknown>) => void) => void;
    const received: Record<string, unknown>[] = [];
    authCb((d) => received.push(d));
    latestToken = null;
    authCb((d) => received.push(d));
    expect(received).toEqual([{ token: 'tok-1' }, { token: 'fallback-tok' }]);

    const second = connectPosSocket({ mode: 'staff', token: 'tok-2' });
    expect((first as unknown as { disconnect: ReturnType<typeof vi.fn> }).disconnect).toHaveBeenCalledTimes(1);
    expect(getPosSocket('staff')).toBe(second);

    disconnectPosSocket('staff');
    expect(getPosSocket('staff')).toBeNull();
  });

  it('connects and cleans up qr_guest socket with orderId and guestSessionToken', () => {
    const guest1 = connectPosSocket({
      mode: 'qr_guest',
      qrToken: 'ban01-tok',
      orderId: 88,
      guestSessionToken: 'g-secret',
    });
    expect(ioState.created[0]?.opts.auth).toEqual({
      qrToken: 'ban01-tok',
      orderId: 88,
      guestSessionToken: 'g-secret',
    });
    expect(getPosSocket('qr_guest')).toBe(guest1);

    const guest2 = connectPosSocket({ mode: 'qr_guest', qrToken: 'mangve-tok' });
    expect((guest1 as unknown as { disconnect: ReturnType<typeof vi.fn> }).disconnect).toHaveBeenCalledTimes(1);
    expect(ioState.created[1]?.opts.auth).toEqual({ qrToken: 'mangve-tok' });
    expect(getPosSocket('qr_guest')).toBe(guest2);

    disconnectPosSocket('qr_guest');
    expect(getPosSocket('qr_guest')).toBeNull();
  });

  it('suppresses POS_SOCKET_DISCONNECTED when hidden, offline, or auth-expired, and reports once per visible online outage', () => {
    vi.useFakeTimers();

    connectPosSocket({
      mode: 'staff',
      token: 'live-token',
      getToken: () => 'live-token',
    });
    const sock = ioState.created[0]!;

    // 1. Disconnect while screen locked (hidden) -> should NOT alert even after 60s
    setVisibilityAndOnline('hidden', true);
    sock.connected = false;
    sock.emitMock('disconnect', 'transport close');
    vi.advanceTimersByTime(60_000);
    expect(telemetryMock.reportClientError).not.toHaveBeenCalled();

    // 2. Wake up while still disconnected -> starts a fresh 15s countdown; going offline cancels it
    setVisibilityAndOnline('visible', true);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(10_000);
    expect(telemetryMock.reportClientError).not.toHaveBeenCalled();

    setVisibilityAndOnline('visible', false);
    window.dispatchEvent(new Event('offline'));
    vi.advanceTimersByTime(20_000);
    expect(telemetryMock.reportClientError).not.toHaveBeenCalled();

    // 3. Online again -> fresh 15s countdown triggers ONCE even across repeated connect_error events
    setVisibilityAndOnline('visible', true);
    window.dispatchEvent(new Event('online'));
    vi.advanceTimersByTime(14_999);
    expect(telemetryMock.reportClientError).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(telemetryMock.reportClientError).toHaveBeenCalledTimes(1);
    expect(telemetryMock.reportClientError).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'POS_SOCKET_DISCONNECTED' }),
    );

    sock.emitMock('connect_error', new Error('xhr poll error'));
    sock.emitMock('disconnect', 'transport error');
    vi.advanceTimersByTime(30_000);
    expect(telemetryMock.reportClientError).toHaveBeenCalledTimes(1);

    // 4. Reconnect resets outage state; auth error stops reporting until reconnected
    sock.connected = true;
    sock.emitMock('connect');
    sock.connected = false;
    sock.emitMock('connect_error', new Error('Unauthorized'));
    vi.advanceTimersByTime(20_000);
    expect(telemetryMock.reportClientError).toHaveBeenCalledTimes(1);

    // 5. Real non-auth outage after recovery reports a fresh second time
    sock.emitMock('connect_error', new Error('timeout'));
    vi.advanceTimersByTime(15_000);
    expect(telemetryMock.reportClientError).toHaveBeenCalledTimes(2);
  });
});
