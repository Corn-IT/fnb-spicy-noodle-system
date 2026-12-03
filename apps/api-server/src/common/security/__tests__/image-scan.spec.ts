import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorCodes } from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import { verifyImageIsClean } from '../image-scan';

describe('image scanner Unix socket', () => {
  it('sends exactly one frame, coalesces a clean lookup, and rejects missing or invalid verdicts', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'fnb-image-scan-'));
    const path = join(folder, 'clamd.sock');
    const received: Buffer[] = [];
    const accept = Buffer.from('static-clean-fixture');
    const reject = Buffer.from('static-rejected-fixture');
    const malformed = Buffer.from('static-undetermined-fixture');
    const server = createServer((socket) => {
      let bytes = Buffer.alloc(0);
      socket.on('data', (chunk: Buffer) => {
        bytes = Buffer.concat([bytes, chunk]);
        if (bytes.byteLength < 14) return;
        const size = bytes.readUInt32BE(10);
        if (bytes.byteLength < 18 + size) return;
        received.push(bytes);
        const image = bytes.subarray(14, 14 + size);
        socket.write('stream: ');
        setImmediate(() => socket.end(image.equals(accept)
          ? 'OK\0' : image.equals(reject) ? 'private-signature-name FOUND\0' : 'ERROR\0'));
      });
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    try {
      vi.stubEnv('FNB_IMAGE_SCAN_SOCKET', path);
      await Promise.all([verifyImageIsClean(accept), verifyImageIsClean(accept)]);
      await verifyImageIsClean(accept);
      expect(received).toEqual([Buffer.concat([
        Buffer.from('zINSTREAM\0'), Buffer.from([0, 0, 0, accept.length]), accept, Buffer.alloc(4),
      ])]);
      await expect(verifyImageIsClean(reject)).rejects.toMatchObject({
        status: 400,
        response: { code: ErrorCodes.STORE_ASSET_SCAN_REJECTED, message: 'Ảnh bị từ chối vì không đáp ứng kiểm tra an toàn.' },
      });
      await expect(verifyImageIsClean(malformed)).rejects.toMatchObject({
        status: 503, response: { code: ErrorCodes.STORE_ASSET_SCAN_UNAVAILABLE },
      });
      vi.stubEnv('FNB_IMAGE_SCAN_SOCKET', join(folder, 'missing.sock'));
      await expect(verifyImageIsClean(accept)).rejects.toMatchObject({
        status: 503, response: { code: ErrorCodes.STORE_ASSET_SCAN_UNAVAILABLE },
      });
    } finally {
      vi.unstubAllEnvs();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(folder, { recursive: true, force: true });
    }
  });
});
