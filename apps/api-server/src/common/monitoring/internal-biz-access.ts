import { createHash, timingSafeEqual } from 'node:crypto';
import { ForbiddenException, Logger, UnauthorizedException } from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';
import type { Request } from 'express';
import type { RequestWithId } from '../middleware/request-id.middleware';
import { isBusinessReportSocketRequest } from './internal-biz-socket';

type Report = 'overview' | 'daily-items' | 'payroll' | 'schedule' | 'cashflow/preview' | 'cashflow/settlements' | 'void-alerts';
type Client = 'bot' | 'daily' | 'weekly' | 'alert';

const permissions: Record<Client, readonly Report[]> = {
  bot: ['overview', 'daily-items', 'payroll', 'schedule', 'cashflow/preview', 'cashflow/settlements'],
  daily: ['overview', 'cashflow/settlements'],
  weekly: ['overview'],
  alert: ['overview', 'void-alerts'],
};
const logger = new Logger('InternalBizAccess');

export function requireBusinessReport(request: Request, report: Report): Client {
  const log = (outcome: string, client?: Client) => {
    const requestId = (request as Partial<RequestWithId>).requestId;
    logger.log(JSON.stringify({ event: 'business-report-access', report, outcome, client, requestId }));
  };
  if (!isBusinessReportSocketRequest(request)) {
    log('network-denied');
    throw new ForbiddenException({ code: ErrorCodes.RBAC_PERMISSION_DENIED, message: 'Chỉ cho phép truy cập báo cáo nội bộ' });
  }

  const header = request.headers.authorization ?? '';
  const match = /^Bearer (bot|daily|weekly|alert)\.([a-f0-9]{64})$/.exec(header);
  if (match) {
    const client = match[1] as Client;
    const digest = process.env[`FNB_BIZ_API_${client.toUpperCase()}_SHA256`];
    if (digest && /^[a-f0-9]{64}$/.test(digest)) {
      const presented = createHash('sha256').update(match[2]!).digest();
      if (timingSafeEqual(Buffer.from(digest, 'hex'), presented)) {
        if (permissions[client].includes(report)) {
          log('allowed', client);
          return client;
        }
        log('scope-denied', client);
        throw new ForbiddenException({ code: ErrorCodes.RBAC_PERMISSION_DENIED, message: 'Dịch vụ chưa được cấp quyền báo cáo này' });
      }
    }
  }
  log('authentication-denied');
  throw new UnauthorizedException({ code: ErrorCodes.AUTH_TOKEN_INVALID, message: 'Thông tin xác thực dịch vụ không hợp lệ' });
}
