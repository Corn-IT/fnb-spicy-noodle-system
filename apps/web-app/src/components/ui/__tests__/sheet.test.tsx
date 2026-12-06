import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetKeyboardDoneButton,
  SheetKeyboardHidden,
  SheetKeyboardVisible,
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

describe('Bottom Sheet mobile keyboard Option B primitives', () => {
  afterEach(() => {
    delete (window as unknown as { visualViewport?: unknown }).visualViewport;
  });

  it('anchors above iOS visualViewport keyboard, keeps description in sr-only, hides footer, and dismisses via Xong', () => {
    const listeners = new Set<EventListener>();
    const vv = {
      width: 390,
      height: 844,
      offsetTop: 0,
      addEventListener: (_: string, fn: EventListener) => listeners.add(fn),
      removeEventListener: (_: string, fn: EventListener) => listeners.delete(fn),
    };
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 844 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, writable: true, value: vv });

    render(
      <Sheet open>
        <SheetContent side="bottom" flush data-testid="kb-sheet">
          <SheetHeader>
            <SheetTitle>
              Mì Hải Sản
              <SheetKeyboardVisible>
                <span data-testid="kb-badge">45.000 đ</span>
              </SheetKeyboardVisible>
            </SheetTitle>
            <SheetDescription hideOnKeyboard data-testid="kb-desc">
              Mô tả chi tiết
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <SheetKeyboardDoneButton testId="kb-done" />
            <textarea data-testid="kb-input" />
          </SheetBody>
          <SheetKeyboardHidden>
            <SheetFooter data-testid="kb-footer">
              <button type="button">Thêm vào giỏ</button>
            </SheetFooter>
          </SheetKeyboardHidden>
        </SheetContent>
      </Sheet>,
    );

    expect(screen.getByTestId('kb-footer')).toBeInTheDocument();
    expect(screen.queryByTestId('kb-done')).not.toBeInTheDocument();

    const input = screen.getByTestId('kb-input');
    act(() => {
      input.focus();
      vv.height = 420;
      for (const fn of listeners) fn(new Event('resize'));
    });

    const content = screen.getByTestId('kb-sheet');
    expect(content).toHaveAttribute('data-keyboard-open', 'true');
    expect(content.style.bottom).toBe('424px');
    expect(content.style.maxHeight).toBe('408px');
    expect(screen.getByTestId('kb-desc')).toHaveClass('sr-only');
    expect(screen.getByTestId('kb-badge')).toHaveTextContent('45.000 đ');
    expect(screen.queryByTestId('kb-footer')).not.toBeInTheDocument();

    const doneBtn = screen.getByTestId('kb-done');
    fireEvent.click(doneBtn);
    expect(document.activeElement).not.toBe(input);

    act(() => {
      vv.height = 844;
      for (const fn of listeners) fn(new Event('resize'));
    });
    expect(content).not.toHaveAttribute('data-keyboard-open');
    expect(screen.getByTestId('kb-footer')).toBeInTheDocument();
  });
});
