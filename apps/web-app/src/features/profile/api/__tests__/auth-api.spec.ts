import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AppVersionMismatchError,
  loginWithCredentials,
} from '@/features/profile/api/auth.api';
import { apiClient } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';

describe('auth.api loginWithCredentials', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearAuth();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearAuth();
  });

  it('accepts forward-compatible responses carrying new backend fields without throwing ZodError', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      accessToken: 'fresh-access-token',
      futureAuthField: 'v2',
      user: {
        id: 1,
        employeeId: 1,
        username: 'admin',
        isSuperAdmin: true,
        roleLabel: null,
        permissions: {
          pos: { view: true, configureDevicePrinter: true, brandNewFuturePerm: true },
        },
        employee: {
          fullName: 'Quản trị viên',
          shortName: 'Admin',
          avatarUrl: null,
          position: null,
          specialty: null,
        },
        uiPreferences: {
          theme: 'dark',
          themeFollowStore: true,
          brandNewUiPref: 'enabled',
          sidebarWidth: 260,
          columnWidths: {},
          displayScale: { perPath: {}, brandNewScaleField: 1 },
          navOrder: [],
          navGroupOrder: [],
          sidebarCollapsed: false,
        },
      },
    } as never);

    const res = await loginWithCredentials({ username: 'admin', password: 'Password@123' });
    expect(res.accessToken).toBe('fresh-access-token');
    expect(useAuthStore.getState().user?.username).toBe('admin');
  });

  it('throws friendly AppVersionMismatchError instead of leaking raw Zod JSON when login response is structurally incompatible', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      accessToken: '',
      user: { broken: true },
    } as never);

    await expect(
      loginWithCredentials({ username: 'admin', password: 'Password@123' }),
    ).rejects.toBeInstanceOf(AppVersionMismatchError);
  });
});
