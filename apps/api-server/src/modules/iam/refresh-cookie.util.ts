import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { LEGACY_REFRESH_COOKIE, refreshCookieName } from '../../common/security/refresh-cookie-name';
import { durationToMilliseconds } from '../../common/utils/duration.util';
import type { EnvConfig } from '../../config/env.config';

const LEGACY_REFRESH_COOKIE_PATH = '/api/v1/auth';

export function buildRefreshCookieOptions(config: ConfigService<EnvConfig, true>): {
  httpOnly: true;
  secure: boolean;
  sameSite: 'strict';
  path: string;
} {
  return {
    httpOnly: true,
    secure: config.get('nodeEnv') === 'production',
    sameSite: 'strict',
    path: config.get('nodeEnv') === 'production' ? '/' : LEGACY_REFRESH_COOKIE_PATH,
  };
}

export function setRefreshCookie(
  response: Response,
  token: string,
  config: ConfigService<EnvConfig, true>,
): void {
  response.cookie(refreshCookieName(config.get('nodeEnv')), token, {
    ...buildRefreshCookieOptions(config),
    maxAge: durationToMilliseconds(config.get('jwtRefreshExpiresIn')),
  });
  clearLegacyCookie(response, config);
}

export function clearRefreshCookie(
  response: Response,
  config: ConfigService<EnvConfig, true>,
): void {
  response.clearCookie(refreshCookieName(config.get('nodeEnv')), buildRefreshCookieOptions(config));
  clearLegacyCookie(response, config);
}

function clearLegacyCookie(response: Response, config: ConfigService<EnvConfig, true>): void {
  if (config.get('nodeEnv') !== 'production') return;
  response.clearCookie(LEGACY_REFRESH_COOKIE, { ...buildRefreshCookieOptions(config), path: LEGACY_REFRESH_COOKIE_PATH });
}
