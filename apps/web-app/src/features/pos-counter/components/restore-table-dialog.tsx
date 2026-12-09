import type { OrderDetailResponse, PosTableGridResponse } from '@fnb/shared';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/utils/cn';

type PosTable = PosTableGridResponse['tables'][number];

interface RestoreTableDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetailResponse | null;
  tables: PosTable[];
  isSubmitting: boolean;
  onConfirm: (targetTableId: number) => void;
}

/**
 * Fallback picker when restoring a DETACHED order whose original physical table
 * has since been occupied by a newer guest.
 */
export function RestoreTableDialog({
  open,
  onOpenChange,
  order,
  tables,
  isSubmitting,
  onConfirm,
}: RestoreTableDialogProps) {
  const [selectedTableId, setSelectedTableId] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (open) {
      setSelectedTableId(null);
    }
  }, [open, order?.orderId]);

  const availableTables = React.useMemo(
    () => tables.filter((table) => table.status === 'AVAILABLE'),
    [tables],
  );

  return (
    <Dialog open={open && Boolean(order)} onOpenChange={onOpenChange}>
      <DialogContent data-testid="restore-table-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Chọn bàn trống để đưa đơn vào lại</DialogTitle>
          <DialogDescription>
            {order?.tableLabel ?? 'Bàn cũ'} hiện đang có khách khác ngồi. Chọn một bàn trống bên
            dưới để gán lại đơn <strong className="font-mono">#{order?.orderCode}</strong>.
          </DialogDescription>
        </DialogHeader>

        {availableTables.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
            Hiện không có bàn nào trống để khôi phục. Bạn có thể thanh toán trực tiếp tại quầy hoặc chuyển sang đơn Mang về.
          </p>
        ) : (
          <div className="grid max-h-56 grid-cols-3 sm:grid-cols-4 gap-2 overflow-y-auto py-1">
            {availableTables.map((table) => (
              <button
                key={table.id}
                type="button"
                data-testid={`restore-target-table-${table.id}`}
                onClick={() => setSelectedTableId(table.id)}
                className={cn(
                  'rounded-xl border p-2.5 text-xs font-bold transition active:scale-95',
                  selectedTableId === table.id
                    ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                    : 'border-border bg-card hover:bg-muted',
                )}
              >
                {table.name}
              </button>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Huỷ
          </Button>
          <Button
            type="button"
            data-testid="confirm-restore-table-btn"
            disabled={!selectedTableId || isSubmitting}
            onClick={() => selectedTableId && onConfirm(selectedTableId)}
          >
            Đưa vào bàn đã chọn
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
