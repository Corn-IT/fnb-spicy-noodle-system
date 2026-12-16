import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ErrorCodes,
  LoginRequestSchema,
  RefreshRequestSchema,
  type AuthPrincipal,
  type AuthResponse,
  type LoginRequest,
  type RefreshRequest,
} from '@fnb/shared';
import type { Request, Response } from 'express';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { markRequestAsSystemAccount } from '../../common/context/request-context';
import { recordSessionAudit } from '../../common/audit/session-audit.util';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { extractClientMeta } from '../../common/security/client-info.util';
import { LEGACY_REFRESH_COOKIE, readRefreshCookie } from '../../common/security/refresh-cookie-name';
import { extractTokenSessionId } from '../../common/security/session-validation.util';
import { STAFF_ACCESS_AUDIENCE, STAFF_REFRESH_AUDIENCE } from '../../common/security/token-keys';
import type { EnvConfig } from '../../config/env.config';
import { clearAiSessionsForUser } from '../ai-assistant/ai-session-memory.service';
import { IamService } from './iam.service';
import {
  clearRefreshCookie,
  setRefreshCookie,
} from './refresh-cookie.util';
import { assertSessionRequestOrigin } from './session-origin.util';

type CookieRequest = Request & { cookies?: Record<string, unknown> };
type LogoutSession = { userId: number; sessionId: string };

@Controller('api/v1/auth')
export class IamController {
  constructor(
    @Inject(IamService) private readonly iamService: IamService,
    @Inject(ConfigService) private readonly config: ConfigService<EnvConfig, true>,
    @Optional() @Inject(JwtService) private readonly jwtService?: JwtService,
    @Optional() @Inject(AuditLogService) private readonly auditLog?: AuditLogService,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(LoginRequestSchema)) body: LoginRequest,
    @Res({ passthrough: true }) response: Response,
    @Req() request?: CookieRequest,
  ): Promise<AuthResponse> {
    this.assertOrigin(request);
    const clientMeta = request ? extractClientMeta(request) : undefined;
    const result = await this.iamService.login(body, clientMeta);
    setRefreshCookie(response, result.refreshToken, this.config);
    return { accessToken: result.accessToken, user: result.user, ...(result.recoveryExpiresAt ? { recoveryExpiresAt: result.recoveryExpiresAt } : {}) };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() request: CookieRequest,
    @Body(new ZodValidationPipe(RefreshRequestSchema)) body: RefreshRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    this.assertOrigin(request);
    const refreshToken = readRefreshCookie(request.cookies, this.config.get('nodeEnv')) ?? body.refreshToken;
    if (!refreshToken) {
      throw new UnauthorizedException({
        code: ErrorCodes.AUTH_TOKEN_MISSING,
        message: 'Yêu cầu refresh token để làm mới phiên đăng nhập',
      });
    }
    const result = await this.iamService.refreshAccessToken(refreshToken);
    setRefreshCookie(response, result.refreshToken, this.config);
    return { accessToken: result.accessToken, user: result.user, ...(result.recoveryExpiresAt ? { recoveryExpiresAt: result.recoveryExpiresAt } : {}) };
  }

  @Post('session/activity')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async recordSessionActivity(@CurrentUser() actor: AuthPrincipal): Promise<void> {
    await this.iamService.recordSessionActivity(actor);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Res({ passthrough: true }) response: Response,
    @Req() request?: CookieRequest,
  ): Promise<void> {
    this.assertOrigin(request);
    const sessionInfo = await this.extractLogoutSessionInfo(request);
    clearRefreshCookie(response, this.config);
    if (sessionInfo) {
      clearAiSessionsForUser(sessionInfo.userId);
      if (typeof this.iamService.logout === 'function') {
        const clientMeta = request ? extractClientMeta(request) : undefined;
        await this.iamService.logout(sessionInfo, clientMeta);
      }
    } else {
      await recordSessionAudit(this.auditLog, 'LOGOUT', 'NOOP', 'NO_SESSION_CREDENTIAL');
    }
  }

  private assertOrigin(request?: CookieRequest): void {
    const nodeEnv = this.config.get('nodeEnv');
    const cookies = request?.cookies;
    const hasSessionCookie = Boolean(readRefreshCookie(cookies, nodeEnv) || cookies?.[LEGACY_REFRESH_COOKIE]);
    assertSessionRequestOrigin(request, hasSessionCookie, this.config.get('corsOrigin'), nodeEnv);
  }

  private async extractLogoutSessionInfo(request?: CookieRequest): Promise<LogoutSession | null> {
    if (!request) return null;

    const authorization = request.headers?.authorization;
    const accessToken = typeof authorization === 'string' ? /^Bearer\s+(\S+)$/i.exec(authorization)?.[1] : undefined;
    const refreshToken = readRefreshCookie(request.cookies, this.config.get('nodeEnv'));
    const [accessSession, cookieSession] = await Promise.all([
      this.verifyLogoutCredential(accessToken, 'access'),
      this.verifyLogoutCredential(refreshToken, 'refresh'),
    ]);

    if (accessSession && cookieSession &&
        (accessSession.userId !== cookieSession.userId || accessSession.sessionId !== cookieSession.sessionId)) {
      if (typeof this.iamService.isSystemAccountUser === 'function') {
        const [accessSys, cookieSys] = await Promise.all([
          this.iamService.isSystemAccountUser(accessSession.userId),
          this.iamService.isSystemAccountUser(cookieSession.userId),
        ]);
        if (accessSys || cookieSys) {
          markRequestAsSystemAccount();
        }
      }
      throw new ConflictException({
        code: ErrorCodes.AUTH_SESSION_COOKIE_MISMATCH,
        message: 'Trình duyệt đang dùng phiên đăng nhập khác. Phiên đó vẫn hoạt động.',
      });
    }
    return accessSession ?? cookieSession;
  }

  private async verifyLogoutCredential(
    token: string | undefined,
    type: 'access' | 'refresh',
  ): Promise<LogoutSession | null> {
    if (!token || !this.jwtService) return null;
    try {
      const claims = await this.jwtService.verifyAsync<{
        sub?: unknown;
        sid?: unknown;
        tokenType?: unknown;
      }>(token, {
        audience: type === 'access' ? STAFF_ACCESS_AUDIENCE : STAFF_REFRESH_AUDIENCE,
        ignoreExpiration: true,
      });
      const userId = typeof claims.sub === 'number' ? claims.sub : Number(claims.sub);
      const sessionId = extractTokenSessionId(claims);
      if (claims.tokenType === type && sessionId && Number.isSafeInteger(userId) && userId >= 1) {
        return { userId, sessionId };
      }
    } catch {
      // Logout can proceed using the other credential if this token is invalid.
    }
    return null;
  }
}
