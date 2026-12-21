import { z } from 'zod';
import { stripStrictForResponse } from './response-compat.util';
import { SettlementStatusSchema } from '../enums/mdm-cashflow.enum';
import { IdSchema, IsoDateSchema, IsoDateTimeSchema, MoneyAmountSchema, PaginationFields, SignedMoneyAmountSchema } from './common.schema';

const DenominationCountSchema = z.number().int().nonnegative();

export const DenominationsDetailSchema = z.object({
  '500000': DenominationCountSchema,
  '200000': DenominationCountSchema,
  '100000': DenominationCountSchema,
  '50000': DenominationCountSchema,
  '20000': DenominationCountSchema,
  '10000': DenominationCountSchema,
  '5000': DenominationCountSchema,
  '2000': DenominationCountSchema,
  '1000': DenominationCountSchema,
}).strict();
export type DenominationsDetail = z.infer<typeof DenominationsDetailSchema>;

const denominationTotal = (counts: DenominationsDetail): number =>
  Object.entries(counts).reduce((sum, [value, count]) => sum + Number(value) * count, 0);

const toCents = (amount: number): number => Math.round(amount * 100);

export function getSettlementCashBreakdown(recordedDenominations: unknown, cashAfterAdjustments: number) {
  const counts = DenominationsDetailSchema.safeParse(recordedDenominations);
  if (counts.success) {
    const originalCountedCash = denominationTotal(counts.data);
    if (MoneyAmountSchema.safeParse(originalCountedCash).success) {
      return {
        denominationsDetail: counts.data,
        originalCountedCash,
        cashAdjustmentAmount: (toCents(cashAfterAdjustments) - toCents(originalCountedCash)) / 100,
      };
    }
  }
  return { denominationsDetail: null, originalCountedCash: null, cashAdjustmentAmount: null };
}

export const CreateSettlementRequestSchema = z.object({
  settlementDate: IsoDateSchema,
  shiftName: z.string().trim().min(1).max(80).default('CA_NGAY'),
  actualCountedCash: MoneyAmountSchema,
  denominationsDetail: DenominationsDetailSchema,
  note: z.string().trim().max(1000).optional(),
}).strict()
  .refine((request) => denominationTotal(request.denominationsDetail) === request.actualCountedCash, {
    message: 'Tổng tiền theo mệnh giá phải bằng số tiền thực đếm',
    path: ['denominationsDetail'],
  });
export type CreateSettlementRequest = z.infer<typeof CreateSettlementRequestSchema>;

export const CashflowSettlementFilterQuerySchema = z.object({
  ...PaginationFields,
  fromDate: IsoDateSchema.optional(),
  toDate: IsoDateSchema.optional(),
  closerKeyword: z.string().trim().min(1).optional(),
}).refine((filter) => filter.fromDate === undefined || filter.toDate === undefined || filter.fromDate <= filter.toDate, {
  message: 'Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc',
  path: ['toDate'],
});
export type CashflowSettlementFilterQuery = z.infer<typeof CashflowSettlementFilterQuerySchema>;

export const UpdateDefaultBudgetSchema = z.object({
  openingBudget: MoneyAmountSchema,
}).strict();
export type UpdateDefaultBudgetInput = z.infer<typeof UpdateDefaultBudgetSchema>;

export const CompensateSettlementRequestSchema = z.object({
  compensationAmount: MoneyAmountSchema.positive('Số tiền bù phải lớn hơn 0').optional(),
  note: z.string().trim().min(3, 'Ghi chú bù tiền kết ca phải có ít nhất 3 ký tự').max(500),
}).strict();
export type CompensateSettlementRequest = z.infer<typeof CompensateSettlementRequestSchema>;

export const CounterSettlingOrderBriefSchema = z.object({
  orderId: IdSchema,
  orderCode: z.string().min(1),
  tableId: IdSchema.nullable(),
  tableLabel: z.string().min(1).nullable(),
  totalAmount: MoneyAmountSchema,
  tableReleasedAt: IsoDateTimeSchema.nullable().optional(),
}).strict();
export type CounterSettlingOrderBrief = z.infer<typeof CounterSettlingOrderBriefSchema>;

export const CounterSettlingSummarySchema = z.object({
  count: z.number().int().nonnegative(),
  totalAmount: MoneyAmountSchema,
  orders: z.array(CounterSettlingOrderBriefSchema),
}).strict();
export type CounterSettlingSummary = z.infer<typeof CounterSettlingSummarySchema>;

