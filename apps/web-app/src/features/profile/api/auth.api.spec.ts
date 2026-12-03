import { UserPermissionsSchema } from '@fnb/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loginWithCredentials } from './auth.api';
import { apiClient } from '@/lib/api-client';
import { AUTH_SESSION_EVENT_KEY, useAuthStore } from '@/stores/auth.store';
import { useUiPreferencesStore } from '@/stores/ui-preferences.store';

describe('loginWithCredentials', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.getState().clearAuth();
    useUiPreferencesStore.setState({
      theme: 'light',
      sidebarWidth: 260,
      sidebarCollapsed: false,
      columnWidths: {},
    });
  });

  it('should accept refresh-cookie login responses and map the joined employee into client auth state', async () => {
    const permissions = UserPermissionsSchema.parse({ pos: { view: true } });
    const response = {
      accessToken: 'access-token',
      user: {
        id: 4,
        employeeId: 2,
        username: 'cashier01',
        isSuperAdmin: false,
        permissions,
        employee: {
          fullName: 'Cashier One',
          shortName: 'C.One',
          avatarUrl: 'https://assets.example/avatar.png',
          position: { id: 1, name: 'Thu Ngân' },
          specialty: null,
        },
        uiPreferences: { theme: 'dark' as const, sidebarWidth: 280, columnWidths: { 'orders.name': 240 } },
      },
    };
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue(response as never);

    const result = await loginWithCredentials({ username: 'cashier01', password: 'Password@123' });

    expect(post).toHaveBeenCalledWith('/api/v1/auth/login', {
      username: 'cashier01', password: 'Password@123',
    }, { skipAuthRefresh: true, sessionLockHeld: true });
    expect(result).not.toHaveProperty('refreshToken');
    expect(useAuthStore.getState()).toMatchObject({
      accessToken: 'access-token',
      user: { username: 'cashier01', fullName: 'Cashier One', avatarUrl: 'https://assets.example/avatar.png' },
    });
    expect(localStorage.getItem('fnb-auth')).toBeNull();
    expect(localStorage.getItem(AUTH_SESSION_EVENT_KEY)).toMatch(/^active:[a-z0-9-]+$/);
    expect(useUiPreferencesStore.getState()).toMatchObject({ theme: 'dark', sidebarWidth: 280 });
    expect(useUiPreferencesStore.getState().columnWidths).toEqual({ orders: { name: 240 } });
  });

  it('should apply the account voice choice on login and default to enabled when none is stored', async () => {
    const buildResponse = (uiPreferences: Record<string, unknown>) => ({
      accessToken: 'access-token',
      user: {
        id: 4,
        employeeId: 2,
        username: 'cashier01',
        isSuperAdmin: false,
        permissions: UserPermissionsSchema.parse({}),
        employee: {
          fullName: 'Cashier One',
          shortName: 'C.One',
          avatarUrl: null,
          position: { id: 1, name: 'Thu Ngân' },
          specialty: null,
        },
        uiPreferences,
      },
    });
    const post = vi.spyOn(apiClient, 'post');

    post.mockResolvedValueOnce(buildResponse({ theme: 'light', voiceAlertEnabled: false }) as never);
    await loginWithCredentials({ username: 'cashier01', password: 'Password@123' });
    expect(localStorage.getItem('fnb-pos-voice-alert')).toBe('false');

    post.mockResolvedValueOnce(buildResponse({ theme: 'light' }) as never);
    await loginWithCredentials({ username: 'cashier02', password: 'Password@123' });
    expect(localStorage.getItem('fnb-pos-voice-alert')).toBe('true');
  });

  it('holds the authenticated identity in memory and clears it upon clearAuth', () => {
    useAuthStore.getState().setAuth({
      accessToken: 'sample-jwt',
      user: {
        id: 1,
        employeeId: 10,
        username: 'admin',
        fullName: 'Admin User',
        isSuperAdmin: true,
        permissions: {} as never,
      },
    });

    expect(useAuthStore.getState().user?.username).toBe('admin');
    expect(localStorage.getItem('fnb-auth')).toBeNull();
    expect(sessionStorage.getItem('fnb-auth')).toBeNull();

    useAuthStore.getState().clearAuth();
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
  });
});
