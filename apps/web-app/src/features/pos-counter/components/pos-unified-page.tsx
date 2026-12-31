import { ChevronLeft, ChevronRight, Hand, LayoutGrid, Printer, Receipt, UtensilsCrossed } from 'lucide-react';
import * as React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { AuditHistoryButton } from '@/components/audit-history-drawer/audit-history-drawer';
import { SystemErrorView } from '@/components/error-display';
import { PageHeader } from '@/components/layout/page-header';
import { DesktopCashDrawerButton } from '@/components/print-slips';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { transitionBetweenPosModes } from '@/components/touch-shell';
import { POS_TOUCH_PATH } from '@/lib/pos-device-mode';
import { prefetchRouteChunk } from '@/lib/route-prefetch';
import { cn } from '@/utils/cn';
import { useClosedElsewhereGuard } from '../hooks/use-closed-elsewhere-guard';
import { usePosWorkspace } from '../hooks/use-pos-workspace';
import { LiveInvoicePanel } from './live-invoice-panel';
import { PosMenuPanel } from './pos-menu-panel';
import { PosWorkspaceDialogs } from './pos-workspace-dialogs';
import { TableGridPanel } from './table-grid-panel';

type PosDesktopTab = 'tables' | 'menu' | 'invoice';

const NARROW_LAYOUT_MAX_WIDTH = 820;

const isNarrowViewport = () =>
  typeof window !== 'undefined' && window.innerWidth < NARROW_LAYOUT_MAX_WIDTH;

