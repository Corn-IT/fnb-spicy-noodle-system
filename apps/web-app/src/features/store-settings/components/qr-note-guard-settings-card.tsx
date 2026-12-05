import {
  DEFAULT_QR_QUICK_NOTE_CHIPS,
  analyzeQrItemNote,
  formatModifierLabel,
  type QrNoteGuardProductLike,
  type QrNoteGuardSettings,
} from '@fnb/shared';
import { AlertTriangle, CheckCircle2, Plus, RotateCcw, ShieldCheck, Sparkles, X } from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { cn } from '@/utils/cn';

const SAMPLE_TEST_PRODUCT: QrNoteGuardProductLike = {
  id: 99999,
  name: 'Mì Cay Hải Sản (Mẫu kiểm thử)',
  categoryName: 'Mì cay',
  price: 55000,
  isAvailable: true,
  modifierGroups: [
    {
      id: 1,
      name: 'Kích cỡ tô',
      isRequired: true,
      maxSelect: 1,
      modifiers: [
        { id: 101, name: 'Size M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 102, name: 'Size L', extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
      ],
    },
    {
      id: 2,
      name: 'Topping gọi thêm',
      isRequired: false,
      maxSelect: 5,
      allowQuantity: true,
      modifiers: [
        { id: 201, name: 'Nấm kim châm', extraPrice: 10000, isAvailable: true },
        { id: 202, name: 'Xúc xích', extraPrice: 12000, isAvailable: true },
        { id: 203, name: 'Thịt bò Mỹ', extraPrice: 25000, isAvailable: true },
        { id: 204, name: 'Trứng gà', extraPrice: 8000, isAvailable: true },
      ],
    },
  ],
};

export interface QrNoteGuardSettingsCardProps {
  value: QrNoteGuardSettings;
  disabled?: boolean;
  onChange: (next: QrNoteGuardSettings) => void;
}

/**
 * Admin configuration card on `/settings` (QR tab) to manage anti-bypass
 * note guard status, quick prep note chips, custom synonym mappings, and a live tester.
 */
export function QrNoteGuardSettingsCard({
  value,
  disabled = false,
  onChange,
}: QrNoteGuardSettingsCardProps) {
  const [chipDraft, setChipDraft] = React.useState('');
  const [canonicalDraft, setCanonicalDraft] = React.useState('');
  const [aliasesDraft, setAliasesDraft] = React.useState('');
  const [simNote, setSimNote] = React.useState('Không hành lá, lấy thêm nấm kim châm');
  const [simNamSelected, setSimNamSelected] = React.useState(false);

  const simResult = React.useMemo(
    () =>
      analyzeQrItemNote({
        product: SAMPLE_TEST_PRODUCT,
        itemNote: simNote,
        selectedByGroup: simNamSelected ? { 1: [101], 2: [201] } : { 1: [101] },
        modifierQuantityById: simNamSelected ? { 201: 1 } : {},
        config: value,
      }),
    [simNote, simNamSelected, value],
  );

  const handleAddChip = () => {
    const trimmed = chipDraft.trim().slice(0, 40);
    if (!trimmed) return;
    if (value.quickNoteChips.length >= 12) return;
    if (value.quickNoteChips.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      setChipDraft('');
      return;
    }
    onChange({
      ...value,
      quickNoteChips: [...value.quickNoteChips, trimmed],
    });
    setChipDraft('');
  };

  const handleRemoveChip = (chip: string) => {
    onChange({
      ...value,
      quickNoteChips: value.quickNoteChips.filter((c) => c !== chip),
    });
  };

  const handleResetChips = () => {
    onChange({
      ...value,
      quickNoteChips: [...DEFAULT_QR_QUICK_NOTE_CHIPS],
    });
  };

  const handleAddSynonym = () => {
    const canonical = canonicalDraft.trim();
    const aliases = aliasesDraft
      .split(',')
      .map((s) => s.trim())
      .filter((s, idx, arr) => s.length > 0 && arr.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === idx);
    if (!canonical || aliases.length === 0) return;

    const existingIdx = value.customSynonyms.findIndex(
      (entry) => entry.canonical.toLowerCase() === canonical.toLowerCase(),
    );

    if (existingIdx >= 0) {
      const updated = value.customSynonyms.map((entry, idx) => {
        if (idx !== existingIdx) return entry;
        const merged = [...entry.aliases];
        for (const a of aliases) {
          if (!merged.some((m) => m.toLowerCase() === a.toLowerCase())) {
            merged.push(a);
          }
        }
        return { canonical: entry.canonical, aliases: merged.slice(0, 15) };
      });
      onChange({ ...value, customSynonyms: updated });
    } else if (value.customSynonyms.length < 50) {
      onChange({
        ...value,
        customSynonyms: [
          ...value.customSynonyms,
          { canonical: canonical.slice(0, 80), aliases: aliases.slice(0, 15) },
        ],
      });
    }

    setCanonicalDraft('');
    setAliasesDraft('');
  };

  const handleRemoveSynonym = (canonical: string) => {
    onChange({
      ...value,
      customSynonyms: value.customSynonyms.filter((s) => s.canonical !== canonical),
    });
  };

  return (
    <div
      data-testid="qr-note-guard-settings-card"
      className="space-y-4 rounded-xl border bg-card p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-foreground">
            <ShieldCheck className="h-4 w-4 text-accent-text shrink-0" />
            <span>Kiểm tra &amp; Chống bỏ sót đồ gọi thêm trong Ghi chú QR</span>
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Tự động phát hiện khi khách viết tên món/topping tính tiền vào ô ghi chú thay vì bấm Tuỳ chọn (&lt;0.2ms, không gọi thêm DB). Ghi chú chế biến khi đã tích sẵn món (VD: &ldquo;để riêng nấm kim châm&rdquo;) vẫn qua mượt mà.
          </p>
        </div>
      </div>

      {/* Bật / tắt */}
      <label
        className={cn(
          'flex items-start gap-3 rounded-xl border p-3.5 transition-colors',
          value.enabled ? 'border-primary/40 bg-primary/5' : 'bg-muted/30',
          disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-muted/40',
        )}
      >
        <Checkbox
          checked={value.enabled}
          disabled={disabled}
          data-testid="qr-note-guard-enabled-toggle"
          aria-label="Bật chống bỏ sót đồ gọi thêm trong ghi chú QR"
          onCheckedChange={(checked) =>
            onChange({
              ...value,
              enabled: Boolean(checked),
            })
          }
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-foreground">
              Bật kiểm soát ghi chú món &amp; ghi chú đơn QR
            </span>
            <Badge
              variant="outline"
              className={cn(
                'text-[11px] font-semibold',
                value.enabled
                  ? 'border-emerald-500/60 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'text-muted-foreground',
              )}
            >
              {value.enabled ? 'Đang bật' : 'Đang tắt'}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Chặn gửi đơn khi khách chưa chọn Tuỳ chọn tính tiền ở Client và Backend (`422`), đồng thời gợi ý chuyển 1 chạm giữ nguyên ý chế biến. Thu ngân trên POS chỉ nhận cờ nhắc nhẹ, không bị chặn.
          </p>
        </div>
      </label>

      {/* Chip gợi ý ghi chú chế biến */}
      <div className="space-y-2 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="block text-sm font-semibold">Chip gợi ý ghi chú chế biến nhanh (tối đa 12)</span>
            <span className="text-xs text-muted-foreground">
              Hiển thị phía trên ô ghi chú của khách để định hướng khách chỉ nhập yêu cầu chế biến miễn phí.
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={handleResetChips}
            className="h-8 gap-1 text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Khôi phục mặc định
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5" data-testid="qr-note-guard-chips-list">
          {value.quickNoteChips.map((chip) => (
            <Badge
              key={chip}
              variant="secondary"
              className="gap-1.5 py-1 pl-2.5 pr-1.5 text-xs font-medium"
            >
              <span>{chip}</span>
              <button
                type="button"
                disabled={disabled}
                data-testid="qr-note-guard-chip-remove"
                aria-label={`Xoá gợi ý ${chip}`}
                onClick={() => handleRemoveChip(chip)}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-destructive"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>

        <div className="flex gap-2">
          <Input
            value={chipDraft}
            disabled={disabled || value.quickNoteChips.length >= 12}
            onChange={(e) => setChipDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddChip();
              }
            }}
            placeholder="VD: Ít bún, Nhiều rau..."
            maxLength={40}
            data-testid="qr-note-guard-chip-input"
            className="h-9 max-w-xs text-sm"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !chipDraft.trim() || value.quickNoteChips.length >= 12}
            data-testid="qr-note-guard-chip-add-btn"
            onClick={handleAddChip}
            className="h-9 gap-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Thêm gợi ý
          </Button>
        </div>
      </div>

      {/* Từ đồng nghĩa / viết tắt tuỳ chỉnh */}
      <div className="space-y-3 border-t pt-4">
        <div>
          <span className="block text-sm font-semibold">Từ đồng nghĩa / viết tắt vùng miền tuỳ chỉnh</span>
          <p className="text-xs text-muted-foreground">
            Hệ thống đã có sẵn từ điển tiếng Việt (nấm kc, xx, tàu hũ, size lớn, phomai...). Bạn có thể bổ sung thêm từ viết tắt riêng của quán bên dưới.
          </p>
        </div>

        {value.customSynonyms.length > 0 ? (
          <div className="space-y-1.5" data-testid="qr-note-guard-synonyms-list">
            {value.customSynonyms.map((entry) => (
              <div
                key={entry.canonical}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/25 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-foreground">{entry.canonical}</span>
                  <span className="mx-1.5 text-muted-foreground">&larr;</span>
                  <span className="text-muted-foreground">{entry.aliases.join(', ')}</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  data-testid="qr-note-guard-synonym-remove-btn"
                  onClick={() => handleRemoveSynonym(entry.canonical)}
                  className="h-7 px-2 text-destructive hover:text-destructive"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs italic text-muted-foreground">Chưa có từ đồng nghĩa tuỳ chỉnh nào.</p>
        )}

        <div className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
          <Input
            value={canonicalDraft}
            disabled={disabled}
            onChange={(e) => setCanonicalDraft(e.target.value)}
            placeholder="Tên tuỳ chọn chuẩn (VD: Bò Mỹ)"
            maxLength={80}
            data-testid="qr-note-guard-synonym-canonical"
            className="h-9 text-sm"
          />
          <Input
            value={aliasesDraft}
            disabled={disabled}
            onChange={(e) => setAliasesDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddSynonym();
              }
            }}
            placeholder="Từ viết tắt cách bởi dấu phẩy (VD: bo ba chi, ba roi bo)"
            data-testid="qr-note-guard-synonym-aliases"
            className="h-9 text-sm"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !canonicalDraft.trim() || !aliasesDraft.trim()}
            data-testid="qr-note-guard-synonym-add-btn"
            onClick={handleAddSynonym}
            className="h-9 gap-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Thêm quy tắc
          </Button>
        </div>
      </div>

      {/* Bộ test nhanh */}
      <div className="space-y-2 rounded-xl border border-dashed bg-muted/20 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5 text-accent-text" />
            Thử nghiệm nhanh bộ lọc (giả lập món Mì Cay Hải Sản)
          </span>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium">
            <Checkbox
              checked={simNamSelected}
              data-testid="qr-note-guard-simulator-preselected"
              onCheckedChange={(checked) => setSimNamSelected(Boolean(checked))}
            />
            Giả lập đã chọn sẵn Nấm kim châm
          </label>
        </div>

        <Input
          value={simNote}
          onChange={(e) => setSimNote(e.target.value)}
          placeholder="Nhập thử ghi chú khách viết..."
          data-testid="qr-note-guard-simulator-input"
          className="h-9 bg-background text-sm"
        />

        <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="qr-note-guard-simulator-result">
          {!value.enabled ? (
            <Badge variant="secondary">Bộ lọc đang Tắt — Cho phép mọi ghi chú</Badge>
          ) : simResult.hasBlockingIssue ? (
            <div className="flex flex-wrap items-center gap-1.5 text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="font-semibold">
                Chặn &amp; gợi ý 1 chạm:{' '}
                {simResult.blockingIssues
                  .map(
                    (i) =>
                      `${formatModifierLabel(i.modifierName, i.detectedQuantity)} (+${(
                        i.extraPrice * i.detectedQuantity
                      ).toLocaleString('vi-VN')}đ)`,
                  )
                  .join(', ')}
              </span>
            </div>
          ) : simResult.softSuggestions.length > 0 ? (
            <span className="font-medium text-sky-700 dark:text-sky-300">
              Nhắc nhẹ nâng số lượng:{' '}
              {simResult.softSuggestions
                .map((s) => `${s.modifierName} (hiện x${s.currentSelectedQty} -> x${s.detectedQuantity})`)
                .join(', ')}
            </span>
          ) : simResult.posReviewFlags.length > 0 ? (
            <span className="font-medium text-amber-700 dark:text-amber-300">
              Cho khách gửi, gắn cờ POS thu ngân: {simResult.posReviewFlags.map((f) => f.reason).join('; ')}
            </span>
          ) : (
            <div className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Hợp lệ — Cho phép gửi ngay không cảnh báo</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
