import { ErrorCodes } from '@fnb/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api-client';

import { LoginPage } from './login-page';

const { mutateAsyncMock } = vi.hoisted(() => ({
  mutateAsyncMock: vi.fn(),
}));

vi.mock('@/features/profile/api/auth.api', () => ({
  useLoginMutation: () => ({ mutateAsync: mutateAsyncMock, isPending: false }),
}));

function CurrentPath() {
  const location = useLocation();
  return <output data-testid="current-path">{location.pathname}</output>;
}

function renderLogin(fromPath?: string) {
  return render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/login',
          state: fromPath ? { from: { pathname: fromPath } } : null,
        },
      ]}
    >
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/rbac" element={<h1>403 — Không đủ quyền truy cập</h1>} />
        <Route path="/pos" element={<h1>Màn hình POS</h1>} />
      </Routes>
      <CurrentPath />
    </MemoryRouter>,
  );
}

async function submitLogin() {
  fireEvent.change(screen.getByLabelText('Tên đăng nhập'), {
    target: { value: 'cashier01' },
  });
  fireEvent.change(screen.getByLabelText('Mật khẩu'), {
    target: { value: 'Password@123' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập Quầy POS' }));
  await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalled());
}

describe('LoginPage return navigation', () => {
  beforeEach(() => {
    mutateAsyncMock.mockReset().mockResolvedValue({});
  });

  it('returns an authenticated user to the originally requested protected route', async () => {
    renderLogin('/rbac');

    await submitLogin();

    expect(await screen.findByRole('heading', { name: '403 — Không đủ quyền truy cập' })).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/rbac');
  });

  it('defaults to POS when login has no protected-route destination', async () => {
    renderLogin();

    await submitLogin();

    expect(await screen.findByRole('heading', { name: 'Màn hình POS' })).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/pos');
  });

  it('ignores protocol-relative destinations and defaults to POS', async () => {
    renderLogin('//outside.example/rbac');

    await submitLogin();

    expect(await screen.findByRole('heading', { name: 'Màn hình POS' })).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/pos');
  });

  it('ignores backslash destinations and defaults to POS', async () => {
    renderLogin('/\\\\outside.example/rbac');

    await submitLogin();

    expect(await screen.findByRole('heading', { name: 'Màn hình POS' })).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/pos');
  });

  it('shows Vietnamese validation messages when username or password are invalid', async () => {
    renderLogin();

    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập Quầy POS' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Vui lòng nhập tên đăng nhập');

    fireEvent.change(screen.getByLabelText('Tên đăng nhập'), {
      target: { value: 'thungan' },
    });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), {
      target: { value: '123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập Quầy POS' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Mật khẩu phải có ít nhất 6 ký tự');
    expect(mutateAsyncMock).not.toHaveBeenCalled();
  });

  it('prompts for the authenticator code and includes it when confirming session takeover', async () => {
    mutateAsyncMock
      .mockRejectedValueOnce(new ApiClientError({ statusCode: 401, error: 'Unauthorized',
        code: ErrorCodes.AUTH_MFA_REQUIRED, message: 'Nhập mã xác thực' }))
      .mockRejectedValueOnce(new ApiClientError({ statusCode: 409, error: 'Conflict',
        code: ErrorCodes.AUTH_SESSION_CONFLICT_ONLINE, message: 'Phiên đang trực tuyến' }));
    renderLogin();
    await submitLogin();
    fireEvent.change(await screen.findByLabelText('Mã xác thực 6 chữ số'), { target: { value: ' 123 456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập Quầy POS' }));
    fireEvent.click(await screen.findByTestId('confirm-force-login-btn'));

    expect(mutateAsyncMock.mock.calls).toEqual([
      [{ username: 'cashier01', password: 'Password@123' }],
      [{ username: 'cashier01', password: 'Password@123', totpCode: '123456' }],
      [{ username: 'cashier01', password: 'Password@123', totpCode: '123456', force: true }],
    ]);
    expect(await screen.findByRole('heading', { name: 'Màn hình POS' })).toBeInTheDocument();
  });

  it('immediately opens POS with a recovery code and sends only the selected factor', async () => {
    mutateAsyncMock.mockRejectedValueOnce(new ApiClientError({
      statusCode: 401, error: 'Unauthorized', code: ErrorCodes.AUTH_MFA_REQUIRED, message: 'Nhập mã xác thực',
    })).mockResolvedValueOnce({ recoveryExpiresAt: '2026-12-04T03:42:00.000Z' });
    renderLogin();
    await submitLogin();
    fireEvent.click(await screen.findByRole('button', { name: 'Dùng mã dự phòng' }));
    expect(screen.queryByLabelText('Mã xác thực 6 chữ số')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mã dự phòng'), { target: { value: '89abcde0-89abcde0-89abcde0-89abcde0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập Quầy POS' }));

    expect(await screen.findByRole('heading', { name: 'Màn hình POS' })).toBeInTheDocument();
    expect(mutateAsyncMock).toHaveBeenLastCalledWith({
      username: 'cashier01', password: 'Password@123', recoveryCode: '89ABCDE0-89ABCDE0-89ABCDE0-89ABCDE0',
    });
  });

});
