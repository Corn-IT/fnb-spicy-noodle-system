import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCashDrawerKickBytes,
  createBridgeServer,
  DEFAULT_ALLOWED_ORIGINS,
  isAllowedLanIp,
  isAllowedOrigin,
  isReceiptCommandStream,
  isValidBridgeToken,
  sendRawToOsPrinter,
} from './bridge-core.mjs';
import { loadOrCreateBridgeConfig } from './server.mjs';

const TEST_TOKEN = 'test-bridge-token-0123456789abcdef';

async function startTestBridge(overrides = {}) {
  const sendToOsPrinter = vi.fn(async ({ bytes }) => bytes.byteLength);
  const sendToLanTcp = vi.fn(async ({ bytes }) => bytes.byteLength);
  const listPrinters = vi.fn(async () => ['Sapo SPR02 (XP-80C)', 'Microsoft Print to PDF']);

  const server = createBridgeServer({
    token: TEST_TOKEN,
    allowedOrigins: DEFAULT_ALLOWED_ORIGINS,
    platform: 'win32',
    listPrinters,
    sendToOsPrinter,
    sendToLanTcp,
    ...overrides,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    server,
    baseUrl,
    sendToOsPrinter,
    sendToLanTcp,
    listPrinters,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe('Cash Drawer Local Bridge (bridge-core)', () => {
  const closers = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      await close();
    }
  });

  it('validates Origin allowlist, constant-time tokens, and private RFC1918 LAN IPs', () => {
    expect(isAllowedOrigin('https://pos.anvattran.com')).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173')).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:4173')).toBe(true);
    expect(isAllowedOrigin('https://evil.example')).toBe(false);
    expect(isAllowedOrigin('http://localhost.evil.com')).toBe(false);
    expect(isAllowedOrigin('not-a-url')).toBe(false);

    expect(isValidBridgeToken(TEST_TOKEN, TEST_TOKEN)).toBe(true);
    expect(isValidBridgeToken('wrong-token', TEST_TOKEN)).toBe(false);
    expect(isValidBridgeToken('', TEST_TOKEN)).toBe(false);

    expect(isAllowedLanIp('192.168.1.200')).toBe(true);
    expect(isAllowedLanIp('10.0.0.5')).toBe(true);
    expect(isAllowedLanIp('172.16.1.10')).toBe(true);
    expect(isAllowedLanIp('127.0.0.1')).toBe(true);
    expect(isAllowedLanIp('8.8.8.8')).toBe(false);
    expect(isAllowedLanIp('169.254.169.254')).toBe(false);
  });

  it('builds exact ESC/POS drawer kick bytes for Pin 2, Pin 5, and Both', () => {
    expect(Array.from(buildCashDrawerKickBytes(0))).toEqual([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x32, 0xfa]);
    expect(Array.from(buildCashDrawerKickBytes(1))).toEqual([0x1b, 0x40, 0x1b, 0x70, 0x01, 0x32, 0xfa]);
    expect(Array.from(buildCashDrawerKickBytes(2))).toEqual([
      0x1b, 0x40,
      0x1b, 0x70, 0x00, 0x32, 0xfa,
      0x1b, 0x70, 0x01, 0x32, 0xfa,
    ]);
    expect(() => buildCashDrawerKickBytes(3)).toThrow();
  });

  it('enforces token authentication, Origin allowlist, and Chrome PNA preflight headers', async () => {
    const bridge = await startTestBridge();
    closers.push(bridge.close);

    // Valid token + allowed Origin -> 200
    const healthOk = await fetch(`${bridge.baseUrl}/health`, {
      headers: {
        Origin: 'https://pos.anvattran.com',
        'X-Bridge-Token': TEST_TOKEN,
      },
    });
    expect(healthOk.status).toBe(200);
    expect(healthOk.headers.get('access-control-allow-origin')).toBe('https://pos.anvattran.com');
    expect(healthOk.headers.get('access-control-allow-private-network')).toBe('true');
    const healthBody = await healthOk.json();
    expect(healthBody).toMatchObject({ ok: true, platform: 'win32', host: '127.0.0.1' });

    // Missing or invalid token -> 401
    const unauth = await fetch(`${bridge.baseUrl}/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(unauth.status).toBe(401);

    const wrongToken = await fetch(`${bridge.baseUrl}/health`, {
      headers: { 'X-Bridge-Token': 'wrong-token' },
    });
    expect(wrongToken.status).toBe(401);

    // Disallowed Origin -> 403
    const forbiddenOrigin = await fetch(`${bridge.baseUrl}/health`, {
      headers: {
        Origin: 'https://evil.example',
        'X-Bridge-Token': TEST_TOKEN,
      },
    });
    expect(forbiddenOrigin.status).toBe(403);

    // OPTIONS preflight from allowed Origin -> 204 with exact origin and Private Network header
    const preflight = await fetch(`${bridge.baseUrl}/cash-drawer/kick`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://pos.anvattran.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://pos.anvattran.com');
    expect(preflight.headers.get('access-control-allow-private-network')).toBe('true');
  });

  it('lists OS printers and dispatches cash drawer kicks to OS_PRINTER and LAN_TCP with SSRF guard', async () => {
    const bridge = await startTestBridge();
    closers.push(bridge.close);

    const printersRes = await fetch(`${bridge.baseUrl}/printers`, {
      headers: { 'X-Bridge-Token': TEST_TOKEN },
    });
    expect(printersRes.status).toBe(200);
    expect(await printersRes.json()).toEqual({
      ok: true,
      platform: 'win32',
      printers: ['Sapo SPR02 (XP-80C)', 'Microsoft Print to PDF'],
    });

    const osKickRes = await fetch(`${bridge.baseUrl}/cash-drawer/kick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': TEST_TOKEN,
      },
      body: JSON.stringify({
        targetType: 'OS_PRINTER',
        printerName: 'Sapo SPR02 (XP-80C)',
        pin: 0,
      }),
    });
    expect(osKickRes.status).toBe(200);
    expect(await osKickRes.json()).toEqual({
      ok: true,
      transport: 'OS_PRINTER',
      target: 'Sapo SPR02 (XP-80C)',
      bytesSent: 7,
    });
    expect(bridge.sendToOsPrinter).toHaveBeenCalledWith({
      printerName: 'Sapo SPR02 (XP-80C)',
      bytes: Buffer.from([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x32, 0xfa]),
    });

    const lanKickRes = await fetch(`${bridge.baseUrl}/cash-drawer/kick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': TEST_TOKEN,
      },
      body: JSON.stringify({
        targetType: 'LAN_TCP',
        host: '192.168.1.200',
        port: 9100,
        pin: 2,
      }),
    });
    expect(lanKickRes.status).toBe(200);
    expect(await lanKickRes.json()).toEqual({
      ok: true,
      transport: 'LAN_TCP',
      target: '192.168.1.200:9100',
      bytesSent: 12,
    });

    // Reject SSRF public IP / metadata IP
    for (const badHost of ['8.8.8.8', '169.254.169.254']) {
      const ssrfRes = await fetch(`${bridge.baseUrl}/cash-drawer/kick`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Token': TEST_TOKEN,
        },
        body: JSON.stringify({
          targetType: 'LAN_TCP',
          host: badHost,
          port: 9100,
        }),
      });
      expect(ssrfRes.status).toBe(400);
    }

    // Reject empty OS printer name
    const emptyPrinterRes = await fetch(`${bridge.baseUrl}/cash-drawer/kick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': TEST_TOKEN,
      },
      body: JSON.stringify({
        targetType: 'OS_PRINTER',
        printerName: '   ',
      }),
    });
    expect(emptyPrinterRes.status).toBe(400);
  });

  it('accepts valid receipt ESC/POS raster streams on /print/escpos and strictly rejects ESC p drawer kicks', async () => {
    const bridge = await startTestBridge();
    closers.push(bridge.close);

    // Valid stream matching encodeThermalContainerToEscPos:
    // ESC @ + GS L 0 0 + ESC a 0 + GS v 0 (width=2, height=1) + GS V 66 0
    const validStream = Buffer.from([
      0x1b, 0x40,
      0x1d, 0x4c, 0x00, 0x00,
      0x1b, 0x61, 0x00,
      0x1d, 0x76, 0x30, 0x00, 0x02, 0x00, 0x01, 0x00, 0xff, 0x00,
      0x1d, 0x56, 0x42, 0x00,
    ]);
    expect(isReceiptCommandStream(validStream)).toBe(true);

    const printOk = await fetch(`${bridge.baseUrl}/print/escpos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': TEST_TOKEN,
      },
      body: JSON.stringify({
        targetType: 'OS_PRINTER',
        printerName: 'Sapo SPR02 (XP-80C)',
        payloadBase64: validStream.toString('base64'),
      }),
    });
    expect(printOk.status).toBe(200);
    expect(await printOk.json()).toEqual({
      ok: true,
      transport: 'OS_PRINTER',
      target: 'Sapo SPR02 (XP-80C)',
      bytesSent: validStream.byteLength,
    });
    expect(bridge.sendToOsPrinter).toHaveBeenCalledTimes(1);

    // Spoofed ESC p embedded inside print payload -> 400 and NEVER reaches printer
    bridge.sendToOsPrinter.mockClear();
    const spoofedDrawer = Buffer.concat([
      validStream.subarray(0, 2),
      Buffer.from([0x1b, 0x70, 0x00, 0x32, 0xfa]),
      validStream.subarray(2),
    ]);
    const spoofRes = await fetch(`${bridge.baseUrl}/print/escpos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': TEST_TOKEN,
      },
      body: JSON.stringify({
        targetType: 'OS_PRINTER',
        printerName: 'Sapo SPR02 (XP-80C)',
        payloadBase64: spoofedDrawer.toString('base64'),
      }),
    });
    expect(spoofRes.status).toBe(400);
    expect(bridge.sendToOsPrinter).not.toHaveBeenCalled();

    // Unknown route -> 404
    const notFound = await fetch(`${bridge.baseUrl}/unknown`, {
      headers: { 'X-Bridge-Token': TEST_TOKEN },
    });
    expect(notFound.status).toBe(404);
  });

  it('dispatches LAN TCP raw bytes cleanly to a local socket listener', async () => {
    const received = [];
    const tcpServer = netServerFixture(received);
    await new Promise((resolve) => tcpServer.listen(0, '127.0.0.1', resolve));
    const tcpPort = tcpServer.address().port;
    closers.push(() => new Promise((resolve) => tcpServer.close(resolve)));

    // Use real sendToLanTcp via default createBridgeServer
    const bridge = createBridgeServer({ token: TEST_TOKEN });
    await new Promise((resolve) => bridge.listen(0, '127.0.0.1', resolve));
    const port = bridge.address().port;
    closers.push(() => new Promise((resolve) => bridge.close(resolve)));

    const res = await fetch(`http://127.0.0.1:${port}/cash-drawer/kick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': TEST_TOKEN,
      },
      body: JSON.stringify({
        targetType: 'LAN_TCP',
        host: '127.0.0.1',
        port: tcpPort,
        pin: 0,
      }),
    });
    expect(res.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(Buffer.concat(received)).toEqual(Buffer.from([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x32, 0xfa]));
  });

  it('loads bridge-config.json cleanly even when written with a leading UTF-8 BOM', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnb-bridge-bom-'));
    const cfgPath = path.join(tmpDir, 'bridge-config.json');
    try {
      const bomJson = `\uFEFF${JSON.stringify({
        host: '127.0.0.1',
        port: 40214,
        token: TEST_TOKEN,
        allowedOrigins: DEFAULT_ALLOWED_ORIGINS,
      })}`;
      fs.writeFileSync(cfgPath, bomJson, 'utf8');

      const loaded = loadOrCreateBridgeConfig(cfgPath);
      expect(loaded.created).toBe(false);
      expect(loaded.config).toEqual({
        host: '127.0.0.1',
        port: 40214,
        token: TEST_TOKEN,
        allowedOrigins: DEFAULT_ALLOWED_ORIGINS,
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('handles LAN_TCP /print/escpos, malformed JSON, control chars (400), oversized bodies (413), and adapter errors (502)', async () => {
    const received = [];
    const tcpServer = netServerFixture(received);
    await new Promise((resolve) => tcpServer.listen(0, '127.0.0.1', resolve));
    const tcpPort = tcpServer.address().port;
    closers.push(() => new Promise((resolve) => tcpServer.close(resolve)));

    const bridge = createBridgeServer({
      token: TEST_TOKEN,
      sendToOsPrinter: vi.fn().mockRejectedValue(new Error('Spooler offline')),
    });
    await new Promise((resolve) => bridge.listen(0, '127.0.0.1', resolve));
    const port = bridge.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    closers.push(() => new Promise((resolve) => bridge.close(resolve)));

    // 1. Valid /print/escpos over real LAN_TCP listener
    const validStream = Buffer.from([
      0x1b, 0x40,
      0x1d, 0x4c, 0x00, 0x00,
      0x1b, 0x61, 0x00,
      0x4f, 0x4b, 0x0a,
      0x1d, 0x56, 0x42, 0x00,
    ]);
    const lanPrintRes = await fetch(`${baseUrl}/print/escpos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TEST_TOKEN },
      body: JSON.stringify({
        targetType: 'LAN_TCP',
        host: '127.0.0.1',
        port: tcpPort,
        payloadBase64: validStream.toString('base64'),
      }),
    });
    expect(lanPrintRes.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(Buffer.concat(received)).toEqual(validStream);

    // 2. Malformed JSON, non-object JSON array, and control characters in printerName -> 400
    const badJsonRes = await fetch(`${baseUrl}/cash-drawer/kick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TEST_TOKEN },
      body: '{invalid-json',
    });
    expect(badJsonRes.status).toBe(400);

    const arrayJsonRes = await fetch(`${baseUrl}/cash-drawer/kick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TEST_TOKEN },
      body: '[]',
    });
    expect(arrayJsonRes.status).toBe(400);

    const ctrlCharRes = await fetch(`${baseUrl}/cash-drawer/kick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TEST_TOKEN },
      body: JSON.stringify({ targetType: 'OS_PRINTER', printerName: 'XP-80C\u0007' }),
    });
    expect(ctrlCharRes.status).toBe(400);

    // 3. Oversized body (> 2.5 MB) -> 413
    const hugeBody = JSON.stringify({
      targetType: 'OS_PRINTER',
      printerName: 'XP-80C',
      payloadBase64: 'A'.repeat(2_600_000),
    });
    const oversizedRes = await fetch(`${baseUrl}/print/escpos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TEST_TOKEN },
      body: hugeBody,
    });
    expect(oversizedRes.status).toBe(413);

    // 4. OS printer adapter failure -> 502
    const spoolerErrRes = await fetch(`${baseUrl}/cash-drawer/kick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TEST_TOKEN },
      body: JSON.stringify({ targetType: 'OS_PRINTER', printerName: 'Sapo SPR02 (XP-80C)' }),
    });
    expect(spoolerErrRes.status).toBe(502);
    expect(await spoolerErrRes.json()).toMatchObject({ ok: false });
  });

  it('sendRawToOsPrinter passes large Win32 payloads via temp -PayloadFile and cleans up on both success and failure', async () => {
    const largeReceipt = Buffer.alloc(65_000, 0xab);
    let capturedArgs = null;
    let fileBytesDuringExec = null;
    let tempFilePath = null;

    const sentBytes = await sendRawToOsPrinter({
      platform: 'win32',
      printerName: 'Sapo SPR02 (XP-80C)',
      bytes: largeReceipt,
      win32ScriptPath: 'C:\\bridge\\send-raw-win32.ps1',
      execWin32: async (_cmd, args) => {
        capturedArgs = args;
        const flagIdx = args.indexOf('-PayloadFile');
        expect(flagIdx).toBeGreaterThan(-1);
        tempFilePath = args[flagIdx + 1];
        fileBytesDuringExec = fs.readFileSync(tempFilePath);
        return String(largeReceipt.byteLength);
      },
    });

    expect(sentBytes).toBe(65_000);
    expect(capturedArgs).not.toContain('-PayloadBase64');
    expect(fileBytesDuringExec).toEqual(largeReceipt);
    expect(fs.existsSync(tempFilePath)).toBe(false);

    // Temp file is also removed when powershell execution fails
    let failedTempPath = null;
    await expect(
      sendRawToOsPrinter({
        platform: 'win32',
        printerName: 'Sapo SPR02 (XP-80C)',
        bytes: largeReceipt,
        execWin32: async (_cmd, args) => {
          failedTempPath = args[args.indexOf('-PayloadFile') + 1];
          throw new Error('WinSpool StartDocPrinter failed');
        },
      }),
    ).rejects.toThrow(/WinSpool StartDocPrinter failed/);
    expect(failedTempPath).toBeTruthy();
    expect(fs.existsSync(failedTempPath)).toBe(false);
  });
});

function netServerFixture(received) {
  const srv = net.createServer((socket) => {
    socket.on('data', (chunk) => received.push(chunk));
  });
  return srv;
}
