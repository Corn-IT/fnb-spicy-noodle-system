import { createServer, request as proxyRequest } from 'node:http';
import { expect, test } from '@playwright/test';
import { AuthResponseSchema, ErrorCodes } from '@fnb/shared';

const labPage = `<!doctype html><script type="module">
  import runtime from '/@react-refresh';
  runtime.injectIntoGlobalHook(window);
  window.$RefreshReg$ = () => {};
  window.$RefreshSig$ = () => (type) => type;
  window.__vite_plugin_react_preamble_installed__ = true;
</script><script type="module">
  import { loginWithCredentials } from '/src/features/profile/api/auth.api.ts';
  import { changeMyMfa, changeMyPassword, revokeMySession } from '/src/features/profile/api/profile.api.ts';
  import { executeCleanLogout } from '/src/components/layout/top-navbar.tsx';
  import { apiClient, bootstrapAuthSession, refreshAccessToken } from '/src/lib/api-client.ts';
  import { env } from '/src/config/env.ts';
  import { queryClient } from '/src/providers/query-provider.tsx';
  import { useAuthStore } from '/src/stores/auth.store.ts';
  env.VITE_API_BASE_URL = location.origin;
  window.cookieLab = {
    login: (username) => loginWithCredentials({ username, password: 'lab-passphrase-only' }).then(() => true),
    refresh: refreshAccessToken,
    password: () => changeMyPassword({ currentPassword: 'lab-passphrase-only',
      newPassword: 'willow frames the meadow', confirmPassword: 'willow frames the meadow' }).then(() => true),
    activity: () => apiClient.post('/api/v1/auth/session/activity').then(() => 'ok', (error) => error.name),
    username: () => useAuthStore.getState().user?.username,
    mfa: () => changeMyMfa({ kind: 'recovery-codes', input: {
      currentPassword: 'lab-passphrase-only', totpCode: '123456' } }, queryClient).then(() => true),
    logout: () => executeCleanLogout(queryClient),
    revoke: () => revokeMySession({ currentPassword: 'lab-passphrase-only' }, queryClient),
    restore: async () => { await bootstrapAuthSession(); return useAuthStore.getState().user?.username; },
  };
</script>`;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function authReply(account: 'alpha' | 'beta') {
  const id = account === 'alpha' ? 11 : 12;
  return AuthResponseSchema.parse({
    accessToken: `access-${account}`,
    user: {
      id, employeeId: id, username: account, isSuperAdmin: false, permissions: {}, uiPreferences: {},
      employee: { fullName: `Test ${account}`, shortName: account, avatarUrl: null, position: null, specialty: null },
    },
  });
}

declare global {
  interface Window {
    cookieLab: {
      login: (username: string) => Promise<boolean>;
      refresh: () => Promise<string | null>;
      password: () => Promise<boolean>;
      mfa: () => Promise<boolean>;
      activity: () => Promise<string>;
      username: () => string | undefined;
      logout: () => Promise<boolean>;
      revoke: () => Promise<void>;
      restore: () => Promise<string | undefined>;
    };
  }
}

