import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ErrorCodes, type AuditContextEntry, type AuthPrincipal, type CashDrawerDriver, type CashDrawerReleaseResponse, type CheckoutCashDrawer } from '@fnb/shared';
import { addContext, buildAuditMetadata } from '../../common/audit/audit-change.util';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertActiveSessionMatches, buildRevokedSessionException } from '../../common/security/session-validation.util';
import { lockOrders, posConflict } from './helpers/pos-shared.helper';
import { configuredLanDrawerEndpoint, ThermalLanPrintService } from './thermal-lan-print.service';

const CLAIM_WINDOW_MS = 120_000;

export async function grantCheckoutDrawer(
  tx: Prisma.TransactionClient,
  orderId: number,
  request: CheckoutCashDrawer | undefined,
  sessionId: string | undefined,
  cashCents: number,
  paidAt: Date,
): Promise<boolean> {
  if (!request || cashCents <= 0) return false;
  if (!sessionId) throw buildRevokedSessionException();
  const created = await tx.cashDrawerGrant.createMany({
    data: {
      orderId, requestId: request.requestId, sessionId, driver: request.driver,
      lanEndpoint: request.driver === 'LAN_ESCPOS' ? configuredLanDrawerEndpoint() : null,
      expiresAt: new Date(paidAt.getTime() + CLAIM_WINDOW_MS),
    },
    skipDuplicates: true,
  });
  if (created.count !== 1) {
    throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Yêu cầu thanh toán này đã được ghi nhận. Vui lòng tải lại đơn.');
  }
  return true;
}

@Injectable()
export class CashDrawerService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ThermalLanPrintService) private readonly lan: ThermalLanPrintService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
  ) {}

  async checkout(orderId: number, actor: AuthPrincipal): Promise<CashDrawerReleaseResponse> {
    const sessionId = actor.sessionId;
    if (!sessionId) throw buildRevokedSessionException();
    const grant = await this.prisma.$transaction(async (tx) => {
      await lockOrders(tx, [orderId]);
      const persistedActor = await tx.user.findUnique({ where: { id: actor.id } });
      if (!persistedActor?.isActive) throw buildRevokedSessionException(persistedActor?.lastRevokedNotice);
      assertActiveSessionMatches(persistedActor, sessionId);
      const grant = await tx.cashDrawerGrant.findUnique({
        where: { orderId },
        include: { order: { select: { orderCode: true, status: true, cashierId: true, cashAmount: true, paymentMethod: true } } },
      });
      if (!grant || grant.sessionId !== sessionId || grant.order.cashierId !== actor.id) {
        throw new ForbiddenException({ code: ErrorCodes.RBAC_PERMISSION_DENIED, message: 'Phiên hiện tại không được mở két cho hóa đơn này.' });
      }
      const now = new Date();
      const order = grant.order;
      if (grant.consumedAt || now >= grant.expiresAt || order.status !== 'PAID'
          || (order.paymentMethod !== 'CASH' && order.paymentMethod !== 'SPLIT') || order.cashAmount.lte(0)) {
        throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Lệnh mở két đã dùng, hết hạn hoặc khoản tiền mặt không còn hiệu lực.');
      }
      const claimed = await tx.cashDrawerGrant.updateMany({
        where: { orderId, consumedAt: null },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) {
        throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Lệnh mở két đã được sử dụng.');
      }
      return grant;
    });
    const resolvedDriver: CashDrawerDriver =
      grant.driver === 'LAN_ESCPOS'
        ? 'LAN_ESCPOS'
        : grant.driver === 'LOCAL_BRIDGE'
          ? 'LOCAL_BRIDGE'
          : 'RAWBT_USB';
    return this.release(resolvedDriver, grant.lanEndpoint, actor, {
      orderId, orderCode: grant.order.orderCode,
    });
  }

  async manual(driver: CashDrawerDriver, actor: AuthPrincipal): Promise<CashDrawerReleaseResponse> {
    if (!(actor.isSuperAdmin || actor.permissions.pos.openCashDrawer || actor.permissions.settings.update)) {
      throw new ForbiddenException({ code: ErrorCodes.RBAC_PERMISSION_DENIED, message: 'Tài khoản không có quyền mở két tiền thủ công.' });
    }
    return this.release(driver, driver === 'LAN_ESCPOS' ? configuredLanDrawerEndpoint() : null, actor);
  }

  private async release(
    driver: CashDrawerDriver,
    endpoint: string | null,
    actor: AuthPrincipal,
    order?: { orderId: number; orderCode: string },
  ): Promise<CashDrawerReleaseResponse> {
    type CashDrawerOutcome = 'SENT' | 'AUTHORIZED_RAWBT' | 'AUTHORIZED_LOCAL_BRIDGE' | 'FAILED';
    const outcomeLabels: Record<CashDrawerOutcome, string> = {
      SENT: 'Đã phát xung mở két thành công',
      AUTHORIZED_RAWBT: 'Đã cấp quyền mở két qua RawBT USB',
      AUTHORIZED_LOCAL_BRIDGE: 'Đã cấp quyền mở két qua Cầu nối PC (Local Bridge)',
      FAILED: 'Gửi lệnh mở két thất bại',
    };
    const driverLabel =
      driver === 'RAWBT_USB'
        ? 'RawBT USB (Android)'
        : driver === 'LOCAL_BRIDGE'
          ? 'Cầu nối PC (Local Bridge)'
          : 'LAN ESC/POS (TCP :9100)';
    const audit = (outcome: CashDrawerOutcome) => {
      const context: AuditContextEntry[] = [];
      addContext(context, 'Nguồn kích hoạt', order ? `Thanh toán đơn ${order.orderCode}` : 'Mở két thủ công', { group: 'Chi tiết mở két' });
      addContext(context, 'Cổng kết nối (Driver)', driverLabel, { group: 'Chi tiết mở két' });
      if (endpoint) addContext(context, 'Đích máy in LAN', endpoint, { group: 'Chi tiết mở két' });
      addContext(context, 'Kết quả', outcomeLabels[outcome], { group: 'Chi tiết mở két', kind: 'status' });
      return this.audit.record({
        module: 'POS',
        action: 'Mở két tiền',
        detail: order?.orderCode ?? 'Thao tác thủ công',
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'EVENT',
          subject: order?.orderCode ? `Két tiền · ${order.orderCode}` : 'Mở két tiền thủ công',
          context,
          extra: { ...order, driver, endpoint, outcome, source: order ? 'CHECKOUT' : 'MANUAL' },
        }),
      });
    };
    if (driver === 'RAWBT_USB') {
      await audit('AUTHORIZED_RAWBT');
      return { driver };
    }
    if (driver === 'LOCAL_BRIDGE') {
      await audit('AUTHORIZED_LOCAL_BRIDGE');
      return { driver };
    }
    try {
      const print = await this.lan.openCashDrawer(endpoint);
      await audit('SENT');
      return { driver, print };
    } catch (error) {
      await audit('FAILED');
      throw error;
    }
  }
}
