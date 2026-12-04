import { createHmac } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';
import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { decryptTotpSeed, encodeTotpSeed, encryptTotpSeed, matchingTotpStep } from '../helpers/iam-totp';
import { hashRecoveryCode } from '../helpers/iam-mfa-session.helper';
import { IamService } from '../iam.service';

const KEY = 'a1'.repeat(32);
const PASSWORD = 'synthetic-only-password';
const RFC_SEED = Buffer.from('12345678901234567890');
const CREDENTIALS = { username: 'fixture', password: PASSWORD };

function makeServices(online = false) {
  const initial = {
    id: 1, employeeId: 1, username: CREDENTIALS.username, isActive: true, isSuperAdmin: false,
    passwordHash: bcrypt.hashSync(PASSWORD, 4), permissions: {}, uiPreferences: {},
    activeSessionId: 'existing-session', activeSessionMfaVerified: online, activeSessionAt: new Date(0),
    mfaSecretEncrypted: encryptTotpSeed(RFC_SEED, KEY, 1) as string | null,
    mfaRecoveryCodeHashes: [] as string[],
    mfaPendingSecretEncrypted: null as string | null,
    mfaLastUsedStep: null as number | null, mfaAttemptWindowAt: null as Date | null, mfaFailedAttempts: 0,
    employee: { fullName: 'Nhân viên thử', shortName: 'Thử', isDeleted: false, avatarUrl: null, position: null, specialty: null },
  };
  let dbUser = initial;
  const findUnique = vi.fn(async () => ({ ...dbUser }));
  const update = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
    dbUser = { ...dbUser, ...data };
    return { ...dbUser };
  });
  const transaction = { user: { findUnique, update }, $queryRaw: vi.fn(async () => [{ id: 1 }]),
    pushSubscription: { deleteMany: vi.fn(async () => ({ count: 1 })) },
  };
  let lastLock: Promise<unknown> = Promise.resolve();
  const prisma = { ...transaction, $transaction: vi.fn((work: (tx: typeof transaction) => Promise<unknown>) => {
    const next = lastLock.then(() => work(transaction));
    lastLock = next.catch(() => undefined);
    return next;
  }) };
  const jwt = {
    signAsync: vi.fn(async (payload: Record<string, unknown>) => JSON.stringify(payload)),
    verifyAsync: vi.fn(async (token: string) => JSON.parse(token)),
  };
  const gateway = { isSessionOnline: vi.fn(() => online), emitSessionRevoked: vi.fn(), disconnectRotatedSession: vi.fn() };
  const config = { get: (name: string) => name === 'mfaEncryptionKey' ? KEY : '7d' };
  const audit = { record: vi.fn(async () => undefined) };
  const iam = new IamService(prisma as never, jwt as never, config as never, audit as never, gateway as never);
  return { iam, jwt, gateway, audit, update, transaction, prisma, dbUser: () => dbUser };
}

