import { z } from 'zod';

export const OrderType = { DINE_IN: 'DINE_IN', TAKEAWAY: 'TAKEAWAY' } as const;
export type OrderType = (typeof OrderType)[keyof typeof OrderType];
export const OrderTypeSchema = z.enum([OrderType.DINE_IN, OrderType.TAKEAWAY]);

export const OrderSource = { QR_CODE: 'QR_CODE', POS_COUNTER: 'POS_COUNTER' } as const;
export type OrderSource = (typeof OrderSource)[keyof typeof OrderSource];
export const OrderSourceSchema = z.enum([OrderSource.QR_CODE, OrderSource.POS_COUNTER]);

export const OrderStatus = {
  PENDING: 'PENDING',
  SERVING: 'SERVING',
  PAID: 'PAID',
  MERGED: 'MERGED',
  VOIDED: 'VOIDED',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];
export const OrderStatusSchema = z.enum([
  OrderStatus.PENDING,
  OrderStatus.SERVING,
  OrderStatus.PAID,
  OrderStatus.MERGED,
  OrderStatus.VOIDED,
]);

export const KitchenStatus = { NEW: 'NEW', PRINTED: 'PRINTED', CANCELLED: 'CANCELLED' } as const;
export type KitchenStatus = (typeof KitchenStatus)[keyof typeof KitchenStatus];
export const KitchenStatusSchema = z.enum([
  KitchenStatus.NEW,
  KitchenStatus.PRINTED,
  KitchenStatus.CANCELLED,
]);

export const PaymentMethod = { CASH: 'CASH', TRANSFER: 'TRANSFER', SPLIT: 'SPLIT' } as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];
export const PaymentMethodSchema = z.enum([
  PaymentMethod.CASH,
  PaymentMethod.TRANSFER,
  PaymentMethod.SPLIT,
]);

export const TableStatus = { AVAILABLE: 'AVAILABLE', PENDING: 'PENDING', OCCUPIED: 'OCCUPIED' } as const;
export type TableStatus = (typeof TableStatus)[keyof typeof TableStatus];
export const TableStatusSchema = z.enum([
  TableStatus.AVAILABLE,
  TableStatus.PENDING,
  TableStatus.OCCUPIED,
]);

export const TableSeatState = {
  SEATED: 'SEATED',
  QUEUED: 'QUEUED',
  DETACHED: 'DETACHED',
  NONE: 'NONE',
} as const;
export type TableSeatState = (typeof TableSeatState)[keyof typeof TableSeatState];
export const TableSeatStateSchema = z.enum([
  TableSeatState.SEATED,
  TableSeatState.QUEUED,
  TableSeatState.DETACHED,
  TableSeatState.NONE,
]);

export const QrGuestIntent = {
  AUTO: 'AUTO',
  NEW_GUEST: 'NEW_GUEST',
  JOIN_CURRENT: 'JOIN_CURRENT',
} as const;
export type QrGuestIntent = (typeof QrGuestIntent)[keyof typeof QrGuestIntent];
export const QrGuestIntentSchema = z.enum([
  QrGuestIntent.AUTO,
  QrGuestIntent.NEW_GUEST,
  QrGuestIntent.JOIN_CURRENT,
]);

export const TableActionType = {
  MOVE: 'MOVE',
  MERGE: 'MERGE',
  SWAP: 'SWAP',
  TO_TAKEAWAY: 'TO_TAKEAWAY',
  SPLIT_TO_TABLE: 'SPLIT_TO_TABLE',
} as const;
export type TableActionType = (typeof TableActionType)[keyof typeof TableActionType];
export const TableActionTypeSchema = z.enum([
  TableActionType.MOVE,
  TableActionType.MERGE,
  TableActionType.SWAP,
  TableActionType.TO_TAKEAWAY,
  TableActionType.SPLIT_TO_TABLE,
]);

export const TakeawayLabelFormat = {
  NUMBER: 'NUMBER',
  LETTER: 'LETTER',
} as const;
export type TakeawayLabelFormat = (typeof TakeawayLabelFormat)[keyof typeof TakeawayLabelFormat];
export const TakeawayLabelFormatSchema = z.enum([
  TakeawayLabelFormat.NUMBER,
  TakeawayLabelFormat.LETTER,
]);

export const TakeawayPickupStatus = {
  NONE: 'NONE',
  WAITING_PICKUP: 'WAITING_PICKUP',
  HANDED_OVER: 'HANDED_OVER',
} as const;
export type TakeawayPickupStatus = (typeof TakeawayPickupStatus)[keyof typeof TakeawayPickupStatus];
export const TakeawayPickupStatusSchema = z.enum([
  TakeawayPickupStatus.NONE,
  TakeawayPickupStatus.WAITING_PICKUP,
  TakeawayPickupStatus.HANDED_OVER,
]);

export const TableHoldStatus = {
  NONE: 'NONE',
  HOLDING: 'HOLDING',
  RELEASED: 'RELEASED',
} as const;
export type TableHoldStatus = (typeof TableHoldStatus)[keyof typeof TableHoldStatus];
export const TableHoldStatusSchema = z.enum([
  TableHoldStatus.NONE,
  TableHoldStatus.HOLDING,
  TableHoldStatus.RELEASED,
]);
