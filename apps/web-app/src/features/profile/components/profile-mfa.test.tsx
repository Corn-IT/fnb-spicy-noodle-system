import { AuthUserSchema, UserPermissionsSchema } from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { PROFILE_QUERY_KEY } from '../api/profile.api';
import { ProfileMfa } from './profile-mfa';

const status = { enabled: false, recoveryCodesRemaining: 0, recoveryExpiresAt: null };
const user = {
  id: 1, employeeId: 1, username: 'fixture', isSuperAdmin: false, permissions: UserPermissionsSchema.parse({}),
};
const result = {
  accessToken: 'fixture-new-session',
  user: AuthUserSchema.parse({
    ...user,
    uiPreferences: {},
    employee: { fullName: 'Nhân viên thử', shortName: 'Thử', avatarUrl: null, position: null, specialty: null },
  }),
  mfa: { ...status, enabled: true, recoveryCodesRemaining: 1 },
  recoveryCodes: ['89ABCDE0-89ABCDE0-89ABCDE0-89ABCDE0'],
};
const setup = {
  challenge: 'a'.repeat(64), setupKey: 'ABCDEFGHIJKLMNOP234567ABCDEFGHIJ',
  otpAuthUri: 'otpauth://totp/FnB:fixture?secret=ABCDEFGHIJKLMNOP234567ABCDEFGHIJ',
  expiresAt: '2099-01-01T00:00:00.000Z',
};

afterEach(() => {
  vi.restoreAllMocks();
  useAuthStore.getState().clearAuth();
});

async function openSetup(queryClient: QueryClient) {
  useAuthStore.getState().setAuth({ accessToken: 'fixture-original-session', user });
  queryClient.setQueryData(PROFILE_QUERY_KEY, { id: user.id, mfa: status });
  render(<QueryClientProvider client={queryClient}><ProfileMfa status={status} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Bật xác thực hai bước' }));
  fireEvent.change(screen.getByLabelText('Mật khẩu hiện tại'), { target: { value: 'synthetic-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  return screen.findByLabelText('Mã 6 chữ số từ ứng dụng vừa thiết lập');
}

it('displays newly issued codes only after session rotation and keeps them out of query data', async () => {
  const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce(setup).mockResolvedValueOnce(result);
  const queryClient = new QueryClient();
  const input = await openSetup(queryClient);
  expect(screen.getByAltText('Mã QR thiết lập ứng dụng xác thực')).toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/));

  fireEvent.change(input, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thiết lập' }));

  expect(await screen.findByText(result.recoveryCodes[0]!)).toBeInTheDocument();
  expect(useAuthStore.getState().accessToken).toBe(result.accessToken);
  expect(queryClient.getQueryData(PROFILE_QUERY_KEY)).toEqual({ id: user.id, mfa: result.mfa });
  expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
  expect(post).toHaveBeenLastCalledWith(
    '/api/v1/profile/mfa/confirm', { challenge: setup.challenge, newTotpCode: '123456' },
    expect.objectContaining({ sessionLockHeld: true, skipAuthRefresh: true }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Đã lưu mã' }));
  expect(screen.queryByText(result.recoveryCodes[0]!)).not.toBeInTheDocument();
});

it('discards MFA codes when confirmation finishes after a switch to another account', async () => {
  let finish!: (response: typeof result) => void;
  const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce(setup)
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const queryClient = new QueryClient();
  const input = await openSetup(queryClient);
  fireEvent.change(input, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thiết lập' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  const otherAccount = { ...user, id: 2, employeeId: 2, username: 'other-fixture' };
  await act(async () => {
    useAuthStore.getState().setAuth({ accessToken: 'other-session', user: otherAccount });
    queryClient.setQueryData(PROFILE_QUERY_KEY, { id: otherAccount.id, mfa: status });
    finish(result);
  });
  expect(screen.queryByText(result.recoveryCodes[0]!)).not.toBeInTheDocument();
  expect(screen.queryByText(setup.setupKey)).not.toBeInTheDocument();
  expect(useAuthStore.getState()).toMatchObject({ user: otherAccount, accessToken: 'other-session' });
  expect(queryClient.getQueryData(PROFILE_QUERY_KEY)).toEqual({ id: otherAccount.id, mfa: status });
});
