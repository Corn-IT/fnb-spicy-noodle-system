import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const SEED_BYTES = 20;

function getKey(hex: string): Buffer {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('Invalid MFA encryption key');
  return Buffer.from(hex, 'hex');
}

export function generateTotpSeed(): Buffer {
  return randomBytes(SEED_BYTES);
}

export function encodeTotpSeed(seed: Buffer): string {
  let encoded = '';
  let bits = 0;
  let value = 0;
  for (const byte of seed) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += BASE32[(value >>> bits) & 31];
    }
  }
  if (bits > 0) encoded += BASE32[(value << (5 - bits)) & 31];
  return encoded;
}

export function encryptTotpSeed(seed: Buffer, key: string, userId: number): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getKey(key), nonce);
  cipher.setAAD(Buffer.from(`fnb:staff-totp:${userId}`));
  const encrypted = Buffer.concat([cipher.update(seed), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function decryptTotpSeed(value: string, key: string, userId: number): Buffer {
  const encrypted = Buffer.from(value, 'base64url');
  if (encrypted.length !== 12 + 16 + SEED_BYTES) throw new Error('Invalid encrypted MFA seed');
  const decipher = createDecipheriv('aes-256-gcm', getKey(key), encrypted.subarray(0, 12));
  decipher.setAAD(Buffer.from(`fnb:staff-totp:${userId}`));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
}

export function matchingTotpStep(seed: Buffer, code: string, at: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(at / 30_000);
  const submitted = Buffer.from(code);
  for (const step of [current, current - 1, current + 1]) {
    if (step < 0) continue;
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const digest = createHmac('sha1', seed).update(counter).digest();
    const offset = digest[digest.length - 1]! & 0x0f;
    const number = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
    if (timingSafeEqual(submitted, Buffer.from(String(number).padStart(6, '0')))) return step;
  }
  return null;
}