export const CashflowPreviewResponseSchema = stripStrictForResponse(z.object({
  settlementDate: IsoDateSchema,
  shiftName: z.string().min(1),
  blindMode: z.boolean().optional(),
  openingBudget: MoneyAmountSchema,
  totalCashSales: MoneyAmountSchema.nullable(),
  totalTransferSales: MoneyAmountSchema.nullable(),
  totalCashImports: MoneyAmountSchema.nullable(),
  expectedCashInDrawer: MoneyAmountSchema.nullable(),
  counterSettlingSummary: CounterSettlingSummarySchema.optional(),
}).strict());
export type CashflowPreviewResponse = z.infer<typeof CashflowPreviewResponseSchema>;

export const SettlementResponseSchema = stripStrictForResponse(z.object({
  id: IdSchema,
  settlementDate: IsoDateSchema,
  shiftName: z.string().min(1),
  openingBudget: MoneyAmountSchema,
  totalCashSales: MoneyAmountSchema,
  totalTransferSales: MoneyAmountSchema,
  totalCashImports: MoneyAmountSchema,
  expectedCashInDrawer: MoneyAmountSchema,
  // Historical API field for the cash balance after any adjustments.
  actualCountedCash: MoneyAmountSchema,
  originalCountedCash: MoneyAmountSchema.nullable().optional(),
  cashAdjustmentAmount: SignedMoneyAmountSchema.nullable().optional(),
  discrepancyAmount: SignedMoneyAmountSchema,
  cashRetainedInDrawer: MoneyAmountSchema,
  cashToHandOver: MoneyAmountSchema,
  status: SettlementStatusSchema,
  denominationsDetail: DenominationsDetailSchema.nullable(),
  note: z.string().nullable(),
  closedBy: IdSchema,
  closedByName: z.string().optional(),
  closedByUsername: z.string().optional(),
  createdAt: IsoDateTimeSchema,
}).strict()
  .refine((settlement) => toCents(settlement.expectedCashInDrawer) === toCents(settlement.openingBudget)
    + toCents(settlement.totalCashSales) - toCents(settlement.totalCashImports), {
    message: 'Tiền lý thuyết phải bằng ngân sách đầu ca + doanh thu tiền mặt - chi tiền két',
    path: ['expectedCashInDrawer'],
  })
  .refine((settlement) => toCents(settlement.discrepancyAmount)
    === toCents(settlement.actualCountedCash) - toCents(settlement.expectedCashInDrawer), {
    message: 'Tiền chênh lệch phải bằng tiền thực đếm - tiền lý thuyết',
    path: ['discrepancyAmount'],
  })
  .refine((settlement) => settlement.status === (
    toCents(settlement.discrepancyAmount) === 0 ? 'MATCHED'
      : toCents(settlement.discrepancyAmount) > 0 ? 'SURPLUS' : 'SHORTAGE'
  ), {
    message: 'Trạng thái kết ca không khớp số tiền chênh lệch',
    path: ['status'],
  })
  .refine((settlement) => toCents(settlement.discrepancyAmount) === 0 || Boolean(settlement.note?.trim()), {
    message: 'Cần ghi chú giải trình khi có chênh lệch',
    path: ['note'],
  })
  .refine(({ denominationsDetail, originalCountedCash, actualCountedCash }) => denominationsDetail === null
    ? originalCountedCash === null
    : denominationTotal(denominationsDetail) === (originalCountedCash === undefined ? actualCountedCash : originalCountedCash), {
    message: 'Bảng mệnh giá phải khớp tiền thực đếm lúc chốt ca',
    path: ['denominationsDetail'],
  })
  .refine(({ originalCountedCash, cashAdjustmentAmount, actualCountedCash }) => originalCountedCash == null
    ? cashAdjustmentAmount === originalCountedCash
    : typeof cashAdjustmentAmount === 'number'
      && toCents(actualCountedCash) === toCents(originalCountedCash) + toCents(cashAdjustmentAmount), {
    message: 'Tiền sau điều chỉnh phải bằng tiền thực đếm lúc chốt ca cộng số tiền điều chỉnh',
    path: ['cashAdjustmentAmount'],
  }));
export type SettlementResponse = z.infer<typeof SettlementResponseSchema>;
