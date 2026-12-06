import {
  DEFAULT_QR_QUICK_NOTE_CHIPS,
  DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION,
  PACKAGED_DRINK_CHIP_STATION_KEY,
  analyzeQrItemNote,
  formatModifierLabel,
  resolveQrNoteProductContext,
  resolveQrQuickNoteChipsForProduct,
  type QrNoteGuardProductLike,
  type QrNoteGuardSettings,
} from '@fnb/shared';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  FlaskConical,
  Plus,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { DEFAULT_KITCHEN_STATIONS, type KitchenStationOption } from '@/lib/menu-sync';
import { cn } from '@/utils/cn';

const SAMPLE_TEST_PRODUCTS: readonly QrNoteGuardProductLike[] = [
  {
    id: 99991,
    name: 'Mì Cay Hải Sản (Mẫu đồ ăn)',
    categoryName: 'Mỳ Cay Kim Chi Hàn Quốc',
    station: 'BEP_NAU',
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
  },
  {
    id: 99992,
    name: 'Hồng Trà Sữa Trân Châu (Mẫu đồ uống)',
    categoryName: 'Trà Sữa',
    station: 'PHA_CHE',
    price: 30000,
    isAvailable: true,
    modifierGroups: [
      {
        id: 11,
        name: 'Size',
        isRequired: true,
        maxSelect: 1,
        modifiers: [
          { id: 1101, name: 'Size M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
          { id: 1102, name: 'Size L', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
        ],
      },
      {
        id: 12,
        name: 'Độ ngọt (Đường)',
        isRequired: true,
        maxSelect: 1,
        modifiers: [
          { id: 1201, name: 'Mặc định', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
          { id: 1202, name: 'Giảm ngọt', extraPrice: 0, isAvailable: true },
        ],
      },
      {
        id: 13,
        name: 'Topping pha chế',
        isRequired: false,
        maxSelect: 4,
        allowQuantity: true,
        modifiers: [
          { id: 1301, name: 'Trân châu trắng (5k)', extraPrice: 5000, isAvailable: true },
          { id: 1302, name: 'Kem cheese (10k)', extraPrice: 10000, isAvailable: true },
        ],
      },
    ],
  },
];

export interface QrNoteGuardSettingsCardProps {
  value: QrNoteGuardSettings;
  stations?: readonly KitchenStationOption[];
  menuProducts?: readonly QrNoteGuardProductLike[];
  disabled?: boolean;
  onChange: (next: QrNoteGuardSettings) => void;
}

function resolveStationTabs(stations?: readonly KitchenStationOption[]) {
  const activeCustomOrSystem = (stations && stations.length > 0 ? stations : DEFAULT_KITCHEN_STATIONS)
    .filter((s) => !s.isHidden);
  const byCode = new Map<string, { code: string; name: string }>();
  for (const s of activeCustomOrSystem) {
    byCode.set(s.code, { code: s.code, name: s.name });
  }
  for (const fallback of DEFAULT_KITCHEN_STATIONS) {
    if (!byCode.has(fallback.code)) {
      byCode.set(fallback.code, { code: fallback.code, name: fallback.name });
    }
  }
  return [
    ...byCode.values(),
    { code: 'DEFAULT', name: 'Mặc định chung' },
  ];
}

function getStationChips(value: QrNoteGuardSettings, stationCode: string): readonly string[] {
  if (stationCode === 'DEFAULT') {
    return value.quickNoteChips;
  }
  const byStation = value.quickNoteChipsByStation;
  if (byStation && stationCode in byStation) {
    return byStation[stationCode]!;
  }
  if (stationCode in DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION) {
    return DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION[stationCode]!;
  }
  return value.quickNoteChips;
}

function getFirstPaidModifierOf(
  product: QrNoteGuardProductLike,
): { groupId: number; modifierId: number; name: string; isSingleSelect: boolean } | null {
  for (const g of product.modifierGroups) {
    if (g.isRequired && g.maxSelect === 1) continue;
    for (const m of g.modifiers) {
      if (m.extraPrice > 0 && m.isAvailable !== false) {
        return { groupId: g.id, modifierId: m.id, name: m.name, isSingleSelect: false };
      }
    }
  }
  for (const g of product.modifierGroups) {
    for (const m of g.modifiers) {
      if (m.extraPrice > 0 && m.isAvailable !== false) {
        return { groupId: g.id, modifierId: m.id, name: m.name, isSingleSelect: g.maxSelect === 1 };
      }
    }
  }
  return null;
}

/**
 * Admin configuration card on `/settings` (QR tab) to manage anti-bypass
 * note guard status, Level-1 station quick note chips, smart auto-recognition notice,
 * collapsible custom synonyms, and a live simulator over real menu items.
 */
export function QrNoteGuardSettingsCard({
  value,
  stations,
  menuProducts,
  disabled = false,
  onChange,
}: QrNoteGuardSettingsCardProps) {
  const stationTabs = React.useMemo(() => resolveStationTabs(stations), [stations]);
  const [activeStationTab, setActiveStationTab] = React.useState<string>('BEP_NAU');
  const [chipDraft, setChipDraft] = React.useState('');
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const [canonicalDraft, setCanonicalDraft] = React.useState('');
  const [aliasesDraft, setAliasesDraft] = React.useState('');

  const simulatorProducts = React.useMemo<readonly QrNoteGuardProductLike[]>(() => {
    if (menuProducts && menuProducts.length > 0) {
      const available = menuProducts.filter((p) => p.isAvailable !== false);
      const withPaid = available.filter((p) =>
        p.modifierGroups.some((g) => g.modifiers.some((m) => m.extraPrice > 0)),
      );
      const withoutPaid = available.filter(
        (p) => !p.modifierGroups.some((g) => g.modifiers.some((m) => m.extraPrice > 0)),
      );
      const sorted = [...withPaid, ...withoutPaid];
      if (sorted.length > 0) return sorted;
    }
    return SAMPLE_TEST_PRODUCTS;
  }, [menuProducts]);

  const [selectedProductId, setSelectedProductId] = React.useState<number>(
    () => simulatorProducts[0]!.id,
  );
  const selectedProduct = React.useMemo(
    () =>
      simulatorProducts.find((p) => p.id === selectedProductId) ?? simulatorProducts[0]!,
    [simulatorProducts, selectedProductId],
  );

  const [simNote, setSimNote] = React.useState('Không hành lá, lấy thêm nấm kim châm');
  const [simPreselectedPaid, setSimPreselectedPaid] = React.useState(false);

  const selectedFirstPaid = React.useMemo(
    () => getFirstPaidModifierOf(selectedProduct),
    [selectedProduct],
  );

  const selectedContext = React.useMemo(
    () => resolveQrNoteProductContext(selectedProduct),
    [selectedProduct],
  );

  const selectedProductChips = React.useMemo(
    () => resolveQrQuickNoteChipsForProduct(selectedProduct, value),
    [selectedProduct, value],
  );

  const handleSelectSimulatorProduct = (nextId: number) => {
    setSelectedProductId(nextId);
    setSimPreselectedPaid(false);
    const nextProd = simulatorProducts.find((p) => p.id === nextId);
    if (!nextProd) return;
    const paid = getFirstPaidModifierOf(nextProd);
    const ctx = resolveQrNoteProductContext(nextProd);
    if (ctx.chipStationKey === PACKAGED_DRINK_CHIP_STATION_KEY) {
      setSimNote('Thêm đá, để đá riêng');
    } else if (ctx.kind === 'DRINK') {
      setSimNote(paid ? `Ít đá, thêm ${paid.name.replace(/\([^)]*\)/g, '').trim()}` : 'Ít đá, ít ngọt');
    } else if (paid) {
      setSimNote(`Không hành lá, lấy thêm ${paid.name.replace(/\([^)]*\)/g, '').trim()}`);
    } else {
      setSimNote('Không hành lá, ít cay');
    }
  };

  const simSelectedByGroup = React.useMemo(() => {
    const map: Record<number, number[]> = {};
    for (const g of selectedProduct.modifierGroups) {
      const def = g.modifiers.find((m) => m.isDefaultChecked);
      if (def) map[g.id] = [def.id];
    }
    if (simPreselectedPaid && selectedFirstPaid) {
      if (selectedFirstPaid.isSingleSelect) {
        map[selectedFirstPaid.groupId] = [selectedFirstPaid.modifierId];
      } else {
        const existing = map[selectedFirstPaid.groupId] ?? [];
        if (!existing.includes(selectedFirstPaid.modifierId)) {
          map[selectedFirstPaid.groupId] = [...existing, selectedFirstPaid.modifierId];
        }
      }
    }
    return map;
  }, [selectedProduct, simPreselectedPaid, selectedFirstPaid]);

  const simResult = React.useMemo(
    () =>
      analyzeQrItemNote({
        product: selectedProduct,
        itemNote: simNote,
        selectedByGroup: simSelectedByGroup,
        modifierQuantityById:
          simPreselectedPaid && selectedFirstPaid ? { [selectedFirstPaid.modifierId]: 1 } : {},
        config: value,
      }),
    [selectedProduct, simNote, simSelectedByGroup, simPreselectedPaid, selectedFirstPaid, value],
  );

  const currentStationChips = React.useMemo(
    () => getStationChips(value, activeStationTab),
    [value, activeStationTab],
  );

  const activeStationContext = React.useMemo(() => {
    if (activeStationTab === 'DEFAULT') {
      return resolveQrNoteProductContext({ station: undefined, categoryName: undefined });
    }
    return resolveQrNoteProductContext({ station: activeStationTab, categoryName: undefined });
  }, [activeStationTab]);

  const updateStationChips = (stationCode: string, nextList: string[]) => {
    if (stationCode === 'DEFAULT') {
      onChange({
        ...value,
        quickNoteChips: nextList,
      });
      return;
    }
    onChange({
      ...value,
      quickNoteChipsByStation: {
        ...(value.quickNoteChipsByStation ?? {}),
        [stationCode]: nextList,
      },
    });
  };

  const handleAddChip = () => {
    const trimmed = chipDraft.trim().slice(0, 40);
    if (!trimmed) return;
    if (currentStationChips.length >= 12) return;
    if (currentStationChips.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      setChipDraft('');
      return;
    }
    updateStationChips(activeStationTab, [...currentStationChips, trimmed]);
    setChipDraft('');
  };

  const handleRemoveChip = (chip: string) => {
    updateStationChips(
      activeStationTab,
      currentStationChips.filter((c) => c !== chip),
    );
  };

  const handleResetChips = () => {
    if (activeStationTab === 'DEFAULT') {
      updateStationChips('DEFAULT', [...DEFAULT_QR_QUICK_NOTE_CHIPS]);
      return;
    }
    const defaults =
      DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION[activeStationTab] ?? DEFAULT_QR_QUICK_NOTE_CHIPS;
    updateStationChips(activeStationTab, [...defaults]);
  };

  const handleAddSynonym = () => {
    const canonical = canonicalDraft.trim();
    const aliases = aliasesDraft
      .split(',')
      .map((s) => s.trim())
      .filter(
        (s, idx, arr) =>
          s.length > 0 && arr.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === idx,
      );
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
            Chạy hoàn toàn bằng bộ máy từ vựng cục bộ trên thực đơn hiện tại (&lt;0.1ms, không dùng AI, không gọi thêm DB). Mọi món hoặc tuỳ chọn tính phí mới tạo đều tự động được bảo vệ tức thì.
          </p>
        </div>
        <Badge
          variant="outline"
          data-testid="qr-note-guard-auto-detect-badge"
          className="gap-1 border-emerald-500/40 bg-emerald-50/70 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          <Cpu className="h-3 w-3 shrink-0" />
          Tự nhận diện tuỳ chọn mới
        </Badge>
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
            Chặn gửi đơn khi khách chưa chọn Tuỳ chọn tính tiền ở Client và Backend (`422`), đồng thời gợi ý chuyển 1 chạm giữ nguyên ý chế biến/pha chế. Thu ngân trên POS chỉ nhận cờ nhắc nhẹ, không bị chặn.
          </p>
        </div>
      </label>

      {/* Chip gợi ý nhanh phân theo Trạm tầng 1 */}
      <div className="space-y-3 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="block text-sm font-semibold">
              Chip gợi ý ghi chú nhanh theo Trạm / Khu vực (tối đa 12 mỗi trạm)
            </span>
            <span className="text-xs text-muted-foreground">
              Tự động hiển thị đúng ngữ cảnh Món ăn (&ldquo;Ghi chú chế biến&rdquo;) hoặc Đồ uống (&ldquo;Ghi chú pha chế&rdquo;).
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
            Khôi phục trạm này
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Chọn trạm bếp để cấu hình chip">
          {stationTabs.map((tab) => {
            const selected = activeStationTab === tab.code;
            const count = getStationChips(value, tab.code).length;
            return (
              <button
                key={tab.code}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`qr-note-guard-station-tab-${tab.code}`}
                onClick={() => setActiveStationTab(tab.code)}
                className={cn(
                  'rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors',
                  selected
                    ? 'border-primary bg-primary/10 text-accent-text'
                    : 'border-border bg-background text-muted-foreground hover:bg-muted/60',
                )}
              >
                {tab.name} ({count})
              </button>
            );
          })}
        </div>

        <p
          data-testid="qr-note-guard-station-preview"
          className="text-[11px] text-muted-foreground"
        >
          Tiêu đề trên app khách: <strong>{activeStationContext.label}</strong> · Placeholder:{' '}
          <span className="italic">{activeStationContext.placeholder}</span>
        </p>

        <div className="flex flex-wrap gap-1.5" data-testid="qr-note-guard-chips-list">
          {currentStationChips.map((chip) => (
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

        <div className="flex flex-wrap sm:flex-nowrap gap-2">
          <Input
            value={chipDraft}
            disabled={disabled || currentStationChips.length >= 12}
            onChange={(e) => setChipDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddChip();
              }
            }}
            placeholder={
              activeStationTab === 'PHA_CHE'
                ? 'VD: Ít trân châu, Ít trà...'
                : 'VD: Ít bún, Nhiều rau...'
            }
            maxLength={40}
            data-testid="qr-note-guard-chip-input"
            className="h-9 min-w-0 flex-1 sm:max-w-xs text-sm"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !chipDraft.trim() || currentStationChips.length >= 12}
            data-testid="qr-note-guard-chip-add-btn"
            onClick={handleAddChip}
            className="h-9 shrink-0 gap-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Thêm gợi ý
          </Button>
        </div>
      </div>

      {/* Bộ test nhanh dùng món thật hoặc 2 mẫu Đồ ăn & Đồ uống */}
      <div className="space-y-2.5 rounded-xl border border-dashed bg-muted/20 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            <FlaskConical className="h-3.5 w-3.5 text-accent-text" />
            Thử nghiệm nhanh bộ lọc ({menuProducts && menuProducts.length > 0 ? 'Thực đơn của quán' : 'Dữ liệu mẫu'})
          </span>
          {selectedFirstPaid ? (
            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium">
              <Checkbox
                checked={simPreselectedPaid}
                data-testid="qr-note-guard-simulator-preselected"
                onCheckedChange={(checked) => setSimPreselectedPaid(Boolean(checked))}
              />
              Giả lập đã chọn sẵn {selectedFirstPaid.name.replace(/\([^)]*\)/g, '').trim()}
            </label>
          ) : null}
        </div>

        <div className="grid gap-2 sm:grid-cols-[minmax(200px,0.9fr)_1.4fr]">
          <select
            aria-label="Chọn món thử nghiệm"
            data-testid="qr-note-guard-simulator-product"
            value={selectedProduct.id}
            onChange={(e) => handleSelectSimulatorProduct(Number(e.target.value))}
            className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {simulatorProducts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.station === 'PHA_CHE' ? ' · Pha chế' : p.station === 'COMBO' ? ' · Combo' : ''}
              </option>
            ))}
          </select>

          <Input
            value={simNote}
            onChange={(e) => setSimNote(e.target.value)}
            placeholder={selectedContext.placeholder}
            data-testid="qr-note-guard-simulator-input"
            className="h-9 bg-background text-sm"
          />
        </div>

        <div
          data-testid="qr-note-guard-simulator-context"
          className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground"
        >
          <span>
            Nhãn khách thấy: <strong className="text-foreground">{selectedContext.label}</strong>
          </span>
          <span>·</span>
          <span>Chip trạm: {selectedProductChips.slice(0, 4).join(', ')}</span>
        </div>

        <div
          className="flex flex-wrap items-center gap-2 text-xs"
          data-testid="qr-note-guard-simulator-result"
        >
          {!value.enabled ? (
            <Badge variant="secondary">Bộ lọc đang Tắt — Cho phép mọi ghi chú</Badge>
          ) : simResult.hasBlockingIssue ? (
            <div className="flex flex-wrap items-center gap-1.5 text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="font-semibold">
                {simResult.blockingIssues.some((i) => i.kind === 'BLOCK_AMBIGUOUS')
                  ? 'Cần khách chọn 1 loại cụ thể: '
                  : simResult.hasConflictingSingleSelect ||
                      simResult.blockingIssues.some((i) => i.kind !== 'BLOCK_CONVERT')
                    ? 'Chặn & yêu cầu xử lý: '
                    : 'Tự động tích chọn (giữ nguyên ghi chú): '}
                {simResult.blockingIssues
                  .map((i) =>
                    i.kind === 'BLOCK_AMBIGUOUS'
                      ? `${i.modifierName} (${(i.ambiguousCandidates ?? []).map((c) => c.modifierName).join(' / ')})`
                      : `${formatModifierLabel(i.modifierName, i.detectedQuantity)} (+${(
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
              Cho khách gửi, gắn cờ POS thu ngân:{' '}
              {simResult.posReviewFlags.map((f) => f.reason).join('; ')}
            </span>
          ) : (
            <div className="flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Hợp lệ — Cho phép gửi ngay không cảnh báo</span>
            </div>
          )}
        </div>
      </div>

      {/* Khối Nâng cao thu gọn mặc định: Từ đồng nghĩa tuỳ chỉnh */}
      <div className="border-t pt-3">
        <button
          type="button"
          data-testid="qr-note-guard-advanced-toggle"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((prev) => !prev)}
          className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          <span className="flex items-center gap-1.5">
            {advancedOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>Tuỳ chọn nâng cao: Từ đồng nghĩa / viết tắt vùng miền</span>
            {value.customSynonyms.length > 0 ? (
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                {value.customSynonyms.length}
              </Badge>
            ) : null}
          </span>
          <span className="text-[11px] font-normal">
            {advancedOpen ? 'Thu gọn' : 'Chỉ dùng khi quán có từ lóng riêng'}
          </span>
        </button>

        {advancedOpen ? (
          <div data-testid="qr-note-guard-advanced-panel" className="mt-3 space-y-3 pl-1">
            <p className="text-xs text-muted-foreground">
              Hệ thống đã tự nhận diện mọi món/tuỳ chọn tính phí mới tạo cùng chữ viết tắt 3+ ký tự (tct, pmq, nkc...) và size/ly/cỡ. Chỉ thêm quy tắc tại đây nếu khách viết tiếng lóng riêng (VD: &ldquo;nấm tuyết&rdquo; &rarr; &ldquo;Nấm kim châm&rdquo;).
            </p>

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
                      aria-label={`Xoá từ đồng nghĩa ${entry.canonical}`}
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
        ) : null}
      </div>
    </div>
  );
}
