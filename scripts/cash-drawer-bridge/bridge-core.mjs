import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BRIDGE_VERSION = '1.0.0';
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 40214;
export const MAX_BASE64_LENGTH = 2_000_000;
export const MAX_BODY_BYTES = 2_500_000;
export const DEFAULT_ALLOWED_ORIGINS = [
  'https://pos.anvattran.com',
  'http://localhost:*',
  'http://127.0.0.1:*',
];

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_WIN32_RAW_SCRIPT_PATH = path.join(__dirname, 'send-raw-win32.ps1');

export class BridgeRequestError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function isAllowedOrigin(origin, allowedOrigins = DEFAULT_ALLOWED_ORIGINS) {
  if (typeof origin !== 'string' || !origin.trim()) return false;
  const trimmed = origin.trim();
  let parsedOrigin;
  try {
    parsedOrigin = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsedOrigin.origin !== trimmed) return false;

  for (const pattern of allowedOrigins) {
    if (typeof pattern !== 'string') continue;
    const candidate = pattern.trim();
    if (!candidate) continue;
    if (candidate === trimmed) return true;

    if (candidate.endsWith(':*')) {
      const prefix = candidate.slice(0, -2);
      try {
        const parsedPrefix = new URL(prefix);
        if (
          parsedPrefix.protocol === parsedOrigin.protocol &&
          parsedPrefix.hostname === parsedOrigin.hostname &&
          (parsedPrefix.hostname === 'localhost' || parsedPrefix.hostname === '127.0.0.1')
        ) {
          return true;
        }
      } catch {
        // Ignore invalid allowlist pattern
      }
    }
  }
  return false;
}

export function isValidBridgeToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const trimmedProvided = provided.trim();
  const trimmedExpected = expected.trim();
  if (!trimmedProvided || !trimmedExpected) return false;

  const providedBuf = Buffer.from(trimmedProvided, 'utf8');
  const expectedBuf = Buffer.from(trimmedExpected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Validates that a LAN printer host is a private RFC1918 IPv4 address or 127.0.0.1.
 */
export function isAllowedLanIp(rawHost) {
  if (typeof rawHost !== 'string') return false;
  const host = rawHost.trim();
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4Match) return false;
  const octets = [
    Number(ipv4Match[1]),
    Number(ipv4Match[2]),
    Number(ipv4Match[3]),
    Number(ipv4Match[4]),
  ];
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return false;

  const [a, b, c, d] = octets;
  if (a === 127 && b === 0 && c === 0 && d === 1) return true;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function buildCashDrawerKickBytes(pin = 0) {
  if (pin === 0) {
    return Buffer.from([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x32, 0xfa]);
  }
  if (pin === 1) {
    return Buffer.from([0x1b, 0x40, 0x1b, 0x70, 0x01, 0x32, 0xfa]);
  }
  if (pin === 2) {
    return Buffer.from([
      0x1b, 0x40,
      0x1b, 0x70, 0x00, 0x32, 0xfa,
      0x1b, 0x70, 0x01, 0x32, 0xfa,
    ]);
  }
  throw new BridgeRequestError(400, 'Chân xung két tiền (pin) phải là 0, 1 hoặc 2.');
}

export function decodeEscPosPayload(value) {
  if (typeof value !== 'string') return null;
  if (value.length > MAX_BASE64_LENGTH) return null;
  const base64 = value.replace(/\s+/g, '');
  if (!base64 || base64.length % 4 !== 0 || !BASE64_PATTERN.test(base64)) return null;
  const bytes = Buffer.from(base64, 'base64');
  return bytes.length > 0 ? bytes : null;
}

/**
 * Validates ESC/POS receipt raster/control stream and strictly rejects ESC p (cash drawer kick)
 * or arbitrary unapproved escape commands on the print endpoint.
 */
export function isReceiptCommandStream(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) return false;
  let offset = 0;
  while (offset < bytes.length) {
    const first = bytes[offset];
    const second = bytes[offset + 1];
    const third = bytes[offset + 2];
    if (first === 0x0a || first === 0x0d || (first >= 0x20 && first <= 0x7e)) {
      offset += 1;
    } else if (first === 0x1b && second === 0x40) {
      offset += 2;
    } else if (
      first === 0x1b &&
      ((second === 0x61 && third === 0) || (second === 0x64 && third >= 0 && third <= 5))
    ) {
      offset += 3;
    } else if (
      first === 0x1d &&
      bytes[offset + 3] === 0 &&
      ((second === 0x4c && third === 0) || (second === 0x56 && third === 0x42))
    ) {
      offset += 4;
    } else if (first === 0x1d && second === 0x76 && third === 0x30 && bytes[offset + 3] === 0) {
      if (offset + 8 > bytes.length) return false;
      const width = bytes.readUInt16LE(offset + 4);
      const height = bytes.readUInt16LE(offset + 6);
      if (width < 1 || width > 72 || height < 1 || height > 128) return false;
      offset += 8 + width * height;
    } else {
      return false;
    }
  }
  return offset === bytes.length;
}

