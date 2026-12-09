import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
  type ArgumentsHost,
} from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { firstValueFrom, of } from 'rxjs';
import { parseEnvConfig } from '../../config/env.config';
import { GlobalExceptionFilter } from '../filters/global-exception.filter';
import { HealthController } from '../../health/health.controller';
import { LoggingInterceptor } from '../interceptors/logging.interceptor';
import { RequestIdMiddleware } from '../middleware/request-id.middleware';
import { applyProductionPoolDefaults, requirePostgresTls } from '../prisma/postgres-tls';
import { PrismaService } from '../prisma/prisma.service';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';
import { normalizeVietnameseString, toTitleCase } from '../utils/normalized-string.util';
import { z } from 'zod';

describe('core infrastructure', () => {
  describe('normalizeVietnameseString', () => {
    it('should return an empty string for empty input', () => {
      expect(normalizeVietnameseString('')).toBe('');
    });

    it('should strip Vietnamese diacritics and collapse whitespace', () => {
      expect(normalizeVietnameseString('  TƯƠNG   Ớt Đỏ  ')).toBe('tuong ot do');
    });
  });

  describe('toTitleCase', () => {
    it('should return an empty string for empty input', () => {
      expect(toTitleCase('')).toBe('');
    });

    it('should normalize each word while preserving Vietnamese diacritics', () => {
      expect(toTitleCase('  nGUYỄN   vĂN aNH ')).toBe('Nguyễn Văn Anh');
    });
  });

  describe('parseEnvConfig', () => {
    const validEnvironment = {
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/fnb_pos?schema=public',
      JWT_SECRET: 's'.repeat(64),
      JWT_EXPIRES_IN: '15m',
      JWT_REFRESH_EXPIRES_IN: '7d',
      PORT: '3000',
      CORS_ORIGIN: 'http://localhost:5173',
    };

    it('should prefer FNB variables over standard variables', () => {
      const config = parseEnvConfig({
        ...validEnvironment,
        FNB_DATABASE_URL: 'postgresql://fnb:secret@localhost:5432/fnb_pos',
        FNB_PORT: '3100',
      });

      expect(config.databaseUrl).toBe('postgresql://fnb:secret@localhost:5432/fnb_pos');
      expect(config.port).toBe(3100);
    });

    it('should support standard variables when FNB variables are absent', () => {
      const config = parseEnvConfig(validEnvironment);

      expect(config.databaseUrl).toBe(validEnvironment.DATABASE_URL);
      expect(config.port).toBe(3000);
      expect(config.jwtRefreshExpiresIn).toBe('7d');
    });

    it('trusts only a single explicitly configured proxy address', () => {
      expect(parseEnvConfig(validEnvironment).trustedProxyIp).toBeUndefined();
      expect(parseEnvConfig({ ...validEnvironment, FNB_TRUSTED_PROXY_IP: '172.31.247.2' }).trustedProxyIp).toBe('172.31.247.2');
      expect(() => parseEnvConfig({ ...validEnvironment, FNB_TRUSTED_PROXY_IP: '172.31.247.0/29' })).toThrow();
      expect(() => parseEnvConfig({ ...validEnvironment, FNB_TRUSTED_PROXY_IP: '172.31.247.2,172.31.247.3' })).toThrow();
    });

    it('should reject an invalid database URL and weak JWT secret', () => {
      expect(() => parseEnvConfig({ ...validEnvironment, DATABASE_URL: 'not-a-url', JWT_SECRET: 'short' })).toThrow();
    });

    it('validates the deployment issuer and the optional independent QR session root', () => {
      expect(parseEnvConfig(validEnvironment).tokenIssuer).toBe('http://localhost:5173');
      const environment = { ...validEnvironment, FNB_TOKEN_ISSUER: 'https://qa.example.test' };
      expect(parseEnvConfig(environment).tokenIssuer).toBe('https://qa.example.test');
      expect(() => parseEnvConfig({ ...environment, FNB_TOKEN_ISSUER: 'file:///tmp/issuer' })).toThrow();
      expect(() => parseEnvConfig({ ...environment, FNB_QR_SESSION_SECRET: validEnvironment.JWT_SECRET })).toThrow();
      expect(() => parseEnvConfig({ ...environment, FNB_QR_SESSION_SECRET: 'short' })).toThrow();
      expect(parseEnvConfig({ ...environment, FNB_QR_SESSION_SECRET: 'q'.repeat(64) }).qrSessionSecret).toBeDefined();
    });

    it('requires a correctly sized MFA encryption key in production', () => {
      const production = { ...validEnvironment, NODE_ENV: 'production' };
      expect(() => parseEnvConfig(production)).toThrow('FNB_MFA_ENCRYPTION_KEY');
      expect(() => parseEnvConfig({ ...production, FNB_MFA_ENCRYPTION_KEY: 'invalid' })).toThrow('FNB_MFA_ENCRYPTION_KEY');
      expect(parseEnvConfig({ ...production, FNB_MFA_ENCRYPTION_KEY: '12'.repeat(32) }).nodeEnv).toBe('production');
    });
  });

  describe('ZodValidationPipe', () => {
    const schema = z.object({ name: z.string().trim().min(2) });
    const pipe = new ZodValidationPipe(schema);

    it('should return the parsed value', () => {
      expect(pipe.transform({ name: '  An  ' })).toEqual({ name: 'An' });
    });

    it('should throw a 422 response with field errors for invalid input', () => {
      try {
        pipe.transform({ name: ' ' });
        throw new Error('Expected validation to fail');
      } catch (error) {
        expect(error).toMatchObject({
          status: 422,
          response: {
            code: 'VALIDATION_FAILED',
            details: { fieldErrors: { name: expect.any(Array) } },
          },
        });
      }
    });
  });

  describe('GlobalExceptionFilter', () => {
    const createHost = (requestId?: string, matched = true) => {
      const json = vi.fn();
      const status = vi.fn(() => ({ json }));
      const setHeader = vi.fn();
      const host = {
        switchToHttp: () => ({
          getRequest: () => ({
            requestId,
            url: '/api/v1/example',
            method: 'GET',
            route: matched ? { path: '/api/v1/example' } : undefined,
          }),
          getResponse: () => ({ status, setHeader }),
        }),
      } as unknown as ArgumentsHost;

      return { host, json, status, setHeader };
    };

    it('should map Nest HTTP exceptions to the shared error response shape', () => {
      const logger = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const filter = new GlobalExceptionFilter();
      const { host, json, status } = createHost(randomUUID());

      try {
        filter.catch(new BadRequestException({ code: 'INVALID_INPUT', message: 'Dữ liệu sai' }), host);

        expect(status).toHaveBeenCalledWith(400);
        expect(json).toHaveBeenCalledWith(expect.objectContaining({
          statusCode: 400,
          error: 'Bad Request',
          code: 'INVALID_INPUT',
          message: 'Dữ liệu sai',
        }));
        expect(json.mock.calls[0]?.[0].requestId).toBeDefined();
      } finally {
        logger.mockRestore();
      }
    });

    it('should preserve the scanner error code and suppress internal details in production', () => {
      const previousNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      const logger = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const filter = new GlobalExceptionFilter();
      const { host, json, status } = createHost();

      try {
        filter.catch(new ServiceUnavailableException({
          code: ErrorCodes.STORE_ASSET_SCAN_UNAVAILABLE,
          message: 'internal diagnostic fixture',
          details: { source: 'internal diagnostic fixture' },
        }), host);
        expect(status).toHaveBeenCalledWith(503);
        expect(json).toHaveBeenCalledWith(expect.objectContaining({
          statusCode: 503,
          message: 'Internal server error',
          code: ErrorCodes.STORE_ASSET_SCAN_UNAVAILABLE,
        }));
        expect(json.mock.calls[0]?.[0]).not.toHaveProperty('details');
        expect(JSON.stringify(logger.mock.calls)).not.toContain('internal diagnostic fixture');
      } finally {
        logger.mockRestore();
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
      }
    });

    it.each([
      [new BadRequestException('request diagnostic fixture'), 400, 'Dữ liệu gửi lên không hợp lệ'],
      [new NotFoundException('request diagnostic fixture'), 404, 'Not Found'],
      [new UnsupportedMediaTypeException('request diagnostic fixture'), 415, 'Unsupported Media Type'],
    ])('should return safe request diagnostics before a route matches', (error, expectedStatus, message) => {
      const logger = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { host, json, status, setHeader } = createHost(undefined, false);

      try {
        new GlobalExceptionFilter().catch(error, host);

        const response = json.mock.calls[0]?.[0];
        expect(status).toHaveBeenCalledWith(expectedStatus);
        expect(response).toMatchObject({ message, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/i) });
        expect(setHeader).toHaveBeenCalledWith('X-Request-Id', response.requestId);
        expect(logger).toHaveBeenCalledWith(expect.stringContaining(`requestId=${response.requestId} path=(unmatched)`));
        expect(JSON.stringify(logger.mock.calls)).not.toContain('request diagnostic fixture');
      } finally {
        logger.mockRestore();
      }
    });

    it('should preserve Express body-parser 413 status codes instead of converting them to 500', () => {
      const logger = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const filter = new GlobalExceptionFilter();
      const { host, json, status, setHeader } = createHost(randomUUID());

      try {
        const bodyParserTooLargeError = Object.assign(new Error('request entity too large'), {
          status: 413,
          statusCode: 413,
          type: 'entity.too.large',
        });
        filter.catch(bodyParserTooLargeError, host);

        expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
        expect(status).toHaveBeenCalledWith(413);
        expect(json).toHaveBeenCalledWith(expect.objectContaining({
          statusCode: 413,
          message: 'Dữ liệu gửi lên vượt quá dung lượng cho phép',
        }));
      } finally {
        logger.mockRestore();
      }
    });
  });

  describe('RequestIdMiddleware', () => {
    it('should attach a UUID request id and response header', () => {
      const middleware = new RequestIdMiddleware();
      const request = {} as Request & { requestId?: string };
      const setHeader = vi.fn();
      const response = { setHeader } as unknown as Response;
      const next = vi.fn() as NextFunction;

      middleware.use(request, response, next);

      expect(request.requestId).toMatch(/^[0-9a-f-]{36}$/i);
      expect(setHeader).toHaveBeenCalledWith('X-Request-Id', request.requestId);
      expect(next).toHaveBeenCalledOnce();
    });
  });

  describe('PrismaService', () => {
    it('accepts a production DSN with forced certificate validation', () => {
      const dsn = 'postgresql://postgres/fnb_pos?sslmode=require&sslaccept=strict';
      expect(requirePostgresTls(dsn)).toBe(dsn);
    });

    it.each([
      '',
      '?sslmode=prefer&sslaccept=strict',
      '?sslmode=require&sslaccept=accept_invalid_certs',
      '?sslmode=require&sslaccept=strict&sslmode=disable',
      '?sslmode=require&sslaccept=strict&sslaccept=accept_invalid_certs',
    ])('rejects production DSNs without a single strict TLS policy (%s)', (query) => {
      expect(() => requirePostgresTls(`postgresql://postgres/fnb_pos${query}`))
        .toThrow('requires sslmode=require and sslaccept=strict');
    });

    it('appends default connection_limit=15 and pool_timeout=15 without mangling existing TLS params', () => {
      const base =
        'postgresql://fnb_runtime:secret@postgres:5432/fnb_pos?schema=public&sslmode=require&sslaccept=strict&sslcert=/etc/fnb-tls/ca.crt';
      expect(applyProductionPoolDefaults(base)).toBe(
        `${base}&connection_limit=15&pool_timeout=15`,
      );
      expect(applyProductionPoolDefaults('postgresql://postgres:pass@postgres:5432/fnb_pos')).toBe(
        'postgresql://postgres:pass@postgres:5432/fnb_pos?connection_limit=15&pool_timeout=15',
      );
    });

    it('preserves explicit connection_limit and pool_timeout overrides in production DSN', () => {
      const custom =
        'postgresql://fnb_runtime:secret@postgres:5432/fnb_pos?sslmode=require&sslaccept=strict&connection_limit=25&pool_timeout=30';
      expect(applyProductionPoolDefaults(custom)).toBe(custom);
      const partial =
        'postgresql://fnb_runtime:secret@postgres:5432/fnb_pos?sslmode=require&sslaccept=strict&connection_limit=20';
      expect(applyProductionPoolDefaults(partial)).toBe(`${partial}&pool_timeout=15`);
    });

    it('should connect and disconnect with the Nest module lifecycle', async () => {
      const prisma = new PrismaService();
      const connect = vi.spyOn(prisma, '$connect').mockResolvedValue(undefined);
      const disconnect = vi.spyOn(prisma, '$disconnect').mockResolvedValue(undefined);

      await prisma.onModuleInit();
      await prisma.onModuleDestroy();

      expect(connect).toHaveBeenCalledOnce();
      expect(disconnect).toHaveBeenCalledOnce();
      connect.mockRestore();
      disconnect.mockRestore();
      await prisma.$disconnect();
    });
  });

  describe('LoggingInterceptor', () => {
    it('should include the request id and HTTP method in request logs', async () => {
      const logger = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const interceptor = new LoggingInterceptor();
      const request = { requestId: randomUUID(), method: 'GET', originalUrl: '/api/v1/health' };
      const context = {
        switchToHttp: () => ({ getRequest: () => request }),
      } as never;
      const handler = { handle: () => of({ status: 'ok' }) };

      await expect(firstValueFrom(interceptor.intercept(context, handler))).resolves.toEqual({ status: 'ok' });
      expect(logger).toHaveBeenCalledWith(expect.stringContaining(`requestId=${request.requestId}`));
      expect(logger).toHaveBeenCalledWith(expect.stringContaining('method=GET'));
      logger.mockRestore();
    });
  });

  describe('HealthController', () => {
    it('should report a connected database after SELECT 1 succeeds', async () => {
      const prisma = { $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]) };
      const controller = new HealthController(prisma as never);

      await expect(controller.check()).resolves.toMatchObject({ status: 'ok', database: 'connected' });
      expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    });

    it('should report a disconnected database when SELECT 1 fails', async () => {
      const prisma = { $queryRaw: vi.fn().mockRejectedValue(new Error('connection refused')) };
      const controller = new HealthController(prisma as never);

      await expect(controller.check()).resolves.toMatchObject({ status: 'error', database: 'disconnected' });
    });
  });
});
