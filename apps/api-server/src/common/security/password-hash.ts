import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { isWellFormedPassword } from '@fnb/shared';
import bcrypt from 'bcryptjs';

const SCRYPT_FORMAT = '$scrypt$v1$';
const SCRYPT_HASH = /^\$scrypt\$v1\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;
const SCRYPT_OPTIONS = { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

// An unused hash for verifying unknown or disabled accounts at the normal cost.
export const DUMMY_PASSWORD_HASH = '$scrypt$v1$nhKnSfIYo_wnBkuOlJYBvQ$5kLfLv4PXhLB55SKE7qehE3bSYYyy96p0nIpvQXFAuU';

function derivePasswordKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFC'), salt, 32, SCRYPT_OPTIONS, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  if (!isWellFormedPassword(password)) throw new TypeError('Invalid password Unicode');
  const salt = randomBytes(16);
  const key = await derivePasswordKey(password, salt);
  return `${SCRYPT_FORMAT}${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (!hash.startsWith('$scrypt$')) return bcrypt.compare(password, hash);
  const match = SCRYPT_HASH.exec(hash);
  if (!match || !isWellFormedPassword(password)) return false;
  const key = await derivePasswordKey(password, Buffer.from(match[1]!, 'base64url'));
  return timingSafeEqual(key, Buffer.from(match[2]!, 'base64url'));
}
