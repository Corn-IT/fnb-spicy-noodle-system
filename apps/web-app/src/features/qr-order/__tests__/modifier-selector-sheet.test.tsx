import type { Product } from '@fnb/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ModifierSelectorSheet } from '../components/modifier-selector-sheet';

const qrSeafoodProduct: Product = {
  id: 1,
  name: 'Mì Cay Hải Sản',
  price: 69000,
  station: 'BEP_NAU',
  isAvailable: true,
  imageUrl: null,
  sortOrder: 1,
  comboItems: [],
  modifierGroups: [
    {
      id: 30,
      name: 'Đồ ăn món chính',
      isRequired: false,
      maxSelect: 3,
      isAutoSelect: true,
      allowSubstitution: true,
      modifiers: [
        {
          id: 301,
          name: 'Ngao',
          extraPrice: 0,
          isDefaultChecked: true,
          isAvailable: true,
          defaultSubstituteName: null,
          allowedSubstituteNames: [],
        },
        {
          id: 302,
          name: 'Tôm',
          extraPrice: 0,
          isDefaultChecked: true,
          isAvailable: true,
          defaultSubstituteName: 'Mực',
          allowedSubstituteNames: ['Mực'],
        },
        {
          id: 303,
          name: 'Mực',
          extraPrice: 0,
          isDefaultChecked: true,
          isAvailable: true,
          defaultSubstituteName: 'Tôm',
          allowedSubstituteNames: ['Tôm', 'Ngao'],
        },
      ],
    },
  ],
};

describe('ModifierSelectorSheet (QR) — allowedSubstituteNames matrix enforcement', () => {
  afterEach(() => {
    cleanup();
  });

  it('prevents Ngao from substituting into Tôm/Mực and submits REMOVED_DEFAULT + valid SUBSTITUTED', () => {
    const onConfirm = vi.fn();
    render(
      <ModifierSelectorSheet
        open
        product={qrSeafoodProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByTestId('modifier-selector-sheet')).toHaveClass(
      'rounded-t-2xl',
      'border-t',
      'h-auto',
      'gap-0',
    );
    expect(screen.getByTestId('sheet-drag-handle')).toBeInTheDocument();
    expect(screen.getByTestId('modifier-option-301')).toHaveClass('items-center');
    expect(screen.getByText('(Bỏ tích → Không Ngao, không đổi món)')).toBeInTheDocument();

    // Uncheck Ngao -> renders "Không Ngao", never "Thay thế bằng ..."
    fireEvent.click(screen.getByTestId('modifier-option-301'));
    expect(screen.getByText('Không Ngao')).toBeInTheDocument();
    expect(screen.queryByText(/Thay thế bằng/)).not.toBeInTheDocument();

    // Uncheck Tôm -> renders "Thay thế bằng Mực" without offering "Đổi sang Ngao"
    fireEvent.click(screen.getByTestId('modifier-option-302'));
    expect(screen.getByText('Thay thế bằng Mực')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đổi sang Ngao' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        modifiers: [
          { groupId: 30, modifierId: 301, action: 'REMOVED_DEFAULT' },
          {
            groupId: 30,
            modifierId: 302,
            action: 'SUBSTITUTED',
            substituteModifierId: 303,
            substituteName: 'Mực',
          },
        ],
        modifierLabels: ['Không Ngao', 'Không Tôm (Thay bằng Mực)'],
      }),
    );
  });

  it('supports switching between multiple allowed substitutes, entering item note, and adjusting quantity', () => {
    const onConfirm = vi.fn();
    render(
      <ModifierSelectorSheet
        open
        product={qrSeafoodProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    // Uncheck Mực -> default substitute Tôm, allows switching to Ngao
    fireEvent.click(screen.getByTestId('modifier-option-303'));
    expect(screen.getByText('Thay thế bằng Tôm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đổi sang Ngao' }));
    expect(screen.getByText('Thay thế bằng Ngao')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('modifier-note-input'), {
      target: { value: 'Ít cay, không hành' },
    });
    fireEvent.click(screen.getByLabelText('Tăng số lượng'));
    fireEvent.click(screen.getByLabelText('Tăng số lượng'));
    fireEvent.click(screen.getByLabelText('Giảm số lượng'));
    expect(screen.getByTestId('modifier-qty')).toHaveTextContent('2');

    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        quantity: 2,
        itemNote: 'Ít cay, không hành',
        modifiers: [
          {
            groupId: 30,
            modifierId: 303,
            action: 'SUBSTITUTED',
            substituteModifierId: 301,
            substituteName: 'Ngao',
          },
        ],
      }),
    );
  });

  it('closes bottom sheet when swiping down past threshold and ignores short slow drags', () => {
    const onOpenChange = vi.fn();
    render(
      <ModifierSelectorSheet
        open
        product={qrSeafoodProduct}
        onOpenChange={onOpenChange}
        onConfirm={vi.fn()}
      />,
    );

    const sheet = screen.getByTestId('modifier-selector-sheet');

    // Light/short drag (+55px, even quick 120ms) does not dismiss
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1000);
    fireEvent.touchStart(sheet, {
      touches: [{ clientX: 120, clientY: 100 }],
      changedTouches: [{ clientX: 120, clientY: 100 }],
    });
    fireEvent.touchMove(sheet, {
      touches: [{ clientX: 120, clientY: 155 }],
      changedTouches: [{ clientX: 120, clientY: 155 }],
    });
    nowSpy.mockReturnValue(1120);
    fireEvent.touchEnd(sheet, {
      touches: [],
      changedTouches: [{ clientX: 120, clientY: 155 }],
    });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    // Deliberate swipe down (+160px) closes the sheet
    nowSpy.mockReturnValue(2000);
    fireEvent.touchStart(sheet, {
      touches: [{ clientX: 120, clientY: 100 }],
      changedTouches: [{ clientX: 120, clientY: 100 }],
    });
    fireEvent.touchMove(sheet, {
      touches: [{ clientX: 120, clientY: 260 }],
      changedTouches: [{ clientX: 120, clientY: 260 }],
    });
    nowSpy.mockReturnValue(2350);
    fireEvent.touchEnd(sheet, {
      touches: [],
      changedTouches: [{ clientX: 120, clientY: 260 }],
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);

    nowSpy.mockRestore();
  });
});
