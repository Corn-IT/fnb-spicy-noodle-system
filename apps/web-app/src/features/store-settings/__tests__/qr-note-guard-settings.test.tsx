import {
  cloneDefaultQrNoteGuardSettings,
  type QrNoteGuardProductLike,
  type QrNoteGuardSettings,
} from '@fnb/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { QrNoteGuardSettingsCard } from '../components/qr-note-guard-settings-card';

function SettingsCardHarness({
  initial,
  menuProducts,
}: {
  initial?: QrNoteGuardSettings;
  menuProducts?: readonly QrNoteGuardProductLike[];
}) {
  const [val, setVal] = React.useState<QrNoteGuardSettings>(
    initial ?? cloneDefaultQrNoteGuardSettings(),
  );
  return <QrNoteGuardSettingsCard value={val} menuProducts={menuProducts} onChange={setVal} />;
}

describe('QrNoteGuardSettingsCard (/settings QR tab)', () => {
  afterEach(() => {
    cleanup();
  });

  it('manages per-station chips, keeps advanced synonyms collapsed by default, hides AI Sparkles icon, and simulates Food/Drink', () => {
    render(<SettingsCardHarness />);

    expect(screen.getByTestId('qr-note-guard-auto-detect-badge')).toHaveTextContent(
      /Tự nhận diện tuỳ chọn mới/,
    );
    // No Gemini-like Sparkles icon inside NoteGuard card
    expect(document.querySelector('.lucide-sparkles')).toBeNull();

    // Advanced custom synonyms starts collapsed by default
    expect(screen.queryByTestId('qr-note-guard-advanced-panel')).not.toBeInTheDocument();

    const simResult = screen.getByTestId('qr-note-guard-simulator-result');
    expect(simResult).toHaveTextContent(/Tự động tích chọn.*Nấm kim châm/);

    // Check preselected paid topping ("Nấm kim châm") -> legitimate prep note passes as Hợp lệ
    fireEvent.click(screen.getByTestId('qr-note-guard-simulator-preselected'));
    fireEvent.change(screen.getByTestId('qr-note-guard-simulator-input'), {
      target: { value: 'Để riêng phần nấm kim châm không bỏ chung mì' },
    });
    expect(simResult).toHaveTextContent(/Hợp lệ/);

    // Expand advanced synonyms panel and add custom rule -> simulator recognizes custom alias
    fireEvent.click(screen.getByTestId('qr-note-guard-advanced-toggle'));
    expect(screen.getByTestId('qr-note-guard-advanced-panel')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('qr-note-guard-synonym-canonical'), {
      target: { value: 'Nấm kim châm' },
    });
    fireEvent.change(screen.getByTestId('qr-note-guard-synonym-aliases'), {
      target: { value: 'nam tuyet, nam trang' },
    });
    fireEvent.click(screen.getByTestId('qr-note-guard-synonym-add-btn'));
    expect(screen.getByTestId('qr-note-guard-synonyms-list')).toHaveTextContent('nam tuyet, nam trang');
    expect(screen.getByTestId('qr-note-guard-synonym-remove-btn')).toHaveAttribute(
      'aria-label',
      'Xoá từ đồng nghĩa Nấm kim châm',
    );

    fireEvent.click(screen.getByTestId('qr-note-guard-simulator-preselected'));
    fireEvent.change(screen.getByTestId('qr-note-guard-simulator-input'), {
      target: { value: 'cho thêm nam tuyet nhé' },
    });
    expect(simResult).toHaveTextContent(/Tự động tích chọn.*Nấm kim châm/);

    // Station tabs: default BEP_NAU -> switch to PHA_CHE -> add drink chip without affecting BEP_NAU
    expect(screen.getByTestId('qr-note-guard-station-preview')).toHaveTextContent('Ghi chú chế biến');
    expect(screen.getByTestId('qr-note-guard-chips-list')).toHaveTextContent('Không hành lá');

    fireEvent.click(screen.getByTestId('qr-note-guard-station-tab-PHA_CHE'));
    expect(screen.getByTestId('qr-note-guard-station-preview')).toHaveTextContent('Ghi chú pha chế');
    expect(screen.getByTestId('qr-note-guard-chips-list')).toHaveTextContent('Ít đá');

    fireEvent.change(screen.getByTestId('qr-note-guard-chip-input'), {
      target: { value: 'Ít trà' },
    });
    fireEvent.click(screen.getByTestId('qr-note-guard-chip-add-btn'));
    expect(screen.getByTestId('qr-note-guard-chips-list')).toHaveTextContent('Ít trà');

    fireEvent.click(screen.getByTestId('qr-note-guard-station-tab-BEP_NAU'));
    expect(screen.getByTestId('qr-note-guard-chips-list')).not.toHaveTextContent('Ít trà');

    // Switch fallback simulator product to Trà Sữa sample -> context updates to "Ghi chú pha chế"
    fireEvent.change(screen.getByTestId('qr-note-guard-simulator-product'), {
      target: { value: '99992' },
    });
    expect(screen.getByTestId('qr-note-guard-simulator-context')).toHaveTextContent('Ghi chú pha chế');
    expect(simResult).toHaveTextContent(/Trân châu trắng/);

    // Master switch off allows everything cleanly
    fireEvent.click(screen.getByTestId('qr-note-guard-enabled-toggle'));
    expect(simResult).toHaveTextContent(/Bộ lọc đang Tắt/);
  });

  it('populates simulator dropdown from live menuProducts when provided by StoreSettingsPage', () => {
    const liveMenu: QrNoteGuardProductLike[] = [
      {
        id: 701,
        name: 'Trà Đào Kem Cheese',
        categoryName: 'Trà Trái Cây',
        station: 'PHA_CHE',
        price: 35000,
        isAvailable: true,
        modifierGroups: [
          {
            id: 70,
            name: 'Topping',
            isRequired: false,
            maxSelect: 3,
            modifiers: [{ id: 7001, name: 'Kem cheese (10k)', extraPrice: 10000, isAvailable: true }],
          },
        ],
      },
    ];

    render(<SettingsCardHarness menuProducts={liveMenu} />);

    expect(screen.getByTestId('qr-note-guard-simulator-product')).toHaveTextContent(
      'Trà Đào Kem Cheese',
    );
    expect(screen.getByTestId('qr-note-guard-simulator-context')).toHaveTextContent('Ghi chú pha chế');
  });
});