export function PosUnifiedPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [posTab, setPosTab] = React.useState<PosDesktopTab>('tables');
  const workspace = usePosWorkspace({
    onViewChange: (event) => {
      if (event === 'draft-started') {
        setPosTab('menu');
      } else if (event === 'draft-target-picker' || event === 'draft-parked' || event === 'draft-discarded') {
        setPosTab('tables');
      } else if (event === 'draft-submitted') {
        setPosTab('tables');
      } else if (isNarrowViewport()) {
        setPosTab('invoice');
      }
    },
  });
  const {
    tableGridQuery,
    gridData,
    productsQuery,
    products,
    productsById,
    currentOrder,
    selectedOrderId,
    draftTarget,
    draftItems,
    addonIsTakeaway,
    setAddonIsTakeaway,
    addonBadgesByOrderId,
    selectedPendingAlert,
    permissions,
    summary,
    pending,
    dialogs,
    actions,
  } = workspace;
  const {
    canCreateOrder,
    canUpdateOrder,
    canSaveDraft,
    canSplitKitchen,
    canTableAction,
    canCheckout,
    canConfigureDevicePrinter,
  } = permissions;
  const { activeBadgeCount, activeTotal, activeLabel } = summary;

  const hasAnyActiveOrder = React.useMemo(
    () =>
      (gridData?.tables.some((table) => table.status !== 'AVAILABLE' || Boolean(table.queuedOrder)) ??
        false) ||
      (gridData?.takeaways.length ?? 0) > 0 ||
      workspace.counterSettlingOrders.length > 0 ||
      currentOrder?.status === 'PENDING' ||
      currentOrder?.status === 'SERVING',
    [
      gridData?.tables,
      gridData?.takeaways.length,
      workspace.counterSettlingOrders.length,
      currentOrder?.status,
    ],
  );

  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  React.useEffect(() => {
    setNowMs(Date.now());
    if (!hasAnyActiveOrder) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 10_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [hasAnyActiveOrder, gridData, currentOrder?.orderId, currentOrder?.status]);

  // Deep-link từ Web Push Notification (`/pos?orderId=42`) -> tự mở đúng bàn/hoá đơn để xác nhận ngay.
  useClosedElsewhereGuard({
    enabled: selectedOrderId !== null,
    selectedOrderId,
    openedOrder: currentOrder,
    isOrderClosedLocally: workspace.isOrderClosedLocally,
    onClosedElsewhere: () => {
      actions.clearSelection();
      if (posTab === 'invoice') {
        setPosTab('tables');
      }
    },
  });

  const deepLinkOrderIdParam = searchParams.get('orderId');
  React.useEffect(() => {
    if (!deepLinkOrderIdParam || !gridData) return;
    const parsedId = Number(deepLinkOrderIdParam);
    if (Number.isInteger(parsedId) && parsedId > 0) {
      actions.selectOrderById(parsedId);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('orderId');
    setSearchParams(next, { replace: true });
  }, [deepLinkOrderIdParam, gridData]);

  const handleEnterTouchMode = () => {
    void transitionBetweenPosModes({
      direction: 'enter-touch',
      targetPath: POS_TOUCH_PATH,
      navigate,
    });
  };

  if (!gridData && tableGridQuery.isError) {
    return (
      <SystemErrorView
        variant="section"
        error={tableGridQuery.error}
        onRetry={() => {
          void tableGridQuery.refetch();
          void productsQuery.refetch();
        }}
      />
    );
  }

  return (
    <div
      data-testid="pos-unified-screen"
      className="relative flex flex-1 min-h-0 h-full w-full flex-col gap-3 overflow-hidden [@media(max-height:420px)]:overflow-y-auto [@media(max-height:420px)]:overscroll-contain"
    >
      <PageHeader path="/pos" defaultTitle="Bán hàng POS" hideWhenDefault className="shrink-0" />
      <div className="flex flex-1 min-h-0 w-full flex-col gap-3 min-[820px]:flex-row overflow-hidden [@media(max-height:420px)]:h-[26rem] [@media(max-height:420px)]:flex-none">
      {/* Left Panel: Table Grid / Fast Menu (Expands to fill all remaining width) */}
      <div
        className={cn(
          'flex flex-1 min-w-0 min-h-0 h-full w-full flex-col overflow-hidden rounded-xl border bg-card shadow-sm',
          posTab === 'invoice' && 'hidden min-[820px]:flex',
        )}
      >
        <Tabs
          value={posTab === 'invoice' ? 'tables' : posTab}
          onValueChange={(v) => setPosTab(v as 'tables' | 'menu' | 'invoice')}
          className="flex flex-1 min-w-0 min-h-0 h-full w-full flex-col overflow-hidden"
        >
          <div className="flex min-w-0 w-full flex-wrap items-center justify-between gap-2 border-b px-2.5 sm:px-4 py-2 sm:py-2.5 shrink-0">
            <TabsList className="grid h-auto w-full min-w-0 max-w-full flex-auto basis-full grid-cols-3 p-1 min-[820px]:grid-cols-2 2xl:w-auto 2xl:basis-72">
              <TabsTrigger
                value="tables"
                data-testid="pos-tab-tables"
                className="h-auto min-h-9 min-w-0 flex-col gap-0.5 whitespace-normal px-1 py-1 text-center text-[11px] sm:flex-row sm:gap-1 sm:px-3 sm:py-1.5 sm:text-sm min-[820px]:min-h-8"
              >
                <LayoutGrid className="h-3.5 w-3.5 shrink-0 sm:hidden" />
                <span className="lg:hidden">Bàn</span>
                <span className="hidden lg:inline 2xl:hidden">Sơ đồ Bàn</span>
                <span className="hidden 2xl:inline">Sơ đồ Bàn &amp; Mang về</span>
              </TabsTrigger>
              <TabsTrigger
                value="menu"
                data-testid="pos-tab-menu"
                className="h-auto min-h-9 min-w-0 flex-col gap-0.5 whitespace-normal px-1 py-1 text-center text-[11px] sm:flex-row sm:gap-1 sm:px-3 sm:py-1.5 sm:text-sm min-[820px]:min-h-8"
              >
                <UtensilsCrossed className="h-3.5 w-3.5 shrink-0 sm:hidden" />
                <span className="lg:hidden">Món</span>
                <span className="hidden lg:inline 2xl:hidden">Thực đơn</span>
                <span className="hidden 2xl:inline">Thực đơn Gọi món nhanh</span>
              </TabsTrigger>
              <TabsTrigger
                value="invoice"
                data-testid="pos-tab-invoice"
                onClick={() => setPosTab('invoice')}
                className="h-auto min-w-0 min-[820px]:hidden min-h-9 flex-col sm:flex-row gap-0.5 sm:gap-1 px-1 py-1 sm:px-3 sm:py-1.5 text-[11px] sm:text-sm"
              >
                <Receipt className="h-3.5 w-3.5 shrink-0 sm:hidden" />
                <span className="inline-flex items-center gap-1">
                  <span className="sm:hidden">Đơn</span>
                  <span className="hidden sm:inline">Hoá đơn</span>
                  {activeBadgeCount > 0 ? (
                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/15 px-1 text-[10px] font-bold text-accent-text">
                      {activeBadgeCount}
                    </span>
                  ) : null}
                </span>
              </TabsTrigger>
            </TabsList>
            <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-1.5 min-[820px]:w-auto">
              <DesktopCashDrawerButton />
              {canConfigureDevicePrinter ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="pos-desktop-device-printer-btn"
                  onClick={() => navigate('/pos/printer')}
                  aria-label="Máy in thiết bị này"
                  title="Máy in thiết bị này"
                  className="h-10 min-w-10 lg:h-8 lg:min-w-0 gap-1.5 px-2.5 text-xs font-semibold"
                >
                  <Printer className="h-3.5 w-3.5 text-accent-text shrink-0" />
                  <span className="hidden sm:inline">Máy in thiết bị này</span>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="pos-enter-touch-mode-btn"
                onPointerEnter={() => void prefetchRouteChunk(POS_TOUCH_PATH)}
                onFocus={() => void prefetchRouteChunk(POS_TOUCH_PATH)}
                onClick={handleEnterTouchMode}
                aria-label="Chế độ cảm ứng"
                title="Chế độ cảm ứng"
                className="h-10 min-w-10 lg:h-8 lg:min-w-0 gap-1.5 px-2.5 text-xs font-semibold"
              >
                <Hand className="h-3.5 w-3.5 text-accent-text shrink-0" />
                <span className="hidden sm:inline">Chế độ cảm ứng</span>
              </Button>
              <AuditHistoryButton module="POS" label="Lịch sử" className="shrink-0" />
            </div>
          </div>

          <TabsContent value="tables" className="mt-0 flex-1 min-w-0 min-h-0 h-full w-full overflow-hidden flex flex-col data-[state=inactive]:hidden">
            <TableGridPanel
              tables={gridData?.tables ?? []}
              takeaways={gridData?.takeaways ?? []}
              counterSettlingOrders={workspace.counterSettlingOrders}
              nowMs={nowMs}
              drafts={workspace.parkedDrafts}
              activeDraftId={workspace.activeDraftId}
              isDraftPending={pending.isDraftPending}
              takeawayQrToken={gridData?.takeawayQrToken}
              selectedOrderId={selectedOrderId}
              draftTarget={draftTarget}
              addonBadgesByOrderId={addonBadgesByOrderId}
              onSelectTable={actions.selectTable}
              onSelectTakeawayOrder={actions.selectTakeawayOrder}
              onSelectCounterSettlingOrder={actions.selectSummaryOrder}
              onStartNewTakeaway={actions.startNewTakeaway}
              onStartUntargetedDraft={actions.startUntargetedDraft}
              onResumeDraft={actions.resumeDraft}
              onDeleteDraft={actions.deleteDraft}
              canHandoverTakeaways={canUpdateOrder || canCheckout}
              isHandoverAllPending={pending.isHandoverAllPending}
              onHandoverAllTakeaways={() => void actions.handoverAllTakeaways()}
            />
          </TabsContent>

          <TabsContent value="menu" className="mt-0 flex-1 min-w-0 min-h-0 h-full w-full overflow-hidden flex flex-col data-[state=inactive]:hidden">
            <PosMenuPanel
              products={products}
              onAddItem={actions.addItemFromMenu}
              showAddonServingModeSelector={Boolean(
                currentOrder &&
                  currentOrder.orderType === 'DINE_IN' &&
                  (currentOrder.status === 'PENDING' || currentOrder.status === 'SERVING') &&
                  currentOrder.items.length > 0,
              )}
              addonIsTakeaway={addonIsTakeaway}
              onChangeAddonIsTakeaway={setAddonIsTakeaway}
            />
          </TabsContent>
        </Tabs>
      </div>

      {/* Right Panel: Live Electronic Invoice (Split-view from 820px+) */}
      <div
        className={cn(
          'flex min-h-0 h-full w-full flex-col overflow-hidden rounded-xl border bg-card shadow-sm min-[820px]:w-[clamp(210px,42%,310px)] lg:w-[clamp(230px,43%,330px)] xl:w-[clamp(290px,38%,350px)] 2xl:w-[380px] min-[820px]:flex-none shrink-0',
          !currentOrder && draftTarget && 'overflow-y-auto',
          posTab !== 'invoice' && 'hidden min-[820px]:flex',
        )}
      >
        {/* Mobile Header for Invoice View */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b px-2.5 py-2 bg-muted/40 min-[820px]:hidden">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setPosTab('tables')}
            className="text-xs font-semibold gap-1 min-h-10 px-2"
          >
            <ChevronLeft className="h-4 w-4 shrink-0" />
            <span>Bàn</span>
          </Button>
          <span className="min-w-0 max-w-full px-1 text-center text-xs font-bold leading-tight text-foreground [overflow-wrap:anywhere]">
            {activeLabel}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setPosTab('menu')}
            className="text-xs font-semibold gap-1 min-h-10 px-2"
          >
            <span>Menu</span>
            <ChevronRight className="h-4 w-4 shrink-0" />
          </Button>
        </div>

        <LiveInvoicePanel
          order={currentOrder}
          nowMs={nowMs}
          draftTarget={draftTarget}
          draftItems={draftItems}
          productsById={productsById}
          canCreate={canCreateOrder}
          canSaveDraft={canSaveDraft}
          canUpdate={canUpdateOrder}
          canSplitKitchen={canSplitKitchen}
          canTableAction={canTableAction}
          canCheckout={canCheckout}
          isSplitPending={pending.isSplitPending}
          isProvisionalPending={pending.isProvisionalPending}
          isApprovingQr={pending.isApprovingQr}
          isSubmittingDraft={pending.isSubmittingDraft}
          isSavingDraft={pending.isSavingDraft}
          isDraftPending={pending.isDraftPending}
          canDiscardDraft={workspace.permissions.canDiscardDraft}
          onDiscardDraft={actions.discardDraft}
          onClearDraftItems={actions.clearDraftItems}
          isCancellingOrder={pending.isCancellingOrder}
          isReprintPending={pending.isReprintPending}
          isDiscountPending={pending.isDiscountPending}
          isReleaseTablePending={pending.isReleaseTablePending}
          isRestoreTablePending={pending.isRestoreTablePending}
          isMergeQueuedPending={pending.isMergeQueuedPending}
          isHandoverPending={pending.isHandoverPending}
          isReleasingTableHold={pending.isReleasingTableHold}
          pendingAlert={selectedPendingAlert}
          onUpdateDraftQty={actions.updateDraftQty}
          onRemoveDraftItem={actions.removeDraftItem}
          onEditDraftItem={actions.openEditDraftItem}
          onSubmitDraftOrder={actions.submitDraftOrder}
          onSaveDraft={actions.saveDraft}
          onChooseDraftTarget={actions.chooseDraftTarget}
          onApproveQrOrder={actions.approveQrOrder}
          onUpdateOrderItemQuantity={actions.updateOrderItemQuantity}
          onToggleOrderItemTakeaway={actions.toggleOrderItemTakeaway}
          onRemoveOrCancelOrderItem={actions.removeOrCancelOrderItem}
          onEditOrderItem={actions.openEditOrderItem}
          addonIsTakeaway={addonIsTakeaway}
          onChangeAddonIsTakeaway={setAddonIsTakeaway}
          onOpenTableAction={() => dialogs.setTableActionOpen(true)}
          onSplitKitchen={actions.splitKitchen}
          onReprintKitchen={actions.reprintKitchen}
          onPrintProvisionalBill={actions.printProvisionalBill}
          onPrintProvisionalAndRelease={actions.provisionalAndReleaseTable}
          onReleaseTableForCheckout={actions.releaseTableForCheckout}
          onRestoreDetachedOrder={() => void actions.restoreDetachedOrder()}
          onMergeQueuedOrder={() => void actions.mergeQueuedOrder()}
          onOpenSplitProvisionalBill={() => dialogs.setSplitDialogMode('PROVISIONAL')}
          onOpenCheckout={() => dialogs.setCheckoutOpen(true)}
          onOpenSplitCheckout={() => dialogs.setSplitDialogMode('CHECKOUT')}
          onHandoverTakeaway={() => void actions.handoverTakeaway()}
          onReleaseTableHold={() => void actions.releaseTableHold()}
          onReprintOfficialReceipt={actions.reprintOfficialReceipt}
          onCancelOrder={actions.cancelOrder}
          onOpenDiscount={() => dialogs.setDiscountDialogOpen(true)}
          onRemoveDiscount={actions.removeDiscount}
        />
      </div>
      </div>

      {/* Leave room for the order shortcut below the scrollable narrow workspace. */}
      {posTab !== 'invoice' && (currentOrder || draftItems.length > 0 || draftTarget) ? (
        <div className="shrink-0 px-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-3 min-[820px]:hidden [@media(max-height:360px)]:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-primary/30 bg-card/95 p-2.5 shadow-2xl backdrop-blur-md">
            <div className="min-w-0 flex-[1_1_7rem] pl-1">
              <p className="text-xs font-bold text-foreground leading-snug [overflow-wrap:anywhere]">
                {activeLabel} {activeBadgeCount > 0 ? `(${activeBadgeCount} món)` : ''}
              </p>
              <p className="text-sm font-extrabold text-price tabular-nums">
                {activeTotal.toLocaleString('vi-VN')} đ
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => setPosTab('invoice')}
              className="min-h-10 bg-primary text-primary-foreground hover:bg-primary/90 font-bold shadow-xs active:scale-95 shrink-0 px-3.5"
            >
              <Receipt className="h-4 w-4 shrink-0" />
              <span>Xem đơn</span>
            </Button>
          </div>
        </div>
      ) : null}

      <PosWorkspaceDialogs workspace={workspace} nowMs={nowMs} />
    </div>
  );
}
