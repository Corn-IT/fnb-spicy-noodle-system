import type { Prisma } from '@prisma/client';

type TableQrGrant = { tableId: number; qrRevision: number };
type TableQrIdentity = { id: number; qrRevision: number; activeOrderId: number | null };
type TableQrOrder = { id: number; tableId: number | null; status: string; qrTransferGrants?: unknown };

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
  if (order.status !== 'PENDING' && order.status !== 'SERVING' && order.status !== 'MERGED') return false;
  if (order.status !== 'MERGED' && order.tableId === table.id && order.id === table.activeOrderId) return true;
  return readGrants(order.qrTransferGrants).some(({ tableId, qrRevision }) => (
    tableId === table.id && qrRevision === table.qrRevision
  ));
}

export async function resolveTableQrOrderId(db: Prisma.TransactionClient, table: TableQrIdentity, orderId: number) {
  const checked = new Set<number>();
  let next: number | null = orderId;
  while (next !== null && !checked.has(next) && checked.size < 32) {
    checked.add(next);
    const order: (TableQrOrder & { mergedIntoOrderId: number | null }) | null = await db.order.findUnique({
      where: { id: next },
      select: { id: true, tableId: true, status: true, mergedIntoOrderId: true, qrTransferGrants: true },
    });
    if (!order || !mayAccessOrderFromTableQr(order, table)) return null;
    if (order.status !== 'MERGED') return order.id;
    next = order.mergedIntoOrderId;
  }
  return null;
}
