import { formatTakeawayLabel, type PosDraftResponse, type PosOrderSummary, type PosTableGridResponse } from '@fnb/shared';
import {
  AlertTriangle,
  BellRing,
  CheckCheck,
  Clock3,
  PackageCheck,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Utensils,
  Volume2,
  VolumeX,
} from 'lucide-react';
import * as React from 'react';

import { formatElapsedSince } from '@/components/touch-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { evaluateOrderPendingAlert } from '@/lib/qr-pending-reminder';
import { getActiveQrReminderConfig } from '@/lib/qr-voice-announcer';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';
import { useQrVoiceToggle } from '../hooks/use-qr-voice-toggle';
import { CounterSettlingStrip } from './counter-settling-strip';
import { QrSecurityConfigDialog } from './qr-security-config-dialog';
import { TableManageDialog } from './table-manage-dialog';
import { PosDraftsPanel } from './pos-drafts-panel';

export interface TableGridPanelProps {
  tables: PosTableGridResponse['tables'];
  takeaways: PosOrderSummary[];
  counterSettlingOrders?: PosOrderSummary[];
  takeawayQrToken?: string;
  selectedOrderId: number | null;
  nowMs?: number;
  draftTarget:
    | { orderType: 'DINE_IN'; tableId: number | null; tableName?: string }
    | { orderType: 'TAKEAWAY' }
    | { orderType: null }
    | null;
  drafts: PosDraftResponse[];
  activeDraftId: string | null;
  isDraftPending?: boolean;
  addonBadgesByOrderId: Record<number, number>;
  onSelectTable: (table: PosTableGridResponse['tables'][number]) => void;
  onSelectTakeawayOrder: (order: PosOrderSummary) => void;
  onSelectCounterSettlingOrder?: (order: PosOrderSummary) => void;
  onStartNewTakeaway: () => void;
  onStartUntargetedDraft: () => void;
  onResumeDraft: (draft: PosDraftResponse) => void;
  onDeleteDraft: (draft: PosDraftResponse) => void;
  canHandoverTakeaways?: boolean;
  isHandoverAllPending?: boolean;
  onHandoverAllTakeaways?: () => void;
  canReleaseTableHold?: boolean;
  isReleasingTableHold?: boolean;
  onReleaseTableHold?: (orderId: number) => void;
}

const PICKUP_OVERDUE_MINUTES = 20;
const TABLE_HOLD_WARNING_MINUTES = 45;

function resolveElapsedMinutes(isoDate: string | null | undefined, nowMs: number): number {
  if (!isoDate) return 0;
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor((nowMs - parsed) / 60_000));
}

function resolvePickupWaitMinutes(order: PosOrderSummary, nowMs: number): number {
  const refIso = order.paidAt ?? order.createdAt;
  const parsed = Date.parse(refIso);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor((nowMs - parsed) / 60_000));
}

