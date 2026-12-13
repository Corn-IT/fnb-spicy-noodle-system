import { CreateInventoryImportBatchSchema, type PaymentSource } from '@fnb/shared';
import { Plus, Trash2 } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useAppMessages } from '@/hooks/use-app-messages';
import {
  getBusinessDateIso,
  useCreateInventoryImportBatchMutation,
} from '@/features/inventory/api/inventory.api';
import {
  IngredientMdmCombobox,
  type SelectedIngredientValue,
} from '@/features/inventory/components/ingredient-mdm-combobox';
import { SupplierMdmCombobox } from '@/features/inventory/components/supplier-mdm-combobox';
import { cn } from '@/utils/cn';

export interface InventoryImportDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface DraftImportLine {
  key: string;
  ingredientMdmId?: number;
  ingredientName: string;
  unitName: string;
  unitPrice: string;
  quantity: string;
}

let rowCounter = 1;
function createEmptyLine(): DraftImportLine {
  rowCounter += 1;
  return {
    key: `line-${rowCounter}`,
    ingredientMdmId: undefined,
    ingredientName: '',
    unitName: '',
    unitPrice: '',
    quantity: '',
  };
}

export function InventoryImportDrawer({
  open,
  onOpenChange,
}: InventoryImportDrawerProps) {
  const { notify, resolveErrorMessage } = useAppMessages();
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  const todayIso = React.useMemo(() => getBusinessDateIso(), []);
  const [importDate, setImportDate] = React.useState(todayIso);
  const [paymentSource, setPaymentSource] = React.useState<PaymentSource>('CASH_DRAWER');
  const [supplierMdmId, setSupplierMdmId] = React.useState<number | undefined>();
  const [supplierName, setSupplierName] = React.useState('');
  const [note, setNote] = React.useState('');
  const [lines, setLines] = React.useState<DraftImportLine[]>(() => [createEmptyLine()]);

  const createBatchMutation = useCreateInventoryImportBatchMutation();

  React.useEffect(() => {
    if (open) {
      setImportDate(getBusinessDateIso());
      setPaymentSource('CASH_DRAWER');
      setSupplierMdmId(undefined);
      setSupplierName('');
      setNote('');
      setLines([createEmptyLine()]);
    }
  }, [open]);

  const handleSelectIngredient = (idx: number, selection: SelectedIngredientValue) => {
    setLines((prev) =>
      prev.map((line, i) => {
        if (i !== idx) return line;
        return {
          ...line,
          ingredientMdmId: selection.ingredientMdmId,
          ingredientName: selection.ingredientName,
          unitName: selection.defaultUnit ?? line.unitName,
        };
      }),
    );
  };

  const updateLineField = (
    idx: number,
    field: 'unitName' | 'unitPrice' | 'quantity',
    value: string,
  ) => {
    setLines((prev) =>
      prev.map((line, i) => (i === idx ? { ...line, [field]: value } : line)),
    );
  };

  const removeLine = (idx: number) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const addLine = () => {
    setLines((prev) => [...prev, createEmptyLine()]);
  };

  const batchTotal = React.useMemo(() => {
    return lines.reduce((sum, line) => {
      const price = Number(line.unitPrice) || 0;
      const qty = Number(line.quantity) || 0;
      return sum + Math.round(price * qty * 100) / 100;
    }, 0);
  }, [lines]);

  const handleSubmit = async () => {
    const nonEmptyLines = lines.filter(
      (line) =>
        line.ingredientName.trim() !== '' ||
        line.unitPrice.trim() !== '' ||
        line.quantity.trim() !== '',
    );

    if (nonEmptyLines.length === 0) {
      notify('inventory.create.emptySkippedSuccess');
      onOpenChange(false);
      return;
    }

    const payload = {
      importDate,
      paymentSource,
      supplierMdmId,
      supplierName: supplierName.trim(),
      note: note.trim() || undefined,
      items: nonEmptyLines.map((line) => ({
        ...(line.ingredientMdmId ? { ingredientMdmId: line.ingredientMdmId } : {}),
        ingredientName: line.ingredientName.trim(),
        unitName: line.unitName.trim(),
        unitPrice: Number(line.unitPrice),
        quantity: Number(line.quantity),
      })),
    };

    const parsed = CreateInventoryImportBatchSchema.safeParse(payload);
    if (!parsed.success) {
      notify('inventory.create.invalidData', { variant: 'destructive' });
      return;
    }

    try {
      await createBatchMutation.mutateAsync(parsed.data);
      notify('inventory.create.success', {
        vars: { itemCount: parsed.data.items.length },
      });
      onOpenChange(false);
    } catch (err) {
      const resolvedErr = resolveErrorMessage(
        'inventory.create.error',
        err,
        'Vui lòng thử lại.',
      );
      notify('inventory.create.error', {
        variant: 'destructive',
        vars: { reason: resolvedErr.description ?? 'Vui lòng thử lại.' },
      });
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        flush
        data-testid="inventory-import-drawer"
        className="w-full max-w-2xl sm:max-w-2xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          titleRef.current?.focus({ preventScroll: true });
        }}
      >
        <SheetHeader flush>
          <SheetTitle ref={titleRef} tabIndex={-1}>Thêm mới Phiếu Nhập hàng Nguyên vật liệu</SheetTitle>
          <SheetDescription>
            Chọn nguyên liệu có sẵn để tự điền ĐVT & đơn giá gần nhất, hoặc gõ tên mới để hệ thống tự
            chuẩn hoá lưu vào Master Data (MDM).
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-foreground">
              Nhà cung cấp (MDM) *
            </label>
            <SupplierMdmCombobox
              value={supplierName}
              selectedId={supplierMdmId}
              onSelectSupplier={(selection) => {
                setSupplierMdmId(selection.supplierMdmId);
                setSupplierName(selection.supplierName);
              }}
            />
          </div>

          {/* Ngày nhập & Nguồn tiền */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border bg-muted/30 p-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-foreground">
                Ngày nhập kho
              </label>
              <Input
                type="date"
                data-testid="import-date-input"
                value={importDate}
                onChange={(e) => setImportDate(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-foreground">
                Nguồn tiền thanh toán
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="payment-source-CASH_DRAWER"
                  onClick={() => setPaymentSource('CASH_DRAWER')}
                  className={cn(
                    'rounded-lg border px-2.5 py-2 text-left text-xs transition-colors',
                    paymentSource === 'CASH_DRAWER'
                      ? 'border-primary bg-primary/10 font-bold text-accent-text'
                      : 'bg-background text-muted-foreground hover:bg-muted',
                  )}
                >
                  <div>Tiền két</div>
                  <div className="text-[10px] font-normal">Trừ vào tiền mặt kết ca</div>
                </button>
                <button
                  type="button"
                  data-testid="payment-source-EXTERNAL"
                  onClick={() => setPaymentSource('EXTERNAL')}
                  className={cn(
                    'rounded-lg border px-2.5 py-2 text-left text-xs transition-colors',
                    paymentSource === 'EXTERNAL'
                      ? 'border-primary bg-primary/10 font-bold text-accent-text'
                      : 'bg-background text-muted-foreground hover:bg-muted',
                  )}
                >
                  <div>Quỹ ngoài</div>
                  <div className="text-[10px] font-normal">Chủ CK • Không trừ két</div>
                </button>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-foreground">
                Ghi chú chung phiếu nhập (tuỳ chọn)
              </label>
              <Input
                data-testid="import-batch-note-input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: Nhập rau nấm buổi sáng chợ đầu mối..."
              />
            </div>
          </div>

          {/* Danh sách dòng nguyên vật liệu */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="min-w-0 text-sm font-bold text-foreground">
                Danh sách mặt hàng ({lines.length} dòng)
              </h4>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="add-import-row-btn"
                onClick={addLine}
                className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>Thêm dòng hàng</span>
              </Button>
            </div>

            {lines.map((line, idx) => {
              const lineTotal =
                Math.round((Number(line.unitPrice) || 0) * (Number(line.quantity) || 0) * 100) /
                100;

              return (
                <div
                  key={line.key}
                  data-testid={`import-line-row-${idx}`}
                  className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase text-muted-foreground">
                      Dòng #{idx + 1}
                    </span>
                    {lines.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Xoá dòng ${idx + 1}`}
                        data-testid={`remove-import-row-btn-${idx}`}
                        onClick={() => removeLine(idx)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-destructive" />
                      </Button>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                    <div className="sm:col-span-5">
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Tên nguyên liệu (MDM) *
                      </label>
                      <IngredientMdmCombobox
                        rowIndex={idx}
                        value={line.ingredientName}
                        selectedId={line.ingredientMdmId}
                        onSelectIngredient={(sel) => handleSelectIngredient(idx, sel)}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        ĐVT *
                      </label>
                      <Input
                        data-testid={`import-unit-input-${idx}`}
                        value={line.unitName}
                        onChange={(e) => updateLineField(idx, 'unitName', e.target.value)}
                        placeholder="Kg, Thùng..."
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Đơn giá (đ) *
                      </label>
                      <CurrencyInput
                        data-testid={`import-price-input-${idx}`}
                        value={line.unitPrice}
                        onValueChange={(rawDigits) => updateLineField(idx, 'unitPrice', rawDigits)}
                        placeholder="VD: 100.000"
                        suffix="đ"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Số lượng *
                      </label>
                      <Input
                        type="number"
                        min={0.01}
                        step="0.01"
                        data-testid={`import-qty-input-${idx}`}
                        value={line.quantity}
                        onChange={(e) => updateLineField(idx, 'quantity', e.target.value)}
                        placeholder="1"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 border-t pt-1.5 text-xs">
                    <span className="text-muted-foreground">Thành tiền:</span>
                    <span
                      data-testid={`import-line-total-${idx}`}
                      className="font-bold text-price"
                    >
                      {lineTotal.toLocaleString('vi-VN')} đ
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between rounded-xl border bg-primary/5 p-3.5">
            <span className="text-sm font-semibold text-foreground">
              Tổng cộng phiếu nhập này:
            </span>
            <span data-testid="import-drawer-batch-total" className="text-lg font-extrabold text-price">
              {batchTotal.toLocaleString('vi-VN')} đ
            </span>
          </div>
        </SheetBody>

        <SheetFooter flush>
          <Button
            type="button"
            variant="outline"
            className="h-9 px-4 font-semibold active:scale-[0.98]"
            onClick={() => onOpenChange(false)}
          >
            Huỷ bỏ
          </Button>
          <Button
            type="button"
            data-testid="submit-import-batch-btn"
            className="h-9 px-4 font-bold active:scale-[0.98] shadow-xs"
            disabled={createBatchMutation.isPending}
            onClick={handleSubmit}
          >
            Lưu phiếu nhập hàng
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
