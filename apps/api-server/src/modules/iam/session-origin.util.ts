import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { ErrorCodes } from '@fnb/shared';
import { isAllowedCorsOrigin, parseAllowedCorsOrigins } from '../../common/security/cors-origin.util';

export function assertSessionRequestOrigin(
  request: Request | undefined,
  hasSessionCookie: boolean,
  configuredOrigins: string | undefined,
  nodeEnv: string,
): void {
  const origin = request?.headers?.origin;
  const fetchSite = request?.headers?.['sec-fetch-site'];
  if (origin === undefined && !hasSessionCookie && fetchSite === undefined) return;
  const parsed = typeof origin === 'string' ? URL.parse(origin) : null;
  if (parsed && parsed.origin === origin && (parsed.protocol === 'https:' || parsed.protocol === 'http:')
      && isAllowedCorsOrigin(origin, parseAllowedCorsOrigins(configuredOrigins), nodeEnv)) return;
  throw new ForbiddenException({
    code: ErrorCodes.AUTH_ORIGIN_NOT_ALLOWED,
    message: 'Nguồn yêu cầu không được phép thao tác với phiên đăng nhập.',
  });
}
