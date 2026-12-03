import * as net from 'node:net';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ErrorCodes,
  isAllowedLanPrinterHost,
  type LanEscPosPrintRequest,
  type LanEscPosPrintResponse,
} from '@fnb/shared';
import { decodeEscPosPayload } from './escpos-receipt';

const approvedLanPrinterEndpoints = () => Array.from(new Set(
  (process.env.FNB_LAN_PRINTER_ENDPOINTS ?? '').split(',').map((item) => item.trim()).filter(Boolean),
));

export function configuredLanDrawerEndpoint(): string | null {
  const approved = approvedLanPrinterEndpoints();
  const configured = process.env.FNB_LAN_CASH_DRAWER_ENDPOINT?.trim();
  if (configured) return approved.includes(configured) ? configured : null;
  return approved.length === 1 ? approved[0] : null;
}

const drawerPayload = Buffer.from([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x32, 0xfa]).toString('base64');

@Injectable()
export class ThermalLanPrintService {
  async openCashDrawer(endpoint: string | null): Promise<LanEscPosPrintResponse> {
    if (!endpoint || endpoint !== configuredLanDrawerEndpoint()) {
      throw new ServiceUnavailableException({ message: 'Két LAN chưa có thiết bị được cấp phép hoặc thiết bị đã thay đổi.' });
    }
    const [host, port] = endpoint.split(':');
    return this.sendEscPosPayload({ host, port: Number(port), payloadBase64: drawerPayload, timeoutMs: 4000 });
  }

  async sendEscPosPayload(input: LanEscPosPrintRequest): Promise<LanEscPosPrintResponse> {
    const host = input.host.trim();
    const port = input.port ?? 9100;
    const timeoutMs = input.timeoutMs ?? 4000;

    if (
      !net.isIPv4(host) ||
      !isAllowedLanPrinterHost(host) ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      throw new BadRequestException({
        message: 'Máy in LAN cần địa chỉ IPv4 nội bộ và cổng hợp lệ.',
      });
    }

    if (
      (host === '127.0.0.1' && process.env.NODE_ENV === 'production') ||
      !approvedLanPrinterEndpoints().includes(`${host}:${port}`)
    ) {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_PERMISSION_DENIED,
        message: 'Địa chỉ và cổng máy in LAN chưa được quản trị viên cấp phép trên máy chủ.',
      });
    }

    const buffer = decodeEscPosPayload(input.payloadBase64);
    if (!buffer) {
      throw new BadRequestException({
        message: 'Dữ liệu lệnh in ESC/POS (Base64) không hợp lệ',
      });
    }

    const startedAt = Date.now();

    await new Promise<void>((resolve, reject) => {
      const socket = new net.Socket();
      let settled = false;

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        socket.removeAllListeners();
        if (err) {
          socket.destroy();
          reject(err);
        } else {
          resolve();
        }
      };

      socket.setTimeout(timeoutMs);

      socket.once('timeout', () => {
        finish(new Error(`Quá thời gian phản hồi (${timeoutMs}ms)`));
      });

      socket.once('error', (err: Error) => {
        finish(err);
      });

      socket.once('close', (hadError: boolean) => {
        if (!hadError) {
          finish();
        }
      });

      socket.connect(port, host, () => {
        socket.write(buffer, (writeErr) => {
          if (writeErr) {
            finish(writeErr);
            return;
          }
          socket.end();
        });
      });
    }).catch((err: unknown) => {
      const detail = err instanceof Error ? err.message : 'Lỗi kết nối TCP';
      throw new ServiceUnavailableException({
        message: `Không thể kết nối máy in nhiệt LAN tại ${host}:${port} (${detail}). Vui lòng kiểm tra nguồn máy in và cáp mạng RJ45.`,
      });
    });

    return {
      success: true,
      host,
      port,
      bytesSent: buffer.byteLength,
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  }
}
