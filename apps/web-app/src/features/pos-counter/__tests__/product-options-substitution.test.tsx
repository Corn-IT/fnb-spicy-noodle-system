import type { Product } from '@fnb/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProductOptionsDialog } from '../components/product-options-dialog';

const matrixProduct: Product = {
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

describe('ProductOptionsDialog — allowedSubstituteNames matrix enforcement', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows "Không Ngao" (REMOVED_DEFAULT) when unchecking Ngao and only shows allowed substitutes for Tôm', () => {
    const onConfirm = vi.fn();
    render(
      <ProductOptionsDialog
        product={matrixProduct}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByText('(Bỏ tích → Không Ngao, không đổi món)')).toBeInTheDocument();
    expect(screen.getByText('(Bỏ tích → Thay bằng Mực)')).toBeInTheDocument();

    // Uncheck Ngao -> must NOT substitute to Tôm/Mực
    fireEvent.click(screen.getByTestId('pos-mod-option-301'));
    expect(screen.getByTestId('pos-mod-removed-301')).toHaveTextContent('Không Ngao');
    expect(screen.queryByTestId('pos-mod-substitute-301')).not.toBeInTheDocument();

    // Uncheck Tôm -> substitutes ONLY to Mực (Ngao is neither selected nor allowed)
    fireEvent.click(screen.getByTestId('pos-mod-option-302'));
    expect(screen.getByTestId('pos-mod-substitute-302')).toHaveTextContent('Thay thế bằng Mực');
    expect(screen.queryByRole('button', { name: 'Đổi sang Ngao' })).not.toBeInTheDocument();

    // Trying to uncheck Mực (last remaining item) keeps >= 1 selected
    fireEvent.click(screen.getByTestId('pos-mod-option-303'));
    expect(screen.getByTestId('pos-mod-option-303')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('pos-confirm-modifier-btn'));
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

  it('shows manual switch buttons ONLY for allowed targets and updates payload cleanly', () => {
    const onConfirm = vi.fn();
    render(
      <ProductOptionsDialog
        product={matrixProduct}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    // Uncheck Mực (allowedSubstituteNames: ['Tôm', 'Ngao'], both checked) -> manual buttons shown
    fireEvent.click(screen.getByTestId('pos-mod-option-303'));
    expect(screen.getByTestId('pos-mod-substitute-303')).toHaveTextContent('Thay thế bằng Tôm');
    const switchToNgaoBtn = screen.getByRole('button', { name: 'Đổi sang Ngao' });
    fireEvent.click(switchToNgaoBtn);
    expect(screen.getByTestId('pos-mod-substitute-303')).toHaveTextContent('Thay thế bằng Ngao');

    fireEvent.click(screen.getByTestId('pos-confirm-modifier-btn'));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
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

  it('handles allowQuantity steppers, edit hydration (initialModifierQuantityById), and maxSelect cap on POS dialog', () => {
    const qtyProduct: Product = {
      id: 9,
      name: 'Mì Sườn Sụn',
      price: 45000,
      station: 'BEP_NAU',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 1,
      comboItems: [],
      modifierGroups: [
        {
          id: 40,
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 401, name: 'Bò Mỹ (10k)', extraPrice: 10000, isAvailable: true },
            { id: 402, name: 'Xúc xích (5k)', extraPrice: 5000, isAvailable: true },
            { id: 403, name: 'Ngao (5k)', extraPrice: 5000, isAvailable: true },
          ],
        },
      ],
    };
    const onConfirm = vi.fn();

    render(
      <ProductOptionsDialog
        product={qtyProduct}
        mode="edit"
        editInstanceKey="edit-1"
        initialValue={{
          quantity: 1,
          selectedByGroup: { 40: [401] },
          manualSubstituteByModifierId: {},
          modifierQuantityById: { 401: 2 },
        }}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByTestId('pos-mod-qty-value-401')).toHaveTextContent('2');
    expect(screen.getByTestId('pos-mod-group-count-40')).toHaveTextContent('Đã chọn 2/3');

    fireEvent.click(screen.getByTestId('pos-mod-option-402'));
    expect(screen.getByTestId('pos-mod-group-count-40')).toHaveTextContent('Đã chọn 3/3');
    expect(screen.getByTestId('pos-mod-qty-inc-401')).toBeDisabled();
    expect(screen.getByTestId('pos-mod-option-403')).toBeDisabled();

    fireEvent.click(screen.getByTestId('pos-confirm-modifier-btn'));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        unitPrice: 70000,
        modifiers: [
          { groupId: 40, modifierId: 401, quantity: 2 },
          { groupId: 40, modifierId: 402 },
        ],
        modifierLabels: ['Bò Mỹ (10k) x2', 'Xúc xích (5k)'],
      }),
    );
  });
});
