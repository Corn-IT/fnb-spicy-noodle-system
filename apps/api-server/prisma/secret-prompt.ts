import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

export async function readSecret(prompt: string): Promise<string> {
  const muted = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const terminal = createInterface({ input: process.stdin, output: muted, terminal: true });
  const controller = new AbortController();
  terminal.once('SIGINT', () => controller.abort());
  try {
    process.stdout.write(prompt);
    return await terminal.question('', { signal: controller.signal });
  } finally {
    terminal.close();
    process.stdout.write('\n');
  }
}
