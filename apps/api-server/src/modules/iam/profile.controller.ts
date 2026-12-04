import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ChangePasswordSchema,
  ConfirmMfaSetupSchema,
  ManageMfaSchema,
  RevokeOwnSessionSchema,
  StartMfaSetupSchema,
  UpdateProfileSchema,
  UpdateUiPreferencesSchema,
  UploadAvatarSchema,
  type AuthPrincipal,
  type ChangePasswordInput,
  type ConfirmMfaSetupInput,
  type ManageMfaInput,
  type MfaChangeResponse,
  type RevokeOwnSessionInput,
  type StartMfaSetupInput,
  type UpdateProfileInput,
  type UpdateUiPreferencesInput,
  type UploadAvatarInput,
} from '@fnb/shared';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { extractClientMeta } from '../../common/security/client-info.util';
import { LEGACY_REFRESH_COOKIE, readRefreshCookie } from '../../common/security/refresh-cookie-name';
import type { EnvConfig } from '../../config/env.config';
import { clearAiSessionsForUser } from '../ai-assistant/ai-session-memory.service';
import { IamService } from './iam.service';
import { clearRefreshCookie, setRefreshCookie } from './refresh-cookie.util';
import type { MfaChangeResult } from './helpers/iam-profile-mfa.helper';
import { assertSessionRequestOrigin } from './session-origin.util';

@Controller('api/v1/profile')
@UseGuards(JwtAuthGuard)
export class ProfileController {
  constructor(
    @Inject(IamService) private readonly iamService: IamService,
    @Inject(ConfigService) private readonly config: ConfigService<EnvConfig, true>,
  ) {}

  @Get()
  getProfile(@CurrentUser('id') userId: number) {
    return this.iamService.getProfile(userId);
  }

  @Post('mfa/setup')
  @HttpCode(HttpStatus.OK)
  startMfaSetup(
    @CurrentUser() actor: AuthPrincipal,
    @Body(new ZodValidationPipe(StartMfaSetupSchema)) body: StartMfaSetupInput,
    @Req() request: Request,
  ) {
    this.assertMfaOrigin(request);
    return this.iamService.startMfaSetup(actor, body);
  }

  @Post('mfa/confirm')
  @HttpCode(HttpStatus.OK)
  async confirmMfaSetup(
    @CurrentUser() actor: AuthPrincipal,
    @Body(new ZodValidationPipe(ConfirmMfaSetupSchema)) body: ConfirmMfaSetupInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MfaChangeResponse> {
    this.assertMfaOrigin(request);
    return this.finishMfaChange(actor.id, response, await this.iamService.confirmMfaSetup(actor, body));
  }

  @Post('mfa/disable')
  @HttpCode(HttpStatus.OK)
  async disableMfa(
    @CurrentUser() actor: AuthPrincipal,
    @Body(new ZodValidationPipe(ManageMfaSchema)) body: ManageMfaInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MfaChangeResponse> {
    this.assertMfaOrigin(request);
    return this.finishMfaChange(actor.id, response, await this.iamService.disableMfa(actor, body));
  }

  @Post('mfa/recovery-codes')
  @HttpCode(HttpStatus.OK)
  async regenerateMfaRecoveryCodes(
    @CurrentUser() actor: AuthPrincipal,
    @Body(new ZodValidationPipe(ManageMfaSchema)) body: ManageMfaInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MfaChangeResponse> {
    this.assertMfaOrigin(request);
    return this.finishMfaChange(actor.id, response, await this.iamService.regenerateMfaRecoveryCodes(actor, body));
  }

  private assertMfaOrigin(request: Request): void {
    const nodeEnv = this.config.get('nodeEnv');
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const hasSessionCookie = Boolean(readRefreshCookie(cookies, nodeEnv) || cookies?.[LEGACY_REFRESH_COOKIE]);
    assertSessionRequestOrigin(request, hasSessionCookie, this.config.get('corsOrigin'), nodeEnv);
  }

  private finishMfaChange(userId: number, response: Response, { refreshToken, ...result }: MfaChangeResult): MfaChangeResponse {
    clearAiSessionsForUser(userId);
    setRefreshCookie(response, refreshToken, this.config);
    return result;
  }

  @Post('session/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeOwnSession(
    @CurrentUser() actor: AuthPrincipal,
    @Body(new ZodValidationPipe(RevokeOwnSessionSchema)) body: RevokeOwnSessionInput,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.iamService.revokeOwnSession(actor, body);
    clearAiSessionsForUser(actor.id);
    clearRefreshCookie(response, this.config);
  }

  @Put()
  updateProfile(
    @CurrentUser('id') userId: number,
    @Body(new ZodValidationPipe(UpdateProfileSchema)) body: UpdateProfileInput,
  ) {
    return this.iamService.updateProfile(userId, body);
  }

  @Put('avatar')
  uploadAvatar(
    @CurrentUser('id') userId: number,
    @Body(new ZodValidationPipe(UploadAvatarSchema)) body: UploadAvatarInput,
  ) {
    return this.iamService.uploadMyAvatar(userId, body);
  }

  @Delete('avatar')
  deleteAvatar(@CurrentUser('id') userId: number) {
    return this.iamService.deleteMyAvatar(userId);
  }

  @Patch('ui-prefs')
  updateUiPreferences(
    @CurrentUser('id') userId: number,
    @Body(new ZodValidationPipe(UpdateUiPreferencesSchema)) body: UpdateUiPreferencesInput,
  ) {
    return this.iamService.updateUiPreferences(userId, body);
  }

  @Patch('password')
  async changePassword(
    @CurrentUser() actor: AuthPrincipal,
    @Body(new ZodValidationPipe(ChangePasswordSchema)) body: ChangePasswordInput,
    @Res({ passthrough: true }) response: Response,
    @Req() request?: Request,
  ) {
    const clientMeta = request ? extractClientMeta(request) : undefined;
    const result = actor.sessionId
      ? await this.iamService.changePassword(actor.id, body, actor.sessionId, clientMeta)
      : await this.iamService.changePassword(actor.id, body);

    if (result && 'refreshToken' in result && result.refreshToken && response) {
      setRefreshCookie(response, result.refreshToken, this.config);
    }
    if (result && 'accessToken' in result && result.accessToken && 'user' in result && result.user) {
      return {
        accessToken: result.accessToken,
        user: result.user,
        message: result.message,
      };
    }
    return { message: result.message };
  }
}
