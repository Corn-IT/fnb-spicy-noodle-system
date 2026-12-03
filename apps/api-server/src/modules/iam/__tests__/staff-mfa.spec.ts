import type { ExecutionContext } from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';
import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { decryptTotpSeed, encodeTotpSeed, encryptTotpSeed, matchingTotpStep } from '../helpers/iam-totp';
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
    mfaLastUsedStep: null as number | null, mfaAttemptWindowAt: null as Date | null, mfaFailedAttempts: 0,
    employee: { fullName: 'Nhân viên thử', shortName: 'Thử', isDeleted: false, avatarUrl: null, position: null, specialty: null },
  };
  let dbUser = initial;
  const findUnique = vi.fn(async () => ({ ...dbUser }));
  const update = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
    dbUser = { ...dbUser, ...data };
    return { ...dbUser };
  });
  const transaction = { user: { findUnique, update }, $queryRaw: vi.fn(async () => [{ id: 1 }]) };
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
  const gateway = { isSessionOnline: vi.fn(() => online), emitSessionRevoked: vi.fn() };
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

  it('allows only fresh password sessions for listed, unenrolled non-admin accounts', async () => {
    const { iam, jwt, prisma, update, dbUser } = makeServices();
    await update({ data: { mfaSecretEncrypted: null } });
    vi.stubEnv('FNB_TEMP_PASSWORD_ONLY_USER_IDS', '11');
    await expect(iam.login(CREDENTIALS)).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_MFA_SETUP_REQUIRED },
    });

    vi.stubEnv('FNB_TEMP_PASSWORD_ONLY_USER_IDS', '1');
    const oldRefresh = JSON.stringify({ sub: 1, tokenType: 'refresh', sid: 'existing-session' });
    await expect(iam.refreshAccessToken(oldRefresh)).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_SESSION_REVOKED },
    });
    await expect(iam.login({ ...CREDENTIALS, password: 'incorrect-password' })).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_CREDENTIALS_INVALID },
    });

    const signed = await iam.login(CREDENTIALS);
    expect(dbUser()).toMatchObject({ activeSessionMfaVerified: false, activeSessionId: expect.stringMatching(/^pwd-only-/) });
    const request = { headers: { authorization: `Bearer ${signed.accessToken}` } };
    const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
    await expect(new JwtAuthGuard(jwt as never, prisma as never).canActivate(context)).resolves.toBe(true);
    await expect(iam.refreshAccessToken(signed.refreshToken)).resolves.toHaveProperty('accessToken');

    vi.stubEnv('FNB_TEMP_PASSWORD_ONLY_USER_IDS', '');
    await expect(iam.refreshAccessToken(signed.refreshToken)).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_SESSION_REVOKED },
    });
  });

  it('keeps the allowlist from overriding an enrolled account or Super Admin', async () => {
    vi.stubEnv('FNB_TEMP_PASSWORD_ONLY_USER_IDS', '1');
    const { iam, update } = makeServices();
    await expect(iam.login(CREDENTIALS)).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_MFA_REQUIRED },
    });
    await update({ data: { isSuperAdmin: true, mfaSecretEncrypted: null } });
    await expect(iam.login(CREDENTIALS)).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_MFA_SETUP_REQUIRED },
    });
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

  it('fails closed for unenrolled staff and commits at most one concurrent login per code', async () => {
    const { iam, update, transaction } = makeServices();
    await update({ data: { mfaSecretEncrypted: null } });
    await expect(iam.login({ ...CREDENTIALS, totpCode: '287082' })).rejects.toMatchObject({
      response: { code: ErrorCodes.AUTH_MFA_SETUP_REQUIRED },
    });
    await update({ data: { mfaSecretEncrypted: encryptTotpSeed(RFC_SEED, KEY, 1) } });
    const responses = await Promise.allSettled([
      iam.login({ ...CREDENTIALS, totpCode: '287082' }),
      iam.login({ ...CREDENTIALS, totpCode: '287082' }),
    ]);
    expect(responses.map((item) => item.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(3);
  });
});
