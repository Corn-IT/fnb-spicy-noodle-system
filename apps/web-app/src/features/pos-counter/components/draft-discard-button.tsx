import * as React from 'react';
import { Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export function DraftDiscardButton({ disabled, pending, canCancel = true, canClear = true, cancelWhenEmpty = false, onDiscard, onClearItems, itemCount, testId }: {
  disabled: boolean;
  pending: boolean;
  canCancel?: boolean;
  canClear?: boolean;
  cancelWhenEmpty?: boolean;
  onDiscard: () => Promise<boolean>;
  onClearItems: () => Promise<boolean>;
  itemCount: number;
  testId: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [action, setAction] = React.useState<'clear' | 'cancel'>('clear');
  const isClear = action === 'clear';
  const cancelAfterClear = isClear && cancelWhenEmpty;
  return (
    <>
      <div className={canClear && canCancel ? 'grid grid-cols-[minmax(0,3fr)_minmax(min-content,1fr)] gap-2' : 'grid grid-cols-1 gap-2'}>
        {canClear ? <Button type="button" variant="outline" data-testid={`${testId}-clear`} disabled={disabled || pending || itemCount === 0}
          className="h-auto min-h-11 whitespace-normal text-destructive" onClick={() => { setAction('clear'); setOpen(true); }}>
          <Trash2 className="h-4 w-4 shrink-0" /> Bỏ hết món
        </Button> : null}
        {canCancel ? <Button type="button" variant="outline" data-testid={testId} disabled={disabled || pending}
          className={`h-auto min-h-11 whitespace-normal text-destructive ${canClear ? 'px-1 text-xs sm:text-sm' : ''}`} onClick={() => { setAction('cancel'); setOpen(true); }}>
          Hủy đơn
        </Button> : null}
      </div>
      <Dialog open={open} onOpenChange={(next) => { if (!pending) setOpen(next); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{cancelAfterClear ? 'Hủy đơn lưu tạm?' : isClear ? 'Bỏ hết món trong giỏ?' : 'Hủy đơn lưu tạm?'}</DialogTitle>
            <DialogDescription>{cancelAfterClear ? 'Đơn lưu tạm đã bỏ hết món nếu chưa Gán bàn hoặc chọn Mang về sẽ bị hủy đơn' : isClear ? 'Các món sẽ bị xóa; giỏ lưu tạm vẫn được giữ.' : 'Giỏ lưu tạm và các món sẽ bị xóa.'}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="grid grid-cols-2 gap-3 sm:space-x-0">
            <Button type="button" variant="outline" className="h-12" disabled={pending} onClick={() => setOpen(false)}>Quay lại</Button>
            <Button type="button" variant="destructive" className="h-12" data-testid="confirm-discard-draft" disabled={pending}
              onClick={async () => { if (await (isClear && !cancelAfterClear ? onClearItems() : onDiscard())) setOpen(false); }}>
              {pending ? 'Đang xóa…' : isClear && !cancelAfterClear ? 'Bỏ hết món' : 'Hủy đơn'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
