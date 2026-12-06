import type { Product } from '@fnb/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

  it('supports allowQuantity inline stepper, cumulative maxSelect cap, live price total, and xN payload', () => {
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
          maxSelect: 4,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 401, name: 'Bò Mỹ (10k)', extraPrice: 10000, isAvailable: true },
            { id: 402, name: 'Xúc xích (5k)', extraPrice: 5000, isAvailable: true },
            { id: 403, name: 'Tôm viên (5k)', extraPrice: 5000, isAvailable: true },
          ],
        },
      ],
    };
    const onConfirm = vi.fn();

    render(
      <ModifierSelectorSheet
        open
        product={qtyProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByTestId('modifier-group-count-40')).toHaveTextContent('Tối đa 4 phần');

    // Tap Bò Mỹ -> 1x (stepper shown) & tap Xúc xích -> 1x
    fireEvent.click(screen.getByTestId('modifier-option-401'));
    expect(screen.getByTestId('modifier-qty-value-401')).toHaveTextContent('1');
    fireEvent.click(screen.getByTestId('modifier-option-402'));
    expect(screen.getByTestId('modifier-group-count-40')).toHaveTextContent('Đã chọn 2/4');

    // Increase Xúc xích twice to 3 -> total 4/4 (limit reached)
    fireEvent.click(screen.getByTestId('modifier-qty-inc-402'));
    fireEvent.click(screen.getByTestId('modifier-qty-inc-402'));
    expect(screen.getByTestId('modifier-qty-value-402')).toHaveTextContent('3');
    expect(screen.getByTestId('modifier-group-count-40')).toHaveTextContent('Đã chọn 4/4');
    expect(screen.getByTestId('modifier-qty-inc-401')).toBeDisabled();
    expect(screen.getByTestId('modifier-qty-inc-402')).toBeDisabled();
    expect(screen.getByTestId('modifier-option-403')).toBeDisabled();
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/70\.000/);

    // Decrement Bò Mỹ from 1 -> 0 unselects it and unlocks limit
    fireEvent.click(screen.getByTestId('modifier-qty-dec-401'));
    expect(screen.queryByTestId('modifier-qty-stepper-401')).not.toBeInTheDocument();
    expect(screen.getByTestId('modifier-group-count-40')).toHaveTextContent('Đã chọn 3/4');
    expect(screen.getByTestId('modifier-option-403')).not.toBeDisabled();

    // Select Tôm viên (1x) -> total 4/4 (Xúc xích x3 + Tôm viên x1 = 45k + 15k + 5k = 65k)
    fireEvent.click(screen.getByTestId('modifier-option-403'));
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        unitPriceWithModifiers: 65000,
        modifiers: [
          { groupId: 40, modifierId: 402, quantity: 3 },
          { groupId: 40, modifierId: 403 },
        ],
        modifierLabels: ['Xúc xích (5k) x3', 'Tôm viên (5k)'],
      }),
    );
  });
});

