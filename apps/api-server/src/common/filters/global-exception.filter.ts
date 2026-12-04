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
import { requestLogRoute } from '../security/redact.util';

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
    const isServerError = statusCode >= HttpStatus.INTERNAL_SERVER_ERROR;
    const hideInternalDetails = process.env.NODE_ENV === 'production' && isServerError;
    const statusLabel = STATUS_CODES[statusCode] ?? 'Error';
    const exceptionMessage = typeof payload?.message === 'string'
      ? payload.message
      : Array.isArray(payload?.message)
        ? payload.message.join(', ')
        : typeof exceptionResponse === 'string'
          ? exceptionResponse
          : exception instanceof Error ? exception.message : statusLabel;
    let message = exceptionMessage;
    if (hideInternalDetails) {
      message = 'Internal server error';
    } else if (statusCode === HttpStatus.PAYLOAD_TOO_LARGE) {
      message = 'Dữ liệu gửi lên vượt quá dung lượng cho phép';
    } else if (!request.route && statusCode < HttpStatus.INTERNAL_SERVER_ERROR) {
      // Pre-routing errors can contain request URLs, headers or parser input.
      message = statusCode === HttpStatus.BAD_REQUEST ? 'Dữ liệu gửi lên không hợp lệ' : statusLabel;
    }
    const requestPath = request.originalUrl ?? request.url ?? '';
    const sessionEvent = getHttpSessionAuditEvent(request.method, requestPath);
    // A body parser may fail before the request ID middleware is reached.
    const requestId = request.requestId || randomUUID();
    if (!request.requestId) response.setHeader('X-Request-Id', requestId);
    const code = payload?.code;
    const errorResponse: ApiErrorResponse = {
      statusCode,
      error: statusLabel,
      message,
      ...(typeof payload?.code === 'string' ? { code: payload.code } : {}),
      ...(!hideInternalDetails && payload?.details !== undefined ? { details: payload.details } : {}),
      ...(/^[0-9a-f-]{36}$/i.test(requestId) ? { requestId } : {}),
    };

    const safePath = requestLogRoute(request.route);
    const handler = request.__routeHandler ?? 'ExceptionFilter';
    this.logger.error(
      `Request failed: requestId=${requestId} path=${safePath} method=${request.method} status=${statusCode} handler=${handler}`,
    );

    // The IAM helpers record service outcomes. This covers denials before they run.
    if (sessionEvent && this.auditLog && (
      code === ErrorCodes.AUTH_ORIGIN_NOT_ALLOWED ||
      code === ErrorCodes.AUTH_TOKEN_MISSING && sessionEvent === 'REFRESH' ||
      code === ErrorCodes.VALIDATION_FAILED ||
      !request.__routeHandler && (statusCode === HttpStatus.BAD_REQUEST || statusCode === HttpStatus.PAYLOAD_TOO_LARGE) ||
      !request.__routeHandler && statusCode === HttpStatus.TOO_MANY_REQUESTS ||
      isServerError && sessionEvent !== 'REFRESH' && sessionEvent !== 'MFA_PROFILE' ||
      !request.__routeHandler && (sessionEvent === 'ADMIN_REVOKE' || sessionEvent === 'MFA_PROFILE') && (statusCode === 401 || statusCode === 403)
    )) {
      const failure = statusCode === HttpStatus.BAD_REQUEST || statusCode === HttpStatus.PAYLOAD_TOO_LARGE
        ? { outcome: 'DENIED' as const, reason: 'INVALID_REQUEST_BODY' }
        : sessionAuditFailure(exception);
      const record = () => recordSessionAudit(this.auditLog, sessionEvent, failure.outcome, failure.reason, {
        actor: request.user ? { id: request.user.id, username: request.user.username } : undefined,
      });
      void (!getRequestContext()
        ? runWithRequestContext({ ...extractClientMeta(request), requestId }, record)
        : record());
    }

    if (isServerError) {
      this.telegramAlert?.reportServerError({
        statusCode,
        method: request.method ?? 'GET',
        url: safePath,
        handler,
        errorSummary: sessionEvent ? 'IAM request failed' : statusLabel,
        clientIp: extractClientIp(request as Request),
        requestId,
      });
    }

    response.setHeader('Cache-Control', 'no-store');
    response.status(statusCode).json(errorResponse);
  }
}