test.describe('Browser session cookies on a shared terminal', () => {
  for (const scenario of ['refresh', 'password', 'mfa', 'logout', 'revoke', 'login', 'refresh-timeout'] as const) {
    test(`preserves the new account while processing ${scenario} from the earlier session`, async ({ context, page, baseURL }) => {
      const origin = new URL(baseURL!).origin;
      test.skip(!['127.0.0.1', 'localhost'].includes(new URL(origin).hostname), 'Requires the loopback browser lab.');
      const started = deferred();
      const release = deferred();
      const responded = deferred();
      const expires = scenario === 'refresh-timeout';
      const delayed = scenario === 'refresh-timeout' ? 'refresh' : scenario;
      let alphaLogins = 0;
      let passwordCalls = 0;
      const received: string[] = [];
      const server = createServer(async (request, response) => {
        const path = request.url ?? '/';
        if (path === '/cookie-lab') {
          response.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'text/html' }).end(labPage);
          return;
        }
        if (!path.startsWith('/api/v1/')) {
          const upstream = proxyRequest(origin + path, (result) => {
            response.writeHead(result.statusCode ?? 502, result.headers);
            result.pipe(response);
          });
          upstream.on('error', () => { response.writeHead(502).end(); });
          upstream.end();
          return;
        }
        response.setHeader('cache-control', 'no-store');
        const operation = path.startsWith('/api/v1/profile/mfa/') ? 'mfa' : path.split('/').at(-1);
        const cookie = request.headers.cookie;
        const bearer = request.headers.authorization;
        let loginUser: string | undefined;
        if (operation === 'login') {
          let body = '';
          for await (const chunk of request) body += String(chunk);
          loginUser = JSON.parse(body).username;
        }
        if (operation === 'activity' && scenario === 'mfa') {
          response.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({
            statusCode: 401, error: 'Unauthorized', code: 'AUTH_SESSION_REVOKED', message: 'Fixture session rotated',
            details: { reason: 'MFA_CHANGED', at: new Date().toISOString() },
          }));
          return;
        }
        const account = loginUser === 'beta' || cookie?.includes('refreshToken=beta') ? 'beta' : 'alpha';
        if (!loginUser && !cookie && !bearer) {
          response.writeHead(401, { 'content-type': 'application/json' }).end('{"message":"No session"}');
          return;
        }
        if (operation === 'password' && ++passwordCalls === 1) {
          response.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({
            statusCode: 401, error: 'Unauthorized', code: 'AUTH_TOKEN_EXPIRED', message: 'Fixture access token expired',
          }));
          return;
        }
        if (loginUser === 'alpha') alphaLogins++;
        if (operation === 'login' && loginUser === 'beta') received.push('beta-login');
        if (operation === delayed && account === 'alpha' && (operation !== 'login' || alphaLogins === 2)) {
          received.push('alpha-pending');
          started.resolve();
          await release.promise;
          received.push('alpha-responds');
          responded.resolve();
        }
        const cookieUser = /(?:^|;\s*)refreshToken=(alpha|beta)(?:;|$)/.exec(cookie ?? '')?.[1];
        const bearerUser = /^Bearer access-(alpha|beta)$/.exec(bearer ?? '')?.[1];
        if (operation === 'logout' && bearerUser && cookieUser && bearerUser !== cookieUser) {
          response.writeHead(409, { 'content-type': 'application/json' }).end(JSON.stringify({
            statusCode: 409, error: 'Conflict', code: ErrorCodes.AUTH_SESSION_COOKIE_MISMATCH,
            message: 'The browser is using a different session.',
          }));
          return;
        }
        const signsOut = operation === 'logout' || operation === 'revoke';
        const cookieHeader = signsOut ? 'refreshToken=; Max-Age=0' : 'refreshToken=' + account;
        response.setHeader('set-cookie', cookieHeader + '; Path=/api/v1/auth; HttpOnly; SameSite=Strict');
        if (signsOut) response.writeHead(204).end();
        else response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          ...authReply(account),
          message: 'Done',
          ...(operation === 'mfa' ? {
            mfa: { enabled: true, recoveryCodesRemaining: 1, recoveryExpiresAt: null },
            recoveryCodes: ['89ABCDE0-89ABCDE0-89ABCDE0-89ABCDE0'],
          } : {}),
        }));
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing browser lab address');
      const labOrigin = 'http://127.0.0.1:' + address.port;
      try {
        const secondTab = await context.newPage();
        await Promise.all([page.goto(labOrigin + '/cookie-lab'), secondTab.goto(labOrigin + '/cookie-lab')]);
        await Promise.all([page.waitForFunction(() => window.cookieLab), secondTab.waitForFunction(() => window.cookieLab)]);
        expect(await page.evaluate(() => Boolean(navigator.locks))).toBe(true);
        await page.evaluate(() => window.cookieLab.login('alpha'));
        if (expires) await page.clock.install();
        const previousOperation = page.evaluate((operation) => operation === 'login'
          ? window.cookieLab.login('alpha') : window.cookieLab[operation](), delayed);
        await Promise.race([started.promise, previousOperation.then(() => { throw new Error('The earlier response was not held by the lab'); })]);
        const activity = scenario === 'mfa' ? page.evaluate(() => window.cookieLab.activity()) : undefined;
        if (activity) {
          await secondTab.waitForFunction(async () => (await navigator.locks.query()).pending?.some((lock) => lock.name === 'fnb-pos-auth-cookie'));
          expect(await page.evaluate(() => window.cookieLab.username())).toBe('alpha');
        }
        const nextOperation = secondTab.evaluate(() => window.cookieLab.login('beta'));
        const pendingCount = activity ? 2 : 1;
        await secondTab.waitForFunction(async (count) => (await navigator.locks.query()).pending?.filter((lock) => lock.name === 'fnb-pos-auth-cookie').length === count, pendingCount);
        expect(received).toEqual(['alpha-pending']);
        if (expires) {
          await page.clock.fastForward(15_001);
          expect(await previousOperation).toBeNull();
          await nextOperation;
          release.resolve();
          await responded.promise;
          expect(received).toEqual(['alpha-pending', 'beta-login', 'alpha-responds']);
        } else {
          const queuedLogout = page.evaluate(() => window.cookieLab.logout());
          await secondTab.waitForFunction(async (count) => (await navigator.locks.query()).pending?.filter((lock) => lock.name === 'fnb-pos-auth-cookie').length === count, pendingCount + 1);
          release.resolve();
          await Promise.all([previousOperation, nextOperation]);
          if (activity) expect(await activity).toBe('AbortError');
          expect(await queuedLogout, JSON.stringify(received)).toBe(false);
          expect(received).toEqual(['alpha-pending', 'alpha-responds', 'beta-login']);
        }
        // The old tab still has its prior in-memory session. Confirm a stale logout is discarded.
        expect(await page.evaluate(() => window.cookieLab.logout())).toBe(false);
        const authCookie = (await context.cookies(labOrigin + '/api/v1/auth/refresh')).find(({ name }) => name === 'refreshToken');
        expect(authCookie?.httpOnly).toBe(true);
        expect(authCookie?.value === 'beta').toBe(true);
        await secondTab.reload();
        await secondTab.waitForFunction(() => window.cookieLab);
        expect(await secondTab.evaluate(() => window.cookieLab.restore())).toBe('beta');
      } finally {
        release.resolve();
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  }
});