function validateOsPrinterName(rawName) {
  if (typeof rawName !== 'string') {
    throw new BridgeRequestError(400, 'Tên máy in hệ điều hành không hợp lệ.');
  }
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.length > 120) {
    throw new BridgeRequestError(400, 'Tên máy in hệ điều hành không được để trống (tối đa 120 ký tự).');
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      throw new BridgeRequestError(400, 'Tên máy in chứa ký tự điều khiển không hợp lệ.');
    }
  }
  return trimmed;
}

function execFileAsync(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true, timeout: 25000, ...options }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || err.message || 'Command failed').toString().trim();
        reject(new Error(detail));
        return;
      }
      resolve(stdout.toString());
    });
  });
}

export async function listOsPrinters({ platform = process.platform } = {}) {
  if (platform === 'win32') {
    const out = await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-Printer | Select-Object -ExpandProperty Name',
    ]);
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  try {
    const out = await execFileAsync('lpstat', ['-p']);
    return out
      .split(/\r?\n/)
      .map((line) => {
        const match = /^printer\s+(\S+)\s+/i.exec(line.trim());
        return match ? match[1] : '';
      })
      .filter(Boolean);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/no destinations added/i.test(message)) {
      return [];
    }
    throw err;
  }
}

export async function sendRawToOsPrinter({
  platform = process.platform,
  printerName,
  bytes,
  win32ScriptPath = DEFAULT_WIN32_RAW_SCRIPT_PATH,
  execWin32 = execFileAsync,
}) {
  const safePrinterName = validateOsPrinterName(printerName);
  const payloadBuf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);

  if (platform === 'win32') {
    const tempFile = path.join(os.tmpdir(), `fnb-pos-raw-${crypto.randomUUID()}.bin`);
    fs.writeFileSync(tempFile, payloadBuf, { mode: 0o600 });
    try {
      await execWin32('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        win32ScriptPath,
        '-PrinterName',
        safePrinterName,
        '-PayloadFile',
        tempFile,
      ]);
      return payloadBuf.byteLength;
    } finally {
      fs.rmSync(tempFile, { force: true });
    }
  }

  await new Promise((resolve, reject) => {
    const child = spawn('lp', ['-d', safePrinterName, '-o', 'raw'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(stderr.trim() || `lp exited with code ${code}`));
      }
    });
    child.stdin.end(payloadBuf);
  });

  return payloadBuf.byteLength;
}

export async function sendRawToLanTcp({ host, port = 9100, bytes, timeoutMs = 4000 }) {
  if (!isAllowedLanIp(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new BridgeRequestError(
      400,
      'Địa chỉ máy in LAN phải thuộc mạng nội bộ (192.168.x.x, 10.x.x.x, 172.16-31.x.x hoặc 127.0.0.1) với cổng 1–65535.',
    );
  }
  const safeTimeout = Number.isInteger(timeoutMs) ? Math.max(500, Math.min(15000, timeoutMs)) : 4000;
  const payloadBuf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);

  await new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      if (err) {
        socket.destroy();
        reject(err);
      } else {
        resolve();
      }
    };

    socket.setTimeout(safeTimeout);
    socket.once('timeout', () => finish(new Error(`Quá thời gian phản hồi (${safeTimeout}ms)`)));
    socket.once('error', (err) => finish(err));
    socket.once('close', (hadError) => {
      if (!hadError) finish();
    });
    socket.connect(port, host.trim(), () => {
      socket.write(payloadBuf, (writeErr) => {
        if (writeErr) {
          finish(writeErr);
          return;
        }
        socket.end();
      });
    });
  });

  return payloadBuf.byteLength;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (tooLarge) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        reject(new BridgeRequestError(413, 'Payload vượt quá kích thước cho phép.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new BridgeRequestError(400, 'JSON body phải là một object hợp lệ.'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new BridgeRequestError(400, 'Body không đúng định dạng JSON.'));
      }
    });
    req.on('error', (err) => {
      if (!tooLarge) reject(new BridgeRequestError(400, err.message));
    });
  });
}

