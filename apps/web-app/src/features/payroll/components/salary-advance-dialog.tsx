import {
  type PayrollRow,
  type SalaryAdvance,
  type SalaryAdvancePaymentMethod,
} from '@fnb/shared';
import { AlertTriangle, Banknote, Landmark, Pencil, Plus, Trash2, X } from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAppMessages } from '@/hooks/use-app-messages';
import { cn } from '@/utils/cn';

import {
  useCreateSalaryAdvanceMutation,
  useDeleteSalaryAdvanceMutation,
  useEmployeeAdvancesQuery,
  useUpdateSalaryAdvanceMutation,
} from '../api/payroll.api';

function getTodayVietnamIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getDefaultAdvanceDate(fromDate: string, toDate: string): string {
  const today = getTodayVietnamIso();
  if (today >= fromDate && today <= toDate) return today;
  return toDate;
}

function formatIsoDateVi(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export interface SalaryAdvanceDialogProps {
  row: PayrollRow | null;
  fromDate: string;
  toDate: string;
  canUpdate: boolean;
  onClose: () => void;
}

export function SalaryAdvanceDialog({
  row,
  fromDate,
  toDate,
  canUpdate,
  onClose,
}: SalaryAdvanceDialogProps) {
  const { notify } = useAppMessages();

  const [advanceDate, setAdvanceDate] = React.useState<string>(() =>
    getDefaultAdvanceDate(fromDate, toDate),
  );
  const [amount, setAmount] = React.useState<number>(0);
  const [paymentMethod, setPaymentMethod] =
    React.useState<SalaryAdvancePaymentMethod>('TRANSFER');
  const [note, setNote] = React.useState<string>('');
  const [editingAdvance, setEditingAdvance] = React.useState<SalaryAdvance | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<number | null>(null);

  const advancesQuery = useEmployeeAdvancesQuery(row?.employeeId ?? null, fromDate, toDate);
  const createMutation = useCreateSalaryAdvanceMutation();
  const updateMutation = useUpdateSalaryAdvanceMutation();
  const deleteMutation = useDeleteSalaryAdvanceMutation();

  const resetForm = React.useCallback(() => {
    setEditingAdvance(null);
    setAdvanceDate(getDefaultAdvanceDate(fromDate, toDate));
    setAmount(0);
    setPaymentMethod('TRANSFER');
    setNote('');
  }, [fromDate, toDate]);

  React.useEffect(() => {
    if (row) {
      resetForm();
      setConfirmDeleteId(null);
    }
  }, [row?.employeeId, fromDate, toDate, resetForm]);

  const items = advancesQuery.data?.items ?? [];
  const totalAdvancesInList = advancesQuery.data?.totalAdvances ?? row?.totalAdvances ?? 0;
  const totalSalary = row?.totalSalary ?? 0;
  const currentNetSalary = Math.round((totalSalary - totalAdvancesInList) * 100) / 100;

  const isDateInRange = advanceDate >= fromDate && advanceDate <= toDate;
  const baseExcludingEditing = editingAdvance
    ? Math.max(0, totalAdvancesInList - editingAdvance.amount)
    : totalAdvancesInList;
  const projectedTotalAdvances =
    Math.round((baseExcludingEditing + (isDateInRange && amount > 0 ? amount : 0)) * 100) / 100;
  const showOverSalaryWarning =
    row !== null &&
    (totalAdvancesInList > totalSalary ||
      (amount > 0 && isDateInRange && projectedTotalAdvances > totalSalary));

  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const handleStartEdit = (item: SalaryAdvance) => {
    setConfirmDeleteId(null);
    setEditingAdvance(item);
    setAdvanceDate(item.advanceDate);
    setAmount(item.amount);
    setPaymentMethod(item.paymentMethod);
    setNote(item.note ?? '');
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!row || !canUpdate) return;
    if (!Number.isFinite(amount) || amount <= 0) {
      notify('payroll.advance.invalidAmount', { variant: 'destructive' });
      return;
    }

    const payload = {
      advanceDate,
      amount,
      paymentMethod,
      note: note.trim() || null,
    };

    try {
      if (editingAdvance) {
        await updateMutation.mutateAsync({
          advanceId: editingAdvance.id,
          body: payload,
        });
        notify('payroll.advance.updateSuccess', { variant: 'success' });
      } else {
        await createMutation.mutateAsync({
          employeeId: row.employeeId,
          body: payload,
        });
        notify('payroll.advance.createSuccess', {
          variant: 'success',
          vars: { fullName: row.fullName },
        });
      }
      resetForm();
    } catch {
      notify(editingAdvance ? 'payroll.advance.updateError' : 'payroll.advance.createError', {
        variant: 'destructive',
      });
    }
  };

  const handleConfirmDelete = async (advanceId: number) => {
    try {
      await deleteMutation.mutateAsync(advanceId);
      if (editingAdvance?.id === advanceId) {
        resetForm();
      }
      setConfirmDeleteId(null);
      notify('payroll.advance.deleteSuccess', { variant: 'success' });
    } catch {
      notify('payroll.advance.deleteError', { variant: 'destructive' });
    }
  };

  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        flush
        className="sm:max-w-xl"
        data-testid="salary-advance-dialog"
      >
        <DialogHeader flush>
          <DialogTitle className="break-words pr-6">
            Ứng lương: {row?.fullName}{' '}
            {row?.shortName ? (
              <span className="text-muted-foreground font-normal">({row.shortName})</span>
            ) : null}
          </DialogTitle>
          <DialogDescription>
            Kỳ lọc: {formatIsoDateVi(fromDate)} → {formatIsoDateVi(toDate)}. Ghi nhận độc lập trên Bảng tính lương, không trừ vào tiền két Kết ca.
          </DialogDescription>
        </DialogHeader>

        {row ? (
          <DialogBody className="space-y-4">
            {/* Summary Strip */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border bg-muted/25 px-3 py-2">
                <div className="text-[11px] font-medium text-muted-foreground">Tổng lương</div>
                <div className="mt-0.5 text-sm font-bold text-foreground whitespace-nowrap tabular-nums">
                  {totalSalary.toLocaleString('vi-VN')} đ
                </div>
              </div>
              <div className="rounded-lg border bg-muted/25 px-3 py-2">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Đã ứng ({items.length} đợt)
                </div>
                <div
                  className="mt-0.5 text-sm font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap tabular-nums"
                  data-testid="advance-dialog-total-advances"
                >
                  {totalAdvancesInList.toLocaleString('vi-VN')} đ
                </div>
              </div>
              <div
                className={cn(
                  'rounded-lg border px-3 py-2',
                  currentNetSalary < 0
                    ? 'border-destructive/40 bg-destructive/10'
                    : 'bg-primary/5 border-primary/20',
                )}
              >
                <div className="text-[11px] font-medium text-muted-foreground">
                  Thực lĩnh còn lại
                </div>
                <div
                  className={cn(
                    'mt-0.5 text-sm font-bold whitespace-nowrap tabular-nums',
                    currentNetSalary < 0 ? 'text-destructive' : 'text-price',
                  )}
                  data-testid="advance-dialog-net-salary"
                >
                  {currentNetSalary.toLocaleString('vi-VN')} đ
                </div>
              </div>
            </div>

            {/* Over-salary non-blocking warning */}
            {showOverSalaryWarning ? (
              <div
                role="alert"
                data-testid="advance-over-salary-warning"
                className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 leading-relaxed break-words">
                  Số tiền đã ứng ({projectedTotalAdvances.toLocaleString('vi-VN')} đ) vượt quá tổng lương tạm tính trong kỳ ({totalSalary.toLocaleString('vi-VN')} đ). Bạn vẫn có thể lưu để theo dõi nợ lương ở cột <strong>Thực lĩnh</strong>.
                </div>
              </div>
            ) : null}

            {/* Form */}
            {canUpdate ? (
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="space-y-3 rounded-lg border bg-card p-3"
                data-testid="salary-advance-form"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    {editingAdvance
                      ? `Chỉnh sửa phiếu ứng #${editingAdvance.id}`
                      : 'Thêm đợt ứng lương mới'}
                  </span>
                  {editingAdvance ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-9 sm:h-7 px-2 text-xs"
                      data-testid="cancel-edit-advance-btn"
                      onClick={resetForm}
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Huỷ sửa</span>
                    </Button>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Ngày ứng
                    </label>
                    <Input
                      type="date"
                      required
                      value={advanceDate}
                      onChange={(e) => setAdvanceDate(e.target.value)}
                      data-testid="advance-date-input"
                      className="min-h-10 sm:min-h-9"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Số tiền (VNĐ)
                    </label>
                    <CurrencyInput
                      value={amount}
                      onValueChange={(_raw, val) => setAmount(val ?? 0)}
                      data-testid="advance-amount-input"
                      className="min-h-10 sm:min-h-9"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Hình thức chi (chỉ đối chiếu sổ sách)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant={paymentMethod === 'TRANSFER' ? 'default' : 'outline'}
                      size="sm"
                      className="min-h-10 sm:min-h-9 gap-1.5"
                      data-testid="advance-method-transfer"
                      onClick={() => setPaymentMethod('TRANSFER')}
                    >
                      <Landmark className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Chuyển khoản</span>
                    </Button>
                    <Button
                      type="button"
                      variant={paymentMethod === 'CASH' ? 'default' : 'outline'}
                      size="sm"
                      className="min-h-10 sm:min-h-9 gap-1.5"
                      data-testid="advance-method-cash"
                      onClick={() => setPaymentMethod('CASH')}
                    >
                      <Banknote className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Tiền mặt</span>
                    </Button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Ghi chú / Lý do (tuỳ chọn)
                  </label>
                  <Input
                    value={note}
                    maxLength={500}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="VD: Ứng tiền đóng trọ, chuyển khoản Vietcombank..."
                    data-testid="advance-note-input"
                    className="min-h-10 sm:min-h-9"
                  />
                </div>

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isSubmitting}
                    data-testid="submit-advance-btn"
                    className="min-h-10 sm:min-h-9 gap-1.5"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{editingAdvance ? 'Lưu thay đổi' : 'Ghi nhận ứng lương'}</span>
                  </Button>
                </div>
              </form>
            ) : (
              <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                Bạn đang ở chế độ <strong>chỉ xem</strong>. Cần quyền cập nhật Bảng tính lương để thêm, sửa hoặc xoá phiếu ứng.
              </div>
            )}

            {/* History List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Lịch sử ứng lương trong kỳ ({items.length})
                </h3>
              </div>

              {advancesQuery.isLoading ? (
                <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                  Đang tải danh sách phiếu ứng...
                </div>
              ) : advancesQuery.isError ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-center text-xs text-destructive">
                  Không thể tải lịch sử ứng lương. Vui lòng thử lại.
                </div>
              ) : items.length === 0 ? (
                <div
                  className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground"
                  data-testid="salary-advance-empty"
                >
                  Chưa có đợt ứng lương nào trong khoảng {formatIsoDateVi(fromDate)} →{' '}
                  {formatIsoDateVi(toDate)}.
                </div>
              ) : (
                <div className="space-y-2" data-testid="salary-advance-list">
                  {items.map((item) => {
                    const isConfirming = confirmDeleteId === item.id;
                    const isEditingThis = editingAdvance?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        data-testid={`advance-item-${item.id}`}
                        className={cn(
                          'rounded-lg border bg-card p-3 transition-colors',
                          isEditingThis && 'border-primary ring-1 ring-primary/30',
                        )}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-foreground whitespace-nowrap tabular-nums">
                                {item.amount.toLocaleString('vi-VN')} đ
                              </span>
                              <Badge
                                variant={item.paymentMethod === 'TRANSFER' ? 'info' : 'secondary'}
                                className="text-[11px] whitespace-nowrap"
                              >
                                {item.paymentMethod === 'TRANSFER' ? 'Chuyển khoản' : 'Tiền mặt'}
                              </Badge>
                              <span className="text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                                {formatIsoDateVi(item.advanceDate)}
                              </span>
                            </div>
                            {item.note ? (
                              <p className="text-xs leading-relaxed text-foreground break-words">
                                {item.note}
                              </p>
                            ) : null}
                            {item.createdByName ? (
                              <p className="text-[11px] text-muted-foreground break-words">
                                Ghi nhận bởi: {item.createdByName}
                              </p>
                            ) : null}
                          </div>

                          {canUpdate ? (
                            <div className="flex shrink-0 items-center gap-1.5">
                              {isConfirming ? (
                                <>
                                  <Button
                                    type="button"
                                    variant="destructive"
                                    size="sm"
                                    disabled={deleteMutation.isPending}
                                    data-testid={`confirm-delete-advance-btn-${item.id}`}
                                    className="min-h-10 sm:min-h-8 px-2.5 text-xs"
                                    onClick={() => void handleConfirmDelete(item.id)}
                                  >
                                    Xác nhận xoá
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="min-h-10 sm:min-h-8 px-2.5 text-xs"
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    Huỷ
                                  </Button>
                                </>
                              ) : (
                                <>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    aria-label={`Sửa phiếu ứng ${item.id}`}
                                    data-testid={`edit-advance-btn-${item.id}`}
                                    className="h-10 w-10 sm:h-8 sm:w-8"
                                    onClick={() => handleStartEdit(item)}
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    aria-label={`Xoá phiếu ứng ${item.id}`}
                                    data-testid={`delete-advance-btn-${item.id}`}
                                    className="h-10 w-10 sm:h-8 sm:w-8 text-destructive hover:text-destructive"
                                    onClick={() => setConfirmDeleteId(item.id)}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </>
                              )}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </DialogBody>
        ) : null}

        <DialogFooter flush>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="min-h-10 sm:min-h-9"
          >
            Đóng
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
