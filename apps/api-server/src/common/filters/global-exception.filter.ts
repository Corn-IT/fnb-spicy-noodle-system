import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import {
  Catch,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Optional,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { ErrorCodes, type ApiErrorResponse, type AuthPrincipal } from '@fnb/shared';
import type { Request, Response } from 'express';
import { AuditLogService } from '../audit/audit-log.service';
import { getHttpSessionAuditEvent, recordSessionAudit, sessionAuditFailure } from '../audit/session-audit.util';
import { getRequestContext, runWithRequestContext } from '../context/request-context';
import type { RequestWithId } from '../middleware/request-id.middleware';
import { TelegramAlertService } from '../monitoring/telegram-alert.service';
import { extractClientIp, extractClientMeta } from '../security/client-info.util';
import { redactSensitiveUrl } from '../security/redact.util';

type ErrorPayload = {
  code?: unknown;
  details?: unknown;
  message?: unknown;
};

type MonitoredRequestWithId = RequestWithId & {
  __routeHandler?: string;
  user?: AuthPrincipal;
};

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  constructor(
    @Optional() @Inject(TelegramAlertService) private readonly telegramAlert?: TelegramAlertService,
    @Optional() @Inject(AuditLogService) private readonly auditLog?: AuditLogService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<MonitoredRequestWithId>();
    const response = http.getResponse<Response>();
    const httpError = exception as { statusCode?: unknown; status?: unknown; type?: unknown } | undefined;
    const rawHttpStatus =
      typeof httpError?.statusCode === 'number'
        ? httpError.statusCode
        : typeof httpError?.status === 'number'
          ? httpError.status
          : undefined;
    const statusCode = exception instanceof HttpException
      ? exception.getStatus()
      : rawHttpStatus !== undefined && rawHttpStatus >= 400 && rawHttpStatus < 600
        ? rawHttpStatus
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const exceptionResponse = exception instanceof HttpException ? exception.getResponse() : undefined;
    const payload = typeof exceptionResponse === 'object' && exceptionResponse !== null
      ? exceptionResponse as ErrorPayload
      : undefined;
    const isProduction = process.env.NODE_ENV === 'production';
    const exceptionMessage = httpError?.type === 'entity.too.large' || statusCode === HttpStatus.PAYLOAD_TOO_LARGE
      ? 'Dữ liệu gửi lên vượt quá dung lượng cho phép'
      : exception instanceof Error
        ? exception.message
        : 'Internal server error';
    const message = isProduction && statusCode >= HttpStatus.INTERNAL_SERVER_ERROR
      ? 'Internal server error'
      : typeof payload?.message === 'string'
        ? payload.message
        : Array.isArray(payload?.message)
          ? payload.message.join(', ')
          : typeof exceptionResponse === 'string'
            ? exceptionResponse
            : exceptionMessage;
    const requestPath = request.originalUrl ?? request.url ?? '';
    const sessionEvent = getHttpSessionAuditEvent(request.method, requestPath);
    // A body parser may fail before the request ID middleware is reached.
    const requestId = request.requestId || (sessionEvent ? randomUUID() : undefined);
    if (requestId && !request.requestId) response.setHeader('X-Request-Id', requestId);
    const code = payload?.code;
    const errorResponse: ApiErrorResponse = {
      statusCode,
      error: STATUS_CODES[statusCode] ?? 'Error',
      message,
      ...(typeof payload?.code === 'string' ? { code: payload.code } : {}),
      ...(payload?.details === undefined ? {} : { details: payload.details }),
      ...(requestId && /^[0-9a-f-]{36}$/i.test(requestId) ? { requestId } : {}),
    };

    const stack = !sessionEvent && exception instanceof Error && exception.stack ? redactSensitiveUrl(exception.stack) : undefined;
    const safePath = sessionEvent ? requestPath.split('?')[0] : redactSensitiveUrl(request.url);
    this.logger.error(`Request failed: requestId=${requestId ?? 'unknown'} path=${safePath} method=${request.method}`, stack);

    // The IAM helpers record service outcomes. This covers denials before they run.
    if (sessionEvent && this.auditLog && (
      code === ErrorCodes.AUTH_ORIGIN_NOT_ALLOWED ||
      code === ErrorCodes.AUTH_TOKEN_MISSING && sessionEvent === 'REFRESH' ||
      code === ErrorCodes.VALIDATION_FAILED ||
      !request.__routeHandler && (statusCode === HttpStatus.BAD_REQUEST || statusCode === HttpStatus.PAYLOAD_TOO_LARGE) ||
      !request.__routeHandler && statusCode === HttpStatus.TOO_MANY_REQUESTS ||
      statusCode >= HttpStatus.INTERNAL_SERVER_ERROR && sessionEvent !== 'REFRESH' ||
      !request.__routeHandler && sessionEvent === 'ADMIN_REVOKE' && (statusCode === 401 || statusCode === 403)
    )) {
      const failure = statusCode === HttpStatus.BAD_REQUEST || statusCode === HttpStatus.PAYLOAD_TOO_LARGE
        ? { outcome: 'DENIED' as const, reason: 'INVALID_REQUEST_BODY' }
        : sessionAuditFailure(exception);
      const record = () => recordSessionAudit(this.auditLog, sessionEvent, failure.outcome, failure.reason, {
        actor: request.user ? { id: request.user.id, username: request.user.username } : undefined,
      });
      void (requestId && !getRequestContext()
        ? runWithRequestContext({ ...extractClientMeta(request), requestId }, record)
        : record());
    }

    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const errorSummary =
        exception instanceof Error
          ? `${exception.name}: ${exception.message}`
          : String(exception ?? 'Internal server error');
      this.telegramAlert?.reportServerError({
        statusCode,
        method: request.method ?? 'GET',
        url: safePath,
        handler: request.__routeHandler ?? 'ExceptionFilter',
        errorSummary: sessionEvent ? 'IAM request failed' : redactSensitiveUrl(errorSummary),
        clientIp: extractClientIp(request as Request),
        requestId,
      });
    }

    response.setHeader('Cache-Control', 'no-store');
    response.status(statusCode).json(errorResponse);
  }
}
