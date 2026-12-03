import { lstat, unlink } from 'node:fs/promises';
import { createServer, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import { createConnection } from 'node:net';

const businessReportRequests = new WeakSet<IncomingMessage>();

export function isBusinessReportSocketRequest(request: IncomingMessage): boolean {
  return businessReportRequests.has(request);
}

export async function startBusinessReportSocket(path: string, handleRequest: RequestListener): Promise<Server> {
  const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) {
    if (!existing.isSocket()) throw new Error('Business report socket path already exists');
    await new Promise<void>((resolve, reject) => {
      const probe = createConnection({ path, timeout: 1000 });
      probe.once('connect', () => {
        probe.destroy();
        reject(new Error('Business report socket is already active'));
      });
      probe.once('timeout', () => probe.destroy(new Error('Business report socket probe timed out')));
      probe.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'ECONNREFUSED') resolve();
        else reject(error);
      });
    });
    await unlink(path);
  }

  const server = createServer((request, response) => {
    if (request.method !== 'GET' || !request.url?.startsWith('/internal/biz/')) {
      response.writeHead(404).end();
      return;
    }
    businessReportRequests.add(request);
    handleRequest(request, response);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}
