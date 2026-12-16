import {
  Body,
  Controller,
  ForbiddenException,
  Inject,
  Optional,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ErrorCodes,
  ReportClientErrorRequestSchema,
  SubmitErrorNoteRequestSchema,
  type AuthPrincipal,
  type ReportClientErrorRequest,
  type ReportClientErrorResponse,
  type SubmitErrorNoteRequest,
  type SubmitErrorNoteResponse,
} from '@fnb/shared';
import type { Request } from 'express';
import { markRequestAsSystemAccount } from '../../common/context/request-context';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PrismaService } from '../../common/prisma/prisma.service';
import { extractClientIp } from '../../common/security/client-info.util';
import { isAllowedCorsOrigin, parseAllowedCorsOrigins } from '../../common/security/cors-origin.util';
import { assertActiveSessionMatches, extractTokenSessionId } from '../../common/security/session-validation.util';
import { STAFF_ACCESS_AUDIENCE } from '../../common/security/token-keys';
import type { EnvConfig } from '../../config/env.config';
import { ErrorTrackingService, type ClientErrorActorContext } from './error-tracking.service';

@Controller('api/v1/telemetry')
export class TelemetryController {
  constructor(
    @Inject(ErrorTrackingService) private readonly errorTracking: ErrorTrackingService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(JwtService) private readonly jwtService?: JwtService,
    @Optional() @Inject(ConfigService) private readonly config?: ConfigService<EnvConfig, true>,
  ) {}

  @Post('client-errors')
  async reportClientError(
    @Body(new ZodValidationPipe(ReportClientErrorRequestSchema)) body: ReportClientErrorRequest,
    @Req() request: Request,
  ): Promise<ReportClientErrorResponse> {
    this.assertAllowedTelemetryOrigin(request);

    const actor = await this.resolveOptionalActor(request, body.pageUrl);
    return this.errorTracking.captureClientError(body, actor);
  }

  @Post('error-notes')
  @UseGuards(JwtAuthGuard)
  async submitErrorNote(
    @Body(new ZodValidationPipe(SubmitErrorNoteRequestSchema)) body: SubmitErrorNoteRequest,
    @CurrentUser() user: AuthPrincipal,
  ): Promise<SubmitErrorNoteResponse> {
    return this.errorTracking.attachStaffNote(body, user);
  }

  private assertAllowedTelemetryOrigin(request: Request): void {
    const secFetchSite = String(request.headers['sec-fetch-site'] ?? '').trim().toLowerCase();
    if (secFetchSite === 'cross-site') {
      throw new ForbiddenException({
        code: ErrorCodes.AUTH_ORIGIN_NOT_ALLOWED,
        message: 'Yêu cầu telemetry không hợp lệ từ nguồn ngoài',
      });
    }

    const rawOrigin = typeof request.headers.origin === 'string'
      ? request.headers.origin
      : this.extractRefererOrigin(request.headers.referer);
    if (!rawOrigin) {
      return;
    }

    const nodeEnv = this.config?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV ?? 'development';
    const configuredCors =
      this.config?.get('corsOrigin', { infer: true }) ??
      process.env.FNB_CORS_ORIGIN ??
      process.env.CORS_ORIGIN ??
      'http://localhost:5173';
    const allowedOrigins = parseAllowedCorsOrigins(configuredCors);

    if (!isAllowedCorsOrigin(rawOrigin, allowedOrigins, nodeEnv)) {
      throw new ForbiddenException({
        code: ErrorCodes.AUTH_ORIGIN_NOT_ALLOWED,
        message: 'Origin không được phép gửi telemetry',
      });
    }
  }

  private extractRefererOrigin(referer: unknown): string | undefined {
    if (typeof referer !== 'string' || !referer.trim()) return undefined;
    try {
      return new URL(referer).origin;
    } catch {
      return undefined;
    }
  }

  private async resolveOptionalActor(
    request: Request,
    pageUrl: string,
  ): Promise<ClientErrorActorContext> {
    const clientIp = extractClientIp(request);
    const userAgent = typeof request.headers['user-agent'] === 'string'
      ? request.headers['user-agent']
      : null;

    const cleanPageUrl = pageUrl.split('?')[0]?.trim() ?? '';
    const isQrPage = cleanPageUrl === '/qr' || cleanPageUrl.startsWith('/qr/') || cleanPageUrl.startsWith('/q/');

    const authorization = request.headers.authorization;
    const match = typeof authorization === 'string' ? /^Bearer\s+(\S+)$/i.exec(authorization) : null;

    if (match?.[1] && this.jwtService) {
      try {
        const payload = await this.jwtService.verifyAsync<{ sub?: unknown; tokenType?: unknown; sid?: unknown }>(
          match[1],
          { audience: STAFF_ACCESS_AUDIENCE },
        );
        const userId = typeof payload.sub === 'number' ? payload.sub : Number(payload.sub);
        if (payload.tokenType === 'access' && Number.isSafeInteger(userId) && userId >= 1) {
          const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: {
              id: true,
              username: true,
              isSuperAdmin: true,
              isSystemAccount: true,
              roleLabel: true,
              isActive: true,
              activeSessionId: true,
              activeSessionAt: true,
              activeSessionActivityAt: true,
              activeSessionMfaVerified: true,
              mfaSecretEncrypted: true,
              lastRevokedNotice: true,
            },
          });
          if (user?.isSystemAccount) {
            markRequestAsSystemAccount();
          }
          if (user?.isActive) {
            const tokenSid = extractTokenSessionId(payload);
            assertActiveSessionMatches(user, tokenSid);
            return {
              actorType: 'STAFF',
              actorUserId: user.id,
              actorUsername: user.username,
              actorRole: user.isSuperAdmin ? 'Super Admin' : user.roleLabel ?? 'Nhân viên',
              isSystemAccount: Boolean(user.isSystemAccount),
              clientIp,
              userAgent,
            };
          }
        }
      } catch {
        // Optional staff token failed/expired; fall back safely without throwing 401
      }
    }

    return {
      actorType: isQrPage ? 'QR_GUEST' : 'ANONYMOUS',
      clientIp,
      userAgent,
    };
  }
}
