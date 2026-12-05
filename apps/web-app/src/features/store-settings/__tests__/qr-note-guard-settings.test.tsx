import { cloneDefaultQrNoteGuardSettings, type QrNoteGuardSettings } from '@fnb/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { QrNoteGuardSettingsCard } from '../components/qr-note-guard-settings-card';

function SettingsCardHarness({ initial }: { initial?: QrNoteGuardSettings }) {
  const [val, setVal] = React.useState<QrNoteGuardSettings>(
    initial ?? cloneDefaultQrNoteGuardSettings(),
  );
  return <QrNoteGuardSettingsCard value={val} onChange={setVal} />;
}

describe('QrNoteGuardSettingsCard (/settings QR tab)', () => {
  afterEach(() => {
    cleanup();
  });

  it('toggles guard status, edits quick chips & custom synonyms, and updates the live simulator dynamically', () => {
    render(<SettingsCardHarness />);

    const simResult = screen.getByTestId('qr-note-guard-simulator-result');
    // Default sample input ("Không hành lá, lấy thêm nấm kim châm") should block initially
    expect(simResult).toHaveTextContent(/Chặn & gợi ý 1 chạm: Nấm kim châm/);

    // Check "Giả lập đã chọn sẵn Nấm kim châm" -> valid prep/mention without extra request?
    // "lấy thêm nấm kim châm" with Nấm kim châm selected becomes Tier 2 SOFT_INCREASE_QTY;
    // changing input to "Để riêng nấm kim châm" passes as Hợp lệ!
    fireEvent.click(screen.getByTestId('qr-note-guard-simulator-preselected'));
    fireEvent.change(screen.getByTestId('qr-note-guard-simulator-input'), {
      target: { value: 'Để riêng phần nấm kim châm không bỏ chung mì' },
    });
    expect(simResult).toHaveTextContent(/Hợp lệ/);

    // Add custom synonym mapping to Nấm kim châm -> "nam bao ngu"
    fireEvent.change(screen.getByTestId('qr-note-guard-synonym-canonical'), {
      target: { value: 'Nấm kim châm' },
    });
    fireEvent.change(screen.getByTestId('qr-note-guard-synonym-aliases'), {
      target: { value: 'nam tuyet, nam trang' },
    });
    fireEvent.click(screen.getByTestId('qr-note-guard-synonym-add-btn'));
    expect(screen.getByTestId('qr-note-guard-synonyms-list')).toHaveTextContent('nam tuyet, nam trang');

    // Uncheck preselected and test custom alias in live simulator
    fireEvent.click(screen.getByTestId('qr-note-guard-simulator-preselected'));
    fireEvent.change(screen.getByTestId('qr-note-guard-simulator-input'), {
      target: { value: 'cho thêm nam tuyet nhé' },
    });
    expect(simResult).toHaveTextContent(/Chặn & gợi ý 1 chạm: Nấm kim châm/);

    // Add & remove quick prep chip
    fireEvent.change(screen.getByTestId('qr-note-guard-chip-input'), {
      target: { value: 'Ít bún' },
    });
    fireEvent.click(screen.getByTestId('qr-note-guard-chip-add-btn'));
    expect(screen.getByTestId('qr-note-guard-chips-list')).toHaveTextContent('Ít bún');

    // Turning master switch off allows everything cleanly
    fireEvent.click(screen.getByTestId('qr-note-guard-enabled-toggle'));
    expect(simResult).toHaveTextContent(/Bộ lọc đang Tắt/);
  });
});
