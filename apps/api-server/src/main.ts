import { POS_PUSH_ALERT_STATE_HEADER, QR_GUEST_SESSION_HEADER } from '@fnb/shared';
import 'reflect-metadata';
import * as dns from 'node:dns';
import { readFileSync } from 'node:fs';
import * as net from 'node:net';
import * as path from 'path';
import * as dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), 'apps/api-server/.env') });

import cookieParser from 'cookie-parser';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { AuditLogService } from './common/audit/audit-log.service';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { startBusinessReportSocket } from './common/monitoring/internal-biz-socket';
import { TelegramAlertService, registerProcessFatalHandlers } from './common/monitoring/telegram-alert.service';
import { ErrorTrackingService } from './modules/system-errors/error-tracking.service';
import { createScopedJsonBodyParserOptions } from './common/security/body-parser.middleware';
import { isAllowedCorsOrigin, parseAllowedCorsOrigins } from './common/security/cors-origin.util';
import type { EnvConfig } from './config/env.config';

export async function bootstrap(): Promise<void> {
  dns.setDefaultResultOrder('ipv4first');
  net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
  const { FNB_API_TLS_KEY: keyFile, FNB_API_TLS_CERT: certFile, NODE_ENV } = process.env;
  if ((!keyFile || !certFile) && (NODE_ENV === 'production' || keyFile || certFile)) {
    throw new Error('API TLS key and certificate are required');
  }
  const httpsOptions = keyFile && certFile
    ? { key: readFileSync(keyFile), cert: readFileSync(certFile), minVersion: 'TLSv1.2' as const }
    : undefined;
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, httpsOptions });
  const config = app.get(ConfigService<EnvConfig, true>);
  const corsOrigins = parseAllowedCorsOrigins(config.get('corsOrigin'));
  const nodeEnv = config.get('nodeEnv');

  app.disable('x-powered-by');
  app.set('trust proxy', config.get('trustedProxyIp') ?? false);
  app.useBodyParser('json', createScopedJsonBodyParserOptions());
  app.useBodyParser('urlencoded', { extended: true, limit: '100kb' });
  app.use(cookieParser());
  app.enableCors({
    origin: (
      requestOrigin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      const allowed = isAllowedCorsOrigin(requestOrigin, corsOrigins, nodeEnv);
      callback(null, allowed);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', QR_GUEST_SESSION_HEADER, POS_PUSH_ALERT_STATE_HEADER],
    exposedHeaders: ['X-Request-Id', 'Retry-After', 'X-RateLimit-Remaining'],
    maxAge: 86_400,
  });
  const telegramAlert = app.get(TelegramAlertService, { strict: false });
  const errorTracking = app.get(ErrorTrackingService, { strict: false });
  registerProcessFatalHandlers({
    reportFatalProcessError: (kind, err) =>
      errorTracking
        ? errorTracking.captureFatalProcessError(kind, err)
        : telegramAlert.reportFatalProcessError(kind, err),
  });
  app.useGlobalFilters(new GlobalExceptionFilter(telegramAlert, app.get(AuditLogService), errorTracking));
  app.useGlobalInterceptors(new LoggingInterceptor(telegramAlert));
  app.enableShutdownHooks();

  const port = config.get('port');
  await app.listen(port, '0.0.0.0');
  const httpServer = app.getHttpServer() as {
    keepAliveTimeout?: number;
    headersTimeout?: number;
    once: (event: string, listener: () => void) => void;
  };
  // Align Node HTTP keep-alive above reverse-proxy (Caddy) idle timeout to prevent 502 connection reset races.
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  const reportSocketPath = process.env.FNB_BIZ_API_SOCKET;
  if (reportSocketPath) {
    try {
      const reportServer = await startBusinessReportSocket(reportSocketPath, app.getHttpAdapter().getInstance());
      httpServer.once('close', () => {
        reportServer.close();
        reportServer.closeAllConnections();
      });
    } catch (error) {
      await app.close();
      throw error;
    }
  }
  void telegramAlert.reportApiStarted(port);
}

void bootstrap().catch(() => {
  process.exitCode = 1;
  console.error('API startup failed. Verify the runtime configuration.');
});