describe('staff multifactor authentication', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(59_000));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('matches RFC 6238 SHA-1 vectors and authenticates encrypted seeds per account', () => {
    expect(encodeTotpSeed(RFC_SEED)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(matchingTotpStep(RFC_SEED, '287082', 59_000)).toBe(1);
    expect(matchingTotpStep(RFC_SEED, '005924', 1_234_567_890_000)).toBe(41_152_263);
    expect(matchingTotpStep(RFC_SEED, '287082', 121_000)).toBeNull();
    const encrypted = encryptTotpSeed(RFC_SEED, KEY, 1);
    expect(decryptTotpSeed(encrypted, KEY, 1)).toEqual(RFC_SEED);
    expect(() => decryptTotpSeed(encrypted, KEY, 2)).toThrow();
  });

  it('withholds tokens until both factors pass and rejects existing password-only sessions', async () => {
    const { iam, jwt, prisma, update } = makeServices();
    const oldAccess = JSON.stringify({ sub: 1, tokenType: 'access', sid: 'existing-session' });
    const oldRefresh = JSON.stringify({ sub: 1, tokenType: 'refresh', sid: 'existing-session' });
    const request = { headers: { authorization: `Bearer ${oldAccess.replaceAll(' ', '')}` } };
    const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
    await expect(new JwtAuthGuard(jwt as never, prisma as never).canActivate(context)).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_SESSION_REVOKED },
    });
    await expect(iam.refreshAccessToken(oldRefresh)).rejects.toMatchObject({ response: { code: ErrorCodes.AUTH_SESSION_REVOKED } });
    await expect(iam.login(CREDENTIALS)).rejects.toMatchObject({ response: { code: ErrorCodes.AUTH_MFA_REQUIRED } });
    expect(jwt.signAsync).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    const signed = await iam.login({ ...CREDENTIALS, totpCode: '287082' });
    expect(signed.user).not.toHaveProperty('mfaSecretEncrypted');
    await expect(iam.refreshAccessToken(signed.refreshToken)).resolves.toHaveProperty('accessToken');
  });

  it.each([false, true])('accepts password-only sessions for unenrolled accounts (Super Admin: %s)', async (isSuperAdmin) => {
    const { iam, jwt, prisma, update, dbUser } = makeServices();
    await update({ data: { mfaSecretEncrypted: null, isSuperAdmin } });
    await expect(iam.login({ ...CREDENTIALS, password: 'incorrect-password' })).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_CREDENTIALS_INVALID },
    });
    const signed = await iam.login(CREDENTIALS);
    expect(dbUser()).toMatchObject({ activeSessionMfaVerified: false, activeSessionId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    const context = { switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: `Bearer ${signed.accessToken}` } }) }) } as unknown as ExecutionContext;
    await expect(new JwtAuthGuard(jwt as never, prisma as never).canActivate(context)).resolves.toBe(true);
    await expect(iam.refreshAccessToken(signed.refreshToken)).resolves.toHaveProperty('accessToken');
  });

  it('keeps the last backup code until takeover is accepted, then permits exactly one login', async () => {
    const { iam, update, dbUser } = makeServices(true);
    const recoveryCode = '89ABCDE0-89ABCDE0-89ABCDE0-89ABCDE0';
    const hashes = [hashRecoveryCode(1, recoveryCode)];
    await update({ data: { activeSessionAt: new Date(), mfaRecoveryCodeHashes: hashes } });
    await expect(iam.login({ ...CREDENTIALS, recoveryCode })).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_SESSION_CONFLICT_ONLINE },
    });
    expect(dbUser().mfaRecoveryCodeHashes).toEqual(hashes);
    const attempts = await Promise.allSettled([
      iam.login({ ...CREDENTIALS, recoveryCode, force: true }),
      iam.login({ ...CREDENTIALS, recoveryCode, force: true }),
    ]);
    const accepted = attempts.filter((attempt) => attempt.status === 'fulfilled');
    expect(accepted).toHaveLength(1);
    const session = accepted[0]!.value;
    expect(session).toMatchObject({ recoveryExpiresAt: new Date(Date.now() + 600_000).toISOString() });
    expect(dbUser()).toMatchObject({ activeSessionMfaVerified: true, mfaRecoveryCodeHashes: [] });

    const actor = { ...session.user, sessionId: dbUser().activeSessionId };
    const setup = await iam.startMfaSetup(actor, { currentPassword: PASSWORD, replace: true });
    const seed = decryptTotpSeed(dbUser().mfaPendingSecretEncrypted!, KEY, actor.id);
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
    const digest = createHmac('sha1', seed).update(counter).digest();
    const value = (digest.readUInt32BE(digest[digest.length - 1]! & 15) & 0x7fffffff) % 1_000_000;
    const result = await iam.confirmMfaSetup(actor, { challenge: setup.challenge, newTotpCode: String(value).padStart(6, '0') });
    expect(result.mfa).toEqual({ enabled: true, recoveryCodesRemaining: 8, recoveryExpiresAt: null });
    expect(dbUser().activeSessionId).not.toBe(actor.sessionId);
    expect(dbUser().mfaRecoveryCodeHashes).toEqual(result.recoveryCodes!.map((code) => hashRecoveryCode(actor.id, code)));
  });

  it('asks for takeover confirmation after MFA and consumes the code only with a started session', async () => {
    const { iam, dbUser, gateway, jwt } = makeServices(true);
    await expect(iam.login({ ...CREDENTIALS, password: 'incorrect-password', totpCode: '287082', force: true }))
      .rejects.toMatchObject({ response: { code: ErrorCodes.AUTH_CREDENTIALS_INVALID } });
    await expect(iam.login({ ...CREDENTIALS, totpCode: '000000', force: true })).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_MFA_INVALID },
    });
    expect(gateway.emitSessionRevoked).not.toHaveBeenCalled();
    await expect(iam.login({ ...CREDENTIALS, totpCode: '287082' })).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_SESSION_CONFLICT_ONLINE },
    });
    expect(dbUser().mfaLastUsedStep).toBeNull();
    expect(jwt.signAsync).not.toHaveBeenCalled();
    await iam.login({ ...CREDENTIALS, totpCode: '287082', force: true });
    expect(dbUser()).toMatchObject({ activeSessionMfaVerified: true, mfaLastUsedStep: 1 });
    expect(gateway.emitSessionRevoked).toHaveBeenCalledWith('existing-session', expect.any(Object));
    await expect(iam.login({ ...CREDENTIALS, totpCode: '287082', force: true })).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_MFA_INVALID },
    });
  });

  it('tracks failed codes per account across different client addresses and restores access after the window', async () => {
    const { iam, dbUser, audit, jwt } = makeServices();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const meta = { ipAddress: `192.0.2.${attempt + 1}`, deviceLabel: 'fixture', userAgent: null };
      await expect(iam.login({ ...CREDENTIALS, totpCode: '000000' }, meta)).rejects.toMatchObject({
        response: { code: ErrorCodes.AUTH_MFA_INVALID },
      });
    }
    await expect(iam.login({ ...CREDENTIALS, totpCode: '287082' })).rejects.toMatchObject({ status: 429 });
    expect(dbUser().mfaFailedAttempts).toBe(5);
    expect(jwt.signAsync).not.toHaveBeenCalled();
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('000000');
    vi.setSystemTime(new Date(1_234_567_890_000));
    await expect(iam.login({ ...CREDENTIALS, totpCode: '005924' })).resolves.toHaveProperty('accessToken');
    expect(dbUser().mfaFailedAttempts).toBe(0);
  });

  it('commits at most one concurrent login per authenticator code', async () => {
    const { iam, transaction } = makeServices();
    const responses = await Promise.allSettled([
      iam.login({ ...CREDENTIALS, totpCode: '287082' }),
      iam.login({ ...CREDENTIALS, totpCode: '287082' }),
    ]);
    expect(responses.map((item) => item.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(2);
  });
});