export function TableGridPanel({
  tables,
  takeaways,
  counterSettlingOrders = [],
  takeawayQrToken,
  selectedOrderId,
  nowMs: nowMsProp,
  draftTarget,
  drafts,
  activeDraftId,
  isDraftPending,
  addonBadgesByOrderId,
  onSelectTable,
  onSelectTakeawayOrder,
  onSelectCounterSettlingOrder,
  onStartNewTakeaway,
  onStartUntargetedDraft,
  onResumeDraft,
  onDeleteDraft,
  canHandoverTakeaways = false,
  isHandoverAllPending = false,
  onHandoverAllTakeaways,
  canReleaseTableHold = false,
  isReleasingTableHold = false,
  onReleaseTableHold,
}: TableGridPanelProps) {
  const user = useAuthStore((s) => s.user);
  const canCreateOrder = Boolean(user?.isSuperAdmin || user?.permissions.pos.create);
  const canDeleteDraft = Boolean(user?.isSuperAdmin || user?.permissions.pos.deleteDrafts);
  const canManageTables = Boolean(user?.isSuperAdmin || user?.permissions.pos.update);
  const canManageQrSecurity = Boolean(user?.isSuperAdmin || user?.permissions.pos.qrSecurity);
  const [tableManageOpen, setTableManageOpen] = React.useState(false);
  const [qrSecurityOpen, setQrSecurityOpen] = React.useState(false);
  const [handoverAllOpen, setHandoverAllOpen] = React.useState(false);
  const { voiceEnabled, toggleVoice: handleToggleVoice } = useQrVoiceToggle();
  const [internalNowMs, setInternalNowMs] = React.useState<number>(() => Date.now());

  const hasAnyActiveOrder = React.useMemo(
    () =>
      counterSettlingOrders.length > 0 ||
      tables.some(
        (table) =>
          table.status !== 'AVAILABLE' ||
          Boolean(table.queuedOrder) ||
          Boolean(table.heldPaidOrder),
      ) ||
      takeaways.length > 0,
    [counterSettlingOrders.length, tables, takeaways],
  );

  React.useEffect(() => {
    if (nowMsProp !== undefined) return;
    setInternalNowMs(Date.now());
    if (!hasAnyActiveOrder) return;
    const timer = window.setInterval(() => {
      setInternalNowMs(Date.now());
    }, 10_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setInternalNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [nowMsProp, hasAnyActiveOrder, tables, takeaways, counterSettlingOrders]);

  const effectiveNowMs = nowMsProp ?? internalNowMs;

  const reminderConfig = getActiveQrReminderConfig();

  const tableAlertStates = React.useMemo(() => {
    return tables.map((table) => ({
      table,
      alert: evaluateOrderPendingAlert(table.activeOrder, table.status, effectiveNowMs, reminderConfig),
    }));
  }, [tables, effectiveNowMs, reminderConfig]);

  const takeawayAlertStates = React.useMemo(() => {
    return takeaways.map((order) => ({
      order,
      label:
        order.tableLabel ??
        formatTakeawayLabel(order.takeawayNumber, order.takeawayLabelFormat),
      alert: evaluateOrderPendingAlert(
        order,
        order.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
        effectiveNowMs,
        reminderConfig,
      ),
    }));
  }, [takeaways, effectiveNowMs, reminderConfig]);

  const overdueTableEntries = React.useMemo(
    () => tableAlertStates.filter((entry) => entry.alert.isOverdue),
    [tableAlertStates],
  );

  const overdueTakeawayEntries = React.useMemo(
    () => takeawayAlertStates.filter((entry) => entry.alert.isOverdue),
    [takeawayAlertStates],
  );

  const waitingPickupTakeaways = React.useMemo(
    () =>
      takeaways.filter(
        (order) =>
          order.status === 'PAID' && order.takeawayPickupStatus === 'WAITING_PICKUP',
      ),
    [takeaways],
  );

  const totalOverdueCount = overdueTableEntries.length + overdueTakeawayEntries.length;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 sm:gap-4 overflow-y-auto overscroll-contain touch-pan-y p-3 sm:p-4 pb-28 sm:pb-6">
      <div>
        <CounterSettlingStrip
          orders={counterSettlingOrders}
          selectedOrderId={selectedOrderId}
          nowMs={effectiveNowMs}
          variant="desktop"
          onSelectOrder={(order) => (onSelectCounterSettlingOrder ?? onSelectTakeawayOrder)(order)}
        />

        <div className="mb-2 sm:mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-bold uppercase tracking-wider text-muted-foreground">
              <Utensils className="h-4 w-4" />
              Sơ đồ Bàn Vật lý ({tables.length})
            </h2>
            {canManageTables ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="open-table-manager-btn"
                onClick={() => setTableManageOpen(true)}
                className="h-8 sm:h-9 px-3 text-xs font-semibold gap-1.5"
              >
                <Settings2 className="h-3.5 w-3.5 text-accent-text" />
                <span>Quản lý Bàn</span>
              </Button>
            ) : null}
            {canManageQrSecurity ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="open-qr-security-btn"
                onClick={() => setQrSecurityOpen(true)}
                className="h-8 sm:h-9 px-3 text-xs font-semibold gap-1.5"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Bảo mật QR</span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="toggle-qr-voice-btn"
              onClick={handleToggleVoice}
              title={
                voiceEnabled
                  ? 'Đang bật loa đọc thông báo đơn QR trên máy này (Nhấn để tắt)'
                  : 'Đang tắt loa đọc thông báo đơn QR trên máy này (Nhấn để bật)'
              }
              className={cn(
                'h-8 sm:h-9 px-3 text-xs font-semibold gap-1.5',
                !voiceEnabled && 'text-muted-foreground opacity-75',
              )}
            >
              {voiceEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-accent-text" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-muted-foreground" />
              )}
              <span>{voiceEnabled ? 'Loa báo đơn: Bật' : 'Loa báo đơn: Tắt'}</span>
            </Button>
          </div>
          <div className="flex items-center gap-2.5 sm:gap-3 text-xs font-medium">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Trống
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-amber-500" /> Mới gọi món
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-600" /> Đang phục vụ
            </span>
            {totalOverdueCount > 0 ? (
              <span className="flex items-center gap-1.5 font-bold text-red-600 dark:text-red-400">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" /> Chờ xác nhận quá hạn
              </span>
            ) : null}
          </div>
        </div>

        {totalOverdueCount > 0 ? (
          <div
            data-testid="pos-overdue-qr-banner"
            role="alert"
            className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-red-600 bg-red-600/15 px-3 py-2 text-xs font-bold text-red-900 dark:border-red-500 dark:bg-red-950/60 dark:text-red-100"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400 animate-pulse" />
              <span>
                Cảnh báo đỏ: Có {totalOverdueCount} {overdueTakeawayEntries.length > 0 ? 'bàn / đơn' : 'bàn'} chờ xác nhận quá {reminderConfig.reminderDelayMinutes} phút
                {reminderConfig.autoCancelEnabled
                  ? ` (tự động huỷ khi quá ${reminderConfig.autoCancelMinutes} phút)`
                  : ''}
                :
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {overdueTableEntries.map(({ table, alert }) => (
                <button
                  key={table.id}
                  type="button"
                  onClick={() => onSelectTable(table)}
                  className="inline-flex min-h-10 2xl:min-h-0 items-center gap-1 rounded-md bg-red-600 px-3 2xl:px-2 py-1.5 2xl:py-0.5 text-[11px] font-bold text-white shadow-2xs transition-colors hover:bg-red-700"
                >
                  <span>{table.name}</span>
                  <span className="opacity-90">({alert.elapsedMinutes}p)</span>
                </button>
              ))}
              {overdueTakeawayEntries.map(({ order, label, alert }) => (
                <button
                  key={`tw-${order.orderId}`}
                  type="button"
                  onClick={() => onSelectTakeawayOrder(order)}
                  className="inline-flex min-h-10 2xl:min-h-0 items-center gap-1 rounded-md bg-red-600 px-3 2xl:px-2 py-1.5 2xl:py-0.5 text-[11px] font-bold text-white shadow-2xs transition-colors hover:bg-red-700"
                >
                  <span>{label}</span>
                  <span className="opacity-90">({alert.elapsedMinutes}p)</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-[repeat(auto-fill,minmax(98px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-2">
          {tableAlertStates.map(({ table, alert }) => {
            const heldPaidOrder = table.heldPaidOrder ?? null;
            const isHeldOnlyTable = Boolean(
              heldPaidOrder && !table.activeOrder && table.status === 'OCCUPIED',
            );
            const heldMinutes = isHeldOnlyTable
              ? resolveElapsedMinutes(heldPaidOrder?.paidAt, effectiveNowMs)
              : 0;
            const isHoldWarning = isHeldOnlyTable && heldMinutes >= TABLE_HOLD_WARNING_MINUTES;
            const isSelectedOrder =
              (table.activeOrderId !== null && table.activeOrderId === selectedOrderId) ||
              (table.queuedOrder !== null &&
                table.queuedOrder !== undefined &&
                table.queuedOrder.orderId === selectedOrderId) ||
              (heldPaidOrder !== null && heldPaidOrder.orderId === selectedOrderId);
            const hasQueuedGuest = Boolean(table.queuedOrder);
            const isDraftSelected =
              draftTarget?.orderType === 'DINE_IN' && draftTarget.tableId === table.id;
            const addonBatch =
              (table.activeOrderId !== null
                ? addonBadgesByOrderId[table.activeOrderId]
                : undefined) ??
              table.activeOrder?.unprintedAddonBatchNo ??
              undefined;
            // Khi gọi lượt 2 trở đi thì mới nhấp nháy chuông & hiển thị nhãn "Gọi thêm"
            const hasAddon = Boolean(
              table.status === 'OCCUPIED' &&
                addonBatch !== undefined &&
                addonBatch >= 2,
            );
            const isOverdue = !isHeldOnlyTable && alert.isOverdue;
            const elapsedSource = isHeldOnlyTable
              ? heldPaidOrder?.paidAt
              : table.status !== 'AVAILABLE'
                ? table.activeOrder?.createdAt
                : undefined;
            const elapsed = elapsedSource ? formatElapsedSince(elapsedSource, effectiveNowMs) : '';

            const cardClassName = cn(
              'relative flex min-h-[54px] sm:min-h-[58px] flex-col justify-between overflow-hidden rounded-xl border-2 p-2 text-left transition-all active:scale-[0.98]',
              table.status === 'AVAILABLE' &&
                'border-emerald-600/70 bg-emerald-50/90 text-emerald-950 hover:bg-emerald-100/90 dark:border-emerald-500/70 dark:bg-emerald-950/45 dark:text-emerald-100 dark:hover:bg-emerald-900/50',
              isHeldOnlyTable &&
                !isHoldWarning &&
                'border-teal-600 bg-teal-50/95 text-teal-950 hover:bg-teal-100/95 dark:border-teal-500 dark:bg-teal-950/50 dark:text-teal-100',
              isHeldOnlyTable &&
                isHoldWarning &&
                'border-amber-600 bg-amber-100 text-amber-950 ring-2 ring-amber-500/60 hover:bg-amber-200/90 dark:border-amber-500 dark:bg-amber-950/65 dark:text-amber-100',
              table.status === 'PENDING' &&
                !isOverdue &&
                'animate-pulse border-amber-500 bg-amber-100/90 text-amber-950 hover:bg-amber-200/90 dark:border-amber-400 dark:bg-amber-950/65 dark:text-amber-100',
              table.status === 'PENDING' &&
                isOverdue &&
                'animate-pulse border-red-600 bg-red-600 text-white hover:bg-red-700 ring-4 ring-red-400/75 shadow-sm dark:border-red-400 dark:bg-red-700',
              table.status === 'OCCUPIED' &&
                !isHeldOnlyTable &&
                !isOverdue &&
                'border-rose-600 bg-rose-600 text-white hover:bg-rose-700 shadow-xs',
              table.status === 'OCCUPIED' && !isHeldOnlyTable && hasAddon && !isOverdue && 'animate-pulse',
              table.status === 'OCCUPIED' &&
                !isHeldOnlyTable &&
                isOverdue &&
                'animate-pulse border-red-200 bg-red-700 text-white hover:bg-red-800 ring-4 ring-red-500/80 shadow-md',
              (isSelectedOrder || isDraftSelected) && 'ring-4 ring-primary/50',
            );

            const cardBody = (
              <>
                <div className="flex w-full items-start justify-between gap-1 min-w-0">
                  <span className="min-w-0 text-xs sm:text-sm font-bold leading-tight [overflow-wrap:anywhere]">
                    {table.name}
                  </span>
                  {table.status === 'PENDING' ? (
                    <BellRing
                      className={cn(
                        'h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0',
                        isOverdue ? 'animate-bounce text-white' : 'text-amber-600 dark:text-amber-300',
                      )}
                    />
                  ) : isHoldWarning ? (
                    <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                  ) : isHeldOnlyTable ? (
                    <Clock3 className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-teal-700 dark:text-teal-300" />
                  ) : table.status === 'OCCUPIED' && (hasAddon || isOverdue) ? (
                    <BellRing
                      data-testid={`table-addon-bell-${table.id}`}
                      className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 animate-bounce text-white"
                    />
                  ) : null}
                </div>

                {isHeldOnlyTable && heldPaidOrder ? (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <Badge
                      data-testid={`table-held-badge-${table.id}`}
                      className={cn(
                        'text-[9px] sm:text-[10px] text-white px-1.5 py-0.5 justify-center shrink-0 whitespace-nowrap',
                        isHoldWarning ? 'bg-amber-700' : 'bg-teal-700',
                      )}
                    >
                      {isHoldWarning ? `Giữ bàn ${heldMinutes}p` : 'Đã TT · Khách còn ngồi'}
                    </Badge>
                  </div>
                ) : null}

                {table.activeOrder && heldPaidOrder ? (
                  <Badge
                    data-testid={`table-linked-held-badge-${table.id}`}
                    className="mt-1 border border-teal-200/70 bg-teal-700 text-[9px] sm:text-[10px] font-bold text-white px-1.5 py-0.5 justify-center shrink-0 whitespace-nowrap"
                  >
                    Đã TT trước {heldPaidOrder.totalAmount.toLocaleString('vi-VN')} đ
                  </Badge>
                ) : null}

                {hasQueuedGuest ? (
                  <Badge
                    data-testid={`table-queued-badge-${table.id}`}
                    className="mt-1 animate-pulse border border-amber-300 bg-amber-600 text-[9px] sm:text-[10px] font-extrabold text-white px-1.5 py-0.5 justify-center shrink-0 whitespace-nowrap"
                  >
                    Khách mới (+1)
                  </Badge>
                ) : null}

                {isOverdue ? (
                  <Badge
                    data-testid={`table-overdue-badge-${table.id}`}
                    className="mt-1 border border-white/60 bg-red-950/90 text-[9px] sm:text-[10px] font-extrabold text-white px-1.5 py-0.5 justify-center shrink-0 whitespace-nowrap"
                  >
                    {alert.kind === 'ADDON'
                      ? `Gọi thêm • Trễ ${Math.max(reminderConfig.reminderDelayMinutes, alert.elapsedMinutes)}p`
                      : `Quá ${Math.max(reminderConfig.reminderDelayMinutes, alert.elapsedMinutes)}p`}
                  </Badge>
                ) : hasAddon ? (
                  <Badge className="mt-1 bg-amber-700 text-[9px] sm:text-[10px] text-white px-1.5 py-0.5 justify-center shrink-0 whitespace-nowrap">
                    Gọi thêm
                  </Badge>
                ) : null}

                <div className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs min-w-0">
                  {table.status === 'AVAILABLE' ? (
                    <span className="font-medium opacity-80 whitespace-nowrap">Bàn trống</span>
                  ) : (
                    <div className="flex w-full flex-wrap items-center justify-between gap-x-1.5 gap-y-0.5">
                      <span className="font-bold tabular-nums whitespace-nowrap">
                        {(isHeldOnlyTable
                          ? heldPaidOrder?.totalAmount ?? 0
                          : table.activeOrder?.totalAmount ?? 0
                        ).toLocaleString('vi-VN')}{' '}
                        đ
                      </span>
                      {elapsed ? (
                        <span
                          data-testid={`table-elapsed-${table.id}`}
                          className="inline-flex items-center gap-0.5 text-[10px] sm:text-[11px] font-semibold tabular-nums opacity-90 whitespace-nowrap"
                        >
                          <Clock3 className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>{elapsed}</span>
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>

                {isHeldOnlyTable && heldPaidOrder && canReleaseTableHold && onReleaseTableHold ? (
                  <button
                    type="button"
                    data-testid={`btn-release-table-hold-card-${table.id}`}
                    disabled={isReleasingTableHold}
                    onClick={(e) => {
                      e.stopPropagation();
                      onReleaseTableHold(heldPaidOrder.orderId);
                    }}
                    className="mt-1.5 w-full rounded-md border border-teal-700/40 bg-background/90 px-2 py-1 text-[10px] sm:text-[11px] font-bold text-teal-900 hover:bg-teal-600 hover:text-white dark:text-teal-100 transition-colors"
                  >
                    Khách đã rời bàn
                  </button>
                ) : null}
              </>
            );

            if (isHeldOnlyTable) {
              return (
                <div
                  key={table.id}
                  role="button"
                  tabIndex={0}
                  data-testid={`table-card-${table.id}`}
                  data-hold-state="HOLDING"
                  data-hold-warning={isHoldWarning ? 'true' : undefined}
                  onClick={() => onSelectTable(table)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectTable(table);
                    }
                  }}
                  className={cn(cardClassName, 'cursor-pointer')}
                >
                  {cardBody}
                </div>
              );
            }

            return (
              <button
                key={table.id}
                type="button"
                data-testid={`table-card-${table.id}`}
                data-overdue={isOverdue ? 'true' : undefined}
                onClick={() => onSelectTable(table)}
                className={cardClassName}
              >
                {cardBody}
              </button>
            );
          })}
        </div>
      </div>

      <div className="border-t pt-4">
        <div className="mb-2.5 sm:mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-bold uppercase tracking-wider text-muted-foreground">
            <ShoppingBag className="h-4 w-4 shrink-0" />
            <span>Đơn Mang về Đang Phục vụ ({takeaways.length})</span>
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {waitingPickupTakeaways.length >= 2 && canHandoverTakeaways && onHandoverAllTakeaways ? (
              <Button
                type="button"
                variant="outline"
                data-testid="btn-handover-all-takeaways"
                disabled={isHandoverAllPending}
                onClick={() => setHandoverAllOpen(true)}
                className="h-8 sm:h-9 px-3 text-xs sm:text-sm font-bold gap-1.5 shrink-0 border-emerald-600/60 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-950/70"
              >
                <CheckCheck className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                <span>Đã giao tất cả ({waitingPickupTakeaways.length})</span>
              </Button>
            ) : null}
            {canCreateOrder ? (
              <>
                <Button
                  type="button"
                  data-testid="create-untargeted-draft-btn"
                  onClick={onStartUntargetedDraft}
                  variant="outline"
                  className="h-8 sm:h-9 px-3 text-xs sm:text-sm font-bold gap-1.5 shrink-0"
                >
                  Giỏ chưa gán bàn
                </Button>
                <Button
                  type="button"
                  data-testid="create-takeaway-btn"
                  onClick={onStartNewTakeaway}
                  className="h-8 sm:h-9 px-3 text-xs sm:text-sm bg-primary font-bold text-primary-foreground hover:bg-primary/90 active:scale-[0.98] gap-1.5 shadow-xs shrink-0"
                >
                  <ShoppingBag className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                  <span>TẠO ĐƠN MANG VỀ</span>
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {takeaways.length === 0 && draftTarget?.orderType !== 'TAKEAWAY' ? (
          <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
            {canCreateOrder
              ? 'Chưa có đơn mang về nào đang mở. Bấm [TẠO ĐƠN MANG VỀ] để tạo đơn mang về độc lập.'
              : 'Chưa có đơn mang về nào đang mở.'}
          </p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(136px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-2 sm:gap-2.5">
            {draftTarget?.orderType === 'TAKEAWAY' ? (
              <div
                data-testid="takeaway-draft-card"
                className="relative flex min-h-[64px] sm:min-h-[70px] flex-col justify-between overflow-hidden rounded-xl border-2 border-dashed border-indigo-500 bg-indigo-500/15 p-2.5 sm:p-3 text-left ring-4 ring-primary/50"
              >
                <div className="flex w-full items-center justify-between gap-1.5 min-w-0">
                  <span className="text-xs sm:text-sm font-bold whitespace-nowrap leading-tight text-indigo-700 dark:text-indigo-300">
                    Mang về mới
                  </span>
                  <ShoppingBag className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                </div>
                <div className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                  Đang chọn món
                </div>
              </div>
            ) : null}
            {draftTarget?.orderType === null ? (
              <div data-testid="untargeted-draft-card" className="relative flex min-h-[64px] sm:min-h-[70px] flex-col justify-between overflow-hidden rounded-xl border-2 border-dashed border-indigo-500 bg-indigo-500/15 p-2.5 sm:p-3 text-left ring-4 ring-primary/50">
                <span className="text-xs sm:text-sm font-bold text-indigo-700 dark:text-indigo-300">Giỏ chưa gán bàn</span>
                <span className="mt-1 text-[11px] sm:text-xs font-semibold text-indigo-600 dark:text-indigo-300">Đang chọn món</span>
              </div>
            ) : null}

            {takeawayAlertStates.map(({ order, label, alert }) => {
              const isSelected = order.orderId === selectedOrderId;
              const isWaitingPickup =
                order.status === 'PAID' && order.takeawayPickupStatus === 'WAITING_PICKUP';
              const pickupWaitMins = isWaitingPickup
                ? resolvePickupWaitMinutes(order, effectiveNowMs)
                : 0;
              const isPickupOverdue = isWaitingPickup && pickupWaitMins >= PICKUP_OVERDUE_MINUTES;
              const addonBatch =
                addonBadgesByOrderId[order.orderId] ?? order.unprintedAddonBatchNo ?? undefined;
              // Khi gọi lượt 2 trở đi thì mới nhấp nháy chuông & hiển thị nhãn "Gọi thêm"
              const hasAddon = Boolean(
                order.status === 'SERVING' &&
                  addonBatch !== undefined &&
                  addonBatch >= 2,
              );
              const isOverdue = !isWaitingPickup && alert.isOverdue;
              const elapsed = formatElapsedSince(
                isWaitingPickup ? (order.paidAt ?? order.createdAt) : order.createdAt,
                effectiveNowMs,
              );

              return (
                <button
                  key={order.orderId}
                  type="button"
                  data-testid={`takeaway-card-${order.orderId}`}
                  data-overdue={isOverdue ? 'true' : undefined}
                  data-pickup-state={isWaitingPickup ? 'WAITING_PICKUP' : undefined}
                  data-pickup-overdue={isPickupOverdue ? 'true' : undefined}
                  onClick={() => onSelectTakeawayOrder(order)}
                  className={cn(
                    'relative flex min-h-[64px] sm:min-h-[70px] flex-col justify-between overflow-hidden rounded-xl border-2 p-2.5 sm:p-3 text-left transition-all active:scale-[0.98]',
                    isWaitingPickup &&
                      !isPickupOverdue &&
                      'border-emerald-600 bg-emerald-50 text-emerald-950 hover:bg-emerald-100/90 dark:border-emerald-500 dark:bg-emerald-950/55 dark:text-emerald-100',
                    isWaitingPickup &&
                      isPickupOverdue &&
                      'border-amber-600 bg-amber-100 text-amber-950 ring-2 ring-amber-500/60 hover:bg-amber-200/90 dark:border-amber-500 dark:bg-amber-950/65 dark:text-amber-100',
                    order.status === 'PENDING' &&
                      !isOverdue &&
                      'animate-pulse border-amber-500 bg-amber-100/90 text-amber-950 hover:bg-amber-200/90 dark:border-amber-400 dark:bg-amber-950/65 dark:text-amber-100',
                    order.status === 'SERVING' &&
                      !isOverdue &&
                      'border-rose-600 bg-rose-600 text-white hover:bg-rose-700 shadow-xs',
                    order.status === 'SERVING' && hasAddon && !isOverdue && 'animate-pulse',
                    isOverdue &&
                      'animate-pulse border-red-600 bg-red-600/20 text-red-950 ring-2 ring-red-500/70 hover:bg-red-600/30 dark:border-red-500 dark:bg-red-950/75 dark:text-red-100',
                    !isWaitingPickup &&
                      order.status !== 'PENDING' &&
                      order.status !== 'SERVING' &&
                      !isOverdue &&
                      'border-indigo-500/70 bg-indigo-500/10 text-foreground hover:bg-indigo-500/20',
                    isSelected && 'ring-4 ring-primary/50',
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1.5 min-w-0">
                    <span className="text-xs sm:text-sm font-bold whitespace-nowrap leading-tight">
                      {label}
                    </span>
                  {isOverdue ? (
                      <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-red-600 dark:text-red-400 animate-bounce" />
                    ) : isPickupOverdue ? (
                      <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    ) : isWaitingPickup ? (
                      <PackageCheck className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-emerald-700 dark:text-emerald-300" />
                    ) : order.status === 'PENDING' ? (
                      <BellRing className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                    ) : order.status === 'SERVING' && hasAddon ? (
                      <BellRing className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 animate-bounce text-white" />
                    ) : (
                      <ShoppingBag className="h-3.5 w-3.5 opacity-80 shrink-0" />
                    )}
                  </div>

                  {isOverdue ? (
                    <Badge
                      data-testid={`takeaway-overdue-badge-${order.orderId}`}
                      className="mt-1 bg-red-600 text-[9px] sm:text-[10px] text-white px-1.5 py-0.5 justify-center shrink-0 whitespace-nowrap"
                    >
                      Quá hạn ({alert.elapsedMinutes}p)
                    </Badge>
                  ) : isWaitingPickup ? (
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <Badge
                        data-testid={`takeaway-pickup-badge-${order.orderId}`}
                        className={cn(
                          'text-[9px] sm:text-[10px] text-white px-1.5 py-0.5 justify-center shrink-0 whitespace-nowrap',
                          isPickupOverdue ? 'bg-amber-700' : 'bg-emerald-700',
                        )}
                      >
                        {isPickupOverdue ? `Chờ giao ${pickupWaitMins}p` : 'Đã TT · Chờ giao'}
                      </Badge>
                      {order.hasUnprintedItems ? (
                        <Badge
                          data-testid={`takeaway-unprinted-badge-${order.orderId}`}
                          className="bg-amber-700 text-[9px] sm:text-[10px] text-white px-1.5 py-0.5 justify-center shrink-0 whitespace-nowrap"
                        >
                          Chưa tách bếp
                        </Badge>
                      ) : null}
                    </div>
                  ) : hasAddon ? (
                    <Badge className="mt-1 bg-amber-700 text-[9px] sm:text-[10px] text-white px-1.5 py-0.5 justify-center shrink-0 whitespace-nowrap">
                      Gọi thêm
                    </Badge>
                  ) : null}

                  <div className="mt-1 sm:mt-1.5 flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] sm:text-xs min-w-0">
                    <span className="font-bold tabular-nums whitespace-nowrap">
                      {order.totalAmount.toLocaleString('vi-VN')} đ
                    </span>
                    {elapsed ? (
                      <span
                        data-testid={`takeaway-elapsed-${order.orderId}`}
                        className="inline-flex items-center gap-0.5 text-[10px] sm:text-[11px] font-semibold tabular-nums opacity-90 whitespace-nowrap"
                      >
                        <Clock3 className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{elapsed}</span>
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <PosDraftsPanel
        drafts={drafts}
        activeDraftId={activeDraftId}
        canDelete={canDeleteDraft}
        disabled={isDraftPending}
        onResume={onResumeDraft}
        onDelete={onDeleteDraft}
      />

      <TableManageDialog
        open={tableManageOpen}
        onOpenChange={setTableManageOpen}
        tables={tables}
        takeawayQrToken={takeawayQrToken}
        canManageTables={canManageTables}
      />

      {canManageQrSecurity ? (
        <QrSecurityConfigDialog
          open={qrSecurityOpen}
          onOpenChange={setQrSecurityOpen}
        />
      ) : null}

      <Dialog open={handoverAllOpen} onOpenChange={setHandoverAllOpen}>
        <DialogContent data-testid="handover-all-confirm-dialog">
          <DialogHeader>
            <DialogTitle>Xác nhận đã giao tất cả đơn Mang về?</DialogTitle>
            <DialogDescription>
              Đánh dấu đã bàn giao cho toàn bộ{' '}
              <strong>{waitingPickupTakeaways.length} đơn Mang về</strong> đang chờ giao trong ngày hôm nay. Các hoá đơn đã thanh toán vẫn được lưu đầy đủ trong Quản lý Hoá đơn và Kết ca.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setHandoverAllOpen(false)}>
              Huỷ
            </Button>
            <Button
              type="button"
              data-testid="confirm-handover-all-btn"
              disabled={isHandoverAllPending}
              className="bg-emerald-700 font-bold text-white hover:bg-emerald-800"
              onClick={() => {
                setHandoverAllOpen(false);
                onHandoverAllTakeaways?.();
              }}
            >
              Xác nhận đã giao tất cả
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