describe('ModifierSelectorSheet (QR) — QrNoteGuard anti-bypass & quick prep chips', () => {
  afterEach(() => {
    cleanup();
  });

  const guardProduct: Product = {
    id: 50,
    name: 'Mì Cay Hải Sản',
    price: 55000,
    station: 'BEP_NAU',
    isAvailable: true,
    imageUrl: null,
    sortOrder: 1,
    comboItems: [],
    modifierGroups: [
      {
        id: 501,
        name: 'Kích cỡ tô',
        isRequired: true,
        maxSelect: 1,
        isAutoSelect: false,
        allowSubstitution: false,
        modifiers: [
          { id: 5001, name: 'Size M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
          { id: 5002, name: 'Size L', extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
        ],
      },
      {
        id: 502,
        name: 'Đồ ăn gọi thêm',
        isRequired: false,
        maxSelect: 5,
        isAutoSelect: false,
        allowSubstitution: false,
        allowQuantity: true,
        modifiers: [
          { id: 5003, name: 'Nấm kim châm', extraPrice: 10000, isAvailable: true },
          { id: 5004, name: 'Xúc xích', extraPrice: 12000, isAvailable: true },
          { id: 5005, name: 'Thịt bò Mỹ', extraPrice: 25000, isAvailable: false },
        ],
      },
    ],
  };

  it('toggles quick cooking-prep chips cleanly and allows legitimate prep notes when paid topping is already checked', () => {
    const onConfirm = vi.fn();
    render(
      <ModifierSelectorSheet
        open
        product={guardProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const chipsContainer = screen.getByTestId('qr-quick-note-chips');
    fireEvent.click(within(chipsContainer).getByRole('button', { name: 'Không hành lá' }));
    expect(screen.getByTestId('modifier-note-input')).toHaveValue('Không hành lá');

    // Toggle Paid Nấm kim châm FIRST, then describe how to serve it -> allowed silently!
    fireEvent.click(screen.getByTestId('modifier-option-5003'));
    fireEvent.change(screen.getByTestId('modifier-note-input'), {
      target: { value: 'Để riêng phần Nấm Kim Châm ra không bỏ vào chung tô mì' },
    });
    fireEvent.blur(screen.getByTestId('modifier-note-input'));

    expect(screen.queryByTestId('qr-note-guard-blocking-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('qr-note-guard-soft-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-modifier-btn')).not.toBeDisabled();

    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        unitPriceWithModifiers: 65000,
        modifiers: [{ groupId: 501, modifierId: 5001 }, { groupId: 502, modifierId: 5003 }],
        itemNote: 'Để riêng phần Nấm Kim Châm ra không bỏ vào chung tô mì',
      }),
    );
  });

  it('auto-selects paid modifiers live on blur/300ms while preserving verbatim note, supports undo-blocking and Size L rollback', () => {
    const onConfirm = vi.fn();
    render(
      <ModifierSelectorSheet
        open
        product={guardProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const noteInput = screen.getByTestId('modifier-note-input');
    fireEvent.change(noteInput, {
      target: { value: 'Không hành lá, lấy thêm nấm, để riêng nước' },
    });
    fireEvent.blur(noteInput);

    // Auto-select picks Nấm kim châm (5k/10k in fixture) while preserving note verbatim & updating price
    expect(screen.queryByTestId('qr-note-guard-blocking-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('qr-note-guard-auto-selected-card')).toHaveTextContent(/Nấm kim châm/);
    expect(noteInput).toHaveValue('Không hành lá, lấy thêm nấm, để riêng nước');
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/65\.000/);
    expect(screen.getByTestId('confirm-modifier-btn')).not.toBeDisabled();

    // Manually unchecking auto-selected Nấm shows amber warning card & blocks submit until re-selected or removed
    fireEvent.click(screen.getByTestId('modifier-option-5003'));
    expect(screen.getByTestId('qr-note-guard-blocking-card')).toHaveTextContent(/bỏ chọn/i);
    expect(screen.getByTestId('qr-note-guard-convert-btn')).toHaveTextContent(/Chọn lại/);
    expect(screen.getByTestId('confirm-modifier-btn')).toBeDisabled();

    // Clicking Chọn lại re-selects Nấm while still preserving verbatim note
    fireEvent.click(screen.getByTestId('qr-note-guard-convert-btn'));
    expect(screen.queryByTestId('qr-note-guard-blocking-card')).not.toBeInTheDocument();
    expect(noteInput).toHaveValue('Không hành lá, lấy thêm nấm, để riêng nước');
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/65\.000/);

    // Size L switch in note -> auto-switches radio option and rolls back when deleted
    fireEvent.change(noteInput, { target: { value: 'đổi ly lớn, lấy thêm nấm' } });
    fireEvent.blur(noteInput);
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/75\.000/);

    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        unitPriceWithModifiers: 75000,
        itemNote: 'đổi ly lớn, lấy thêm nấm',
        modifiers: [
          { groupId: 501, modifierId: 5002 },
          { groupId: 502, modifierId: 5003 },
        ],
      }),
    );
  });

  it('handles comma-list auto-select, out-of-stock removal, submit within 300ms safeguard, and disambiguation', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(
      <ModifierSelectorSheet
        open
        product={guardProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const noteInput = screen.getByTestId('modifier-note-input');
    // Fast submit before 300ms debounce fires -> reconciles immediately, updates price, and keeps sheet 1 beat
    fireEvent.change(noteInput, { target: { value: 'thêm nấm kim châm, 2 xúc xích' } });
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/89\.000/); // 55k + 10k + 24k
    expect(screen.getByTestId('qr-note-guard-auto-selected-card')).toBeInTheDocument();

    // Second click after seeing updated price submits cleanly with verbatim note
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        unitPriceWithModifiers: 89000,
        itemNote: 'thêm nấm kim châm, 2 xúc xích',
      }),
    );

    // Clicking Bỏ chọn in green card triggers manual-uncheck warning; removing from note clears warning
    fireEvent.change(noteInput, { target: { value: 'thêm nấm kim châm' } });
    act(() => {
      vi.advanceTimersByTime(320);
    });
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/65\.000/);
    fireEvent.click(screen.getByTestId('qr-note-guard-auto-undo-btn'));
    expect(screen.getByTestId('qr-note-guard-blocking-card')).toBeInTheDocument();
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/55\.000/);

    // Out-of-stock modifier shows only Remove button
    fireEvent.change(noteInput, { target: { value: 'thêm thịt bò mỹ' } });
    fireEvent.blur(noteInput);
    expect(screen.getByTestId('qr-note-guard-blocking-card')).toHaveTextContent(/tạm hết/);
    expect(screen.queryByTestId('qr-note-guard-convert-btn')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('qr-note-guard-remove-btn'));
    expect(noteInput).toHaveValue('');

    // Re-add then clear note reverts auto-selection cleanly while preserving manual selection
    fireEvent.click(screen.getByTestId('modifier-option-5003')); // manual Nấm x1
    fireEvent.change(noteInput, { target: { value: 'thêm 3 xúc xích' } });
    fireEvent.blur(noteInput);
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/101\.000/); // 55k + 10k + 36k
    fireEvent.change(noteInput, { target: { value: '' } });
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/65\.000/); // keeps manual Nấm x1
    vi.useRealTimers();
  });

  it('hardening v3 & Cart Edit hydration: BLOCK_LIMIT_REACHED, radio conflict, and BLOCK_AMBIGUOUS 1-tap resolution', () => {
    const onConfirm = vi.fn();
    const { rerender } = render(
      <ModifierSelectorSheet
        open
        product={guardProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const noteInput = screen.getByTestId('modifier-note-input');

    // Fill group 502 capacity to maxSelect (5/5) manually, then ask for more Xúc xích in note
    fireEvent.click(screen.getByTestId('modifier-option-5003'));
    fireEvent.click(screen.getByTestId('modifier-option-5004'));
    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByTestId('modifier-qty-inc-5004')); // Xúc xích x4 + Nấm x1 = 5/5
    }
    fireEvent.change(noteInput, { target: { value: 'thêm 5 xúc xích' } });
    fireEvent.blur(noteInput);
    expect(screen.getByTestId('qr-note-guard-soft-card')).toBeInTheDocument();
    expect(screen.getByTestId('qr-note-guard-soft-card')).toHaveTextContent(/tối đa/i);
    expect(screen.queryByTestId('qr-note-guard-soft-increase-btn')).not.toBeInTheDocument();

    // UX-03: Conflicting options in maxSelect=1 radio group hides Convert All and shows conflict hint
    const conflictProduct: Product = {
      ...guardProduct,
      modifierGroups: [
        {
          id: 501,
          name: 'Kích cỡ tô',
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          modifiers: [
            { id: 5001, name: 'Size M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 5010, name: 'Size Vừa', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
            { id: 5002, name: 'Size L', extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
          ],
        },
        guardProduct.modifierGroups[1]!,
      ],
    };
    rerender(
      <ModifierSelectorSheet
        open={false}
        product={conflictProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    rerender(
      <ModifierSelectorSheet
        open
        product={conflictProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
        initialQuantity={2}
        initialModifiers={[
          { groupId: 501, modifierId: 5002 },
          { groupId: 502, modifierId: 5003, quantity: 2 },
        ]}
        initialItemNote="Không hành"
        confirmLabel="Cập nhật món"
      />,
    );

    // Cart edit hydration check
    expect(screen.getByTestId('modifier-qty')).toHaveTextContent('2');
    expect(screen.getByTestId('modifier-note-input')).toHaveValue('Không hành');
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/Cập nhật món/);
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/170\.000/); // (55+10+20)*2

    // Switch back to Size M (0d) -> conflict hint prevents auto-select & shows both choices
    fireEvent.click(screen.getByTestId('modifier-option-5001'));
    fireEvent.change(screen.getByTestId('modifier-note-input'), {
      target: { value: 'đổi cỡ vừa hoặc cỡ lớn' },
    });
    fireEvent.blur(screen.getByTestId('modifier-note-input'));
    expect(screen.getByTestId('qr-note-guard-blocking-card')).toBeInTheDocument();
    expect(screen.getByTestId('qr-note-guard-conflict-hint')).toBeInTheDocument();
    expect(screen.queryByTestId('qr-note-guard-convert-all-btn')).not.toBeInTheDocument();

    // Ambiguous partial match ("Thêm trân châu" with 2 pearl options) -> shows disambiguate buttons & keeps verbatim note
    const twoPearlDrink: Product = {
      id: 70,
      name: 'Trà Sữa Truyền Thống',
      categoryName: 'Trà Sữa',
      price: 30000,
      station: 'PHA_CHE',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 4,
      comboItems: [],
      modifierGroups: [
        {
          id: 701,
          name: 'Topping',
          isRequired: false,
          maxSelect: 5,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 7001, name: 'Trân châu trắng (5k)', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
            { id: 7002, name: 'Trân châu đường đen (8k)', extraPrice: 8000, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    };
    rerender(
      <ModifierSelectorSheet
        open={false}
        product={twoPearlDrink}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    rerender(
      <ModifierSelectorSheet
        open
        product={twoPearlDrink}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    const pearlNote = screen.getByTestId('modifier-note-input');
    fireEvent.change(pearlNote, { target: { value: 'Thêm trân châu' } });
    fireEvent.blur(pearlNote);
    const ambButtons = screen.getAllByTestId('qr-note-guard-disambiguate-btn');
    expect(ambButtons).toHaveLength(2);
    expect(screen.getByTestId('confirm-modifier-btn')).toBeDisabled();

    fireEvent.click(ambButtons[0]!);
    expect(screen.queryByTestId('qr-note-guard-blocking-card')).not.toBeInTheDocument();
    expect(pearlNote).toHaveValue('Thêm trân châu');
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/35\.000/);
    expect(screen.getByTestId('confirm-modifier-btn')).not.toBeDisabled();
  });

  it('adapts label, placeholder, helper hint, and Level-1 chips by Drink / Drink-Bar Snack / Combo and hides AI Sparkles icon', () => {
    const drinkProduct: Product = {
      id: 60,
      name: 'Hồng Trà Sữa Trân Châu',
      categoryName: 'Trà Sữa',
      price: 30000,
      station: 'PHA_CHE',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 2,
      comboItems: [],
      modifierGroups: [
        {
          id: 601,
          name: 'Size',
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          modifiers: [
            { id: 6001, name: 'Size M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 6002, name: 'Size L', extraPrice: 5000, isAvailable: true },
          ],
        },
        {
          id: 602,
          name: 'Topping pha chế',
          isRequired: false,
          maxSelect: 4,
          allowQuantity: true,
          modifiers: [
            { id: 6003, name: 'Trân châu trắng (5k)', extraPrice: 5000, isAvailable: true },
          ],
        },
      ],
    };

    const { rerender } = render(
      <ModifierSelectorSheet
        open
        product={drinkProduct}
        onOpenChange={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByTestId('modifier-note-label')).toHaveTextContent('Ghi chú pha chế');
    expect(screen.getByTestId('modifier-note-input')).toHaveAttribute(
      'placeholder',
      expect.stringContaining('Ít đá'),
    );
    expect(screen.getByTestId('qr-note-helper-hint')).toHaveTextContent(/cách pha chế/i);
    expect(screen.getByTestId('qr-quick-note-chips')).toHaveTextContent('Ít đá');
    expect(screen.getByTestId('qr-quick-note-chips')).not.toHaveTextContent('Không hành lá');

    // Auto-recognition auto-selects 2x Trân châu trắng from "them 2 tct" with non-AI CheckCircle2 icon
    fireEvent.change(screen.getByTestId('modifier-note-input'), {
      target: { value: 'ít đá, them 2 tct' },
    });
    fireEvent.blur(screen.getByTestId('modifier-note-input'));
    expect(screen.getByTestId('qr-note-guard-auto-selected-card')).toHaveTextContent(/Trân châu trắng.*x2/);
    expect(document.querySelector('.lucide-sparkles')).toBeNull();

    // Exception: Snack item assigned to PHA_CHE ("Đồ Ăn Vặt (Quầy Nước)") must use food prep labels/chips
    const drinkBarSnack: Product = {
      ...drinkProduct,
      id: 61,
      name: 'Bò Khô Vắt Chanh',
      categoryName: 'Đồ Ăn Vặt (Quầy Nước)',
      modifierGroups: [],
    };
    rerender(
      <ModifierSelectorSheet
        open
        product={drinkBarSnack}
        onOpenChange={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByTestId('modifier-note-label')).toHaveTextContent('Ghi chú chế biến');
    expect(screen.getByTestId('qr-quick-note-chips')).toHaveTextContent('Chiên giòn');
    expect(screen.getByTestId('qr-quick-note-chips')).not.toHaveTextContent('Không đường');

    // Combo uses combined label & helper hint
    const comboProduct: Product = {
      id: 62,
      name: 'Combo Gà Nước',
      categoryName: 'Combo Gà Rán',
      price: 99000,
      station: 'COMBO',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 3,
      comboItems: [{ productId: 60, quantity: 1 }],
      modifierGroups: [],
    };
    rerender(
      <ModifierSelectorSheet
        open
        product={comboProduct}
        onOpenChange={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByTestId('modifier-note-label')).toHaveTextContent('Ghi chú chế biến & pha chế');
    expect(screen.getByTestId('qr-note-helper-hint')).toHaveTextContent(
      /chọn trực tiếp trong thực đơn/i,
    );
  });

  it('renders dedicated subtitle, no-modifier helper hints, maxLength=500, optional blank submit, and packaged-drink chips for zero-modifier dishes', () => {
    const onConfirm = vi.fn();
    const friedSnack: Product = {
      id: 70,
      name: 'Khoai Tây Lắc Phô Mai',
      categoryName: 'Đồ Ăn Vặt',
      price: 30000,
      station: 'BEP_CHIEN',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 1,
      comboItems: [],
      modifierGroups: [],
    };

    const { rerender } = render(
      <ModifierSelectorSheet open product={friedSnack} onOpenChange={vi.fn()} onConfirm={onConfirm} />,
    );

    expect(screen.getByTestId('modifier-sheet-description')).toHaveTextContent(
      /Chọn số lượng hoặc thêm ghi chú theo ý bạn/i,
    );
    expect(screen.getByTestId('modifier-note-label')).toHaveTextContent('Ghi chú chế biến');
    expect(screen.getByTestId('qr-quick-note-chips')).toHaveTextContent('Chiên giòn');
    expect(screen.getByTestId('qr-quick-note-chips')).toHaveTextContent('Để sốt riêng');
    expect(screen.getByTestId('qr-note-helper-hint')).toHaveTextContent(
      /chọn trực tiếp trong thực đơn/i,
    );
    expect(screen.getByTestId('qr-note-helper-hint')).not.toHaveTextContent(/mục phía trên/i);

    const noteInput = screen.getByTestId('modifier-note-input');
    expect(noteInput).toHaveAttribute('maxLength', '500');

    // Blank note is valid and adds with itemNote: undefined
    const confirmBtn = screen.getByTestId('confirm-modifier-btn');
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        product: friedSnack,
        quantity: 1,
        modifiers: [],
        itemNote: undefined,
      }),
    );

    // Quick chip + qty increment works cleanly
    rerender(
      <ModifierSelectorSheet open product={friedSnack} onOpenChange={vi.fn()} onConfirm={onConfirm} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Chiên giòn' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(onConfirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        quantity: 2,
        itemNote: 'Chiên giòn',
      }),
    );

    // Packaged drink (Nước Ngọt - Bia - Rượu) displays packaged-drink label, placeholder, helper hint & chips
    const cocaProduct: Product = {
      id: 71,
      name: 'Coca Cola',
      categoryName: 'Nước Ngọt - Bia - Rượu',
      price: 15000,
      station: 'PHA_CHE',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 2,
      comboItems: [],
      modifierGroups: [],
    };
    rerender(
      <ModifierSelectorSheet open product={cocaProduct} onOpenChange={vi.fn()} onConfirm={onConfirm} />,
    );
    expect(screen.getByTestId('modifier-note-label')).toHaveTextContent('Ghi chú đồ uống');
    expect(screen.getByTestId('modifier-note-input')).toHaveAttribute(
      'placeholder',
      'VD: Thêm đá, để đá riêng, ướp lạnh...',
    );
    expect(screen.getByTestId('qr-quick-note-chips')).toHaveTextContent('Thêm đá');
    expect(screen.getByTestId('qr-quick-note-chips')).toHaveTextContent('Ướp lạnh');
    expect(screen.getByTestId('qr-quick-note-chips')).not.toHaveTextContent('Không đường');
    expect(screen.getByTestId('qr-note-helper-hint')).toHaveTextContent(
      /thêm đá, để đá riêng, ướp lạnh/i,
    );
  });

  it('allows unchecking optional SINGLE groups, shows Bắt buộc · Tối đa N, and blocks confirm when a required group is exhausted', () => {
    const onConfirm = vi.fn();
    const edgeProduct: Product = {
      id: 95,
      name: 'Mì Cạnh Tranh Edge',
      price: 58000,
      station: 'BEP_NAU',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 1,
      comboItems: [],
      modifierGroups: [
        {
          id: 1,
          name: 'Mức ớt',
          isRequired: false,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          modifiers: [
            { id: 11, name: 'Ít ớt', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
          ],
        },
        {
          id: 2,
          name: 'Combo Topping Bắt Buộc',
          isRequired: true,
          maxSelect: 2,
          isAutoSelect: false,
          allowSubstitution: false,
          modifiers: [
            { id: 21, name: 'Bò Mỹ', extraPrice: 15000, isAvailable: false },
          ],
        },
      ],
    };

    render(
      <ModifierSelectorSheet
        open
        product={edgeProduct}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByText('Bắt buộc · Tối đa 2')).toBeInTheDocument();
    expect(screen.getByTestId('modifier-group-exhausted-2')).toBeInTheDocument();

    // Optional SINGLE default is checked and can be clicked again to uncheck
    const spiceOption = screen.getByTestId('modifier-option-11');
    expect(spiceOption).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(spiceOption);
    expect(spiceOption).toHaveAttribute('aria-checked', 'false');

    // Confirm remains disabled because required group 2 has zero available items
    expect(screen.getByTestId('confirm-modifier-btn')).toBeDisabled();
  });

  it('honors defaultSubstituteName: null on QR sheet with manual swap & revert to Không ..., and falls back when active default is Tạm hết', () => {
    const onConfirm = vi.fn();
    const product: Product = {
      ...qrSeafoodProduct,
      modifierGroups: [
        {
          id: 30,
          name: 'Đồ ăn món chính',
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: true,
          allowSubstitution: true,
          modifiers: [
            { id: 301, name: 'Ngao', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: [] },
            { id: 302, name: 'Tôm', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: ['Ngao', 'Mực'] },
            { id: 303, name: 'Mực', extraPrice: 0, isDefaultChecked: true, isAvailable: false, defaultSubstituteName: 'Tôm', allowedSubstituteNames: ['Ngao', 'Tôm'] },
          ],
        },
      ],
    };

    render(<ModifierSelectorSheet open product={product} onOpenChange={vi.fn()} onConfirm={onConfirm} />);

    // Hint communicates no auto swap + optional manual swap to Ngao (since Mực is out of stock)
    expect(screen.getByText('(Bỏ tích → Không Tôm; có thể đổi sang Ngao)')).toBeInTheDocument();

    // Uncheck Tôm -> shows "Không Tôm" + "Đổi sang Ngao" button without auto-substituting
    fireEvent.click(screen.getByTestId('modifier-option-302'));
    expect(screen.getByText('Không Tôm')).toBeInTheDocument();

    const tomContainer = screen.getByTestId('modifier-option-302').parentElement as HTMLElement;
    fireEvent.click(within(tomContainer).getByRole('button', { name: 'Đổi sang Ngao' }));
    expect(within(tomContainer).getByText('Thay thế bằng Ngao')).toBeInTheDocument();

    // Revert back to Chỉ bỏ, không đổi
    fireEvent.click(within(tomContainer).getByRole('button', { name: 'Chỉ bỏ, không đổi' }));
    expect(screen.getByText('Không Tôm')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        modifiers: expect.arrayContaining([
          { groupId: 30, modifierId: 302, action: 'REMOVED_DEFAULT' },
          {
            groupId: 30,
            modifierId: 303,
            action: 'SUBSTITUTED',
            substituteModifierId: 301,
            substituteName: 'Ngao',
          },
        ]),
      }),
    );
  });

  it('Option B: hides confirm footer, shows compact price badge + Xong button, and restores footer on dismiss when mobile keyboard shrinks viewport', () => {
    const listeners = new Set<EventListener>();
    const vv = {
      width: 360,
      height: 800,
      offsetTop: 0,
      addEventListener: (_: string, fn: EventListener) => listeners.add(fn),
      removeEventListener: (_: string, fn: EventListener) => listeners.delete(fn),
    };
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 360 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 800 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, writable: true, value: vv });

    render(
      <ModifierSelectorSheet
        open
        product={qrSeafoodProduct}
        onOpenChange={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const noteInput = screen.getByTestId('modifier-note-input');
    expect(screen.getByTestId('confirm-modifier-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('qr-note-keyboard-done-btn')).not.toBeInTheDocument();

    act(() => {
      noteInput.focus();
      document.dispatchEvent(new Event('focusin'));
      window.innerHeight = 390;
      vv.height = 390;
      for (const fn of listeners) fn(new Event('resize'));
    });

    // Option B compact mode: description hidden visually (sr-only), footer hidden, header price badge & Xong shown
    expect(screen.queryByTestId('confirm-modifier-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('modifier-sheet-description')).toHaveClass('sr-only');
    expect(screen.getByTestId('modifier-keyboard-header-price')).toHaveTextContent('69.000 đ');
    const doneBtn = screen.getByTestId('qr-note-keyboard-done-btn');
    expect(doneBtn).toBeInTheDocument();

    // Tapping Xong blurs note input and restoring viewport brings back Thêm vào giỏ button
    fireEvent.click(doneBtn);
    act(() => {
      window.innerHeight = 800;
      vv.height = 800;
      for (const fn of listeners) fn(new Event('resize'));
    });

    expect(screen.getByTestId('confirm-modifier-btn')).toBeInTheDocument();
    expect(screen.getByTestId('modifier-sheet-description')).not.toHaveClass('sr-only');
    delete (window as unknown as { visualViewport?: unknown }).visualViewport;
  });
});
