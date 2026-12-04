import { Module, RequestMethod, type INestApplication, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import cookieParser from 'cookie-parser';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RbacGuard } from '../../../common/guards/rbac.guard';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SecurityHeadersMiddleware } from '../../../common/security/security-headers.middleware';
import { UserPermissionsSchema } from '@fnb/shared';
import { IamController } from '../iam.controller';
import { IamService } from '../iam.service';
import { ProfileController } from '../profile.controller';
import { UsersController } from '../users.controller';
import { MdmController } from '../../mdm/mdm.controller';
import { MdmService } from '../../mdm/mdm.service';

describe('IAM and MDM HTTP integration', () => {
  const records = [{
    id: 7,
    category: 'INGREDIENT',
    name: 'Bún bò Huế',
    normalizedName: 'bun bo hue',
    metadata: {},
    isActive: true,
  }];
  const permissions = UserPermissionsSchema.parse({});
  const authUser = {
    id: 4,
    employeeId: 14,
    username: 'cashier01',
    isSuperAdmin: false,
    permissions,
    employee: { fullName: 'Cashier One', shortName: 'C.One', avatarUrl: null, position: null, specialty: null },
    uiPreferences: { theme: 'system' as const, sidebarWidth: 260, columnWidths: {} },
  };
  const adminUser = {
    ...authUser,
    isActive: true,
    employee: { id: authUser.employeeId, ...authUser.employee },
    session: {
      isActiveSession: true,
      isSocketOnline: true,
      ipAddress: '192.168.1.77',
      deviceLabel: 'Windows · Chrome',
      startedAt: '2026-11-17T08:00:00.000Z',
    },
  };
  const profile = {
    id: 4,
    username: 'cashier01',
    isSuperAdmin: false,
    permissions,
    uiPreferences: authUser.uiPreferences,
    employee: {
      id: 14,
      fullName: 'Cashier One',
      shortName: 'C.One',
      phone: null,
      address: null,
      bankName: null,
      bankAccountNo: null,
      bankAccountName: null,
      avatarUrl: null,
      position: null,
      specialty: null,
    },
  };
  const loginResult = { accessToken: 'access', refreshToken: 'refresh-cookie', user: authUser };
  const verifyAsync = vi.fn(async (token: string) => {
    if (token === 'expired') {
      const error = new Error('expired');
      error.name = 'TokenExpiredError';
      throw error;
    }
    if (token === 'invalid') throw new Error('invalid signature');
    const sub = token === 'superadmin' ? 1 : token === 'rbacviewer' ? 5 : 4;
    return { sub, tokenType: 'access' };
  });
  const prisma = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: number } }) => ({
        id: where.id,
        employeeId: where.id + 10,
        username: where.id === 1 ? 'superadmin' : where.id === 5 ? 'adminview' : 'cashier01',
        isSuperAdmin: where.id === 1,
        permissions: where.id === 5 ? { rbac: { view: true } } : {},
        isActive: true,
      })),
    },
  };
  const mdmService = {
    lookup: vi.fn(async () => records),
    list: vi.fn(async () => records),
    findOrCreate: vi.fn(async () => records[0]),
    update: vi.fn(async () => records[0]),
    softDisable: vi.fn(async () => records[0]),
  };
  const mfaSetup = {
    challenge: 'a'.repeat(64), setupKey: 'ABCDEFGHIJKLMNOP234567ABCDEFGHIJ',
    otpAuthUri: 'otpauth://totp/FnB:fixture?secret=ABCDEFGHIJKLMNOP234567ABCDEFGHIJ',
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
  const mfaChange = {
    ...loginResult,
    refreshToken: 'rotated-cookie',
    mfa: { enabled: true, recoveryCodesRemaining: 1, recoveryExpiresAt: null },
    recoveryCodes: ['89ABCDE0-89ABCDE0-89ABCDE0-89ABCDE0'],
  };
  const iamService = {
    login: vi.fn(async () => loginResult),
    refreshAccessToken: vi.fn(async () => loginResult),
    listUsers: vi.fn(async () => ({ page: 1, limit: 50, total: 1, items: [adminUser] })),
    createUser: vi.fn(async () => adminUser),
    updateUserAccount: vi.fn(async () => adminUser),
    updateUserPermissions: vi.fn(async () => adminUser),
    startMfaSetup: vi.fn(async () => mfaSetup),
    confirmMfaSetup: vi.fn(async () => mfaChange),
    getProfile: vi.fn(async () => profile),
    updateProfile: vi.fn(async () => profile),
    updateUiPreferences: vi.fn(async () => authUser.uiPreferences),
    changePassword: vi.fn(async () => ({ message: 'Đổi mật khẩu thành công' })),
    getUserSessionHistory: vi.fn(async () => ({
      user: { id: 4, username: 'cashier01', fullName: 'Cashier One', isSuperAdmin: false, isActive: true },
      currentSession: {
        isActiveSession: false,
        isSocketOnline: false,
        ipAddress: null,
        deviceLabel: null,
        startedAt: null,
      },
      items: [],
    })),
  };

  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    class IntegrationModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(SecurityHeadersMiddleware).forRoutes({ path: '*', method: RequestMethod.ALL });
      }
    }
    Module({
      controllers: [IamController, UsersController, ProfileController, MdmController],
      providers: [
        { provide: ConfigService, useValue: { get: (key: string) => key === 'jwtRefreshExpiresIn' ? '7d' : 'test' } },
        { provide: JwtService, useValue: { verifyAsync } },
        { provide: PrismaService, useValue: prisma },
        { provide: MdmService, useValue: mdmService },
        { provide: IamService, useValue: iamService },
        { provide: JwtAuthGuard, useFactory: (jwt: JwtService, db: PrismaService) => new JwtAuthGuard(jwt, db), inject: [JwtService, PrismaService] },
        { provide: RbacGuard, useFactory: () => new RbacGuard(new Reflector()) },
      ],
    })(IntegrationModule);

    app = await NestFactory.create(IntegrationModule, { logger: false });
    app.use(cookieParser());
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns 401 with the specific auth code when the token is missing, expired, or invalid', async () => {
    const cases = [
      { authorization: undefined, code: 'AUTH_TOKEN_MISSING' },
      { authorization: 'Bearer expired', code: 'AUTH_TOKEN_EXPIRED' },
      { authorization: 'Bearer invalid', code: 'AUTH_TOKEN_INVALID' },
    ];

    for (const testCase of cases) {
      const response = await fetch(`${baseUrl}/api/v1/mdm/lookup?category=INGREDIENT`, {
        headers: testCase.authorization ? { authorization: testCase.authorization } : {},
      });
      expect(response.status).toBe(401);
      expect(response.headers.get('cache-control')).toBe('no-store');
      await expect(response.json()).resolves.toMatchObject({ code: testCase.code });
    }
  });

  it('returns 403 for an authenticated cashier on MDM administration and account permissions routes', async () => {
    const headers = { authorization: 'Bearer cashier', 'content-type': 'application/json' };
    const createMdmResponse = await fetch(`${baseUrl}/api/v1/mdm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ category: 'INGREDIENT', name: 'Bún bò Huế' }),
    });
    const updateUserResponse = await fetch(`${baseUrl}/api/v1/users/1/permissions`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ isActive: false }),
    });
    const sessionHistoryResponse = await fetch(`${baseUrl}/api/v1/users/4/session-history?limit=5`, {
      headers: { authorization: 'Bearer cashier' },
    });
    const unauthSessionHistory = await fetch(`${baseUrl}/api/v1/users/4/session-history`);

    expect(createMdmResponse.status).toBe(403);
    await expect(createMdmResponse.json()).resolves.toMatchObject({ code: 'RBAC_PERMISSION_DENIED' });
    expect(updateUserResponse.status).toBe(403);
    await expect(updateUserResponse.json()).resolves.toMatchObject({ code: 'RBAC_SUPER_ADMIN_REQUIRED' });
    expect(sessionHistoryResponse.status).toBe(403);
    await expect(sessionHistoryResponse.json()).resolves.toMatchObject({ code: 'RBAC_SUPER_ADMIN_REQUIRED' });
    expect(unauthSessionHistory.status).toBe(401);
    await expect(unauthSessionHistory.json()).resolves.toMatchObject({ code: 'AUTH_TOKEN_MISSING' });
  });

  it('allows authenticated cashiers to use MDM lookup while denying the management list', async () => {
    const headers = { authorization: 'Bearer cashier' };
    const lookupResponse = await fetch(`${baseUrl}/api/v1/mdm/lookup?category=INGREDIENT`, { headers });
    const listResponse = await fetch(`${baseUrl}/api/v1/mdm?category=INGREDIENT`, { headers });

    expect(lookupResponse.status).toBe(200);
    await expect(lookupResponse.json()).resolves.toEqual(records);
    expect(listResponse.status).toBe(403);
    await expect(listResponse.json()).resolves.toMatchObject({ code: 'RBAC_PERMISSION_DENIED' });
  });

  it('allows a super-admin through permission-protected MDM administration routes', async () => {
    const response = await fetch(`${baseUrl}/api/v1/mdm?category=INGREDIENT`, {
      headers: { authorization: 'Bearer superadmin' },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(records);
  });

  it('serves login, refresh, and logout with the refresh token kept in an HTTP-only cookie', async () => {
    const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cashier01', password: 'Password@123' }),
    });
    expect(loginResponse.status).toBe(200);
    expect(loginResponse.headers.get('cache-control')).toBe('no-store');
    await expect(loginResponse.json()).resolves.toEqual({ accessToken: 'access', user: authUser });
    expect(loginResponse.headers.get('set-cookie')).toContain('refreshToken=refresh-cookie');
    expect(loginResponse.headers.get('set-cookie')?.toLowerCase()).toContain('httponly');

    const refreshResponse = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { cookie: 'refreshToken=refresh-cookie', origin: baseUrl },
    });
    expect(refreshResponse.status).toBe(200);
    expect(refreshResponse.headers.get('cache-control')).toBe('no-store');
    await expect(refreshResponse.json()).resolves.toEqual({ accessToken: 'access', user: authUser });
    expect(iamService.refreshAccessToken).toHaveBeenCalledWith('refresh-cookie');

    const logoutResponse = await fetch(`${baseUrl}/api/v1/auth/logout`, { method: 'POST' });
    expect(logoutResponse.status).toBe(204);
    expect(logoutResponse.headers.get('set-cookie')).toContain('refreshToken=;');
  });

  it('protects MFA secrets with no-store and returns a rotated refresh cookie only after confirmation', async () => {
    const headers = { authorization: 'Bearer cashier', 'content-type': 'application/json' };
    const setupPath = `${baseUrl}/api/v1/profile/mfa/setup`;
    const setupBody = { currentPassword: 'synthetic-password', replace: false };
    const foreign = await fetch(setupPath, {
      method: 'POST', headers: { ...headers, origin: 'https://other.example' }, body: JSON.stringify(setupBody),
    });
    expect(foreign.status).toBe(403);
    expect(iamService.startMfaSetup).not.toHaveBeenCalled();

    const setupResponse = await fetch(setupPath, { method: 'POST', headers, body: JSON.stringify(setupBody) });
    expect(setupResponse.status).toBe(200);
    expect(setupResponse.headers.get('cache-control')).toBe('no-store');
    expect(setupResponse.headers.get('set-cookie')).toBeNull();
    await expect(setupResponse.json()).resolves.toEqual(mfaSetup);
    expect(iamService.startMfaSetup).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }), setupBody);

    const confirmed = await fetch(`${baseUrl}/api/v1/profile/mfa/confirm`, {
      method: 'POST', headers, body: JSON.stringify({ challenge: mfaSetup.challenge, newTotpCode: '123456' }),
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.headers.get('cache-control')).toBe('no-store');
    expect(confirmed.headers.get('set-cookie')).toMatch(/refreshToken=rotated-cookie.*HttpOnly/i);
    await expect(confirmed.json()).resolves.toEqual({
      accessToken: mfaChange.accessToken, user: authUser, mfa: mfaChange.mfa, recoveryCodes: mfaChange.recoveryCodes,
    });
  });

  it('serves all authenticated profile routes and forwards the authenticated user id', async () => {
    const headers = { authorization: 'Bearer cashier', 'content-type': 'application/json' };
    const getResponse = await fetch(`${baseUrl}/api/v1/profile`, { headers });
    expect(getResponse.status).toBe(200);
    expect(getResponse.headers.get('cache-control')).toBe('no-store');
    await expect(getResponse.json()).resolves.toEqual(profile);

    const updateResponse = await fetch(`${baseUrl}/api/v1/profile`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ bankName: 'ACB', phone: '0911', address: 'New address' }),
    });
    expect(updateResponse.status).toBe(200);
    expect(iamService.updateProfile).toHaveBeenCalledWith(4, { bankName: 'ACB', phone: '0911', address: 'New address' });

    const preferencesResponse = await fetch(`${baseUrl}/api/v1/profile/ui-prefs`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ theme: 'dark', sidebarWidth: 300 }),
    });
    expect(preferencesResponse.status).toBe(200);
    await expect(preferencesResponse.json()).resolves.toEqual({ theme: 'system', sidebarWidth: 260, columnWidths: {} });
    expect(iamService.updateUiPreferences).toHaveBeenCalledWith(4, { theme: 'dark', sidebarWidth: 300 });

    const passwordResponse = await fetch(`${baseUrl}/api/v1/profile/password`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        currentPassword: 'current-pass',
        newPassword: 'cobalt hills at midday',
        confirmPassword: 'cobalt hills at midday',
      }),
    });
    expect(passwordResponse.status).toBe(200);
    await expect(passwordResponse.json()).resolves.toEqual({ message: 'Đổi mật khẩu thành công' });
    expect(iamService.changePassword).toHaveBeenCalledWith(4, {
      currentPassword: 'current-pass',
      newPassword: 'cobalt hills at midday',
      confirmPassword: 'cobalt hills at midday',
    });
  });

  it('serves all user administration routes to a super-admin', async () => {
    const headers = { authorization: 'Bearer superadmin', 'content-type': 'application/json' };
    const listResponse = await fetch(`${baseUrl}/api/v1/users?page=2&limit=10&keyword=Anh`, { headers });
    expect(listResponse.status).toBe(200);
    await expect(listResponse.json()).resolves.toEqual({ page: 1, limit: 50, total: 1, items: [adminUser] });
    expect(iamService.listUsers).toHaveBeenCalledWith({ page: 2, limit: 10, keyword: 'Anh' });

    const viewerListResponse = await fetch(`${baseUrl}/api/v1/users?page=1&limit=10`, {
      headers: { authorization: 'Bearer rbacviewer' },
    });
    expect(viewerListResponse.status).toBe(200);
    await expect(viewerListResponse.json()).resolves.toMatchObject({
      items: [
        {
          id: 4,
          session: {
            isActiveSession: true,
            isSocketOnline: true,
            ipAddress: null,
            deviceLabel: null,
            startedAt: null,
          },
        },
      ],
    });

    const createResponse = await fetch(`${baseUrl}/api/v1/users`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ employeeId: 14, username: 'newcashier', password: 'lantern maple studio' }),
    });
    expect(createResponse.status).toBe(201);
    await expect(createResponse.json()).resolves.toEqual(adminUser);

    const updateResponse = await fetch(`${baseUrl}/api/v1/users/4/permissions`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ isActive: false }),
    });
    expect(updateResponse.status).toBe(200);
    await expect(updateResponse.json()).resolves.toEqual(adminUser);

    const updateAccountResponse = await fetch(`${baseUrl}/api/v1/users/4`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ roleLabel: 'Thu ngân ca tối', username: 'cashier02' }),
    });
    expect(updateAccountResponse.status).toBe(200);
    await expect(updateAccountResponse.json()).resolves.toEqual(adminUser);

    const nonSuperAdminUpdateAccount = await fetch(`${baseUrl}/api/v1/users/4`, {
      method: 'PUT',
      headers: { authorization: 'Bearer rbacviewer', 'content-type': 'application/json' },
      body: JSON.stringify({ roleLabel: 'Không được phép' }),
    });
    expect(nonSuperAdminUpdateAccount.status).toBe(403);

    const unauthUpdateAccount = await fetch(`${baseUrl}/api/v1/users/4`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roleLabel: 'No auth' }),
    });
    expect(unauthUpdateAccount.status).toBe(401);

    const historyResponse = await fetch(`${baseUrl}/api/v1/users/4/session-history?limit=5`, { headers });
    expect(historyResponse.status).toBe(200);
    expect(iamService.getUserSessionHistory).toHaveBeenCalledWith(4, 5);
  });

  it('serves MDM create, update, and disable routes to a super-admin', async () => {
    const headers = { authorization: 'Bearer superadmin', 'content-type': 'application/json' };
    const createResponse = await fetch(`${baseUrl}/api/v1/mdm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ category: 'INGREDIENT', name: 'Bún bò Huế' }),
    });
    expect(createResponse.status).toBe(201);
    await expect(createResponse.json()).resolves.toEqual(records[0]);

    const updateResponse = await fetch(`${baseUrl}/api/v1/mdm/7`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ name: 'Bún bò Huế' }),
    });
    expect(updateResponse.status).toBe(200);
    await expect(updateResponse.json()).resolves.toEqual(records[0]);

    const disableResponse = await fetch(`${baseUrl}/api/v1/mdm/7`, { method: 'DELETE', headers });
    expect(disableResponse.status).toBe(200);
    await expect(disableResponse.json()).resolves.toEqual(records[0]);
  });
});
