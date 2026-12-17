import {
  resolveTableQrOrderTarget,
  signTableGuestSessionToken,
  verifyTableGuestSessionToken,
} from '../../common/security/table-qr-session.util';
import { BadRequestException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CreateProductSchema,
  DEFAULT_DRINK_SIZE_MODIFIER_GROUP,
  ErrorCodes,
  ImportMenuExcelRequestSchema,
  ImportMenuExcelResponseSchema,
  MdmCategory,
  ProductSchema,
  PublicMenuResponseSchema,
  QrTokenSchema,
  UpdateProductSchema,
  isDrinkSizeCategoryName,
  normalizeModifierQuantity,
  normalizeQrToken,
  normalizeSubstituteNameList,
  parseAllowedSubstituteNamesFromJson,
  validateProductModifierGroups,
  type AuditChangeEntry,
  type AuthPrincipal,
  type CreateProductInput,
  type ImportMenuExcelRequest,
  type PublicMenuRedirect,
  type UpdateProductInput,
} from '@fnb/shared';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { resolveStoreQrRuntimeConfig } from '../../common/utils/qr-note-guard-config.util';
import { findHeldPaidOrderForTable } from '../pos/helpers/pos-shared.helper';
import {
  addChange,
  addCreateField,
  addDeleteField,
  buildAuditMetadata,
  diffField,
  formatMoneyForAudit,
  formatStationVi,
} from '../../common/audit/audit-change.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  getOrCreateTakeawayQrToken,
  isTakeawayQrToken,
  signTakeawayGuestSessionToken,
  verifyTakeawayGuestSessionToken,
} from '../../common/security/takeaway-qr.util';
import { normalizeVietnameseString } from '../../common/utils/normalized-string.util';
import { businessDateString, dateAtVietnamMidnight } from '../../common/utils/business-date.util';
import { formatOrderTakeawayLabel, normalizeTakeawayLabelFormat } from '../../common/utils/takeaway-format.util';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';

const productInclude = {
  category: { select: { id: true, name: true, isActive: true, metadata: true } },
  modifierGroups: {
    orderBy: [{ sortOrder: 'asc' as const }, { id: 'asc' as const }],
    include: { modifiers: { orderBy: [{ sortOrder: 'asc' as const }, { id: 'asc' as const }] } },
  },
  comboParents: { orderBy: { childProductId: 'asc' as const } },
};

type ProductRecord = {
  id: number;
  name: string;
  subtitle?: string | null;
  categoryId?: number | null;
  category?: { id: number; name: string; isActive?: boolean; metadata?: Prisma.JsonValue | null } | null;
  price: Prisma.Decimal;
  station: string;
  isAvailable: boolean;
  isHidden?: boolean;
  imageUrl: string | null;
  sortOrder: number;
  modifierGroups: Array<{
    id: number;
    name: string;
    isRequired: boolean;
    maxSelect: number;
    isAutoSelect?: boolean;
    allowSubstitution?: boolean;
    allowQuantity?: boolean;
    sortOrder?: number;
    modifiers: Array<{
      id: number;
      name: string;
      extraPrice: Prisma.Decimal;
      isDefaultChecked?: boolean;
      isAvailable?: boolean;
      defaultSubstituteName?: string | null;
      allowedSubstituteNames?: Prisma.JsonValue | null;
      sortOrder?: number;
    }>;
  }>;
  comboParents: Array<{ childProductId: number; quantity: number }>;
};

interface CachedPublicMenuCatalog {
  expiresAt: number;
  revision: number;
  stations: Array<{ id: number; code: string; name: string; sortOrder: number }>;
  categories: Array<{ id: number; code: string; name: string; stationCode: string | null; sortOrder: number }>;
  products: Array<ReturnType<MenuService['toProduct']>>;
}

const PUBLIC_MENU_CACHE_TTL_MS = 30_000;

