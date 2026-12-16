import {
  ChangePasswordSchema,
  MfaChangeResponseSchema,
  MfaSetupSchema,
  type ConfirmMfaSetupInput,
  type ManageMfaInput,
  type MfaChangeResponse,
  type StartMfaSetupInput,
  type AuthResponse,
  type ChangePasswordInput,
  type ChangePasswordResponse,
  type ProfileResponse,
  type RevokeOwnSessionInput,
  type UpdateProfileInput,
  UpdateProfileSchema,
  type UpdateUiPreferencesInput,
  UpdateUiPreferencesSchema,
  type UiPreferences,
  type UploadAvatarInput,
  UploadAvatarSchema,
} from '@fnb/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '@/lib/api-client';
import { changeBrowserSession } from '@/lib/browser-session-lock';
import { clearBrowserSession } from '@/lib/clear-browser-session';
import { publishAuthSessionEvent, useAuthStore } from '@/stores/auth.store';

export type JoinedUserProfile = ProfileResponse;
export type ChangePasswordResult = { message: string } | ChangePasswordResponse;

export const PROFILE_QUERY_KEY = ['profile', 'me'] as const;

export async function getMyProfile(): Promise<JoinedUserProfile> {
  return apiClient.get<JoinedUserProfile>('/api/v1/profile');
}

export async function updateMyProfile(
  input: UpdateProfileInput,
): Promise<JoinedUserProfile> {
  const validated = UpdateProfileSchema.parse(input);
  return apiClient.put<JoinedUserProfile>('/api/v1/profile', validated);
}

export async function uploadMyAvatar(
  input: UploadAvatarInput,
): Promise<JoinedUserProfile> {
  const validated = UploadAvatarSchema.parse(input);
  return apiClient.put<JoinedUserProfile>('/api/v1/profile/avatar', validated);
}

export async function deleteMyAvatar(): Promise<JoinedUserProfile> {
  return apiClient.delete<JoinedUserProfile>('/api/v1/profile/avatar');
}

export async function patchMyUiPreferences(
  input: UpdateUiPreferencesInput,
): Promise<UiPreferences> {
  const validated = UpdateUiPreferencesSchema.parse(input);
  return apiClient.patch<UiPreferences>('/api/v1/profile/ui-prefs', validated);
}

export function useMyProfileQuery() {
  const accessToken = useAuthStore((state) => state.accessToken);
  return useQuery({
    queryKey: PROFILE_QUERY_KEY,
    queryFn: getMyProfile,
    enabled: Boolean(accessToken),
  });
}

function syncUpdatedProfileToCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  updated: JoinedUserProfile,
) {
  queryClient.setQueryData(PROFILE_QUERY_KEY, updated);
  useAuthStore.getState().updateUser({
    fullName: updated.employee.fullName,
    avatarUrl: updated.employee.avatarUrl,
  });
  void queryClient.invalidateQueries({ queryKey: ['employees'] });
  void queryClient.invalidateQueries({ queryKey: ['users'] });
  void queryClient.invalidateQueries({ queryKey: ['schedules'] });
  void queryClient.invalidateQueries({ queryKey: ['payroll'] });
}

async function applyInCurrentSession<T>(request: () => Promise<T>, apply: (result: T) => void): Promise<T> {
  const revision = useAuthStore.getState().sessionRevision;
  const result = await request();
  if (useAuthStore.getState().sessionRevision !== revision) {
    throw new DOMException('Session changed', 'AbortError');
  }
  apply(result);
  return result;
}

export function useUpdateProfileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateProfileInput) => applyInCurrentSession(
      () => updateMyProfile(input), (updated) => syncUpdatedProfileToCaches(queryClient, updated),
    ),
  });
}

export function useUploadAvatarMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UploadAvatarInput) => applyInCurrentSession(
      () => uploadMyAvatar(input), (updated) => syncUpdatedProfileToCaches(queryClient, updated),
    ),
  });
}

export function useDeleteAvatarMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => applyInCurrentSession(
      deleteMyAvatar, (updated) => syncUpdatedProfileToCaches(queryClient, updated),
    ),
  });
}

export function changeMyPassword(input: ChangePasswordInput): Promise<ChangePasswordResult> {
  return changeBrowserSession((options) => applyInCurrentSession(
    () => apiClient.patch<ChangePasswordResult>('/api/v1/profile/password', ChangePasswordSchema.parse(input), options),
    (result) => {
      if (!result || !('accessToken' in result)) return;
      const nextUser: AuthResponse['user'] = result.user;
      useAuthStore.getState().setAuth({
        accessToken: result.accessToken,
        user: {
          id: nextUser.id,
          employeeId: nextUser.employeeId,
          username: nextUser.username,
          fullName: nextUser.employee.fullName,
          avatarUrl: nextUser.employee.avatarUrl,
          isSuperAdmin: nextUser.isSuperAdmin,
          ...(nextUser.isSystemAccount ? { isSystemAccount: true } : {}),
          permissions: nextUser.permissions,
        },
      });
      publishAuthSessionEvent('active');
    },
  ));
}

export function useChangePasswordMutation() {
  return useMutation({ mutationFn: changeMyPassword });
}

export function startMyMfaSetup(input: StartMfaSetupInput) {
  return applyInCurrentSession(async () => MfaSetupSchema.parse(
    await apiClient.post('/api/v1/profile/mfa/setup', input, { skipAuthRefresh: true }),
  ), () => undefined);
}

export function changeMyMfa(
  change: { kind: 'confirm'; input: ConfirmMfaSetupInput } |
    { kind: 'disable' | 'recovery-codes'; input: ManageMfaInput },
  queryClient: QueryClient,
) {
  return changeBrowserSession(async (options) => {
    const result = await applyInCurrentSession(async () => MfaChangeResponseSchema.parse(
      await apiClient.post<MfaChangeResponse>(`/api/v1/profile/mfa/${change.kind}`, change.input, {
        ...options,
        skipAuthRefresh: true,
      }),
    ), ({ accessToken, user, mfa }) => {
      const current = useAuthStore.getState();
      if (current.user?.id !== user.id) throw new DOMException('Session changed', 'AbortError');
      current.setAuth({
        accessToken,
        user: {
          id: user.id,
          employeeId: user.employeeId,
          username: user.username,
          fullName: user.employee.fullName,
          avatarUrl: user.employee.avatarUrl,
          isSuperAdmin: user.isSuperAdmin,
          ...(user.isSystemAccount ? { isSystemAccount: true } : {}),
          permissions: user.permissions,
        },
      });
      publishAuthSessionEvent('active');
      void queryClient.cancelQueries({ queryKey: PROFILE_QUERY_KEY }, { revert: false });
      queryClient.setQueryData<JoinedUserProfile>(PROFILE_QUERY_KEY, (profile) => profile?.id === user.id
        ? { ...profile, mfa, session: profile.session ? { ...profile.session, requiresTotpToRevoke: mfa.enabled } : profile.session }
        : profile);
      void queryClient.invalidateQueries({ queryKey: PROFILE_QUERY_KEY });
    });
    return { recoveryCodes: result.recoveryCodes, revision: useAuthStore.getState().sessionRevision };
  });
}

export function revokeMySession(input: RevokeOwnSessionInput, queryClient: QueryClient): Promise<void> {
  return changeBrowserSession(async (options) => {
    const revision = useAuthStore.getState().sessionRevision;
    await apiClient.post<void>('/api/v1/profile/session/revoke', input, options);
    const current = useAuthStore.getState();
    if (!current.user || current.sessionRevision === revision) clearBrowserSession(queryClient);
  });
}
