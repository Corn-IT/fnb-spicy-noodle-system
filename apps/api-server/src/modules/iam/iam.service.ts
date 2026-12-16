import {
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  type AuthPrincipal,
  type AuthUser,
  type ChangePasswordInput,
  type ConfirmMfaSetupInput,
  type CreateUserInput,
  type LoginRequest,
  type ManageMfaInput,
  type ProfileResponse,
  type ResetUserPasswordInput,
  type RevokeOwnSessionInput,
  type StartMfaSetupInput,
  type UiPreferences,
  type UpdatePermissionsInput,
  type UpdateProfileInput,
  type UpdateUiPreferencesInput,
  type UpdateUserAccountInput,
  type UploadAvatarInput,
  type UserAdminRecord,
  type UserListQuery,
  type UserListResponse,
  type UserSessionHistoryResponse,
} from '@fnb/shared';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { type ClientMeta } from '../../common/security/client-info.util';
import { type SupportedImageMime } from '../../common/utils/image-binary.util';
import type { EnvConfig } from '../../config/env.config';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';
import {
  changePasswordHelper,
  deleteMyAvatarHelper,
  getProfileHelper,
  getPublicAvatarBinaryHelper,
  updateProfileHelper,
  updateUiPreferencesHelper,
  uploadMyAvatarHelper,
} from './helpers/iam-profile.helper';
import {
  getUserSessionHistoryHelper,
  loginHelper,
  logoutHelper,
  recordStaffSessionActivity,
  refreshAccessTokenHelper,
  revokeOwnSessionHelper,
  revokeUserSessionHelper,
} from './helpers/iam-session.helper';
import type { IamRuntimeDeps, LoginResult } from './helpers/iam-shared.helper';
import { confirmMfaSetupHelper, manageMfaHelper, startMfaSetupHelper } from './helpers/iam-profile-mfa.helper';
import {
  createUserHelper,
  listUsersHelper,
  resetUserPasswordHelper,
  updateUserAccountHelper,
  updateUserPermissionsHelper,
} from './helpers/iam-users.helper';

@Injectable()
export class IamService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(ConfigService) private readonly config: ConfigService<EnvConfig, true>,
    @Optional() @Inject(AuditLogService) private readonly auditLogService?: AuditLogService,
    @Optional() @Inject(PosSocketGateway) private readonly posSocketGateway?: PosSocketGateway,
  ) {}

  private get deps(): IamRuntimeDeps {
    return {
      prisma: this.prisma,
      jwtService: this.jwtService,
      config: this.config,
      auditLogService: this.auditLogService,
      posSocketGateway: this.posSocketGateway,
    };
  }

  async login(input: LoginRequest, clientMeta?: ClientMeta): Promise<LoginResult> {
    return loginHelper(this.deps, input, clientMeta);
  }

  async refreshAccessToken(refreshToken: string): Promise<LoginResult> {
    return refreshAccessTokenHelper(this.deps, refreshToken);
  }

  async recordSessionActivity(actor: AuthPrincipal): Promise<void> {
    await recordStaffSessionActivity(this.deps, actor);
  }

  async logout(
    session: { userId?: number; sessionId?: string | null } | null,
    clientMeta?: ClientMeta,
  ): Promise<void> {
    return logoutHelper(this.deps, session, clientMeta);
  }

  async isSystemAccountUser(userId: number): Promise<boolean> {
    if (typeof this.prisma.user?.findUnique !== 'function') return false;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isSystemAccount: true },
    });
    return Boolean(user?.isSystemAccount);
  }

  async revokeUserSession(
    targetUserId: number,
    actor: AuthPrincipal,
    clientMeta?: ClientMeta,
  ): Promise<{ revoked: boolean; userId: number }> {
    return revokeUserSessionHelper(this.deps, targetUserId, actor, clientMeta);
  }

  async revokeOwnSession(actor: AuthPrincipal, input: RevokeOwnSessionInput): Promise<void> {
    return revokeOwnSessionHelper(this.deps, actor, input);
  }

  async getUserSessionHistory(targetUserId: number, limit = 5): Promise<UserSessionHistoryResponse> {
    return getUserSessionHistoryHelper(this.deps, targetUserId, limit);
  }

  async listUsers(input: UserListQuery): Promise<UserListResponse> {
    return listUsersHelper(this.deps, input);
  }

  async createUser(input: CreateUserInput, actor?: AuthPrincipal): Promise<UserAdminRecord> {
    return createUserHelper(this.deps, input, actor);
  }

  async updateUserAccount(
    id: number,
    input: UpdateUserAccountInput,
    actor?: AuthPrincipal,
  ): Promise<UserAdminRecord> {
    return updateUserAccountHelper(this.deps, id, input, actor);
  }

  async updateUserPermissions(id: number, input: UpdatePermissionsInput, actor?: AuthPrincipal): Promise<UserAdminRecord> {
    return updateUserPermissionsHelper(this.deps, id, input, actor);
  }

  async resetUserPassword(id: number, input: ResetUserPasswordInput, actor?: AuthPrincipal): Promise<{ message: string }> {
    return resetUserPasswordHelper(this.deps, id, input, actor);
  }

  async getProfile(userId: number): Promise<ProfileResponse> {
    return getProfileHelper(this.deps, userId);
  }

  startMfaSetup(actor: AuthPrincipal, input: StartMfaSetupInput) {
    return startMfaSetupHelper(this.deps, actor, input);
  }

  confirmMfaSetup(actor: AuthPrincipal, input: ConfirmMfaSetupInput) {
    return confirmMfaSetupHelper(this.deps, actor, input);
  }

  disableMfa(actor: AuthPrincipal, input: ManageMfaInput) {
    return manageMfaHelper(this.deps, actor, input, 'DISABLE');
  }

  regenerateMfaRecoveryCodes(actor: AuthPrincipal, input: ManageMfaInput) {
    return manageMfaHelper(this.deps, actor, input, 'REGENERATE_CODES');
  }

  async updateProfile(userId: number, input: UpdateProfileInput): Promise<ProfileResponse> {
    return updateProfileHelper(this.deps, userId, input);
  }

  async uploadMyAvatar(userId: number, rawInput: UploadAvatarInput): Promise<ProfileResponse> {
    return uploadMyAvatarHelper(this.deps, userId, rawInput);
  }

  async deleteMyAvatar(userId: number): Promise<ProfileResponse> {
    return deleteMyAvatarHelper(this.deps, userId);
  }

  async getPublicAvatarBinary(employeeId: number): Promise<{ buffer: Buffer; mime: SupportedImageMime }> {
    return getPublicAvatarBinaryHelper(this.deps, employeeId);
  }

  async changePassword(
    userId: number,
    input: ChangePasswordInput,
    actorSessionId?: string | null,
    clientMeta?: ClientMeta,
  ): Promise<{ accessToken?: string; refreshToken?: string; user?: AuthUser; message: string }> {
    return changePasswordHelper(this.deps, userId, input, actorSessionId, clientMeta);
  }

  async updateUiPreferences(userId: number, input: UpdateUiPreferencesInput): Promise<UiPreferences> {
    return updateUiPreferencesHelper(this.deps, userId, input);
  }
}