function parseDispatchTarget(body) {
  const targetType = body.targetType;
  if (targetType === 'OS_PRINTER') {
    const printerName = validateOsPrinterName(body.printerName);
    return { targetType: 'OS_PRINTER', printerName, targetLabel: printerName };
  }
  if (targetType === 'LAN_TCP') {
    const host = typeof body.host === 'string' ? body.host.trim() : '';
    const port = body.port === undefined ? 9100 : Number(body.port);
    const timeoutMs = body.timeoutMs === undefined ? 4000 : Number(body.timeoutMs);
    if (!isAllowedLanIp(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new BridgeRequestError(
        400,
        'Đích LAN_TCP cần địa chỉ IPv4 nội bộ hợp lệ và cổng 1–65535.',
      );
    }
    return {
      targetType: 'LAN_TCP',
      host,
      port,
      timeoutMs: Number.isInteger(timeoutMs) ? Math.max(500, Math.min(15000, timeoutMs)) : 4000,
      targetLabel: `${host}:${port}`,
    };
  }
  throw new BridgeRequestError(400, 'targetType phải là OS_PRINTER hoặc LAN_TCP.');
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

export function createBridgeServer({
  token,
  allowedOrigins = DEFAULT_ALLOWED_ORIGINS,
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  platform = process.platform,
  version = BRIDGE_VERSION,
  listPrinters = () => listOsPrinters({ platform }),
  sendToOsPrinter = ({ printerName, bytes }) => sendRawToOsPrinter({ platform, printerName, bytes }),
  sendToLanTcp = (args) => sendRawToLanTcp(args),
} = {}) {
  if (!token || typeof token !== 'string' || !token.trim()) {
    throw new Error('Local Bridge requires a non-empty bridge token.');
  }

  return http.createServer(async (req, res) => {
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const corsHeaders = {};

    if (originHeader) {
      if (!isAllowedOrigin(originHeader, allowedOrigins)) {
        sendJson(res, 403, { ok: false, error: 'Origin không nằm trong danh sách cho phép.' });
        return;
      }
      corsHeaders['Access-Control-Allow-Origin'] = originHeader;
      corsHeaders.Vary = 'Origin';
      corsHeaders['Access-Control-Allow-Private-Network'] = 'true';
      corsHeaders['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
      corsHeaders['Access-Control-Allow-Headers'] = 'Content-Type, X-Bridge-Token';
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const providedToken =
      typeof req.headers['x-bridge-token'] === 'string' ? req.headers['x-bridge-token'] : '';
    if (!isValidBridgeToken(providedToken, token)) {
      sendJson(res, 401, { ok: false, error: 'X-Bridge-Token không hợp lệ hoặc bị thiếu.' }, corsHeaders);
      return;
    }

    const requestUrl = new URL(req.url || '/', `http://${host}:${port}`);
    const pathname = requestUrl.pathname;

    try {
      if (req.method === 'GET' && pathname === '/health') {
        sendJson(res, 200, { ok: true, version, platform, host, port }, corsHeaders);
        return;
      }

      if (req.method === 'GET' && pathname === '/printers') {
        const printers = await listPrinters();
        sendJson(res, 200, { ok: true, platform, printers }, corsHeaders);
        return;
      }

      if (req.method === 'POST' && pathname === '/cash-drawer/kick') {
        const body = await readJsonBody(req);
        const target = parseDispatchTarget(body);
        const pin = body.pin === undefined ? 0 : body.pin;
        const kickBytes = buildCashDrawerKickBytes(pin);

        let bytesSent;
        try {
          bytesSent =
            target.targetType === 'OS_PRINTER'
              ? await sendToOsPrinter({ printerName: target.printerName, bytes: kickBytes })
              : await sendToLanTcp({
                  host: target.host,
                  port: target.port,
                  bytes: kickBytes,
                  timeoutMs: target.timeoutMs,
                });
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          throw new BridgeRequestError(502, `Không thể gửi lệnh mở két tới ${target.targetLabel}: ${detail}`);
        }

        sendJson(
          res,
          200,
          { ok: true, transport: target.targetType, target: target.targetLabel, bytesSent },
          corsHeaders,
        );
        return;
      }

      if (req.method === 'POST' && pathname === '/print/escpos') {
        const body = await readJsonBody(req);
        const target = parseDispatchTarget(body);
        const bytes = decodeEscPosPayload(body.payloadBase64);
        if (!bytes) {
          throw new BridgeRequestError(400, 'Dữ liệu payloadBase64 không hợp lệ hoặc vượt quá 2MB.');
        }
        if (!isReceiptCommandStream(bytes)) {
          throw new BridgeRequestError(
            400,
            'Luồng ESC/POS chứa lệnh không hợp lệ hoặc chứa lệnh mở két ESC p bị chặn trên endpoint in.',
          );
        }

        let bytesSent;
        try {
          bytesSent =
            target.targetType === 'OS_PRINTER'
              ? await sendToOsPrinter({ printerName: target.printerName, bytes })
              : await sendToLanTcp({
                  host: target.host,
                  port: target.port,
                  bytes,
                  timeoutMs: target.timeoutMs,
                });
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          throw new BridgeRequestError(502, `Không thể gửi lệnh in tới ${target.targetLabel}: ${detail}`);
        }

        sendJson(
          res,
          200,
          { ok: true, transport: target.targetType, target: target.targetLabel, bytesSent },
          corsHeaders,
        );
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Endpoint không tồn tại.' }, corsHeaders);
    } catch (err) {
      if (err instanceof BridgeRequestError) {
        sendJson(res, err.statusCode, { ok: false, error: err.message }, corsHeaders);
        return;
      }
      const message = err instanceof Error ? err.message : 'Lỗi nội bộ Local Bridge';
      sendJson(res, 500, { ok: false, error: message }, corsHeaders);
    }
  });
}
