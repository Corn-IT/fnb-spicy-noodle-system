import { getBrowserSessionMarker, useAuthStore } from '@/stores/auth.store';

const AUTH_COOKIE_LOCK = 'fnb-pos-auth-cookie';

export async function withBrowserSessionLock<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(AUTH_COOKIE_LOCK, { signal }, run) : run();
}

// Hold the lock until both the browser cookie and the local session change have settled.
export function changeBrowserSession<T>(
  run: (options: { sessionLockHeld: true }) => Promise<T>,
  { credentialLogin = false }: { credentialLogin?: boolean } = {},
): Promise<T> {
  const revision = useAuthStore.getState().sessionRevision;
  const marker = getBrowserSessionMarker();
  return withBrowserSessionLock(async () => {
    const current = useAuthStore.getState();
    if (!credentialLogin && (
      current.sessionRevision !== revision || getBrowserSessionMarker() !== marker ||
      current.browserSessionMarker !== marker
    )) throw new DOMException('Session changed', 'AbortError');
    return run({ sessionLockHeld: true });
  });
}
