import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

describe('SheetContent layout modes', () => {
  it('keeps default padded layout when flush is omitted', () => {
    render(
      <Sheet open>
        <SheetContent data-testid="default-sheet">
          <SheetHeader data-testid="default-header">
            <SheetTitle>Default sheet</SheetTitle>
            <SheetDescription>Default description</SheetDescription>
          </SheetHeader>
          <SheetFooter data-testid="default-footer">
            <button type="button">OK</button>
          </SheetFooter>
        </SheetContent>
      </Sheet>,
    );

    const content = screen.getByTestId('default-sheet');
    expect(content).toHaveClass('p-4', 'sm:p-6', 'gap-4');
    expect(content).not.toHaveClass('sm:rounded-l-2xl');
    expect(screen.getByTestId('default-header')).not.toHaveClass('rounded-b-2xl');
    expect(screen.getByTestId('default-footer')).not.toHaveClass('rounded-t-2xl');
  });

  it('applies flush edge-to-edge layout and soft inner rounded header/footer on right drawers', () => {
    render(
      <Sheet open>
        <SheetContent side="right" flush data-testid="flush-sheet">
          <SheetHeader flush data-testid="flush-header">
            <SheetTitle>Thêm món mới vào Thực đơn</SheetTitle>
            <SheetDescription>Mô tả</SheetDescription>
          </SheetHeader>
          <SheetBody data-testid="flush-body">
            <div>Nội dung chính</div>
          </SheetBody>
          <SheetFooter flush data-testid="flush-footer">
            <button type="button">Huỷ bỏ</button>
            <button type="button">Lưu</button>
          </SheetFooter>
        </SheetContent>
      </Sheet>,
    );

    const content = screen.getByTestId('flush-sheet');
    expect(content).toHaveClass('p-0', 'gap-0', 'overflow-hidden', 'sm:rounded-l-2xl');
    expect(content).not.toHaveClass('p-4', 'sm:p-6', 'gap-4');

    const header = screen.getByTestId('flush-header');
    expect(header).toHaveClass(
      'bg-card',
      'border-b',
      'rounded-b-2xl',
      'px-3.5',
      'sm:px-4',
      'pr-14',
      'sm:pr-12',
    );

    const body = screen.getByTestId('flush-body');
    expect(body).toHaveClass('flex-1', 'min-h-0', 'overflow-y-auto', 'px-3.5', 'sm:px-4');

    const footer = screen.getByTestId('flush-footer');
    expect(footer).toHaveClass(
      'bg-card',
      'border-t',
      'rounded-t-2xl',
      'px-3.5',
      'sm:px-4',
      'gap-2',
    );
    expect(footer).not.toHaveClass('sm:space-x-2');
  });
});
