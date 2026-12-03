import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { isAbsolute } from 'node:path';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';

const SCAN_TIMEOUT_MS = 4000;
const CLEAN_CACHE_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 128;
const MAX_CONCURRENT_SCANS = 4;
const cleanScans = new Map<string, number>();
const activeScans = new Map<string, Promise<void>>();

function scannerUnavailable() {
  return new ServiceUnavailableException({
    code: ErrorCodes.STORE_ASSET_SCAN_UNAVAILABLE,
    message: 'Chưa kiểm tra được độ an toàn của ảnh. Vui lòng thử lại sau.',
  });
}

function scan(socketPath: string, image: Buffer): Promise<void> {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(image.byteLength);

  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: socketPath });
    const timeout = setTimeout(() => {
      socket.destroy();
      reject(scannerUnavailable());
    }, SCAN_TIMEOUT_MS);
    let reply = '';
    socket.once('connect', () => {
      socket.write(Buffer.concat([Buffer.from('zINSTREAM\0'), size, image, Buffer.alloc(4)]));
    });
    socket.on('data', (data: Buffer) => {
      if (reply.length + data.byteLength > 1024) {
        socket.destroy();
        reject(scannerUnavailable());
        return;
      }
      reply += data.toString('latin1');
      if (!reply.includes('\0')) return;
      socket.destroy();
      if (reply === 'stream: OK\0') {
        resolve();
      } else if (/^stream: [^\r\n\0]+ FOUND\0$/.test(reply)) {
        reject(new BadRequestException({
          code: ErrorCodes.STORE_ASSET_SCAN_REJECTED,
          message: 'Ảnh bị từ chối vì không đáp ứng kiểm tra an toàn.',
        }));
      } else {
        reject(scannerUnavailable());
      }
    });
    socket.once('error', () => reject(scannerUnavailable()));
    socket.once('close', () => {
      clearTimeout(timeout);
      reject(scannerUnavailable());
    });
  });
}

export async function verifyImageIsClean(image: Buffer): Promise<void> {
  const socketPath = process.env.FNB_IMAGE_SCAN_SOCKET ?? (
    process.env.NODE_ENV === 'production' ? '/run/fnb-asset-scan/clamd.sock' : undefined
  );
  if (socketPath === undefined) return;
  if (!isAbsolute(socketPath)) throw scannerUnavailable();

  const hash = createHash('sha256').update(socketPath).update('\0').update(image).digest('hex');
  if ((cleanScans.get(hash) ?? 0) > Date.now()) return;
  const active = activeScans.get(hash);
  if (active) return active;
  if (activeScans.size >= MAX_CONCURRENT_SCANS) throw scannerUnavailable();

  const pending = scan(socketPath, image).then(() => {
    if (cleanScans.size >= MAX_CACHE_ENTRIES) {
      const oldest = cleanScans.keys().next().value;
      if (oldest) cleanScans.delete(oldest);
    }
    cleanScans.set(hash, Date.now() + CLEAN_CACHE_MS);
  }).finally(() => activeScans.delete(hash));
  activeScans.set(hash, pending);
  return pending;
}
