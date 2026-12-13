import net from 'node:net';
import type http from 'node:http';
import { UserPermissionsSchema } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { createBridgeServer } from '../../../scripts/cash-drawer-bridge/bridge-core.mjs';
import { setupMockApi } from './fixtures/api-mock';

const BRIDGE_TOKEN = 'e2e-bridge-token-0123456789abcdef';
const DRAWER_KICK_BYTES = [0x1b, 0x40, 0x1b, 0x70, 0x00, 0x32, 0xfa];

function indexOfSubsequence(haystack: Buffer, needle: readonly number[]): number {
  if (needle.length === 0 || haystack.length < needle.length) return -1;
  for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    let matched = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

async function mockAuthUser(page: Page, user: Record<string, unknown>, token: string) {
  await page.addInitScript((u) => {
    window.localStorage.setItem('fnb-auth', JSON.stringify({ state: { user: u }, version: 0 }));
  }, user);
  await page.route('**/api/v1/auth/refresh', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ accessToken: token, user }),
    });
  });
  await page.route('**/api/v1/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ accessToken: token, user }),
    });
  });
}

test.describe('E2E Simulation: Web POS ↔ Live Local Bridge ↔ Mock TCP :9100 Thermal Printer', () => {
  let tcpServer: net.Server;
  let tcpPort = 0;
  let bridgeServer: http.Server;
  let bridgePort = 0;
  let receivedChunks: Buffer[] = [];

  test.beforeAll(async () => {
    tcpServer = net.createServer((socket) => {
      socket.on('data', (chunk) => {
        receivedChunks.push(Buffer.from(chunk));
      });
    });
    await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', resolve));
    tcpPort = (tcpServer.address() as net.AddressInfo).port;

    bridgeServer = createBridgeServer({
      token: BRIDGE_TOKEN,
      allowedOrigins: ['http://127.0.0.1:*', 'http://localhost:*'],
      platform: 'win32',
      listPrinters: async () => ['Sapo SPR02 (XP-80C)', 'Microsoft Print to PDF'],
    });
    await new Promise<void>((resolve) => bridgeServer.listen(0, '127.0.0.1', resolve));
    bridgePort = (bridgeServer.address() as net.AddressInfo).port;
  });

  test.afterAll(async () => {
    if (bridgeServer) {
      await new Promise<void>((resolve) => bridgeServer.close(() => resolve()));
    }
    if (tcpServer) {
      await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
    }
  });

  test.beforeEach(() => {
    receivedChunks = [];
  });

  test('configures Local Bridge on /pos/printer, triggers 0-paper drawer kick & 1-touch silent ESC/POS print to mock TCP :9100, exports JSON without token, and enforces /pos Mở két RBAC', async ({
    page,
    browser,
    baseURL,
  }) => {
    await setupMockApi(page);

    const drawerRequests: Array<{ driver?: string }> = [];
    await page.route('**/api/v1/pos/print/cash-drawer', async (route) => {
      const body = route.request().postDataJSON() as { driver?: string };
      drawerRequests.push(body);
      expect(body.driver).toBe('LOCAL_BRIDGE');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ driver: 'LOCAL_BRIDGE' }),
      });
    });

    const trustedCashier = {
      id: 41,
      employeeId: 41,
      username: 'thungan-bridge',
      fullName: 'Thu ngân Cầu nối PC',
      avatarUrl: null,
      isSuperAdmin: false,
      permissions: UserPermissionsSchema.parse({
        pos: {
          view: true,
          create: true,
          update: true,
          checkout: true,
          configureDevicePrinter: true,
          openCashDrawer: true,
        },
        settings: { view: false, update: false },
      }),
    };
    await mockAuthUser(page, trustedCashier, 'trusted-bridge-tok');

    await page.addInitScript(() => {
      (window as unknown as { __windowPrintCalls?: number }).__windowPrintCalls = 0;
      window.print = () => {
        (window as unknown as { __windowPrintCalls?: number }).__windowPrintCalls =
          ((window as unknown as { __windowPrintCalls?: number }).__windowPrintCalls ?? 0) + 1;
      };
    });

    // 1. Open /pos/printer, enable Local Bridge, verify setup guide & live /health + /printers
    await page.goto('/pos/printer', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('desktop-printer-page')).toBeVisible();
    await expect(page.getByTestId('printer-driver-option-BROWSER')).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('local-bridge-enabled-checkbox').click();
    await expect(page.getByTestId('local-bridge-setup-guide')).toContainText(/install-windows-startup\.ps1/i);
    await expect(page.getByTestId('local-bridge-setup-guide')).toContainText(/Private Network Access/i);

    const bridgeUrl = `http://127.0.0.1:${bridgePort}`;
    await page.getByTestId('input-local-bridge-url').fill(bridgeUrl);
    await page.getByTestId('input-local-bridge-token').fill(BRIDGE_TOKEN);

    await page.getByTestId('btn-check-local-bridge-health').click();
    await expect(page.getByTestId('local-bridge-check-note')).toContainText(/Local Bridge v1\.0\.0/i);

    await page.getByTestId('btn-fetch-local-bridge-printers').click();
    await expect(page.getByTestId('local-bridge-printer-chip-Sapo SPR02 (XP-80C)')).toBeVisible();

    // 2. Switch Local Bridge target to LAN_TCP pointing to our real mock TCP :9100 printer
    await page.getByTestId('local-bridge-target-LAN_TCP').click();
    await page.getByTestId('input-local-bridge-lan-host').fill('127.0.0.1');
    await page.getByTestId('input-local-bridge-lan-port').fill(String(tcpPort));
    await page.getByTestId('local-bridge-silent-print-checkbox').click();

    // 3. Click [Test bung két tiền (RJ11)] -> verifies backend { driver: 'LOCAL_BRIDGE' } AND exact 7 bytes on TCP socket
    await page.getByTestId('btn-test-cash-drawer-kick').click();
    await expect(page.getByTestId('printer-hardware-status-message')).toContainText(/Cầu nối PC/i);
    await expect.poll(() => Buffer.concat(receivedChunks).length).toBeGreaterThanOrEqual(7);
    expect(Array.from(Buffer.concat(receivedChunks))).toEqual(DRAWER_KICK_BYTES);
    expect(drawerRequests).toHaveLength(1);

    // 4. Click [In phiếu kiểm tra kết nối (80mm)] -> silent print without window.print() and WITHOUT ESC p bytes
    receivedChunks = [];
    await page.getByTestId('btn-test-thermal-print').click();
    await expect.poll(() => Buffer.concat(receivedChunks).length).toBeGreaterThan(20);

    const printCalls = await page.evaluate(
      () => (window as unknown as { __windowPrintCalls?: number }).__windowPrintCalls ?? 0,
    );
    expect(printCalls).toBe(0);

    const printedBytes = Buffer.concat(receivedChunks);
    expect(printedBytes[0]).toBe(0x1b);
    expect(printedBytes[1]).toBe(0x40); // ESC @
    expect(indexOfSubsequence(printedBytes, [0x1d, 0x76, 0x30, 0x00])).toBeGreaterThan(-1); // GS v 0 raster
    expect(indexOfSubsequence(printedBytes, [0x1d, 0x56, 0x42, 0x00])).toBeGreaterThan(-1); // GS V 66 0 auto-cut
    expect(indexOfSubsequence(printedBytes, [0x1b, 0x70])).toBe(-1); // ZERO ESC p in print stream

    // 5. Export JSON must NOT contain localBridgeToken
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-printer-config').click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const fileBuffers: Buffer[] = [];
    for await (const chunk of stream) {
      fileBuffers.push(Buffer.from(chunk));
    }
    const exportedText = Buffer.concat(fileBuffers).toString('utf8');
    expect(exportedText).not.toContain(BRIDGE_TOKEN);
    const exportedJson = JSON.parse(exportedText) as { config: Record<string, unknown> };
    expect(exportedJson.config.localBridgeEnabled).toBe(true);
    expect(exportedJson.config.localBridgeSilentPrint).toBe(true);
    expect('localBridgeToken' in exportedJson).toBe(false);
    expect('localBridgeToken' in exportedJson.config).toBe(false);

    // 6. Navigate to /pos -> click 1-touch header [Mở két] button -> kicks real TCP listener via Local Bridge
    receivedChunks = [];
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('pos-unified-screen')).toBeVisible();
    await expect(page.getByTestId('pos-desktop-device-printer-btn')).toBeVisible();
    const desktopDrawerBtn = page.getByTestId('pos-desktop-open-cash-drawer-btn');
    await expect(desktopDrawerBtn).toBeVisible();
    await desktopDrawerBtn.click();

    await expect.poll(() => Buffer.concat(receivedChunks).length).toBeGreaterThanOrEqual(7);
    expect(Array.from(Buffer.concat(receivedChunks))).toEqual(DRAWER_KICK_BYTES);
    expect(drawerRequests).toHaveLength(2);

    // 7. Separate context WITHOUT pos.openCashDrawer -> [Mở két] hidden on /pos header
    const restrictedCtx = await browser.newContext({ baseURL });
    try {
      const restrictedPage = await restrictedCtx.newPage();
      await setupMockApi(restrictedPage);
      const restrictedCashier = {
        ...trustedCashier,
        id: 42,
        username: 'thungan-nodrawer',
        permissions: UserPermissionsSchema.parse({
          pos: {
            view: true,
            create: true,
            update: true,
            checkout: true,
            configureDevicePrinter: true,
            openCashDrawer: false,
          },
          settings: { view: false, update: false },
        }),
      };
      await mockAuthUser(restrictedPage, restrictedCashier, 'restricted-tok');
      await restrictedPage.goto('/pos', { waitUntil: 'domcontentloaded' });
      await expect(restrictedPage.getByTestId('pos-unified-screen')).toBeVisible();
      await expect(restrictedPage.getByTestId('pos-desktop-device-printer-btn')).toBeVisible();
      await expect(restrictedPage.getByTestId('pos-desktop-open-cash-drawer-btn')).toHaveCount(0);
    } finally {
      await restrictedCtx.close();
    }
  });
});