@Injectable()
export class MenuService {
  private publicMenuCatalogCache: CachedPublicMenuCatalog | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(PosSocketGateway) private readonly posSocketGateway?: PosSocketGateway,
    @Optional() @Inject(AuditLogService) private readonly auditLogService?: AuditLogService,
  ) {}

  invalidatePublicMenuCache(): void {
    this.publicMenuCatalogCache = null;
  }

  private async getCachedPublicMenuCatalog(): Promise<CachedPublicMenuCatalog> {
    const now = Date.now();
    const currentRevision = this.posSocketGateway?.getMenuCatalogRevision?.() ?? 0;
    if (
      this.publicMenuCatalogCache &&
      this.publicMenuCatalogCache.expiresAt > now &&
      this.publicMenuCatalogCache.revision === currentRevision
    ) {
      return this.publicMenuCatalogCache;
    }

    // Giữ cả món Tạm hết (isAvailable = false) nhưng loại trừ món Tạm ẩn (isHidden = true)
    // và món đã xoá lịch sử (sortOrder < 0) để khách QR chỉ thấy các món đang mở hoặc Tạm hết.
    const products = await this.prisma.product.findMany({
      where: { sortOrder: { gte: 0 }, isHidden: false },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      include: productInclude,
    });

    const hiddenStationCodes = new Set<string>();
    const stations: Array<{ id: number; code: string; name: string; sortOrder: number }> = [];
    const categories: Array<{ id: number; code: string; name: string; stationCode: string | null; sortOrder: number }> = [];

    if (typeof this.prisma.masterData?.findMany === 'function') {
      const stationRows = await this.prisma.masterData.findMany({
        where: { category: 'KITCHEN_STATION' },
        select: { id: true, name: true, isActive: true, metadata: true },
        orderBy: [{ id: 'asc' }],
      });
      for (const row of stationRows) {
        const meta = (row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata))
          ? (row.metadata as { code?: string; stationCode?: string; isHidden?: boolean; sortOrder?: number })
          : {};
        const stationCode = meta.stationCode ?? meta.code;
        if (stationCode && (!row.isActive || meta.isHidden)) {
          hiddenStationCodes.add(stationCode);
        } else if (stationCode && row.isActive && !meta.isHidden) {
          stations.push({
            id: row.id,
            code: stationCode,
            name: row.name,
            sortOrder: Number(meta.sortOrder ?? 0),
          });
        }
      }
      if (stationRows.length === 0) {
        stations.push(
          { id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 },
          { id: 2, code: 'BEP_CHIEN', name: 'Bếp Chiên', sortOrder: 2 },
          { id: 3, code: 'PHA_CHE', name: 'Pha Chế', sortOrder: 3 },
          { id: 4, code: 'COMBO', name: 'Combo', sortOrder: 4 },
        );
      }
      stations.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

      const categoryRows = await this.prisma.masterData.findMany({
        where: { category: 'MENU_CATEGORY', isActive: true },
        select: { id: true, name: true, metadata: true },
        orderBy: [{ id: 'asc' }],
      });
      for (const row of categoryRows) {
        const meta = (row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata))
          ? (row.metadata as { code?: string; defaultStation?: string; stationCode?: string; isHidden?: boolean; sortOrder?: number })
          : {};
        if (meta.isHidden) continue;
        categories.push({
          id: row.id,
          code: meta.code ?? `CAT_${row.id}`,
          name: row.name,
          stationCode: meta.defaultStation ?? meta.stationCode ?? null,
          sortOrder: Number(meta.sortOrder ?? 0),
        });
      }
      categories.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    }

    const visibleProducts = products.filter((product) => {
      const rec = product as ProductRecord;
      if (product.sortOrder < 0 || rec.isHidden) return false;
      if (hiddenStationCodes.has(product.station)) return false;
      const category = rec.category;
      if (category) {
        if (category.isActive === false) return false;
        const catMeta = (category.metadata && typeof category.metadata === 'object' && !Array.isArray(category.metadata))
          ? (category.metadata as { isHidden?: boolean })
          : {};
        if (catMeta.isHidden) return false;
      }
      return true;
    });

    const cached: CachedPublicMenuCatalog = {
      expiresAt: now + PUBLIC_MENU_CACHE_TTL_MS,
      revision: currentRevision,
      stations,
      categories,
      products: visibleProducts.map((product) => this.toProduct(product as ProductRecord)),
    };
    this.publicMenuCatalogCache = cached;
    return cached;
  }

  async getPublicMenu(
    token: string,
    options?: { activeOrderId?: number; guestSessionToken?: string; joinCurrentOrder?: boolean },
  ) {
    const parsedToken = QrTokenSchema.safeParse(token);
    if (!parsedToken.success) throw new NotFoundException({ message: 'Mã QR bàn không hợp lệ' });
    const normalizedToken = normalizeQrToken(parsedToken.data);
    const table = await this.prisma.diningTable.findUnique({
      where: { qrToken: normalizedToken },
      select: { id: true, name: true, status: true, activeOrderId: true, qrRevision: true },
    });

    if (!table) {
      const isTakeaway = await isTakeawayQrToken(this.prisma, normalizedToken);
      if (!isTakeaway) {
        throw new NotFoundException({ message: 'Mã QR bàn không hợp lệ' });
      }
      const catalog = await this.getCachedPublicMenuCatalog();
      const loadedTakeaway =
        options?.activeOrderId && options?.guestSessionToken
          ? await this.loadPublicActiveOrder(options.activeOrderId, {
              requireTakeawayGuestToken: options.guestSessionToken,
            })
          : null;
      const takeawayRedirect =
        !loadedTakeaway && options?.activeOrderId && options?.guestSessionToken
          ? await this.resolveTakeawayTransferRedirect(options.activeOrderId, options.guestSessionToken)
          : null;
      const takeawayLabel = loadedTakeaway?.takeawayNumber
        ? formatOrderTakeawayLabel(loadedTakeaway.takeawayNumber, loadedTakeaway.takeawayLabelFormat)
        : 'Mang về';

      return PublicMenuResponseSchema.parse({
        orderMode: 'TAKEAWAY',
        table: {
          tableId: null,
          tableName: takeawayLabel,
          status: loadedTakeaway?.activeOrder
            ? loadedTakeaway.activeOrder.status === 'PENDING'
              ? 'PENDING'
              : 'OCCUPIED'
            : 'AVAILABLE',
          activeOrderId: loadedTakeaway?.activeOrder?.orderId ?? null,
        },
        stations: catalog.stations,
        categories: catalog.categories,
        activeOrder: loadedTakeaway?.activeOrder ?? null,
        ...(loadedTakeaway?.activeOrder && options?.guestSessionToken
          ? { guestSessionToken: options.guestSessionToken }
          : {}),
        ...(takeawayRedirect ? { redirect: takeawayRedirect } : {}),
        products: catalog.products,
        updatedAt: new Date().toISOString(),
      });
    }

    const catalog = await this.getCachedPublicMenuCatalog();
    const qrRuntimeConfig = await resolveStoreQrRuntimeConfig(this.prisma);
    const tableRevision = table.qrRevision ?? 1;
    const hasVerifiedSameOrderToken = Boolean(
      options?.activeOrderId &&
        table.activeOrderId !== null &&
        options.activeOrderId === table.activeOrderId &&
        verifyTableGuestSessionToken(options.guestSessionToken, options.activeOrderId, table.id, tableRevision),
    );
    const hasVerifiedNonActiveToken = Boolean(
      options?.activeOrderId &&
        options.activeOrderId !== table.activeOrderId &&
        verifyTableGuestSessionToken(options.guestSessionToken, options.activeOrderId, table.id, tableRevision),
    );
    const resolvedTarget =
      hasVerifiedNonActiveToken && options?.activeOrderId
        ? await resolveTableQrOrderTarget(this.prisma, { ...table, qrRevision: tableRevision }, options.activeOrderId)
        : null;

    let redirect: PublicMenuRedirect | null = null;
    let sameTableOwnOrderId: number | null = null;
    let sameTableOwnIsPaidHold = false;
    if (resolvedTarget) {
      if (resolvedTarget.orderType === 'TAKEAWAY') {
        const takeawayQrToken = await getOrCreateTakeawayQrToken(this.prisma);
        if (takeawayQrToken && QrTokenSchema.safeParse(takeawayQrToken).success) {
          redirect = {
            targetQrToken: takeawayQrToken,
            targetOrderMode: 'TAKEAWAY',
            targetOrderId: resolvedTarget.id,
            targetTableLabel: formatOrderTakeawayLabel(
              resolvedTarget.takeawayNumber,
              resolvedTarget.takeawayLabelFormat,
            ),
            guestSessionToken: signTakeawayGuestSessionToken(resolvedTarget.id, resolvedTarget.orderCode),
          };
        }
      } else if (
        resolvedTarget.orderType === 'DINE_IN' &&
        resolvedTarget.tableId !== table.id &&
        resolvedTarget.table?.qrToken &&
        QrTokenSchema.safeParse(resolvedTarget.table.qrToken).success
      ) {
        redirect = {
          targetQrToken: resolvedTarget.table.qrToken,
          targetOrderMode: 'DINE_IN',
          targetOrderId: resolvedTarget.id,
          targetTableLabel: resolvedTarget.table.name,
          guestSessionToken: signTableGuestSessionToken(
            resolvedTarget.id,
            resolvedTarget.table.id,
            resolvedTarget.table.qrRevision ?? 1,
          ),
        };
      } else if (resolvedTarget.orderType === 'DINE_IN' && resolvedTarget.tableId === table.id) {
        if (
          resolvedTarget.status === 'PAID' &&
          resolvedTarget.tableHoldStatus === 'HOLDING'
        ) {
          sameTableOwnIsPaidHold = true;
          // When a linked open order already exists on the table, upgrade the guest's session to it.
          sameTableOwnOrderId = table.activeOrderId ?? resolvedTarget.id;
        } else {
          // Guest A holding DETACHED counter-settling session OR Guest B holding QUEUED session on the same table.
          sameTableOwnOrderId = resolvedTarget.id;
        }
      }
    }

    const heldPaidOrder =
      !redirect && table.status === 'OCCUPIED' && table.activeOrderId === null
        ? await findHeldPaidOrderForTable(this.prisma, table.id)
        : null;
    const isHeldAfterPayment = Boolean(heldPaidOrder);

    const orderIdToInspect = redirect
      ? null
      : sameTableOwnOrderId ?? (table.activeOrderId !== null ? table.activeOrderId : null);
    const loadedOrderResult =
      orderIdToInspect !== null
        ? await this.loadPublicActiveOrder(orderIdToInspect, undefined, {
            allowPaidHoldingDineIn: sameTableOwnOrderId !== null && sameTableOwnIsPaidHold && table.activeOrderId === null,
          })
        : null;

    const provisionalPrinted = Boolean(loadedOrderResult?.provisionalPrintedAt);
    const hasQueuedOrder =
      typeof (this.prisma.order as { findFirst?: unknown })?.findFirst === 'function'
        ? Boolean(
            await this.prisma.order.findFirst({
              where: {
                tableId: table.id,
                orderType: 'DINE_IN',
                status: { in: ['PENDING', 'SERVING'] },
                tableSeatState: 'QUEUED',
              },
              select: { id: true },
            }),
          )
        : false;
    const isTableActiveForJoin = table.status === 'OCCUPIED' || table.status === 'PENDING';
    const isJoinCurrentAvailable =
      !redirect &&
      ((isTableActiveForJoin &&
        table.activeOrderId !== null &&
        !provisionalPrinted &&
        !hasQueuedOrder) ||
        (isHeldAfterPayment && !hasQueuedOrder));

    const canExposeOrder = Boolean(
      loadedOrderResult?.activeOrder &&
        !redirect &&
        (sameTableOwnOrderId !== null ||
          hasVerifiedSameOrderToken ||
          (options?.joinCurrentOrder === true &&
            isTableActiveForJoin &&
            table.activeOrderId !== null &&
            !provisionalPrinted &&
            !hasQueuedOrder)),
    );
    const exposedActiveOrder = canExposeOrder ? (loadedOrderResult?.activeOrder ?? null) : null;
    const exposedOrderId = exposedActiveOrder ? exposedActiveOrder.orderId : null;
    const activeGuestSessionToken = exposedActiveOrder
      ? signTableGuestSessionToken(exposedActiveOrder.orderId, table.id, tableRevision)
      : undefined;

    let groupJoinWindowEndsAt: string | null = null;
    let activeOrderHint: { createdAt: string; itemCount: number } | null = null;
    if (
      !isHeldAfterPayment &&
      isJoinCurrentAvailable &&
      sameTableOwnOrderId === null &&
      !hasVerifiedSameOrderToken &&
      loadedOrderResult?.activeOrder
    ) {
      const createdAtIso = loadedOrderResult.activeOrder.createdAt;
      const createdAtMs = new Date(createdAtIso).getTime();
      const windowMs = qrRuntimeConfig.groupJoinWindowMinutes * 60_000;
      const endsAtMs =
        Number.isFinite(createdAtMs) && windowMs > 0 ? createdAtMs + windowMs : null;
      groupJoinWindowEndsAt =
        endsAtMs !== null && endsAtMs > Date.now() ? new Date(endsAtMs).toISOString() : null;
      activeOrderHint = {
        createdAt: createdAtIso,
        itemCount: loadedOrderResult.activeOrder.items.reduce((sum, item) => sum + item.quantity, 0),
      };
    }

    return PublicMenuResponseSchema.parse({
      orderMode: 'DINE_IN',
      table: {
        tableId: table.id,
        tableName: table.name,
        status: table.status,
        activeOrderId: exposedOrderId,
        isJoinCurrentAvailable,
        hasQueuedOrder,
        provisionalPrinted: sameTableOwnOrderId !== null ? false : provisionalPrinted,
        groupJoinWindowEndsAt,
        activeOrderHint,
        ...(isHeldAfterPayment ? { isHeldAfterPayment: true } : {}),
      },
      stations: catalog.stations,
      categories: catalog.categories,
      activeOrder: exposedActiveOrder,
      ...(activeGuestSessionToken ? { guestSessionToken: activeGuestSessionToken } : {}),
      ...(redirect ? { redirect } : {}),
      products: catalog.products,
      updatedAt: new Date().toISOString(),
    });
  }

  private async resolveTakeawayTransferRedirect(
    orderId: number,
    guestSessionToken: string,
  ): Promise<PublicMenuRedirect | null> {
    if (typeof this.prisma.order?.findUnique !== 'function') {
      return null;
    }
    const source = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderCode: true,
        orderType: true,
        status: true,
        mergedIntoOrderId: true,
        table: { select: { id: true, name: true, qrToken: true, qrRevision: true } },
      },
    });
    if (!source || !verifyTakeawayGuestSessionToken(guestSessionToken, source.id, source.orderCode)) {
      return null;
    }

    let current: typeof source | null = source;
    const visited = new Set<number>([source.id]);
    while (current && current.status === 'MERGED' && typeof current.mergedIntoOrderId === 'number' && visited.size < 32) {
      if (visited.has(current.mergedIntoOrderId)) return null;
      visited.add(current.mergedIntoOrderId);
      current = await this.prisma.order.findUnique({
        where: { id: current.mergedIntoOrderId },
        select: {
          id: true,
          orderCode: true,
          orderType: true,
          status: true,
          mergedIntoOrderId: true,
          table: { select: { id: true, name: true, qrToken: true, qrRevision: true } },
        },
      });
    }

    if (!current || (current.status !== 'PENDING' && current.status !== 'SERVING')) {
      return null;
    }
    if (current.orderType === 'DINE_IN' && current.table?.qrToken && QrTokenSchema.safeParse(current.table.qrToken).success) {
      return {
        targetQrToken: current.table.qrToken,
        targetOrderMode: 'DINE_IN',
        targetOrderId: current.id,
        targetTableLabel: current.table.name,
        guestSessionToken: signTableGuestSessionToken(
          current.id,
          current.table.id,
          current.table.qrRevision ?? 1,
        ),
      };
    }
    return null;
  }

  private async loadPublicActiveOrder(
    orderId: number,
    takeawayCheck?: { requireTakeawayGuestToken: string },
    options?: { allowPaidHoldingDineIn?: boolean },
  ) {
    if (typeof this.prisma.order?.findUnique !== 'function') {
      return null;
    }
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderCode: true,
        orderType: true,
        orderSource: true,
        takeawayNumber: true,
        takeawayLabelFormat: true,
        takeawayPickupStatus: true,
        paidAt: true,
        tableSeatState: true,
        tableHoldStatus: true,
        tableReleasedAt: true,
        provisionalPrintedAt: true,
        note: true,
        status: true,
        subtotalAmount: true,
        discountAmount: true,
        totalAmount: true,
        createdAt: true,
        table: { select: { name: true } },
        items: {
          where: { kitchenStatus: { not: 'CANCELLED' } },
          orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            productId: true,
            quantity: true,
            unitPrice: true,
            modifiersSnapshot: true,
            itemNote: true,
            batchNo: true,
            kitchenStatus: true,
            isTakeaway: true,
            createdAt: true,
            product: { select: { name: true } },
          },
        },
      },
    });
    const isActiveOpen = order && (order.status === 'PENDING' || order.status === 'SERVING');
    const businessDayStart = dateAtVietnamMidnight(businessDateString(new Date()));
    const isPaidWaitingTakeaway =
      Boolean(order) &&
      Boolean(takeawayCheck) &&
      order?.orderType === 'TAKEAWAY' &&
      order?.status === 'PAID' &&
      (order as { takeawayPickupStatus?: string }).takeawayPickupStatus === 'WAITING_PICKUP' &&
      (order as { paidAt?: Date | null }).paidAt !== null &&
      (order as { paidAt?: Date | null }).paidAt !== undefined &&
      (order as { paidAt: Date }).paidAt >= businessDayStart;
    const isPaidHoldingDineIn =
      Boolean(order) &&
      Boolean(options?.allowPaidHoldingDineIn) &&
      order?.orderType === 'DINE_IN' &&
      order?.status === 'PAID' &&
      (order as { tableHoldStatus?: string }).tableHoldStatus === 'HOLDING';
    if (!order || (!isActiveOpen && !isPaidWaitingTakeaway && !isPaidHoldingDineIn) || order.items.length === 0) {
      return null;
    }
    if (takeawayCheck) {
      if (
        order.orderType !== 'TAKEAWAY' ||
        !verifyTakeawayGuestSessionToken(takeawayCheck.requireTakeawayGuestToken, order.id, order.orderCode)
      ) {
        return null;
      }
    }

    const rawSeatState = (order as { tableSeatState?: string | null }).tableSeatState;
    const rawHoldStatus = (order as { tableHoldStatus?: string | null }).tableHoldStatus;
    const rawReleasedAt = (order as { tableReleasedAt?: Date | null }).tableReleasedAt;
    const rawProvisionalPrintedAt = (order as { provisionalPrintedAt?: Date | null }).provisionalPrintedAt;
    const rawPickupStatus = (order as { takeawayPickupStatus?: string | null }).takeawayPickupStatus;
    const rawPaidAt = (order as { paidAt?: Date | null }).paidAt;

    const activeOrder = {
      orderId: order.id,
      orderCode: order.orderCode,
      status: order.status,
      ...(rawPickupStatus === 'WAITING_PICKUP' || rawPickupStatus === 'HANDED_OVER'
        ? { takeawayPickupStatus: rawPickupStatus }
        : {}),
      ...(rawPaidAt ? { paidAt: rawPaidAt.toISOString() } : {}),
      ...(rawSeatState ? { tableSeatState: rawSeatState } : {}),
      ...(rawHoldStatus === 'NONE' || rawHoldStatus === 'HOLDING' || rawHoldStatus === 'RELEASED'
        ? { tableHoldStatus: rawHoldStatus }
        : {}),
      ...(rawReleasedAt !== undefined
        ? { tableReleasedAt: rawReleasedAt ? rawReleasedAt.toISOString() : null }
        : {}),
      ...(order.subtotalAmount !== undefined
        ? { subtotalAmount: order.subtotalAmount.toNumber() }
        : {}),
      ...(order.discountAmount !== undefined
        ? { discountAmount: order.discountAmount.toNumber() }
        : {}),
      totalAmount: order.totalAmount.toNumber(),
      ...(order.table?.name ? { tableLabel: order.table.name } : {}),
      ...(order.note ? { note: order.note } : {}),
      createdAt: order.createdAt.toISOString(),
      items: order.items.map((item) => {
        const rawMods = Array.isArray(item.modifiersSnapshot) ? item.modifiersSnapshot : [];
        const modifiers = rawMods.flatMap((entry) => {
          if (!entry || typeof entry !== 'object') return [];
          const rec = entry as Record<string, unknown>;
          if (typeof rec.name !== 'string' || !rec.name.trim()) return [];
          const modQty = normalizeModifierQuantity(rec.quantity);
          return [{
            ...(typeof rec.groupId === 'number' ? { groupId: rec.groupId } : {}),
            ...(typeof rec.modifierId === 'number' ? { modifierId: rec.modifierId } : {}),
            name: rec.name,
            ...(rec.extraPrice !== undefined ? { extraPrice: Number(rec.extraPrice) } : {}),
            ...(modQty > 1 ? { quantity: modQty } : {}),
            ...(typeof rec.action === 'string' ? { action: rec.action } : {}),
            ...(typeof rec.substituteModifierId === 'number' ? { substituteModifierId: rec.substituteModifierId } : {}),
            ...(typeof rec.substituteName === 'string' ? { substituteName: rec.substituteName } : {}),
            ...(typeof rec.substitutedFromName === 'string' ? { substitutedFromName: rec.substitutedFromName } : {}),
          }];
        });
        return {
          id: item.id,
          productId: item.productId,
          productName: item.product.name,
          quantity: item.quantity,
          unitPrice: item.unitPrice.toNumber(),
          lineTotal: item.unitPrice.mul(item.quantity).toNumber(),
          batchNo: item.batchNo,
          kitchenStatus: item.kitchenStatus as 'NEW' | 'PRINTED' | 'CANCELLED',
          itemNote: item.itemNote ?? null,
          ...((item as { isTakeaway?: boolean }).isTakeaway ? { isTakeaway: true } : {}),
          modifiers,
          createdAt: item.createdAt.toISOString(),
        };
      }),
    };

    return {
      takeawayNumber: order.takeawayNumber ?? null,
      takeawayLabelFormat: normalizeTakeawayLabelFormat((order as { takeawayLabelFormat?: unknown }).takeawayLabelFormat),
      provisionalPrintedAt: rawProvisionalPrintedAt ?? null,
      activeOrder,
    };
  }

  async listProducts() {
    const products = await this.prisma.product.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      include: productInclude,
    });
    return products
      .filter((product) => product.sortOrder >= 0)
      .map((product) => this.toProduct(product as ProductRecord));
  }

  async createProduct(input: CreateProductInput, actor?: AuthPrincipal) {
    const parsed = CreateProductSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Dữ liệu sản phẩm không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }
    if (parsed.data.modifierGroups !== undefined) {
      this.assertValidModifierGroups(parsed.data.modifierGroups);
    }

    const product = await this.prisma.$transaction(async (tx) => {
      const lockedActiveRows = await this.lockAndReadActiveSortRows(tx);
      await this.assertPhysicalComboChildren(tx, parsed.data.station, parsed.data.comboItems);
      let effectiveModifierGroups = parsed.data.modifierGroups;
      // Chỉ tự gắn Size đồ uống mặc định khi caller không truyền trường modifierGroups (omitted);
      // nếu caller (như Drawer thực đơn) gửi tường minh `modifierGroups: []` thì tôn trọng lựa chọn rỗng.
      if (effectiveModifierGroups === undefined && parsed.data.station !== 'COMBO') {
        let resolvedCategoryName = parsed.data.categoryName ?? null;
        if (!resolvedCategoryName && parsed.data.categoryId && typeof tx.masterData?.findUnique === 'function') {
          const catRow = await tx.masterData.findUnique({
            where: { id: parsed.data.categoryId },
            select: { name: true },
          });
          resolvedCategoryName = catRow?.name ?? null;
        }
        if (isDrinkSizeCategoryName(resolvedCategoryName)) {
          effectiveModifierGroups = [
            {
              name: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.name,
              isRequired: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.isRequired,
              maxSelect: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.maxSelect,
              isAutoSelect: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.isAutoSelect,
              allowSubstitution: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.allowSubstitution,
              allowQuantity: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.allowQuantity,
              modifiers: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.modifiers.map((m) => ({
                name: m.name,
                extraPrice: m.extraPrice,
                isDefaultChecked: m.isDefaultChecked,
                isAvailable: m.isAvailable,
                defaultSubstituteName: m.defaultSubstituteName,
                allowedSubstituteNames: m.allowedSubstituteNames,
              })),
            },
          ];
        }
      }
      const isHidden = Boolean(parsed.data.isHidden);
      const isAvailable = isHidden ? false : parsed.data.isAvailable;
      const activeCount = lockedActiveRows?.length ?? 0;
      const desiredSortOrder = lockedActiveRows
        ? parsed.data.sortOrder > 0
          ? Math.min(parsed.data.sortOrder, activeCount + 1)
          : activeCount + 1
        : parsed.data.sortOrder > 0
          ? parsed.data.sortOrder
          : 1;
      const groupsToCreate = effectiveModifierGroups ?? [];
      const created = await tx.product.create({
        data: {
          name: parsed.data.name,
          ...(parsed.data.subtitle !== undefined ? { subtitle: parsed.data.subtitle } : {}),
          ...(parsed.data.categoryId !== undefined ? { categoryId: parsed.data.categoryId } : {}),
          price: new Prisma.Decimal(parsed.data.price),
          station: parsed.data.station,
          isAvailable,
          isHidden,
          imageUrl: parsed.data.imageUrl,
          sortOrder: desiredSortOrder,
          comboParents: {
            create: parsed.data.comboItems.map(({ productId, quantity }) => ({
              childProduct: { connect: { id: productId } }, quantity,
            })),
          },
          modifierGroups: {
            create: this.toModifierGroupsCreateInput(groupsToCreate),
          },
        },
        include: productInclude,
      });

      if (lockedActiveRows) {
        const sortedExisting = this.sortActiveRows(lockedActiveRows);
        const reordered = [
          ...sortedExisting.slice(0, desiredSortOrder - 1),
          { id: created.id, sortOrder: desiredSortOrder },
          ...sortedExisting.slice(desiredSortOrder - 1),
        ];
        await this.persistNormalizedSortOrders(tx, reordered, created.id);
      }
      return created;
    });

    this.invalidatePublicMenuCache();
    this.posSocketGateway?.emitMenuUpdated();
    const createChanges: AuditChangeEntry[] = [];
    addCreateField(createChanges, 'Tên món', product.name, { group: 'Thông tin cơ bản' });
    if (product.subtitle?.trim()) {
      addCreateField(createChanges, 'Mô tả phụ', product.subtitle.trim(), { group: 'Thông tin cơ bản' });
    }
    addCreateField(createChanges, 'Danh mục', product.category?.name ?? 'Chưa phân loại', { group: 'Thông tin cơ bản' });
    addCreateField(createChanges, 'Đơn giá', formatMoneyForAudit(product.price), {
      group: 'Giá & Khu vực bếp',
      kind: 'money',
    });
    addCreateField(createChanges, 'Khu vực bếp', formatStationVi(product.station), {
      group: 'Giá & Khu vực bếp',
    });
    addCreateField(
      createChanges,
      'Trạng thái bán',
      this.formatProductAvailabilityVi(product.isAvailable, (product as ProductRecord).isHidden),
      {
        group: 'Trạng thái',
        kind: 'status',
      },
    );
    addCreateField(createChanges, 'Thứ tự hiển thị', String(product.sortOrder), { group: 'Thông tin cơ bản' });
    if (Array.isArray(product.comboParents) && product.comboParents.length > 0) {
      const comboText = await this.formatComboChildrenForAudit(product.comboParents);
      addCreateField(createChanges, `Thành phần Combo (${product.comboParents.length} món)`, comboText, {
        group: 'Thành phần Combo',
        kind: 'list',
        collapsible: product.comboParents.length > 2,
      });
    }
    if (Array.isArray(product.modifierGroups) && product.modifierGroups.length > 0) {
      addCreateField(
        createChanges,
        `Nhóm tuỳ chọn (${product.modifierGroups.length} nhóm)`,
        product.modifierGroups
          .map((group) => `${group.name}: ${group.modifiers.map((m) => m.name).join(', ') || 'Trống'}`)
          .join('\n'),
        { group: 'Tuỳ chọn & Đổi món', kind: 'list', collapsible: product.modifierGroups.length > 2 },
      );
    }

    await this.auditLogService?.record({
      module: 'MENU',
      action: 'Thêm món ăn',
      detail: `"${product.name}" (${formatMoneyForAudit(product.price)})`,
      message: `thêm món ăn mới "${product.name}" (giá ${formatMoneyForAudit(product.price)})`,
      actor,
      metadata: buildAuditMetadata({
        operationType: 'CREATE',
        subject: product.name,
        changes: createChanges,
        extra: { productId: product.id, productName: product.name },
      }),
    });

    return this.toProduct(product as ProductRecord);
  }

  async updateProduct(id: number, input: UpdateProductInput, actor?: AuthPrincipal) {
    const parsed = UpdateProductSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Dữ liệu sản phẩm không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }
    if (parsed.data.modifierGroups !== undefined) {
      this.assertValidModifierGroups(parsed.data.modifierGroups);
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      const lockedActiveRows = parsed.data.sortOrder !== undefined
        ? await this.lockAndReadActiveSortRows(tx)
        : null;
      const existing = await tx.product.findUnique({ where: { id }, include: productInclude }) as ProductRecord | null;
      if (!existing) throw new NotFoundException({ message: 'Không tìm thấy sản phẩm' });

      const station = parsed.data.station ?? existing.station;
      if (parsed.data.comboItems !== undefined) {
        await this.assertPhysicalComboChildren(tx, station, parsed.data.comboItems);
      } else if (station !== 'COMBO' && existing.station === 'COMBO') {
        await tx.comboItem.deleteMany({ where: { parentProductId: id } });
      }
      if (
        station === 'COMBO' &&
        parsed.data.comboItems === undefined &&
        (!Array.isArray(existing.comboParents) || existing.comboParents.length === 0)
      ) {
        throw new BadRequestException({ message: 'Sản phẩm COMBO phải có ít nhất một món thành phần' });
      }

      const data: Prisma.ProductUpdateInput = {};
      if (parsed.data.name !== undefined) data.name = parsed.data.name;
      if (parsed.data.subtitle !== undefined) data.subtitle = parsed.data.subtitle;
      if (parsed.data.categoryId !== undefined) {
        data.category = parsed.data.categoryId === null
          ? { disconnect: true }
          : { connect: { id: parsed.data.categoryId } };
      }
      if (parsed.data.price !== undefined) data.price = new Prisma.Decimal(parsed.data.price);
      if (parsed.data.station !== undefined) data.station = parsed.data.station;

      const prevIsHidden = Boolean(existing.isHidden);
      if (parsed.data.isAvailable !== undefined || parsed.data.isHidden !== undefined) {
        const nextIsHidden =
          parsed.data.isHidden !== undefined
            ? parsed.data.isHidden
            : parsed.data.isAvailable === true
              ? false
              : prevIsHidden;
        const nextIsAvailable = nextIsHidden
          ? false
          : parsed.data.isAvailable !== undefined
            ? parsed.data.isAvailable
            : existing.isAvailable;
        if (nextIsAvailable !== existing.isAvailable) {
          data.isAvailable = nextIsAvailable;
        }
        if (nextIsHidden !== prevIsHidden) {
          data.isHidden = nextIsHidden;
        }
      }

      if (parsed.data.imageUrl !== undefined) data.imageUrl = parsed.data.imageUrl;

      let reorderedActiveRows: Array<{ id: number; sortOrder: number }> | null = null;
      if (parsed.data.sortOrder !== undefined) {
        if (lockedActiveRows && existing.sortOrder >= 0) {
          const sortedOthers = this.sortActiveRows(lockedActiveRows).filter((row) => row.id !== id);
          const targetPos = Math.min(Math.max(1, parsed.data.sortOrder), sortedOthers.length + 1);
          reorderedActiveRows = [
            ...sortedOthers.slice(0, targetPos - 1),
            { id, sortOrder: existing.sortOrder },
            ...sortedOthers.slice(targetPos - 1),
          ];
          data.sortOrder = targetPos;
        } else {
          data.sortOrder = parsed.data.sortOrder;
        }
      }

      if (parsed.data.comboItems !== undefined) {
        data.comboParents = {
          deleteMany: {},
          create: parsed.data.comboItems.map(({ productId, quantity }) => ({
            childProduct: { connect: { id: productId } }, quantity,
          })),
        };
      }
      if (parsed.data.modifierGroups !== undefined) {
        const nestedModifierGroups = this.buildModifierGroupsUpdateInput(
          existing.modifierGroups ?? [],
          parsed.data.modifierGroups,
        );
        if (Object.keys(nestedModifierGroups).length > 0) {
          data.modifierGroups = nestedModifierGroups;
        }
      }

      const updated = await tx.product.update({ where: { id }, data, include: productInclude }) as ProductRecord;
      if (reorderedActiveRows) {
        await this.persistNormalizedSortOrders(tx, reorderedActiveRows, id);
      }
      return { existing, updated };
    });

    const product = outcome.updated;
    const prevProduct = outcome.existing;
    const changes: Array<{ field: string; from: string; to: string }> = [];
    if (prevProduct.name && prevProduct.name !== product.name) {
      changes.push({ field: 'Tên món', from: prevProduct.name, to: product.name });
    }
    if (parsed.data.subtitle !== undefined && (prevProduct.subtitle ?? '') !== (product.subtitle ?? '')) {
      changes.push({ field: 'Mô tả phụ', from: prevProduct.subtitle || 'Trống', to: product.subtitle || 'Trống' });
    }
    if (parsed.data.price !== undefined && prevProduct.price !== undefined) {
      const oldPrice = prevProduct.price.toNumber();
      const newPrice = product.price.toNumber();
      if (oldPrice !== newPrice) {
        changes.push({ field: 'Đơn giá', from: `${oldPrice.toLocaleString('vi-VN')}đ`, to: `${newPrice.toLocaleString('vi-VN')}đ` });
      }
    }
    if (parsed.data.station !== undefined && prevProduct.station !== product.station) {
      changes.push({ field: 'Khu vực bếp', from: prevProduct.station, to: product.station });
    }
    if (parsed.data.categoryId !== undefined && prevProduct.categoryId !== product.categoryId) {
      changes.push({
        field: 'Danh mục',
        from: prevProduct.category?.name ?? 'Chưa phân nhóm',
        to: product.category?.name ?? 'Chưa phân nhóm',
      });
    }
    const prevStatusLabel = this.formatProductAvailabilityVi(prevProduct.isAvailable, prevProduct.isHidden);
    const nextStatusLabel = this.formatProductAvailabilityVi(product.isAvailable, product.isHidden);
    if (prevStatusLabel !== nextStatusLabel) {
      changes.push({
        field: 'Trạng thái',
        from: prevStatusLabel,
        to: nextStatusLabel,
      });
    }
    if (parsed.data.modifierGroups !== undefined && Array.isArray(prevProduct.modifierGroups)) {
      const describeGroups = (groups: ProductRecord['modifierGroups']) =>
        groups
          .map(
            (g) =>
              `${g.sortOrder ?? ''}:${g.name}[${g.isRequired ? 'R' : 'O'}:${g.maxSelect}:${g.isAutoSelect ? 'A' : ''}:${g.allowSubstitution ? 'S' : ''}:${g.allowQuantity ? 'Q' : ''}:${g.modifiers
                .map(
                  (m) =>
                    `${m.sortOrder ?? ''}:${m.name}:${m.extraPrice?.toString?.() ?? m.extraPrice}:${m.isAvailable === false ? '0' : '1'}:${m.isDefaultChecked ? 'D' : ''}:${m.defaultSubstituteName ?? ''}:${Array.isArray(m.allowedSubstituteNames) ? m.allowedSubstituteNames.join(',') : '*'}`,
                )
                .join('|')}]`,
          )
          .join(', ');
      const oldGroups = prevProduct.modifierGroups.map((g) => `${g.name} (${g.modifiers.length})`).join(', ');
      const newGroups = product.modifierGroups.map((g) => `${g.name} (${g.modifiers.length})`).join(', ');
      if (
        oldGroups !== newGroups ||
        describeGroups(prevProduct.modifierGroups) !== describeGroups(product.modifierGroups)
      ) {
        changes.push({ field: 'Nhóm tuỳ chọn', from: oldGroups || 'Không có', to: newGroups || 'Không có' });
      }
      const describeSubRules = (groups: ProductRecord['modifierGroups']) =>
        groups
          .filter((g) => g.allowSubstitution)
          .flatMap((g) =>
            g.modifiers.map((m) => {
              const allowed = Array.isArray(m.allowedSubstituteNames)
                ? m.allowedSubstituteNames.join('/') || 'Không đổi'
                : 'Tất cả';
              const defLabel = m.defaultSubstituteName?.trim() || 'Không đổi tự động';
              return `${m.name}: [${allowed}] (Ưu tiên: ${defLabel})`;
            }),
          )
          .join('; ');
      const oldSubRules = describeSubRules(prevProduct.modifierGroups);
      const newSubRules = describeSubRules(product.modifierGroups);
      if (oldSubRules !== newSubRules) {
        changes.push({
          field: 'Quy tắc đổi món',
          from: oldSubRules || 'Không có',
          to: newSubRules || 'Không có',
        });
      }
      const oldOut = prevProduct.modifierGroups.flatMap((g) => g.modifiers).filter((m) => m.isAvailable === false).map((m) => m.name);
      const newOut = product.modifierGroups.flatMap((g) => g.modifiers).filter((m) => m.isAvailable === false).map((m) => m.name);
      if (oldOut.join(', ') !== newOut.join(', ')) {
        changes.push({ field: 'Topping tạm hết', from: oldOut.join(', ') || 'Không có', to: newOut.join(', ') || 'Không có' });
      }
    }

    this.invalidatePublicMenuCache();
    this.posSocketGateway?.emitMenuUpdated();
    const unavailableToppings = (parsed.data.modifierGroups ?? [])
      .flatMap((group) => group.modifiers)
      .filter((mod) => mod.isAvailable === false)
      .map((mod) => mod.name);
    const updateMessage = unavailableToppings.length > 0
      ? `cập nhật món ăn (đánh dấu Tạm hết topping: ${unavailableToppings.join(', ')})`
      : 'cập nhật thông tin món ăn';
    const enrichedChanges = changes.map((entry) => {
      if (entry.field === 'Tên món' || entry.field === 'Mô tả phụ' || entry.field === 'Danh mục') {
        return { ...entry, group: 'Thông tin cơ bản' };
      }
      if (entry.field === 'Đơn giá') {
        return { ...entry, group: 'Giá & Khu vực bếp', kind: 'money' as const };
      }
      if (entry.field === 'Khu vực bếp') {
        return {
          ...entry,
          from: formatStationVi(entry.from),
          to: formatStationVi(entry.to),
          group: 'Giá & Khu vực bếp',
        };
      }
      if (entry.field === 'Trạng thái') {
        return { ...entry, group: 'Trạng thái', kind: 'status' as const };
      }
      if (entry.field === 'Nhóm tuỳ chọn' || entry.field === 'Quy tắc đổi món' || entry.field === 'Topping tạm hết') {
        return {
          ...entry,
          group: 'Tuỳ chọn & Đổi món',
          kind: 'list' as const,
          collapsible: entry.from.length > 90 || entry.to.length > 90,
        };
      }
      return entry;
    });
    if (prevProduct.sortOrder !== product.sortOrder) {
      diffField(enrichedChanges, 'Thứ tự hiển thị', String(prevProduct.sortOrder), String(product.sortOrder), {
        group: 'Thông tin cơ bản',
      });
    }
    const prevComboItems = Array.isArray(prevProduct.comboParents) ? prevProduct.comboParents : [];
    const nextComboItems = Array.isArray(product.comboParents) ? product.comboParents : [];
    const prevComboKey = prevComboItems.map((i) => `${i.childProductId}:${i.quantity}`).join(',');
    const nextComboKey = nextComboItems.map((i) => `${i.childProductId}:${i.quantity}`).join(',');
    if (prevComboKey !== nextComboKey) {
      const [prevComboText, nextComboText] = await Promise.all([
        this.formatComboChildrenForAudit(prevComboItems),
        this.formatComboChildrenForAudit(nextComboItems),
      ]);
      diffField(enrichedChanges, 'Thành phần Combo', prevComboText || 'Không có', nextComboText || 'Không có', {
        group: 'Thành phần Combo',
        kind: 'list',
        collapsible: prevComboItems.length > 2 || nextComboItems.length > 2,
      });
    }
    if ((prevProduct.imageUrl ?? null) !== (product.imageUrl ?? null)) {
      diffField(
        enrichedChanges,
        'Hình ảnh món',
        prevProduct.imageUrl ? 'Đã gắn ảnh' : 'Chưa có ảnh',
        product.imageUrl ? 'Đã gắn ảnh' : 'Chưa có ảnh',
        { group: 'Thông tin cơ bản' },
      );
    }

    await this.auditLogService?.record({
      module: 'MENU',
      action: 'Cập nhật món ăn',
      detail: `"${product.name}"`,
      message: updateMessage,
      actor,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: product.name,
        changes: enrichedChanges,
        extra: {
          productId: product.id,
          productName: product.name,
          ...(product.category?.name ? { categoryLabel: product.category.name } : {}),
          ...(unavailableToppings.length > 0 ? { unavailableToppings } : {}),
        },
      }),
    });

    return this.toProduct(product as ProductRecord);
  }

  async deleteProduct(id: number, actor?: AuthPrincipal) {
    const result = await this.prisma.$transaction(async (tx) => {
      const lockedActiveRows = await this.lockAndReadActiveSortRows(tx);
      const existing = await tx.product.findUnique({
        where: { id },
        include: {
          _count: { select: { orderItems: true, comboChildren: true } },
        },
      });
      if (!existing) throw new NotFoundException({ message: 'Không tìm thấy sản phẩm' });

      if (typeof tx.orderItem?.count === 'function') {
        const activeOrderItemsCount = await tx.orderItem.count({
          where: {
            productId: id,
            kitchenStatus: { not: 'CANCELLED' },
            order: { status: { in: ['PENDING', 'SERVING'] } },
          },
        });
        if (activeOrderItemsCount > 0) {
          throw new BadRequestException({
            code: 'PRODUCT_IN_ACTIVE_ORDER',
            message: 'Không thể xoá món ăn đang có trong hoá đơn đang phục vụ. Vui lòng dùng tính năng Tạm ẩn món.',
          });
        }
      }

      if (existing._count.comboChildren > 0) {
        const activeComboParents = typeof tx.comboItem?.count === 'function'
          ? await tx.comboItem.count({
              where: { childProductId: id, parentProduct: { sortOrder: { gte: 0 } } },
            })
          : existing._count.comboChildren;
        if (activeComboParents > 0) {
          throw new BadRequestException({
            code: 'PRODUCT_IN_COMBO',
            message: 'Không thể xoá món ăn đang là thành phần của Combo. Vui lòng xoá hoặc gỡ khỏi Combo trước, hoặc dùng tính năng Tạm ẩn món.',
          });
        }
      }

      if (existing._count.orderItems > 0 || existing._count.comboChildren > 0) {
        await tx.product.update({
          where: { id },
          data: {
            isAvailable: false,
            isHidden: true,
            category: { disconnect: true },
            sortOrder: -9999,
            comboParents: { deleteMany: {} },
          },
        });
        if (lockedActiveRows) {
          const remaining = this.sortActiveRows(lockedActiveRows).filter((row) => row.id !== id);
          await this.persistNormalizedSortOrders(tx, remaining);
        }
        return {
          deleted: true,
          softDisabled: false,
          archivedHistorical: true,
          id,
          name: existing.name,
          price: existing.price !== undefined ? formatMoneyForAudit(existing.price) : undefined,
          station: existing.station !== undefined ? formatStationVi(existing.station) : undefined,
        };
      }

      await tx.product.delete({ where: { id } });
      if (lockedActiveRows) {
        const remaining = this.sortActiveRows(lockedActiveRows).filter((row) => row.id !== id);
        await this.persistNormalizedSortOrders(tx, remaining);
      }
      return {
        deleted: true,
        softDisabled: false,
        archivedHistorical: false,
        id,
        name: existing.name,
        price: existing.price !== undefined ? formatMoneyForAudit(existing.price) : undefined,
        station: existing.station !== undefined ? formatStationVi(existing.station) : undefined,
      };
    });

    this.invalidatePublicMenuCache();
    this.posSocketGateway?.emitMenuUpdated();
    const productName = 'name' in result && result.name ? result.name : `#${id}`;
    const deleteChanges: AuditChangeEntry[] = [];
    addDeleteField(deleteChanges, 'Tên món', productName, {
      group: 'Thông tin món bị xoá',
      deletedTo: result.archivedHistorical ? 'Đã lưu trữ (ẩn lịch sử)' : 'Đã xoá khỏi thực đơn',
    });
    if (result.price) {
      addDeleteField(deleteChanges, 'Đơn giá', result.price, { group: 'Thông tin món bị xoá' });
    }
    if (result.station) {
      addDeleteField(deleteChanges, 'Khu vực bếp', result.station, { group: 'Thông tin món bị xoá' });
    }
    await this.auditLogService?.record({
      module: 'MENU',
      action: 'Xoá món ăn',
      detail: `"${productName}"`,
      message: `xoá món ăn "${productName}" khỏi thực đơn`,
      actor,
      metadata: buildAuditMetadata({
        operationType: 'DELETE',
        subject: productName,
        changes: deleteChanges,
        extra: { productId: id, productName },
      }),
    });

    return { deleted: result.deleted, softDisabled: result.softDisabled, id: result.id };
  }

  async importProductsExcel(input: ImportMenuExcelRequest, actor?: AuthPrincipal) {
    const parsed = ImportMenuExcelRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Dữ liệu nhập từ file Excel không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    const resolveStationCode = (
      rawStation: string | undefined,
      stationRows: Array<{ name: string; metadata: Prisma.JsonValue }>,
    ): string => {
      const normalized = normalizeVietnameseString(rawStation ?? '');
      if (!normalized || normalized === 'bep nau' || normalized === 'bep_nau') return 'BEP_NAU';
      if (normalized === 'bep chien' || normalized === 'bep_chien') return 'BEP_CHIEN';
      if (normalized === 'pha che' || normalized === 'pha_che') return 'PHA_CHE';
      if (normalized === 'combo') return 'COMBO';
      for (const row of stationRows) {
        const meta = (row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata))
          ? (row.metadata as { code?: string; stationCode?: string })
          : {};
        const code = meta.stationCode ?? meta.code;
        if (code && (normalizeVietnameseString(row.name) === normalized || normalizeVietnameseString(code) === normalized)) {
          return code;
        }
      }
      return 'BEP_NAU';
    };

    const summary = await this.prisma.$transaction(async (tx) => {
      const hasRawSortSupport = Boolean(await this.lockAndReadActiveSortRows(tx));
      const existingProducts = (await tx.product.findMany({
        where: { sortOrder: { gte: 0 } },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        include: productInclude,
      })) as ProductRecord[];

      const stationRows = typeof tx.masterData?.findMany === 'function'
        ? await tx.masterData.findMany({
            where: { category: MdmCategory.KITCHEN_STATION },
            select: { name: true, metadata: true },
          })
        : [];

      const categoryRows = typeof tx.masterData?.findMany === 'function'
        ? await tx.masterData.findMany({
            where: { category: MdmCategory.MENU_CATEGORY },
            select: { id: true, name: true, normalizedName: true, isActive: true },
          })
        : [];

      const categoryByNormalized = new Map(
        categoryRows.map((c) => [c.normalizedName, c]),
      );

      const existingByNormalizedName = new Map<string, ProductRecord>();
      for (const prod of existingProducts) {
        const key = normalizeVietnameseString(prod.name);
        if (!existingByNormalizedName.has(key)) {
          existingByNormalizedName.set(key, prod);
        }
      }

      const matchedProductIds = new Set<number>();
      let createdCount = 0;
      let updatedCount = 0;
      let deletedCount = 0;
      const skippedActiveOrderProducts: string[] = [];
      const createdNames: string[] = [];
      const updatedNames: string[] = [];
      const deletedNames: string[] = [];
      let nextSortOrder = existingProducts.reduce((max, item) => Math.max(max, item.sortOrder), 0) + 1;

      for (const row of parsed.data.items) {
        const normalizedProductName = normalizeVietnameseString(row.name);
        if (!normalizedProductName) continue;

        const mappedStation = resolveStationCode(row.station, stationRows);

        let resolvedCategoryId: number | null = null;
        const cleanCategoryName = row.categoryName?.trim() ?? '';
        const normalizedCategory = normalizeVietnameseString(cleanCategoryName);
        if (cleanCategoryName && normalizedCategory !== 'chua phan nhom') {
          const foundCategory = categoryByNormalized.get(normalizedCategory);
          if (foundCategory) {
            if (!foundCategory.isActive && typeof tx.masterData?.update === 'function') {
              await tx.masterData.update({
                where: { id: foundCategory.id },
                data: { isActive: true },
              });
            }
            resolvedCategoryId = foundCategory.id;
          } else if (typeof tx.masterData?.create === 'function') {
            const createdCategory = await tx.masterData.create({
              data: {
                category: MdmCategory.MENU_CATEGORY,
                name: cleanCategoryName,
                normalizedName: normalizedCategory,
                isActive: true,
                metadata: {
                  defaultStation: mappedStation === 'COMBO' ? 'COMBO' : mappedStation,
                  stationCode: mappedStation === 'COMBO' ? 'COMBO' : mappedStation,
                },
              },
              select: { id: true, name: true, normalizedName: true, isActive: true },
            });
            categoryByNormalized.set(normalizedCategory, createdCategory);
            resolvedCategoryId = createdCategory.id;
          }
        }

        const existing = existingByNormalizedName.get(normalizedProductName);
        if (existing) {
          matchedProductIds.add(existing.id);

          const nextSubtitle = row.subtitle !== undefined ? (row.subtitle?.trim() || null) : existing.subtitle ?? null;
          const nextStation =
            mappedStation === 'COMBO' && existing.station !== 'COMBO' && existing.comboParents.length === 0
              ? existing.station
              : mappedStation;

          const rowIsHidden = Boolean(row.isHidden);
          const rowIsAvailable = rowIsHidden ? false : row.isAvailable;
          const updateData: Prisma.ProductUpdateInput = {
            name: row.name.trim(),
            subtitle: nextSubtitle,
            category: resolvedCategoryId === null
              ? { disconnect: true }
              : { connect: { id: resolvedCategoryId } },
            price: new Prisma.Decimal(row.price),
            station: nextStation,
            isAvailable: rowIsAvailable,
            isHidden: rowIsHidden,
            sortOrder: row.sortOrder > 0 ? row.sortOrder : existing.sortOrder,
          };

          if (nextStation !== 'COMBO' && existing.station === 'COMBO') {
            updateData.comboParents = { deleteMany: {} };
          }

          if (row.modifierGroupsText !== undefined && (row.modifierGroupsText === null || row.modifierGroupsText.trim() === '')) {
            updateData.modifierGroups = { deleteMany: {} };
          }

          await tx.product.update({
            where: { id: existing.id },
            data: updateData,
          });
          updatedCount += 1;
          updatedNames.push(`${row.name.trim()} (${formatMoneyForAudit(row.price)})`);
        } else {
          const safeCreateStation = mappedStation === 'COMBO' ? 'BEP_NAU' : mappedStation;
          const autoSizeGroups = isDrinkSizeCategoryName(cleanCategoryName)
            ? [
                {
                  name: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.name,
                  isRequired: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.isRequired,
                  maxSelect: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.maxSelect,
                  isAutoSelect: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.isAutoSelect,
                  allowSubstitution: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.allowSubstitution,
                  allowQuantity: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.allowQuantity,
                  sortOrder: 0,
                  modifiers: {
                    create: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.modifiers.map((m, mIdx) => ({
                      name: m.name,
                      extraPrice: new Prisma.Decimal(m.extraPrice),
                      sortOrder: mIdx,
                      ...(m.isDefaultChecked ? { isDefaultChecked: true } : {}),
                    })),
                  },
                },
              ]
            : [];
          const rowIsHidden = Boolean(row.isHidden);
          const rowIsAvailable = rowIsHidden ? false : row.isAvailable;
          const created = await tx.product.create({
            data: {
              name: row.name.trim(),
              subtitle: row.subtitle?.trim() || null,
              ...(resolvedCategoryId !== null ? { categoryId: resolvedCategoryId } : {}),
              price: new Prisma.Decimal(row.price),
              station: safeCreateStation,
              isAvailable: rowIsAvailable,
              isHidden: rowIsHidden,
              sortOrder: row.sortOrder > 0 ? row.sortOrder : nextSortOrder++,
              ...(autoSizeGroups.length > 0 ? { modifierGroups: { create: autoSizeGroups } } : {}),
            },
            include: productInclude,
          });
          existingByNormalizedName.set(normalizedProductName, created as ProductRecord);
          matchedProductIds.add(created.id);
          createdCount += 1;
          createdNames.push(`${created.name} (${formatMoneyForAudit(created.price)})`);
        }
      }

      if (parsed.data.syncMissingAsDeleted) {
        for (const existing of existingProducts) {
          if (matchedProductIds.has(existing.id)) continue;

          if (typeof tx.orderItem?.count === 'function') {
            const activeOrderItemsCount = await tx.orderItem.count({
              where: {
                productId: existing.id,
                kitchenStatus: { not: 'CANCELLED' },
                order: { status: { in: ['PENDING', 'SERVING'] } },
              },
            });
            if (activeOrderItemsCount > 0) {
              await tx.product.update({
                where: { id: existing.id },
                data: { isAvailable: false },
              });
              skippedActiveOrderProducts.push(existing.name);
              continue;
            }
          }

          const counts = typeof tx.product.findUnique === 'function'
            ? await tx.product.findUnique({
                where: { id: existing.id },
                select: { _count: { select: { orderItems: true, comboChildren: true } } },
              })
            : null;
          const hasRefs = (counts?._count.orderItems ?? 0) > 0 || (counts?._count.comboChildren ?? 0) > 0;
          if (hasRefs) {
            await tx.product.update({
              where: { id: existing.id },
              data: {
                isAvailable: false,
                isHidden: true,
                category: { disconnect: true },
                sortOrder: -9999,
                comboParents: { deleteMany: {} },
              },
            });
          } else {
            await tx.product.delete({ where: { id: existing.id } });
          }
          deletedCount += 1;
          deletedNames.push(existing.name);
        }
      }

      if (hasRawSortSupport) {
        const finalRows = await this.lockAndReadActiveSortRows(tx);
        if (finalRows) {
          await this.persistNormalizedSortOrders(tx, this.sortActiveRows(finalRows));
        }
      }

      return {
        createdCount,
        updatedCount,
        deletedCount,
        skippedActiveOrderProducts,
        createdNames,
        updatedNames,
        deletedNames,
      };
    });

    this.invalidatePublicMenuCache();
    this.posSocketGateway?.emitMenuUpdated();
    const excelChanges: AuditChangeEntry[] = [];
    if (summary.createdCount > 0) {
      addCreateField(
        excelChanges,
        `Món thêm mới (${summary.createdCount})`,
        summary.createdNames.join('\n') || `${summary.createdCount} món`,
        { group: 'Kết quả đồng bộ', kind: 'list', collapsible: summary.createdCount > 3 },
      );
    }
    if (summary.updatedCount > 0) {
      addChange(
        excelChanges,
        `Món cập nhật (${summary.updatedCount})`,
        'Dữ liệu thực đơn trước khi nhập',
        summary.updatedNames.join('\n') || `${summary.updatedCount} món`,
        { group: 'Kết quả đồng bộ', kind: 'list', collapsible: summary.updatedCount > 3 },
      );
    }
    if (summary.deletedCount > 0) {
      addDeleteField(
        excelChanges,
        `Món xoá / ẩn (${summary.deletedCount})`,
        summary.deletedNames.join('\n') || `${summary.deletedCount} món`,
        { group: 'Kết quả đồng bộ', kind: 'list', collapsible: summary.deletedCount > 3 },
      );
    }
    if (summary.skippedActiveOrderProducts.length > 0) {
      addChange(
        excelChanges,
        `Món giữ lại (đang có khách gọi)`,
        'Đánh dấu ẩn khi không còn trong file',
        summary.skippedActiveOrderProducts.join(', '),
        { group: 'Kết quả đồng bộ', kind: 'list' },
      );
    }

    const publicSummary = {
      createdCount: summary.createdCount,
      updatedCount: summary.updatedCount,
      deletedCount: summary.deletedCount,
      skippedActiveOrderProducts: summary.skippedActiveOrderProducts,
    };

    await this.auditLogService?.record({
      module: 'MENU',
      action: 'Nhập file Excel',
      detail: `Tạo mới ${summary.createdCount}, cập nhật ${summary.updatedCount}, xoá ${summary.deletedCount} món`,
      message: `đồng bộ thực đơn từ file Excel (tạo mới ${summary.createdCount} món, cập nhật ${summary.updatedCount} món, xoá ${summary.deletedCount} món)`,
      actor,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: `Đồng bộ Excel (${summary.createdCount} thêm · ${summary.updatedCount} sửa · ${summary.deletedCount} xoá)`,
        changes: excelChanges,
        extra: publicSummary,
      }),
    });

    return ImportMenuExcelResponseSchema.parse(publicSummary);
  }

  private async formatComboChildrenForAudit(
    items: Array<{ childProductId: number; quantity: number }>,
  ): Promise<string> {
    if (items.length === 0) return '';
    const childIds = [...new Set(items.map((item) => item.childProductId))];
    const nameMap = new Map<number, string>();
    if (childIds.length > 0 && typeof this.prisma?.product?.findMany === 'function') {
      const children = await this.prisma.product.findMany({
        where: { id: { in: childIds } },
        select: { id: true, name: true },
      });
      for (const child of children) {
        nameMap.set(child.id, child.name);
      }
    }
    return items
      .map((item) => `${item.quantity}× ${nameMap.get(item.childProductId) ?? `Món #${item.childProductId}`}`)
      .join('\n');
  }

  private async assertPhysicalComboChildren(
    tx: Prisma.TransactionClient,
    station: string,
    comboItems: Array<{ productId: number; quantity: number }>,
  ): Promise<void> {
    if (station !== 'COMBO') {
      if (comboItems.length > 0) throw new BadRequestException({ message: 'Món thường không được có món thành phần' });
      return;
    }
    if (comboItems.length === 0) throw new BadRequestException({ message: 'Sản phẩm COMBO phải có ít nhất một món thành phần' });

    const childIds = [...new Set(comboItems.map(({ productId }) => productId))];
    if (childIds.length !== comboItems.length) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Mỗi món thành phần trong COMBO chỉ được chọn 1 lần (hãy tăng số lượng nếu cần)',
      });
    }
    const children = await tx.product.findMany({
      where: { id: { in: childIds } },
      select: { id: true, station: true },
    });
    if (children.length !== childIds.length || children.some(({ station: childStation }) => childStation === 'COMBO')) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Món thành phần phải tồn tại và thuộc một trạm bếp thực',
      });
    }
  }

  private assertValidModifierGroups(
    groups: CreateProductInput['modifierGroups'],
  ): void {
    if (!groups || groups.length === 0) return;

    const ruleError = validateProductModifierGroups(groups);
    if (ruleError) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: ruleError,
        details: {
          fieldErrors: {
            modifierGroups: [ruleError],
          },
        },
      });
    }
  }

  private toSingleModifierGroupCreateInput(
    group: NonNullable<CreateProductInput['modifierGroups']>[number],
    sortOrder: number,
  ): Prisma.ModifierGroupCreateWithoutProductInput {
    const effectiveIsAutoSelect = Boolean(group.isAutoSelect || group.allowSubstitution);
    return {
      name: group.name,
      isRequired: group.isRequired,
      maxSelect: group.maxSelect,
      ...(effectiveIsAutoSelect ? { isAutoSelect: true } : {}),
      ...(group.allowSubstitution ? { allowSubstitution: true } : {}),
      ...(group.allowQuantity ? { allowQuantity: true } : {}),
      sortOrder,
      modifiers: {
        create: group.modifiers.map((modifier, mIdx) => {
          const normalizedAllowed = group.allowSubstitution
            ? normalizeSubstituteNameList(modifier.allowedSubstituteNames, modifier.name)
            : null;
          const resolvedDefaultSub =
            group.allowSubstitution && modifier.defaultSubstituteName?.trim()
              ? modifier.defaultSubstituteName.trim()
              : null;
          const effectiveExtraPrice =
            effectiveIsAutoSelect || group.allowSubstitution ? 0 : modifier.extraPrice;

          return {
            name: modifier.name,
            extraPrice: new Prisma.Decimal(effectiveExtraPrice),
            sortOrder: mIdx,
            ...(modifier.isDefaultChecked ? { isDefaultChecked: true } : {}),
            ...(modifier.isAvailable === false ? { isAvailable: false } : {}),
            ...(resolvedDefaultSub ? { defaultSubstituteName: resolvedDefaultSub } : {}),
            ...(normalizedAllowed !== null ? { allowedSubstituteNames: normalizedAllowed } : {}),
          };
        }),
      },
    };
  }

  private toModifierUpdateFields(
    group: NonNullable<UpdateProductInput['modifierGroups']>[number],
    modifier: NonNullable<UpdateProductInput['modifierGroups']>[number]['modifiers'][number],
    sortOrder: number,
  ) {
    const effectiveIsAutoSelect = Boolean(group.isAutoSelect || group.allowSubstitution);
    const normalizedAllowed = group.allowSubstitution
      ? normalizeSubstituteNameList(modifier.allowedSubstituteNames, modifier.name)
      : null;
    const resolvedDefaultSub =
      group.allowSubstitution && modifier.defaultSubstituteName?.trim()
        ? modifier.defaultSubstituteName.trim()
        : null;
    const effectiveExtraPrice =
      effectiveIsAutoSelect || group.allowSubstitution ? 0 : modifier.extraPrice;

    return {
      name: modifier.name,
      extraPrice: new Prisma.Decimal(effectiveExtraPrice),
      isDefaultChecked: Boolean(modifier.isDefaultChecked),
      isAvailable: modifier.isAvailable !== false,
      defaultSubstituteName: resolvedDefaultSub,
      allowedSubstituteNames: normalizedAllowed !== null ? normalizedAllowed : Prisma.DbNull,
      sortOrder,
    };
  }

  private toModifierGroupsCreateInput(groups: NonNullable<CreateProductInput['modifierGroups']>) {
    return groups.map((group, gIdx) => this.toSingleModifierGroupCreateInput(group, gIdx));
  }

  private buildModifierGroupsUpdateInput(
    existingGroups: ProductRecord['modifierGroups'],
    incomingGroups: NonNullable<UpdateProductInput['modifierGroups']>,
  ): Prisma.ModifierGroupUpdateManyWithoutProductNestedInput {
    const existingGroupById = new Map(existingGroups.map((g) => [g.id, g]));
    const seenIncomingGroupIds = new Set<number>();
    const hasExplicitGroupIds = incomingGroups.some((g) => g.id !== undefined);

    for (const group of incomingGroups) {
      if (group.id !== undefined) {
        if (seenIncomingGroupIds.has(group.id)) {
          throw new UnprocessableEntityException({
            code: ErrorCodes.VALIDATION_FAILED,
            message: 'Mã nhóm tuỳ chọn bị trùng trong yêu cầu cập nhật',
          });
        }
        if (!existingGroupById.has(group.id)) {
          throw new UnprocessableEntityException({
            code: ErrorCodes.VALIDATION_FAILED,
            message: 'Nhóm tuỳ chọn không thuộc sản phẩm này',
          });
        }
        seenIncomingGroupIds.add(group.id);
      }
    }

    const usedExistingGroupIds = new Set<number>(seenIncomingGroupIds);
    const existingGroupByUniqueKey = new Map<string, ProductRecord['modifierGroups'][number] | null>();
    if (!hasExplicitGroupIds) {
      for (const existingGroup of existingGroups) {
        const key = normalizeVietnameseString(existingGroup.name);
        if (!key) continue;
        if (existingGroupByUniqueKey.has(key)) {
          existingGroupByUniqueKey.set(key, null);
        } else {
          existingGroupByUniqueKey.set(key, existingGroup);
        }
      }
    }

    const resolvedGroups = incomingGroups.map((group, gIdx) => {
      let matchedExisting: ProductRecord['modifierGroups'][number] | undefined;
      if (group.id !== undefined) {
        matchedExisting = existingGroupById.get(group.id);
      } else if (!hasExplicitGroupIds) {
        const key = normalizeVietnameseString(group.name);
        const candidate = key ? existingGroupByUniqueKey.get(key) : null;
        if (candidate && !usedExistingGroupIds.has(candidate.id)) {
          matchedExisting = candidate;
          usedExistingGroupIds.add(candidate.id);
        }
      }
      return { group, sortOrder: gIdx, matchedExisting };
    });

    for (const { group, matchedExisting } of resolvedGroups) {
      const existingModById = new Map((matchedExisting?.modifiers ?? []).map((m) => [m.id, m]));
      const seenModIds = new Set<number>();
      for (const mod of group.modifiers) {
        if (mod.id !== undefined) {
          if (seenModIds.has(mod.id)) {
            throw new UnprocessableEntityException({
              code: ErrorCodes.VALIDATION_FAILED,
              message: `Mã tuỳ chọn bị trùng trong nhóm "${group.name}"`,
            });
          }
          if (!matchedExisting || !existingModById.has(mod.id)) {
            throw new UnprocessableEntityException({
              code: ErrorCodes.VALIDATION_FAILED,
              message: `Tuỳ chọn không thuộc nhóm "${group.name}" hoặc sản phẩm này`,
            });
          }
          seenModIds.add(mod.id);
        }
      }
    }

    const keptGroupIds = new Set(
      resolvedGroups.flatMap((entry) => (entry.matchedExisting ? [entry.matchedExisting.id] : [])),
    );
    const deletedGroupIds = existingGroups
      .filter((existingGroup) => !keptGroupIds.has(existingGroup.id))
      .map((existingGroup) => existingGroup.id);

    const updates: Prisma.ModifierGroupUpdateWithWhereUniqueWithoutProductInput[] = [];
    const creates: Prisma.ModifierGroupCreateWithoutProductInput[] = [];

    for (const { group, sortOrder, matchedExisting } of resolvedGroups) {
      if (!matchedExisting) {
        creates.push(this.toSingleModifierGroupCreateInput(group, sortOrder));
        continue;
      }

      const existingMods = matchedExisting.modifiers ?? [];
      const existingModById = new Map(existingMods.map((m) => [m.id, m]));
      const hasExplicitModIds = group.modifiers.some((m) => m.id !== undefined);
      const usedExistingModIds = new Set(
        group.modifiers.flatMap((m) => (m.id !== undefined ? [m.id] : [])),
      );
      const existingModByUniqueKey = new Map<
        string,
        ProductRecord['modifierGroups'][number]['modifiers'][number] | null
      >();
      if (!hasExplicitModIds) {
        for (const existingMod of existingMods) {
          const key = normalizeVietnameseString(existingMod.name);
          if (!key) continue;
          if (existingModByUniqueKey.has(key)) {
            existingModByUniqueKey.set(key, null);
          } else {
            existingModByUniqueKey.set(key, existingMod);
          }
        }
      }

      const resolvedModifiers = group.modifiers.map((mod, mIdx) => {
        let matchedMod: ProductRecord['modifierGroups'][number]['modifiers'][number] | undefined;
        if (mod.id !== undefined) {
          matchedMod = existingModById.get(mod.id);
        } else if (!hasExplicitModIds) {
          const key = normalizeVietnameseString(mod.name);
          const candidate = key ? existingModByUniqueKey.get(key) : null;
          if (candidate && !usedExistingModIds.has(candidate.id)) {
            matchedMod = candidate;
            usedExistingModIds.add(candidate.id);
          }
        }
        return { mod, sortOrder: mIdx, matchedMod };
      });

      const keptModIds = new Set(
        resolvedModifiers.flatMap((entry) => (entry.matchedMod ? [entry.matchedMod.id] : [])),
      );
      const deletedModIds = existingMods
        .filter((m) => !keptModIds.has(m.id))
        .map((m) => m.id);

      const modUpdates: Prisma.ModifierUpdateWithWhereUniqueWithoutGroupInput[] = [];
      const modCreates: Prisma.ModifierCreateWithoutGroupInput[] = [];

      for (const { mod, sortOrder: modSortOrder, matchedMod } of resolvedModifiers) {
        if (matchedMod) {
          modUpdates.push({
            where: { id: matchedMod.id },
            data: this.toModifierUpdateFields(group, mod, modSortOrder),
          });
        } else {
          const effectiveIsAutoSelect = Boolean(group.isAutoSelect || group.allowSubstitution);
          const normalizedAllowed = group.allowSubstitution
            ? normalizeSubstituteNameList(mod.allowedSubstituteNames, mod.name)
            : null;
          const resolvedDefaultSub =
            group.allowSubstitution && mod.defaultSubstituteName?.trim()
              ? mod.defaultSubstituteName.trim()
              : null;
          const effectiveExtraPrice =
            effectiveIsAutoSelect || group.allowSubstitution ? 0 : mod.extraPrice;
          modCreates.push({
            name: mod.name,
            extraPrice: new Prisma.Decimal(effectiveExtraPrice),
            sortOrder: modSortOrder,
            ...(mod.isDefaultChecked ? { isDefaultChecked: true } : {}),
            ...(mod.isAvailable === false ? { isAvailable: false } : {}),
            ...(resolvedDefaultSub ? { defaultSubstituteName: resolvedDefaultSub } : {}),
            ...(normalizedAllowed !== null ? { allowedSubstituteNames: normalizedAllowed } : {}),
          });
        }
      }

      updates.push({
        where: { id: matchedExisting.id },
        data: {
          name: group.name,
          isRequired: group.isRequired,
          maxSelect: group.maxSelect,
          isAutoSelect: Boolean(group.isAutoSelect || group.allowSubstitution),
          allowSubstitution: group.allowSubstitution,
          allowQuantity: group.allowQuantity,
          sortOrder,
          modifiers: {
            ...(deletedModIds.length > 0 ? { deleteMany: { id: { in: deletedModIds } } } : {}),
            ...(modUpdates.length > 0 ? { update: modUpdates } : {}),
            ...(modCreates.length > 0 ? { create: modCreates } : {}),
          },
        },
      });
    }

    return {
      ...(deletedGroupIds.length > 0 ? { deleteMany: { id: { in: deletedGroupIds } } } : {}),
      ...(updates.length > 0 ? { update: updates } : {}),
      ...(creates.length > 0 ? { create: creates } : {}),
    };
  }

  private formatProductAvailabilityVi(isAvailable: boolean, isHidden?: boolean): string {
    if (isHidden) return 'Tạm ẩn';
    return isAvailable ? 'Đang bán' : 'Tạm hết';
  }

  private async lockAndReadActiveSortRows(
    tx: Prisma.TransactionClient,
  ): Promise<Array<{ id: number; sortOrder: number }> | null> {
    const rawQuery = (tx as { $queryRaw?: unknown }).$queryRaw;
    if (typeof rawQuery !== 'function') {
      return null;
    }
    const rows = await tx.$queryRaw<Array<{ id: number; sortOrder: number }>>(
      Prisma.sql`SELECT id, sort_order AS "sortOrder" FROM products WHERE sort_order >= 0 ORDER BY id ASC FOR UPDATE`,
    );
    return Array.isArray(rows)
      ? rows.map((row) => ({ id: Number(row.id), sortOrder: Number(row.sortOrder) }))
      : [];
  }

  private sortActiveRows(
    rows: ReadonlyArray<{ id: number; sortOrder: number }>,
  ): Array<{ id: number; sortOrder: number }> {
    return [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  }

  private async persistNormalizedSortOrders(
    tx: Prisma.TransactionClient,
    orderedRows: ReadonlyArray<{ id: number; sortOrder: number }>,
    skipProductId?: number,
  ): Promise<void> {
    const updates: Array<{ id: number; nextSortOrder: number }> = [];
    for (let idx = 0; idx < orderedRows.length; idx += 1) {
      const row = orderedRows[idx]!;
      const nextSortOrder = idx + 1;
      if (row.id === skipProductId) continue;
      if (row.sortOrder !== nextSortOrder) {
        updates.push({ id: row.id, nextSortOrder });
      }
    }
    if (updates.length === 0) return;

    const rawExecute = (tx as { $executeRaw?: unknown }).$executeRaw;
    if (typeof rawExecute === 'function') {
      const valueTuples = updates.map((u) => Prisma.sql`(${u.id}::int, ${u.nextSortOrder}::int)`);
      await tx.$executeRaw(
        Prisma.sql`UPDATE products AS p SET sort_order = v.sort_order FROM (VALUES ${Prisma.join(valueTuples)}) AS v(id, sort_order) WHERE p.id = v.id`,
      );
      return;
    }

    if (typeof tx.product?.update === 'function') {
      for (const u of updates) {
        await tx.product.update({
          where: { id: u.id },
          data: { sortOrder: u.nextSortOrder },
        });
      }
    }
  }

  private toProduct(record: ProductRecord) {
    const isCategoryActive = record.category ? record.category.isActive !== false : true;
    const isHidden = Boolean(record.isHidden);
    return ProductSchema.parse({
      id: record.id,
      name: record.name,
      subtitle: record.subtitle ?? null,
      categoryId: isCategoryActive ? (record.categoryId ?? record.category?.id ?? null) : null,
      categoryName: isCategoryActive ? (record.category?.name ?? null) : null,
      price: record.price.toNumber(),
      station: record.station,
      isAvailable: isHidden ? false : record.isAvailable,
      isHidden,
      imageUrl: record.imageUrl,
      sortOrder: record.sortOrder,
      modifierGroups: record.modifierGroups.map((group, gIdx) => ({
        id: group.id,
        name: group.name,
        isRequired: group.isRequired,
        maxSelect: group.maxSelect,
        isAutoSelect: group.isAutoSelect ?? false,
        allowSubstitution: group.allowSubstitution ?? false,
        allowQuantity: group.allowQuantity ?? false,
        sortOrder: group.sortOrder ?? gIdx,
        modifiers: group.modifiers.map((modifier, mIdx) => ({
          id: modifier.id,
          name: modifier.name,
          extraPrice: modifier.extraPrice.toNumber(),
          isDefaultChecked: modifier.isDefaultChecked ?? false,
          isAvailable: modifier.isAvailable ?? true,
          defaultSubstituteName: modifier.defaultSubstituteName ?? null,
          allowedSubstituteNames: parseAllowedSubstituteNamesFromJson(
            modifier.allowedSubstituteNames,
          ),
          sortOrder: modifier.sortOrder ?? mIdx,
        })),
      })),
      comboItems: record.comboParents.map(({ childProductId, quantity }) => ({ productId: childProductId, quantity })),
    });
  }
}
