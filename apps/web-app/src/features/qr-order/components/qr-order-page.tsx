import {
  ErrorCodes,
  PublicMenuRedirectSchema,
  StoreAssetKind,
  analyzeQrTakeawayNote,
  getProductOrderability,
  normalizeQrToken,
  type Product,
  type PublicMenuActiveOrder,
  type PublicMenuResponse,
  type QrGuestIntent,
  type QrMenuLayoutMode,
} from '@fnb/shared';
import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { SystemErrorView } from '@/components/error-display';
import { PageSkeleton } from '@/components/loading';
import { useAppMessages } from '@/hooks/use-app-messages';
import { useDisplayScale } from '@/hooks/use-display-scale';
import { buildStoreAssetUrl, useStoreSettings } from '@/hooks/use-store-settings';
import { ApiClientError } from '@/lib/api-client';
import { useMenuSyncListener } from '@/lib/menu-sync';
import {
  clearPendingSubmissionId,
  ensurePendingSubmissionId,
  migrateStoredDraftCart,
  qrCartLineKey,
  readStoredDraftCart,
  writeStoredDraftCart,
  type CartLineItem,
} from '@/lib/qr-draft-storage';
import {
  fetchPublicMenu,
  markPublicMenuQueriedOrderId,
  qrOrderQueryKeys,
  usePublicMenuQuery,
  useSubmitQrOrderMutation,
  type GuestQrCoordinates,
} from '../api/qr-order.api';
import { useQrOrderMenuFilters } from '../hooks/use-qr-order-menu-filters';
import { useQrOrderSecurity } from '../hooks/use-qr-order-security';
import {
  persistRedirectedTargetSession,
  useQrSessionSocket,
  type QrTargetRedirect,
} from '../hooks/use-qr-session-socket';
import {
  buildTakeawayKitchenProgress,
  buildTakeawayNoteGuardContext,
  reconcileCartItems,
} from '../utils/qr-cart-storage';
import {
  readQrGuestMenuLayoutPreference,
  writeQrGuestMenuLayoutPreference,
} from '../utils/qr-menu-layout-storage';
import {
  ModifierSelectorSheet,
  type ModifierSelectorConfirmPayload,
} from './modifier-selector-sheet';
import { QrCartSheet, QrFloatingActionBars } from './qr-cart-sheet';
import { QrDetachedCheckoutBanner } from './qr-detached-checkout-banner';
import { QrRotatedLockScreen, QrSecurityLockScreen } from './qr-lock-screens';
import { QrMenuBrowser } from './qr-menu-browser';
import { QrOccupiedTableChoiceSheet } from './qr-occupied-table-choice-sheet';
import { QrOrderHeader } from './qr-order-header';
import { QrPlacedOrdersSheet, QrTakeawayTicketCard } from './qr-placed-orders-sheet';

type QrRedirectLocationState = {
  qrRedirectNotice?: { title: string; variant?: 'info' | 'success' | 'warning' };
  openCartSheet?: boolean;
  preservedGuestCoords?: GuestQrCoordinates | null;
} | null;

/** Public QR self-ordering experience supporting dine-in table batches and takeaway guests. */
export function QrOrderPage() {
  const { token: rawToken = '' } = useParams<{ token: string }>();
  const token = normalizeQrToken(rawToken);
  return <QrOrderSession key={token} token={token} />;
}

