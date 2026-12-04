import { createHmac } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  decryptTotpSeed,
  encodeTotpSeed,
  encryptTotpSeed,
  generateTotpSeed,
  matchingTotpStep,
} from '../helpers/iam-totp';
import {
  hashRecoveryCode,
  issueRecoveryCodes,
  verifyCurrentTotp,
  verifyMfaCode,
  verifyRecoveryCode,
} from '../helpers/iam-mfa-session.helper';
import type { UserWithEmployee } from '../helpers/iam-shared.helper';

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function totpForStep(seed: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', seed).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const number = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(number).padStart(6, '0');
}

function makeUser(overrides: Partial<UserWithEmployee> = {}): UserWithEmployee {
  return {
    id: 42,
    employeeId: 9,
    username: 'staff1',
    passwordHash: 'hash',
    fullName: 'Staff One',
    roleLabel: null,
    isSuperAdmin: false,
    isActive: true,
    currentSessionId: 's1',
    lastRevokedNotice: null,
    mfaSecretEncrypted: null,
    mfaPendingSecretEncrypted: null,
    mfaPendingSessionId: null,
    mfaPendingExpiresAt: null,
    mfaLastUsedStep: null,
    mfaFailedAttempts: 0,
    mfaAttemptWindowAt: null,
    mfaRecoveryCodeHashes: [],
    uiPreferences: {},
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    employee: null as never,
    ...overrides,
  } as UserWithEmployee;
}

describe('iam-totp & iam-mfa-session helper', () => {
  it('generates, encodes (including remainder padding), encrypts, decrypts, and verifies TOTP across +/-1 window', () => {
    const seed = generateTotpSeed();
    expect(seed).toHaveLength(20);
    expect(encodeTotpSeed(seed)).toMatch(/^[A-Z2-7]{32}$/);
    // Remainder bits > 0 branch when byte length % 5 !== 0
    expect(encodeTotpSeed(Buffer.from([0xff, 0xaa, 0x55]))).toMatch(/^[A-Z2-7]+$/);

    expect(() => encryptTotpSeed(seed, 'short', 42)).toThrow('Invalid MFA encryption key');
    const cipher = encryptTotpSeed(seed, KEY, 42);
    expect(decryptTotpSeed(cipher, KEY, 42)).toEqual(seed);
    expect(() => decryptTotpSeed('AA==', KEY, 42)).toThrow('Invalid encrypted MFA seed');
    expect(() => decryptTotpSeed(cipher, KEY, 999)).toThrow();

    const nowMs = 300_000; // step 10
    expect(matchingTotpStep(seed, '12ab', nowMs)).toBeNull();
    expect(matchingTotpStep(seed, totpForStep(seed, 10), nowMs)).toBe(10);
    expect(matchingTotpStep(seed, totpForStep(seed, 9), nowMs)).toBe(9);
    expect(matchingTotpStep(seed, totpForStep(seed, 11), nowMs)).toBe(11);
    expect(matchingTotpStep(seed, totpForStep(seed, 2), nowMs)).toBeNull();
    // step 0 ensures step - 1 (< 0) branch is skipped safely
    expect(matchingTotpStep(seed, totpForStep(seed, 1), 0)).toBe(1);
  });

  it('handles verifyMfaCode rate limits, window reset, and increment on invalid input', async () => {
    const update = vi.fn().mockResolvedValue({});
    const tx = { user: { update } } as never;
    const now = new Date('2026-12-04T12:00:00.000Z');

    // Rate limited at 5 attempts inside active 5m window
    const throttled = await verifyMfaCode(
      tx,
      makeUser({ mfaFailedAttempts: 5, mfaAttemptWindowAt: new Date(now.getTime() - 60_000) }),
      now,
      () => 'ok',
    );
    expect('exception' in throttled && throttled.exception.getStatus()).toBe(429);

    // Expired window resets attempt counter and logs failure once
    const expiredWindowAt = new Date(now.getTime() - 10 * 60_000);
    const failRes = await verifyMfaCode(
      tx,
      makeUser({ mfaFailedAttempts: 5, mfaAttemptWindowAt: expiredWindowAt }),
      now,
      () => null,
    );
    expect('failedCode' in failRes && failRes.failedCode).toBe(true);
    expect(update).toHaveBeenCalledWith({
      where: { id: 42 },
      data: { mfaAttemptWindowAt: now, mfaFailedAttempts: 1 },
    });

    // Active window keeps original windowAt and increments attempts
    await verifyMfaCode(
      tx,
      makeUser({ mfaFailedAttempts: 2, mfaAttemptWindowAt: new Date(now.getTime() - 10_000) }),
      now,
      () => null,
    );
    expect(update).toHaveBeenLastCalledWith({
      where: { id: 42 },
      data: { mfaAttemptWindowAt: new Date(now.getTime() - 10_000), mfaFailedAttempts: 3 },
    });
  });

  it('verifies setup/required errors, replay guard, and recovery code consumption', async () => {
    const tx = { user: { update: vi.fn().mockResolvedValue({}) } } as never;
    const now = new Date(300_000);

    const noSetup = await verifyCurrentTotp(tx, makeUser(), '123456', KEY, now);
    expect('exception' in noSetup && noSetup.exception).toBeInstanceOf(UnauthorizedException);
    expect('exception' in noSetup && noSetup.exception.getResponse()).toMatchObject({
      code: ErrorCodes.AUTH_MFA_SETUP_REQUIRED,
    });

    const seed = generateTotpSeed();
    const encrypted = encryptTotpSeed(seed, KEY, 42);
    const missingCode = await verifyCurrentTotp(tx, makeUser({ mfaSecretEncrypted: encrypted }), undefined, KEY, now);
    expect('exception' in missingCode && missingCode.exception.getResponse()).toMatchObject({
      code: ErrorCodes.AUTH_MFA_REQUIRED,
    });

    const missingKey = await verifyCurrentTotp(tx, makeUser({ mfaSecretEncrypted: encrypted }), totpForStep(seed, 10), undefined, now);
    expect('exception' in missingKey).toBe(true);

    const replayed = await verifyCurrentTotp(
      tx,
      makeUser({ mfaSecretEncrypted: encrypted, mfaLastUsedStep: 10 }),
      totpForStep(seed, 10),
      KEY,
      now,
    );
    expect('exception' in replayed).toBe(true);

    const okTotp = await verifyCurrentTotp(
      tx,
      makeUser({ mfaSecretEncrypted: encrypted, mfaLastUsedStep: 9 }),
      totpForStep(seed, 10),
      KEY,
      now,
    );
    expect(okTotp).toEqual({ value: 10 });

    // Recovery codes
    const codes = issueRecoveryCodes();
    expect(codes).toHaveLength(8);
    const hashes = codes.map((c) => hashRecoveryCode(42, c));
    const badLenHashes = ['abcd', ...hashes];

    const invalidRec = await verifyRecoveryCode(tx, makeUser({ mfaRecoveryCodeHashes: badLenHashes }), 'WRONG-CODE', now);
    expect('exception' in invalidRec).toBe(true);

    const okRec = await verifyRecoveryCode(tx, makeUser({ mfaRecoveryCodeHashes: hashes }), codes[0]!, now);
    expect('value' in okRec && okRec.value).toHaveLength(7);
  });
});
