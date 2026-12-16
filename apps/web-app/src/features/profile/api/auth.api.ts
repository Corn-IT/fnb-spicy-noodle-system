import {
  AuthResponseSchema,
  LoginRequestSchema,
  type AuthResponse,
  type LoginRequest,
} from '@fnb/shared';
import { useState } from 'react';

import { apiClient } from '@/lib/api-client';
import { changeBrowserSession } from '@/lib/browser-session-lock';
import { publishAuthSessionEvent, useAuthStore } from '@/stores/auth.store';
import { useUiPreferencesStore } from '@/stores/ui-preferences.store';

export type LoginApiResult = AuthResponse;

export class AppVersionMismatchError extends Error {
  constructor(
    message = 'Phiên bản trình duyệt đã cũ so với máy chủ. Vui lòng tải lại trang và đăng nhập lại.',
  ) {
    super(message);
    this.name = 'AppVersionMismatchError';
  }
}

export async function loginWithCredentials(input: LoginRequest): Promise<LoginApiResult> {
  const validated = LoginRequestSchema.parse(input);
  return changeBrowserSession(async (options) => {
    const rawResponse = await apiClient.post<AuthResponse>('/api/v1/auth/login', validated, {
      ...options,
      skipAuthRefresh: true,
    });

    const parsed = AuthResponseSchema.safeParse(rawResponse);
    if (!parsed.success) {
      throw new AppVersionMismatchError();
    }
    const response = parsed.data;

    useAuthStore.getState().setAuth({
      accessToken: response.accessToken,
      user: {
        id: response.user.id,
        employeeId: response.user.employeeId,
        username: response.user.username,
        fullName: response.user.employee.fullName,
        avatarUrl: response.user.employee.avatarUrl,
        isSuperAdmin: response.user.isSuperAdmin,
        ...(response.user.isSystemAccount ? { isSystemAccount: true } : {}),
        permissions: response.user.permissions,
      },
    }, { credentialLogin: true });

    // Login always takes the server's values, even if an earlier session left unsent local changes.
    useUiPreferencesStore.getState().hydrateFromServer(response.user.uiPreferences, { force: true });
    publishAuthSessionEvent('active');

    return response;
  }, { credentialLogin: true });
}

export function useLoginMutation() {
  const [isPending, setIsPending] = useState(false);

  async function mutateAsync(input: LoginRequest) {
    setIsPending(true);
    try {
      return await loginWithCredentials(input);
    } finally {
      setIsPending(false);
    }
  }

  return { mutateAsync, isPending };
}