function QrOrderSession({ token }: { token: string }) {
  useMenuSyncListener();
  useDisplayScale('/q');

  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const navState = (location.state as QrRedirectLocationState) ?? null;

  const { settings } = useStoreSettings();
  const { resolveMessage, resolveErrorMessage, notify } = useAppMessages();
  const qrLogoUrl =
    buildStoreAssetUrl(StoreAssetKind.QR_LOGO, settings.assets.qrLogo) ??
    buildStoreAssetUrl(StoreAssetKind.LOGO, settings.assets.logo);
  const qrStoreName = settings.qr.storeName || settings.storeName;
  const qrSubtitle = settings.qr.subtitle || settings.subtitle;

  const [cart, setCart] = React.useState<CartLineItem[]>(() => readStoredDraftCart(token));
  const [coordsForQuery, setCoordsForQuery] = React.useState<GuestQrCoordinates | null>(
    () => navState?.preservedGuestCoords ?? null,
  );
  const [cartSheetOpen, setCartSheetOpen] = React.useState(() => Boolean(navState?.openCartSheet));
  const cartRef = React.useRef(cart);
  cartRef.current = cart;
  const coordsForQueryRef = React.useRef(coordsForQuery);
  coordsForQueryRef.current = coordsForQuery;

  const performTargetNavigation = React.useCallback(
    (params: {
      targetQrToken: string;
      targetOrderMode: 'DINE_IN' | 'TAKEAWAY';
      targetOrderId: number;
      targetTableLabel: string;
      guestSessionToken: string | null;
      noticeTitle: string;
      noticeVariant?: 'info' | 'success' | 'warning';
      openCartSheet?: boolean;
    }) => {
      const normalizedTarget = normalizeQrToken(params.targetQrToken);
      if (!normalizedTarget || normalizedTarget === token) return;
      persistRedirectedTargetSession(token, {
        targetQrToken: normalizedTarget,
        targetOrderMode: params.targetOrderMode,
        targetOrderId: params.targetOrderId,
        targetTableLabel: params.targetTableLabel,
        guestSessionToken: params.guestSessionToken,
      });
      migrateStoredDraftCart(token, normalizedTarget, cartRef.current);
      queryClient.removeQueries({ queryKey: ['public-menu', token] });
      void queryClient.invalidateQueries({ queryKey: ['public-menu', normalizedTarget] });
      const routePrefix = location.pathname.startsWith('/qr/') ? '/qr' : '/q';
      const effectiveCoords = coordsForQueryRef.current;
      void navigate(`${routePrefix}/${encodeURIComponent(normalizedTarget)}`, {
        replace: true,
        state: {
          qrRedirectNotice: {
            title: params.noticeTitle,
            variant: params.noticeVariant ?? 'warning',
          },
          ...(params.openCartSheet ? { openCartSheet: true } : {}),
          ...(effectiveCoords ? { preservedGuestCoords: effectiveCoords } : {}),
        },
      });
    },
    [token, location.pathname, navigate, queryClient],
  );

  const handleSocketRedirect = React.useCallback(
    (redirect: QrTargetRedirect) => {
      performTargetNavigation({
        targetQrToken: redirect.targetQrToken,
        targetOrderMode: redirect.targetOrderMode,
        targetOrderId: redirect.targetOrderId,
        targetTableLabel: redirect.targetTableLabel,
        guestSessionToken: redirect.guestSessionToken,
        noticeTitle: redirect.message,
        noticeVariant: 'warning',
      });
    },
    [performTargetNavigation],
  );

  const {
    activeOrderId,
    guestSessionToken,
    currentTableLabel,
    orderStatus,
    ephemeralNotices,
    endedState,
    addonAutoCancelNotice,
    isReconnecting,
    qrRotated,
    dismissEphemeralNotice,
    dismissAddonAutoCancelNotice,
    markSubmittingAddon,
    clearSubmittingAddon,
    registerSubmittedOrder,
    startNewOrderSession,
    syncTableSnapshot,
    getSessionFilter,
  } = useQrSessionSocket(token, undefined, undefined, {
    onRedirectToTarget: handleSocketRedirect,
    initialNotice: navState?.qrRedirectNotice ?? null,
    hasCartItems: cart.length > 0,
  });

  const submitMutation = useSubmitQrOrderMutation();

  const {
    data: menuData,
    queriedOrderId,
    isPending,
    isPlaceholderData,
    isError,
    error,
    refetch,
  } = usePublicMenuQuery(token, coordsForQuery, getSessionFilter);

  const {
    guestCoords,
    isLocatingGuestGps,
    gpsErrorMsg,
    handleRequestGuestGps,
    qrSecurityBlock,
    effectiveQrPreference,
    effectiveQrTheme,
    systemMode,
    setGuestThemeChoice,
  } = useQrOrderSecurity({
    settings,
    qrStoreName,
    isError,
    error,
  });

  React.useEffect(() => {
    if (guestCoords) {
      setCoordsForQuery(guestCoords);
    }
  }, [guestCoords]);

  const handledMenuRedirectRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    const redirect = menuData?.redirect;
    if (!redirect || isPlaceholderData) return;
    const normalizedTarget = normalizeQrToken(redirect.targetQrToken);
    if (!normalizedTarget || normalizedTarget === token) return;
    const redirectKey = `${token}->${normalizedTarget}:${redirect.targetOrderId}`;
    if (handledMenuRedirectRef.current === redirectKey) return;
    handledMenuRedirectRef.current = redirectKey;
    const noticeTitle = resolveMessage('qr.status.redirectFallback', {
      tableLabel: redirect.targetTableLabel,
    }).title;
    performTargetNavigation({
      targetQrToken: normalizedTarget,
      targetOrderMode: redirect.targetOrderMode,
      targetOrderId: redirect.targetOrderId,
      targetTableLabel: redirect.targetTableLabel,
      guestSessionToken: redirect.guestSessionToken,
      noticeTitle,
      noticeVariant: 'warning',
    });
  }, [menuData?.redirect, isPlaceholderData, token, resolveMessage, performTargetNavigation]);

  React.useEffect(() => {
    if (!menuData?.table || isPlaceholderData || menuData.redirect) return;
    const hasKitchenPrinted = Boolean(
      menuData.activeOrder?.items.some((item) => item.kitchenStatus !== 'NEW'),
    );
    syncTableSnapshot(menuData.table.tableName, {
      tableName: menuData.table.tableName,
      activeOrderId: menuData.table.activeOrderId,
      activeOrderStatus: menuData.activeOrder?.status ?? null,
      activeOrderTableLabel: menuData.activeOrder?.tableLabel ?? null,
      guestSessionToken: menuData.guestSessionToken ?? null,
      hasKitchenPrinted,
      queriedOrderId,
      hasCartItems: cart.length > 0,
      orderMode: menuData.orderMode,
    });
  }, [syncTableSnapshot, isPlaceholderData, menuData, queriedOrderId, cart.length]);

  const [takeawayNote, setTakeawayNote] = React.useState('');
  const [addonIsTakeawayBatch, setAddonIsTakeawayBatch] = React.useState(false);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const draftSignatureRef = React.useRef<string | null>(null);
  const currentDraftSignature = React.useMemo(
    () =>
      JSON.stringify({
        items: cart.map((c) => [c.key, c.quantity, c.itemNote ?? '']),
        takeawayNote: takeawayNote.trim(),
        addonIsTakeawayBatch,
      }),
    [cart, takeawayNote, addonIsTakeawayBatch],
  );
  React.useEffect(() => {
    if (draftSignatureRef.current === null) {
      draftSignatureRef.current = currentDraftSignature;
      return;
    }
    if (draftSignatureRef.current !== currentDraftSignature) {
      draftSignatureRef.current = currentDraftSignature;
      clearPendingSubmissionId(token);
    }
  }, [currentDraftSignature, token]);
  const [editingCartKey, setEditingCartKey] = React.useState<string | null>(null);
  const [reopenCartAfterEdit, setReopenCartAfterEdit] = React.useState(false);
  const [noteErrorCartKeys, setNoteErrorCartKeys] = React.useState<Set<string>>(() => new Set());
  const [noteErrorMessagesByKey, setNoteErrorMessagesByKey] = React.useState<Map<string, string>>(
    () => new Map(),
  );

  React.useEffect(() => {
    writeStoredDraftCart(token, cart);
  }, [token, cart]);

  const [placedOrdersSheetOpen, setPlacedOrdersSheetOpen] = React.useState(false);
  const [occupiedChoiceOpen, setOccupiedChoiceOpen] = React.useState(false);
  const [isJoiningCurrent, setIsJoiningCurrent] = React.useState(false);
  const [pendingJoinPreview, setPendingJoinPreview] = React.useState<{
    response: PublicMenuResponse;
    activeOrder: PublicMenuActiveOrder;
    guestSessionToken: string;
    origin: 'header' | 'choice-sheet';
  } | null>(null);
  const [selectingProduct, setSelectingProduct] = React.useState<Product | null>(null);
  const [guestMenuLayoutPref, setGuestMenuLayoutPref] = React.useState<QrMenuLayoutMode | null>(
    () => readQrGuestMenuLayoutPreference(),
  );
  const effectiveMenuLayout: QrMenuLayoutMode =
    guestMenuLayoutPref ?? settings.qr.menuLayout ?? 'expanded';

  const qrRootRef = React.useRef<HTMLDivElement | null>(null);

  const filters = useQrOrderMenuFilters(menuData);

  const handleChangeMenuLayout = React.useCallback(
    (nextLayout: QrMenuLayoutMode) => {
      setGuestMenuLayoutPref(nextLayout);
      writeQrGuestMenuLayoutPreference(nextLayout);
      if (nextLayout !== 'expanded') {
        filters.setCategoryFilter('ALL');
      }
    },
    [filters],
  );

  const isTakeaway = menuData?.orderMode === 'TAKEAWAY';
  const resolvedTableName = currentTableLabel || menuData?.table.tableName || 'Bàn QR';
  const resolvedActiveOrderId = activeOrderId ?? menuData?.table.activeOrderId ?? undefined;

  const activeOrder: PublicMenuActiveOrder | null = React.useMemo(() => {
    const order = menuData?.activeOrder ?? null;
    if (!order || order.items.length === 0) return null;
    if (endedState !== null || orderStatus === 'VOIDED') return null;
    const isWaitingPickupTakeaway =
      isTakeaway &&
      order.status === 'PAID' &&
      order.takeawayPickupStatus === 'WAITING_PICKUP';
    const isHeldPaidDineIn =
      !isTakeaway &&
      order.status === 'PAID' &&
      order.tableHoldStatus === 'HOLDING';
    if (orderStatus === 'PAID' && !isWaitingPickupTakeaway && !isHeldPaidDineIn) return null;
    if (order.status === 'PAID' && !isWaitingPickupTakeaway && !isHeldPaidDineIn) return null;
    return order;
  }, [menuData?.activeOrder, endedState, orderStatus, isTakeaway]);

  const isTakeawayWaitingPickup = Boolean(
    isTakeaway &&
      activeOrder &&
      activeOrder.status === 'PAID' &&
      activeOrder.takeawayPickupStatus === 'WAITING_PICKUP',
  );
  const isHeldPaidDineIn = Boolean(
    !isTakeaway &&
      activeOrder &&
      activeOrder.status === 'PAID' &&
      activeOrder.tableHoldStatus === 'HOLDING',
  );
  const isAddonForDineIn = !isTakeaway && Boolean(resolvedActiveOrderId || activeOrder);
  const isPaidLocked = endedState?.kind === 'PAID';
  const isDetachedReadOnly = activeOrder?.tableSeatState === 'DETACHED';
  const isJoinCurrentAvailable = Boolean(
    !isTakeaway && !endedState && !activeOrder && menuData?.table.isJoinCurrentAvailable,
  );
  const groupJoinWindowEndsAtStr = menuData?.table.groupJoinWindowEndsAt ?? null;
  React.useEffect(() => {
    if (!groupJoinWindowEndsAtStr) return;
    const endsAtMs = new Date(groupJoinWindowEndsAtStr).getTime();
    if (!Number.isFinite(endsAtMs)) return;
    const remainingMs = endsAtMs - Date.now();
    if (remainingMs <= 0) {
      setNowMs(Date.now());
      return;
    }
    const timer = window.setTimeout(
      () => setNowMs(Date.now()),
      Math.min(remainingMs + 50, 2_147_483_647),
    );
    return () => window.clearTimeout(timer);
  }, [groupJoinWindowEndsAtStr]);
  const groupJoinWindowEndsAtMs = groupJoinWindowEndsAtStr
    ? new Date(groupJoinWindowEndsAtStr).getTime()
    : null;
  const isGroupJoinWindowActive = Boolean(
    !isTakeaway &&
      !endedState &&
      !activeOrder &&
      isJoinCurrentAvailable &&
      groupJoinWindowEndsAtMs !== null &&
      Number.isFinite(groupJoinWindowEndsAtMs) &&
      groupJoinWindowEndsAtMs > nowMs,
  );
  const activeOrderHint = menuData?.table.activeOrderHint ?? null;

  const productById = React.useMemo(
    () => new Map((menuData?.products ?? []).map((p) => [p.id, p])),
    [menuData?.products],
  );
  const reconciledCart = React.useMemo(
    () => reconcileCartItems(cart, menuData, productById),
    [cart, menuData, productById],
  );
  const {
    cartProducts: cartProductsForNoteGuard,
    standaloneAddonProducts,
  } = React.useMemo(
    () => buildTakeawayNoteGuardContext(reconciledCart, menuData?.products ?? [], productById),
    [reconciledCart, menuData?.products, productById],
  );
  const takeawayNoteAnalysis = React.useMemo(() => {
    if (!isTakeaway || Boolean(resolvedActiveOrderId)) {
      return { blockingIssues: [], posReviewFlags: [], hasBlockingIssue: false };
    }
    return analyzeQrTakeawayNote({
      note: takeawayNote,
      cartProducts: cartProductsForNoteGuard,
      standaloneAddonProducts,
      config: settings.qr.noteGuard,
    });
  }, [
    isTakeaway,
    resolvedActiveOrderId,
    takeawayNote,
    cartProductsForNoteGuard,
    standaloneAddonProducts,
    settings.qr.noteGuard,
  ]);
  const unavailableCartNames = React.useMemo(
    () => reconciledCart.filter((item) => item.isUnavailable).map((item) => item.effectiveName),
    [reconciledCart],
  );
  const hasUnavailableCartItem = unavailableCartNames.length > 0;
  const hasPriceChangedCartItem = reconciledCart.some((item) => item.priceChanged);
  const hasActiveOrder = Boolean(activeOrder);
  const hasCartItems = cart.length > 0;
  const hasFloatingBar = hasActiveOrder || hasCartItems;

  React.useLayoutEffect(() => {
    const rootEl = qrRootRef.current;
    if (!rootEl || typeof window === 'undefined') return;
    const headerEl = rootEl.querySelector<HTMLElement>('header');
    const floatingBarEl = rootEl.querySelector<HTMLElement>('[data-qr-floating-bars="true"]');

    const syncLayoutVars = () => {
      if (headerEl) {
        const headerHeight = getComputedStyle(headerEl).position === 'sticky'
          ? Math.round(headerEl.getBoundingClientRect().height)
          : 0;
        rootEl.style.setProperty('--qr-sticky-top', `${headerHeight}px`);
      }
      const barHeight = floatingBarEl
        ? Math.round(floatingBarEl.getBoundingClientRect().height)
        : 0;
      rootEl.style.setProperty('--qr-bottom-bar-height', `${barHeight}px`);
    };

    syncLayoutVars();
    window.addEventListener('resize', syncLayoutVars);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(syncLayoutVars) : null;
    if (headerEl) observer?.observe(headerEl);
    if (floatingBarEl) observer?.observe(floatingBarEl);
    return () => {
      window.removeEventListener('resize', syncLayoutVars);
      observer?.disconnect();
    };
  }, [
    isReconnecting,
    ephemeralNotices.length,
    endedState,
    addonAutoCancelNotice,
    qrStoreName,
    qrSubtitle,
    hasActiveOrder,
    hasCartItems,
    isAddonForDineIn,
    hasUnavailableCartItem,
  ]);

  const placedTotalQty = React.useMemo(
    () => (activeOrder ? activeOrder.items.reduce((sum, item) => sum + item.quantity, 0) : 0),
    [activeOrder],
  );
  const kitchenCounts = React.useMemo(() => {
    if (!activeOrder) return { receivedQty: 0, waitingQty: 0 };
    let receivedQty = 0;
    let waitingQty = 0;
    for (const item of activeOrder.items) {
      if (item.kitchenStatus === 'NEW') waitingQty += item.quantity;
      else receivedQty += item.quantity;
    }
    return { receivedQty, waitingQty };
  }, [activeOrder]);

  const takeawayKitchenProgress = React.useMemo(
    () => buildTakeawayKitchenProgress(activeOrder, placedTotalQty, kitchenCounts),
    [activeOrder, placedTotalQty, kitchenCounts],
  );

  const sheetActiveOrder = pendingJoinPreview?.activeOrder ?? activeOrder;
  const sheetPlacedTotalQty = React.useMemo(
    () => (sheetActiveOrder ? sheetActiveOrder.items.reduce((sum, item) => sum + item.quantity, 0) : 0),
    [sheetActiveOrder],
  );
  const sheetPlacedBatches = React.useMemo(() => {
    if (!sheetActiveOrder) return [];
    const byBatch = new Map<number, PublicMenuActiveOrder['items']>();
    for (const item of sheetActiveOrder.items) {
      const list = byBatch.get(item.batchNo) ?? [];
      list.push(item);
      byBatch.set(item.batchNo, list);
    }
    return Array.from(byBatch.entries())
      .sort(([a], [b]) => a - b)
      .map(([batchNo, items]) => ({ batchNo, items }));
  }, [sheetActiveOrder]);

  const cartTotal = reconciledCart.reduce(
    (sum, item) => sum + item.effectiveUnitPrice * item.quantity,
    0,
  );
  const cartCount = reconciledCart.reduce((sum, item) => sum + item.quantity, 0);
  const cartQtyByProductId = React.useMemo(() => {
    const map = new Map<number, number>();
    for (const item of reconciledCart) {
      map.set(item.productId, (map.get(item.productId) ?? 0) + item.quantity);
    }
    return map;
  }, [reconciledCart]);

  const handleUpdateCartQuantity = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => (item.key === key ? { ...item, quantity: item.quantity + delta } : item))
        .filter((item) => item.quantity > 0),
    );
  };

  const handleProductClick = (product: Product) => {
    if (isDetachedReadOnly) {
      notify('qr.status.orderDetached', { variant: 'warning' });
      return;
    }
    if (!getProductOrderability(product).orderable) return;
    setEditingCartKey(null);
    setReopenCartAfterEdit(false);
    setSelectingProduct(product);
  };

  const editingCartLine = React.useMemo(
    () => (editingCartKey ? cart.find((item) => item.key === editingCartKey) ?? null : null),
    [cart, editingCartKey],
  );

  const handleEditCartItem = (key: string) => {
    const targetLine = cart.find((item) => item.key === key);
    if (!targetLine) return;
    const prod = productById.get(targetLine.productId);
    if (!prod) return;
    setEditingCartKey(key);
    setReopenCartAfterEdit(true);
    setCartSheetOpen(false);
    setSelectingProduct(prod);
  };

  const handleConfirmModifier = (payload: ModifierSelectorConfirmPayload) => {
    const newKey = qrCartLineKey(payload.product.id, payload.modifiers, payload.itemNote);

    setCart((prev) => {
      if (editingCartKey) {
        const editIdx = prev.findIndex((item) => item.key === editingCartKey);
        const remaining = prev.filter((item) => item.key !== editingCartKey);
        const existingTarget = remaining.find((item) => item.key === newKey);
        if (existingTarget) {
          return remaining.map((item) =>
            item.key === newKey ? { ...item, quantity: item.quantity + payload.quantity } : item,
          );
        }
        const updatedLine: CartLineItem = {
          key: newKey,
          productId: payload.product.id,
          name: payload.product.name,
          quantity: payload.quantity,
          unitPrice: payload.unitPriceWithModifiers,
          modifiers: payload.modifiers,
          modifierLabels: payload.modifierLabels,
          itemNote: payload.itemNote,
        };
        if (editIdx >= 0) {
          const next = [...prev];
          next[editIdx] = updatedLine;
          return next;
        }
      }
      const existing = prev.find((item) => item.key === newKey);
      if (existing) {
        return prev.map((item) =>
          item.key === newKey ? { ...item, quantity: item.quantity + payload.quantity } : item,
        );
      }
      return [
        ...prev,
        {
          key: newKey,
          productId: payload.product.id,
          name: payload.product.name,
          quantity: payload.quantity,
          unitPrice: payload.unitPriceWithModifiers,
          modifiers: payload.modifiers,
          modifierLabels: payload.modifierLabels,
          itemNote: payload.itemNote,
        },
      ];
    });
    if (editingCartKey) {
      setNoteErrorCartKeys((prev) => {
        const next = new Set(prev);
        next.delete(editingCartKey);
        return next;
      });
      setNoteErrorMessagesByKey((prev) => {
        const next = new Map(prev);
        next.delete(editingCartKey);
        return next;
      });
      setEditingCartKey(null);
    }
    if (reopenCartAfterEdit) {
      setReopenCartAfterEdit(false);
      setCartSheetOpen(true);
    }
  };

  const handleQuickAddStandaloneProduct = (productId: number, addQuantity: number) => {
    const targetProd = productById.get(productId);
    if (!targetProd || !getProductOrderability(targetProd).orderable) return;
    const qtyToAdd = Math.max(1, addQuantity);
    setCart((prev) => {
      const key = `${targetProd.id}-plain`;
      const existing = prev.find((item) => item.key === key);
      if (existing) {
        return prev.map((item) =>
          item.key === key ? { ...item, quantity: item.quantity + qtyToAdd } : item,
        );
      }
      return [
        ...prev,
        {
          key,
          productId: targetProd.id,
          name: targetProd.name,
          quantity: qtyToAdd,
          unitPrice: targetProd.price,
          modifiers: [],
          modifierLabels: [],
        },
      ];
    });
  };

  const handleRemoveCartItem = (key: string) => {
    setCart((prev) => prev.filter((item) => item.key !== key));
    setNoteErrorCartKeys((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    setNoteErrorMessagesByKey((prev) => {
      const next = new Map(prev);
      next.delete(key);
      return next;
    });
  };

  const handlePreviewCurrentOrder = async (origin: 'header' | 'choice-sheet') => {
    if (isJoiningCurrent || isTakeaway) return;
    setIsJoiningCurrent(true);
    try {
      const joined = await fetchPublicMenu(token, coordsForQuery, { joinCurrentOrder: true });
      if (joined.activeOrder && joined.guestSessionToken) {
        setPendingJoinPreview({
          response: joined,
          activeOrder: joined.activeOrder,
          guestSessionToken: joined.guestSessionToken,
          origin,
        });
        setOccupiedChoiceOpen(false);
        setPlacedOrdersSheetOpen(true);
      } else {
        setOccupiedChoiceOpen(false);
        notify('qr.order.submitError', {
          variant: 'warning',
          vars: {
            reason: 'Bàn vừa in tạm tính hoặc đổi trạng thái. Bạn vui lòng tạo đơn mới riêng.',
          },
        });
      }
    } catch (err) {
      const resolvedErr = resolveErrorMessage('qr.order.submitError', err);
      notify('qr.order.submitError', {
        variant: 'destructive',
        vars: { reason: resolvedErr.description ?? 'Không thể tải hoá đơn hiện tại của bàn.' },
      });
    } finally {
      setIsJoiningCurrent(false);
    }
  };

  const handleConfirmJoinPreview = async () => {
    if (!pendingJoinPreview) return;
    const preview = pendingJoinPreview;
    registerSubmittedOrder({
      activeOrderId: preview.activeOrder.orderId,
      currentTableLabel: preview.activeOrder.tableLabel ?? preview.response.table.tableName,
      status: preview.activeOrder.status,
      guestSessionToken: preview.guestSessionToken,
    });
    await queryClient.cancelQueries({ queryKey: ['public-menu', token] });
    markPublicMenuQueriedOrderId(preview.response, preview.activeOrder.orderId);
    queryClient.setQueryData(qrOrderQueryKeys.publicMenu(token, coordsForQuery), preview.response);
    setPendingJoinPreview(null);
    setPlacedOrdersSheetOpen(false);
  };

  const handleDeclineJoinPreview = () => {
    const origin = pendingJoinPreview?.origin;
    setPendingJoinPreview(null);
    setPlacedOrdersSheetOpen(false);
    if (origin === 'choice-sheet') {
      setOccupiedChoiceOpen(true);
    }
  };

  const handleSubmitOrder = async (explicitIntent?: QrGuestIntent) => {
    if (cart.length === 0 || submitMutation.isPending || isPaidLocked || isDetachedReadOnly) return;
    setNoteErrorCartKeys(new Set());
    setNoteErrorMessagesByKey(new Map());
    if (hasUnavailableCartItem) {
      notify('qr.cart.unavailableItem', {
        variant: 'destructive',
        vars: { names: unavailableCartNames.join(', ') },
      });
      return;
    }
    if (takeawayNoteAnalysis.hasBlockingIssue) {
      setCartSheetOpen(true);
      notify('qr.noteGuard.blockingBannerTitle', { variant: 'warning' });
      return;
    }

    const currentGroupJoinActive = Boolean(
      !isTakeaway &&
        !endedState &&
        !activeOrder &&
        isJoinCurrentAvailable &&
        groupJoinWindowEndsAtMs !== null &&
        Number.isFinite(groupJoinWindowEndsAtMs) &&
        groupJoinWindowEndsAtMs > Date.now(),
    );
    let resolvedGuestIntent: QrGuestIntent | undefined = explicitIntent;
    if (!isTakeaway && !resolvedActiveOrderId && menuData && menuData.table.status !== 'AVAILABLE') {
      if (!resolvedGuestIntent) {
        if (menuData.table.provisionalPrinted) {
          resolvedGuestIntent = 'NEW_GUEST';
        } else if (currentGroupJoinActive) {
          resolvedGuestIntent = undefined;
        } else {
          setCartSheetOpen(false);
          setOccupiedChoiceOpen(true);
          return;
        }
      }
    }

    const clientSubmissionId = ensurePendingSubmissionId(token);

    try {
      markSubmittingAddon(resolvedActiveOrderId);
      const response = await submitMutation.mutateAsync({
        qrToken: token,
        clientSubmissionId,
        ...(resolvedActiveOrderId ? { activeOrderId: resolvedActiveOrderId } : {}),
        ...(resolvedActiveOrderId && guestSessionToken ? { guestSessionToken } : {}),
        ...(resolvedGuestIntent ? { guestIntent: resolvedGuestIntent } : {}),
        ...(isTakeaway && !resolvedActiveOrderId && takeawayNote.trim()
          ? { note: takeawayNote.trim() }
          : {}),
        ...(guestCoords ? { latitude: guestCoords.lat, longitude: guestCoords.lng } : {}),
        ...(isAddonForDineIn && addonIsTakeawayBatch ? { isTakeawayBatch: true } : {}),
        items: cart.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          modifiers: item.modifiers,
          ...(item.itemNote ? { itemNote: item.itemNote } : {}),
          ...(isAddonForDineIn && addonIsTakeawayBatch ? { isTakeaway: true } : {}),
        })),
      });

      clearPendingSubmissionId(token);
      setOccupiedChoiceOpen(false);
      registerSubmittedOrder({
        activeOrderId: response.activeOrderId,
        currentTableLabel: response.currentTableLabel,
        status: response.status,
        batchNo: response.batchNo,
        guestSessionToken: response.guestSessionToken ?? null,
      });
      setCart([]);
      setTakeawayNote('');
      setAddonIsTakeawayBatch(false);
      writeStoredDraftCart(token, []);
      void queryClient.invalidateQueries({ queryKey: ['public-menu', token] });
      if (response.autoJoined) {
        const joinedDate = response.joinedOrderCreatedAt
          ? new Date(response.joinedOrderCreatedAt)
          : new Date();
        const joinedTime = Number.isNaN(joinedDate.getTime())
          ? ''
          : joinedDate.toLocaleTimeString('vi-VN', {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Asia/Ho_Chi_Minh',
            });
        notify('qr.groupJoin.autoJoined', {
          variant: 'success',
          vars: {
            tableLabel: response.currentTableLabel,
            createdAt: joinedTime,
            batchNo: response.batchNo,
          },
        });
      } else {
        notify('qr.order.submitSuccess', {
          variant: 'success',
          vars: { batchNo: response.batchNo, tableLabel: response.currentTableLabel },
        });
      }
    } catch (err) {
      clearSubmittingAddon();
      const apiErr = err instanceof ApiClientError ? err : null;
      if (apiErr?.code === ErrorCodes.QR_SESSION_REDIRECTED) {
        const rawRedirect = (apiErr.details as { redirect?: unknown } | undefined)?.redirect;
        const parsedRedirect = PublicMenuRedirectSchema.safeParse(rawRedirect);
        if (parsedRedirect.success) {
          const redirect = parsedRedirect.data;
          const noticeTitle =
            apiErr.message ||
            `Đơn hàng của bạn vừa được chuyển sang ${redirect.targetTableLabel}. Vui lòng bấm Gửi lại để xác nhận.`;
          setCartSheetOpen(false);
          performTargetNavigation({
            targetQrToken: redirect.targetQrToken,
            targetOrderMode: redirect.targetOrderMode,
            targetOrderId: redirect.targetOrderId,
            targetTableLabel: redirect.targetTableLabel,
            guestSessionToken: redirect.guestSessionToken,
            noticeTitle,
            noticeVariant: 'warning',
            openCartSheet: true,
          });
          return;
        }
      }
      if (
        apiErr !== null &&
        (apiErr.code === 'QR_WIFI_REQUIRED' ||
          apiErr.code === 'QR_GEO_REQUIRED' ||
          apiErr.code === 'QR_GEO_OUT_OF_RANGE' ||
          apiErr.statusCode === 403 ||
          apiErr.statusCode === 404 ||
          apiErr.statusCode === 409 ||
          apiErr.statusCode === 422)
      ) {
        void queryClient.invalidateQueries({ queryKey: ['public-menu', token] });
      }
      if (apiErr?.code === ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED) {
        setCartSheetOpen(false);
        setOccupiedChoiceOpen(true);
        return;
      }
      if (apiErr?.code === ErrorCodes.QR_SUBMISSION_CONFLICT) {
        clearPendingSubmissionId(token);
      }
      if (apiErr?.code === ErrorCodes.POS_ORDER_DETACHED_FOR_CHECKOUT) {
        notify('qr.status.orderDetached', { variant: 'warning' });
        return;
      }
      if (apiErr?.code === ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER) {
        const errDetails = (
          apiErr.details as
            | { items?: Array<{ itemIndex?: number; modifierName?: string; extraPrice?: number }> }
            | undefined
        )?.items;
        if (Array.isArray(errDetails)) {
          const nextKeys = new Set<string>();
          const nextMsgs = new Map<string, string>();
          for (const detail of errDetails) {
            if (
              typeof detail.itemIndex === 'number' &&
              detail.itemIndex >= 0 &&
              detail.itemIndex < cart.length
            ) {
              const targetLine = cart[detail.itemIndex]!;
              nextKeys.add(targetLine.key);
              const existingMsg = nextMsgs.get(targetLine.key);
              const modLabel = detail.modifierName ?? 'tuỳ chọn trả phí';
              nextMsgs.set(
                targetLine.key,
                existingMsg
                  ? `${existingMsg}, "${modLabel}"`
                  : `Ghi chú có "${modLabel}" chưa chọn ở mục Tuỳ chọn`,
              );
            }
          }
          setNoteErrorCartKeys(nextKeys);
          setNoteErrorMessagesByKey(nextMsgs);
        }
        setCartSheetOpen(true);
        notify('qr.noteGuard.serverRejected', { variant: 'destructive' });
        return;
      }
      const resolvedErr = resolveErrorMessage('qr.order.submitError', err);
      notify('qr.order.submitError', {
        variant: 'destructive',
        vars: { reason: resolvedErr.description ?? (err instanceof Error ? err.message : 'Vui lòng thử lại') },
      });
    }
  };

  if (isPending || (menuData?.redirect && normalizeQrToken(menuData.redirect.targetQrToken) !== token)) {
    return <PageSkeleton variant="qr" label={resolveMessage('qr.loading.menu').title} />;
  }
  if (qrRotated) {
    return (
      <div data-qr-table-name={isTakeaway ? 'Mang về' : resolvedTableName}>
        <QrRotatedLockScreen />
      </div>
    );
  }
  if (qrSecurityBlock) {
    return (
      <div data-qr-table-name={isTakeaway ? 'Mang về' : resolvedTableName}>
        <QrSecurityLockScreen
          securityBlock={qrSecurityBlock}
          gpsErrorMsg={gpsErrorMsg}
          isLocatingGuestGps={isLocatingGuestGps}
          onRequestGuestGps={handleRequestGuestGps}
          onRetryMenu={() => void refetch()}
        />
      </div>
    );
  }
  if (!menuData) {
    const apiErr = error instanceof ApiClientError ? error : null;
    const isInvalidQrStatus =
      !error || (apiErr !== null && (apiErr.statusCode === 404 || apiErr.statusCode === 400));
    const invalidQrCopy = resolveMessage('qr.lock.invalidQr');

    return (
      <SystemErrorView
        variant="guest"
        error={error}
        statusKeyOverride={isInvalidQrStatus ? '404' : undefined}
        titleOverride={isInvalidQrStatus ? invalidQrCopy.title : undefined}
        descriptionOverride={
          isInvalidQrStatus ? (invalidQrCopy.description || undefined) : undefined
        }
        onRetry={() => void refetch()}
        testId="qr-order-error-screen"
      />
    );
  }

  const unavailableWarningTitle = hasUnavailableCartItem
    ? resolveMessage('qr.cart.unavailableItem', { names: unavailableCartNames.join(', ') }).title
    : null;
  const fallbackBottomPx =
    hasActiveOrder && hasCartItems
      ? isAddonForDineIn
        ? 210
        : 168
      : hasFloatingBar
        ? 88
        : 16;

  return (
    <div
      data-qr-wallpaper={settings.qr.backgroundPatternEnabled ? 'enabled' : 'disabled'}
      className={
        settings.qr.backgroundPatternEnabled
          ? 'min-h-screen w-full qr-food-wallpaper text-foreground'
          : 'min-h-screen w-full bg-background text-foreground'
      }
    >
    <div
      ref={qrRootRef}
      data-qr-order-root="true"
      data-qr-table-name={isTakeaway ? 'Mang về' : resolvedTableName}
      style={{
        paddingBottom: hasFloatingBar
          ? `calc(var(--qr-bottom-bar-height, ${fallbackBottomPx}px) + var(--app-visual-bottom-inset) + 4px)`
          : '16px',
      }}
      className="mx-auto min-h-screen max-w-md md:max-w-2xl lg:max-w-3xl text-foreground"
    >
      <QrOrderHeader
        qrLogoUrl={qrLogoUrl}
        qrStoreName={qrStoreName}
        qrSubtitle={qrSubtitle}
        resolvedTableName={resolvedTableName}
        welcomeMessage={settings.qr.welcomeMessage}
        isTakeaway={isTakeaway}
        isReconnecting={isReconnecting}
        ephemeralNotices={ephemeralNotices}
        endedState={endedState}
        addonAutoCancelNotice={addonAutoCancelNotice}
        activeOrder={activeOrder}
        activeOrderId={activeOrderId}
        orderStatus={orderStatus}
        isJoinCurrentAvailable={isJoinCurrentAvailable}
        isJoiningCurrent={isJoiningCurrent}
        groupJoinBannerCreatedAt={
          isGroupJoinWindowActive ? (activeOrderHint?.createdAt ?? null) : null
        }
        effectiveQrPreference={effectiveQrPreference}
        effectiveQrTheme={effectiveQrTheme}
        systemMode={systemMode}
        onChangeGuestTheme={setGuestThemeChoice}
        onDismissEphemeralNotice={dismissEphemeralNotice}
        onStartNewOrderSession={() => startNewOrderSession(isTakeaway ? 'Mang về' : menuData.table.tableName)}
        onDismissAddonAutoCancelNotice={dismissAddonAutoCancelNotice}
        onJoinCurrentOrder={() => void handlePreviewCurrentOrder('header')}
      />

      <main className="space-y-3 p-3 sm:p-4">
        {!isTakeaway && activeOrder && isDetachedReadOnly ? (
          <QrDetachedCheckoutBanner
            activeOrder={activeOrder}
            resolvedTableName={resolvedTableName}
            onOpenPlacedOrders={() => setPlacedOrdersSheetOpen(true)}
            onStartNewOrderSession={() => startNewOrderSession(menuData.table.tableName)}
          />
        ) : null}

        {isHeldPaidDineIn && activeOrder ? (
          <div
            data-testid="qr-dinein-held-paid-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-teal-500/40 bg-teal-500/10 px-3.5 py-2.5 text-xs text-teal-950 dark:text-teal-100 shadow-xs"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-extrabold">
                Đơn #{activeOrder.orderCode} đã thanh toán ({activeOrder.totalAmount.toLocaleString('vi-VN')} đ) · Đang giữ bàn
              </p>
              <p className="text-[11px] opacity-90">
                Bạn vẫn có thể gọi thêm món cùng bàn (món gọi thêm sẽ tính thành hoá đơn mới).
              </p>
            </div>
            <button
              type="button"
              data-testid="qr-dinein-held-view-orders-btn"
              onClick={() => setPlacedOrdersSheetOpen(true)}
              className="shrink-0 rounded-lg border border-teal-600/40 bg-background px-2.5 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-500/10 dark:text-teal-200"
            >
              Xem đơn đã gửi
            </button>
          </div>
        ) : null}

        {isTakeaway && activeOrder ? (
          <QrTakeawayTicketCard
            activeOrder={activeOrder}
            resolvedTableName={resolvedTableName}
            placedTotalQty={placedTotalQty}
            takeawayKitchenProgress={takeawayKitchenProgress}
            onOpenPlacedOrders={() => setPlacedOrdersSheetOpen(true)}
            onStartNewOrderSession={
              isTakeawayWaitingPickup
                ? () => startNewOrderSession(menuData?.table.tableName ?? 'Mang về')
                : undefined
            }
          />
        ) : null}

        <QrMenuBrowser
          menuLayout={effectiveMenuLayout}
          onChangeMenuLayout={handleChangeMenuLayout}
          filteredProducts={filters.filteredProducts}
          groupedCategorySections={filters.groupedCategorySections}
          searchQuery={filters.searchQuery}
          menuSearch={filters.menuSearch}
          stationTabs={filters.stationTabs}
          effectiveStationFilter={filters.effectiveStationFilter}
          visibleCategories={filters.visibleCategories}
          effectiveCategoryFilter={filters.effectiveCategoryFilter}
          cartQtyByProductId={cartQtyByProductId}
          hasBottomFloatingBar={Boolean(activeOrder || cart.length > 0)}
          onSelectStation={(station) => {
            filters.setStationFilter(station);
            filters.setCategoryFilter('ALL');
          }}
          onSelectCategory={filters.setCategoryFilter}
          onProductClick={handleProductClick}
        />
      </main>

      <QrFloatingActionBars
        activeOrder={activeOrder}
        cartLength={cart.length}
        placedTotalQty={placedTotalQty}
        cartCount={cartCount}
        cartTotal={cartTotal}
        hasUnavailableCartItem={hasUnavailableCartItem}
        unavailableWarningTitle={unavailableWarningTitle}
        isAddonForDineIn={isAddonForDineIn}
        addonIsTakeawayBatch={addonIsTakeawayBatch}
        resolvedActiveOrderId={resolvedActiveOrderId}
        isSubmitting={submitMutation.isPending}
        isPaidLocked={isPaidLocked}
        isTakeawayWaitingPickup={isTakeawayWaitingPickup}
        isDetachedReadOnly={isDetachedReadOnly}
        onAddonModeChange={setAddonIsTakeawayBatch}
        onOpenPlacedOrders={() => setPlacedOrdersSheetOpen(true)}
        onOpenCart={() => setCartSheetOpen(true)}
        onSubmitOrder={() => void handleSubmitOrder()}
      />

      <QrPlacedOrdersSheet
        open={placedOrdersSheetOpen}
        onOpenChange={(nextOpen) => {
          setPlacedOrdersSheetOpen(nextOpen);
          if (!nextOpen) setPendingJoinPreview(null);
        }}
        activeOrder={sheetActiveOrder}
        resolvedTableName={resolvedTableName}
        isTakeaway={isTakeaway}
        placedTotalQty={sheetPlacedTotalQty}
        placedBatches={sheetPlacedBatches}
        isJoinPreview={Boolean(pendingJoinPreview)}
        onConfirmJoinPreview={() => void handleConfirmJoinPreview()}
        onDeclineJoinPreview={handleDeclineJoinPreview}
      />

      <QrCartSheet
        open={cartSheetOpen}
        onOpenChange={setCartSheetOpen}
        resolvedTableName={resolvedTableName}
        cartCount={cartCount}
        cartTotal={cartTotal}
        reconciledCart={reconciledCart}
        hasUnavailableCartItem={hasUnavailableCartItem}
        hasPriceChangedCartItem={hasPriceChangedCartItem}
        unavailableWarningTitle={unavailableWarningTitle}
        priceChangedTitle={resolveMessage('qr.cart.priceChanged').title}
        isTakeaway={isTakeaway}
        resolvedActiveOrderId={resolvedActiveOrderId}
        takeawayNote={takeawayNote}
        isAddonForDineIn={isAddonForDineIn}
        addonIsTakeawayBatch={addonIsTakeawayBatch}
        isSubmitting={submitMutation.isPending}
        isPaidLocked={isPaidLocked}
        isTakeawayWaitingPickup={isTakeawayWaitingPickup}
        isDetachedReadOnly={isDetachedReadOnly}
        onClearCart={() => setCart([])}
        onUpdateQuantity={handleUpdateCartQuantity}
        onRemoveItem={handleRemoveCartItem}
        onTakeawayNoteChange={setTakeawayNote}
        onAddonModeChange={setAddonIsTakeawayBatch}
        onSubmitOrder={() => void handleSubmitOrder()}
        cartProductsForNoteGuard={cartProductsForNoteGuard}
        standaloneAddonProducts={standaloneAddonProducts}
        onQuickAddStandaloneProduct={handleQuickAddStandaloneProduct}
        onEditItem={handleEditCartItem}
        noteErrorCartKeys={noteErrorCartKeys}
        noteErrorMessagesByKey={noteErrorMessagesByKey}
      />

      <QrOccupiedTableChoiceSheet
        open={occupiedChoiceOpen}
        onOpenChange={setOccupiedChoiceOpen}
        tableName={menuData.table.tableName}
        cartCount={cartCount}
        isSubmitting={submitMutation.isPending}
        isJoining={isJoiningCurrent}
        canJoinCurrent={isJoinCurrentAvailable}
        isHeldAfterPayment={Boolean(menuData?.table.isHeldAfterPayment)}
        activeOrderHint={activeOrderHint}
        onSelectNewGuest={() => void handleSubmitOrder('NEW_GUEST')}
        onSelectJoinCurrent={() => void handleSubmitOrder('JOIN_CURRENT')}
        onInspectCurrentOrder={() => void handlePreviewCurrentOrder('choice-sheet')}
      />

      <ModifierSelectorSheet
        product={selectingProduct}
        open={Boolean(selectingProduct)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectingProduct(null);
            setEditingCartKey(null);
            if (reopenCartAfterEdit) {
              setReopenCartAfterEdit(false);
              setCartSheetOpen(true);
            }
          }
        }}
        onConfirm={handleConfirmModifier}
        initialQuantity={editingCartLine?.quantity}
        initialModifiers={editingCartLine?.modifiers}
        initialItemNote={editingCartLine?.itemNote}
        confirmLabel={editingCartLine ? 'Cập nhật món' : undefined}
      />
    </div>
    </div>
  );
}
