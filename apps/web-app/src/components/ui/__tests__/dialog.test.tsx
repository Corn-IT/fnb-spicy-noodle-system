import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

describe('DialogContent viewport behavior', () => {
  it('caps tall dialogs to the viewport and makes their contents scrollable', () => {
    render(
      <Dialog open>
        <DialogContent data-testid="dialog-content">
          <DialogHeader data-testid="dialog-header">
            <DialogTitle>Modifier dialog</DialogTitle>
          </DialogHeader>
          <div style={{ height: 900 }}>Tall content</div>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getByTestId('dialog-content')).toHaveClass(
      'grid-cols-1',
      'max-h-[calc(100dvh-2rem)]',
      'overflow-x-hidden',
      'overflow-y-auto',
    );
    expect(screen.getByTestId('dialog-header')).toHaveClass('pr-8');
  });

  it('supports flush edge-to-edge layout without leaking sm:p-6 or sm:gap-4', () => {
    render(
      <Dialog open>
        <DialogContent flush data-testid="flush-dialog-content">
          <DialogHeader flush data-testid="flush-dialog-header">
            <DialogTitle>Flush dialog</DialogTitle>
          </DialogHeader>
          <DialogBody data-testid="flush-dialog-body">
            <div>Body content</div>
          </DialogBody>
          <DialogFooter flush data-testid="flush-dialog-footer">
            <button type="button">Đóng</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    const content = screen.getByTestId('flush-dialog-content');
    expect(content).toHaveClass('p-0', 'gap-0', 'flex-col', 'overflow-hidden', 'rounded-2xl');
    expect(content).not.toHaveClass('p-3.5', 'sm:p-6', 'gap-3.5', 'sm:gap-4', 'grid-cols-1');

    expect(screen.getByTestId('flush-dialog-header')).toHaveClass(
      'bg-card',
      'border-b',
      'px-3.5',
      'sm:px-4',
      'pr-14',
      'sm:pr-12',
    );
    expect(screen.getByTestId('flush-dialog-body')).toHaveClass(
      'flex-1',
      'min-h-0',
      'overflow-y-auto',
      'px-3.5',
      'sm:px-4',
    );
    expect(screen.getByTestId('flush-dialog-footer')).toHaveClass(
      'bg-card',
      'border-t',
      'px-3.5',
      'sm:px-4',
    );
  });
});
