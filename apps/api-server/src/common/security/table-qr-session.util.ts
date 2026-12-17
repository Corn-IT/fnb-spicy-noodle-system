import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { deriveTokenKey, resolveTokenIssuer, TABLE_SESSION_PURPOSE } from './token-keys';

const EPHEMERAL_FALLBACK_SECRET = randomBytes(32).toString('hex');

type TableQrGrant = { tableId: number; qrRevision: number };
type TableQrIdentity = { id: number; qrRevision: number; activeOrderId: number | null };
type TableQrOrder = {
  id: number;
  tableId: number | null;
  status: string;
  tableSeatState?: string | null;
  tableHoldStatus?: string | null;
  qrTransferGrants?: unknown;
};

export type ResolvedTableQrOrderTarget = {
  id: number;
  orderCode: string;
  orderType: string;
  tableId: number | null;
  takeawayNumber: number | null;
  takeawayLabelFormat?: string | null;
  tableSeatState?: string | null;
  tableHoldStatus?: string | null;
  status: string;
  mergedIntoOrderId: number | null;
  qrTransferGrants?: unknown;
  table?: {
    id: number;
    name: string;
    qrToken: string;
    qrRevision: number;
  } | null;
};

function resolveTableSessionKey(): Buffer {
  const root = process.env.FNB_QR_SESSION_SECRET || (process.env.FNB_JWT_SECRET ?? process.env.JWT_SECRET);
  if (!root && process.env.NODE_ENV === 'production') throw new Error('Missing QR session root');
  return deriveTokenKey(root ?? EPHEMERAL_FALLBACK_SECRET, resolveTokenIssuer(process.env), TABLE_SESSION_PURPOSE);
}

export function signTableGuestSessionToken(orderId: number, tableId: number, qrRevision: number): string {
  return createHmac('sha256', resolveTableSessionKey())
    .update(`table-guest:${orderId}:${tableId}:${qrRevision}`)
    .digest('hex');
}

export function verifyTableGuestSessionToken(
  candidate: unknown,
  orderId: number,
  tableId: number,
  qrRevision: number,
): boolean {
  if (typeof candidate !== 'string' || !/^[a-f0-9]{64}$/i.test(candidate.trim())) {
    return false;
  }
  const expected = signTableGuestSessionToken(orderId, tableId, qrRevision);
  const candidateBuf = Buffer.from(candidate.trim().toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (candidateBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(candidateBuf, expectedBuf);
}

function isTableQrGrant(value: unknown): value is TableQrGrant {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { tableId, qrRevision } = value as Partial<TableQrGrant>;
  return typeof tableId === 'number' && Number.isSafeInteger(tableId) && tableId > 0
    && typeof qrRevision === 'number' && Number.isSafeInteger(qrRevision) && qrRevision > 0;
}

function readGrants(value: unknown): TableQrGrant[] {
  return Array.isArray(value) ? value.filter(isTableQrGrant) : [];
}

export function mergeTableQrGrants(...sources: unknown[]): TableQrGrant[] {
  const grants = new Map<number, number>();
  for (const { tableId, qrRevision } of sources.flatMap(readGrants)) {
    grants.set(tableId, Math.max(grants.get(tableId) ?? 0, qrRevision));
  }
  return [...grants].map(([tableId, qrRevision]) => ({ tableId, qrRevision }));
}

export function mayAccessOrderFromTableQr(order: TableQrOrder, table: TableQrIdentity): boolean {
  if (order.status === 'PAID') {
    return order.tableHoldStatus === 'HOLDING' && order.tableId === table.id;
  }
  if (order.status !== 'PENDING' && order.status !== 'SERVING' && order.status !== 'MERGED') return false;
  if (
    order.status !== 'MERGED' &&
    order.tableId === table.id &&
    (order.id === table.activeOrderId ||
      order.tableSeatState === 'QUEUED' ||
      order.tableSeatState === 'DETACHED')
  ) {
    return true;
  }
  return readGrants(order.qrTransferGrants).some(({ tableId, qrRevision }) => (
    tableId === table.id && qrRevision === table.qrRevision
  ));
}

export async function resolveTableQrOrderTarget(
  db: Prisma.TransactionClient,
  table: TableQrIdentity,
  orderId: number,
): Promise<ResolvedTableQrOrderTarget | null> {
  const checked = new Set<number>();
  let next: number | null = orderId;
  while (next !== null && !checked.has(next) && checked.size < 32) {
    checked.add(next);
    const order = await db.order.findUnique({
      where: { id: next },
      select: {
        id: true,
        orderCode: true,
        orderType: true,
        tableId: true,
        takeawayNumber: true,
        takeawayLabelFormat: true,
        tableSeatState: true,
        tableHoldStatus: true,
        status: true,
        mergedIntoOrderId: true,
        qrTransferGrants: true,
        table: {
          select: {
            id: true,
            name: true,
            qrToken: true,
            qrRevision: true,
          },
        },
      },
    }) as ResolvedTableQrOrderTarget | null;
    if (!order || !mayAccessOrderFromTableQr(order, table)) return null;
    if (order.status !== 'MERGED') return order;
    next = order.mergedIntoOrderId;
  }
  return null;
}

export async function resolveTableQrOrderId(db: Prisma.TransactionClient, table: TableQrIdentity, orderId: number) {
  const resolved = await resolveTableQrOrderTarget(db, table, orderId);
  return resolved?.id ?? null;
}
