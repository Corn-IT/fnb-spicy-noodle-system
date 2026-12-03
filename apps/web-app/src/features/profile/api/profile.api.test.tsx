import { UserPermissionsSchema } from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { PROFILE_QUERY_KEY, useChangePasswordMutation, useUpdateProfileMutation } from './profile.api';

afterEach(() => {
  vi.restoreAllMocks();
  useAuthStore.getState().clearAuth();
});

it.each(['profile', 'password'] as const)('keeps the next session and profile when an earlier %s mutation finishes', async (kind) => {
  const user = { id: 1, employeeId: 1, username: 'cashier-a', isSuperAdmin: false, permissions: UserPermissionsSchema.parse({}) };
  const nextUser = { ...user, id: 2, employeeId: 2, username: 'cashier-b', fullName: 'Nhân viên B' };
  const previousProfile = { employee: { fullName: 'Nhân viên A', avatarUrl: null } };
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  useAuthStore.getState().setAuth({ accessToken: 'session-a', user });
  let resolveResponse!: (value: unknown) => void;
  const requestStarted = new Promise<void>((resolve) => {
    vi.spyOn(apiClient, kind === 'profile' ? 'put' : 'patch').mockImplementation(() => {
      resolve();
      return new Promise((finish) => { resolveResponse = finish; });
    });
  });
  const { result } = renderHook(() => ({ profile: useUpdateProfileMutation(), password: useChangePasswordMutation() }), { wrapper });

  await act(async () => {
    const pending = kind === 'profile'
      ? result.current.profile.mutateAsync({ fullName: 'Nhân viên A' })
      : result.current.password.mutateAsync({
        currentPassword: 'old-fixture-password', newPassword: 'New-fixture-password-123', confirmPassword: 'New-fixture-password-123',
      });
    const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await requestStarted;
    useAuthStore.getState().setAuth({ accessToken: 'session-b', user: nextUser });
    queryClient.setQueryData(PROFILE_QUERY_KEY, { employee: { fullName: nextUser.fullName } });
    resolveResponse(kind === 'profile' ? previousProfile : { accessToken: 'rotated-a', user: { ...user, ...previousProfile } });
    await assertion;
  });

  expect(queryClient.getQueryData(PROFILE_QUERY_KEY)).toEqual({ employee: { fullName: nextUser.fullName } });
  expect(useAuthStore.getState()).toMatchObject({ accessToken: 'session-b', user: nextUser });
  queryClient.clear();
});
