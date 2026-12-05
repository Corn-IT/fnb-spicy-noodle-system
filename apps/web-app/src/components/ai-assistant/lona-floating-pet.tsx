import {
  buildModuleAwareAiSuggestions,
  getAiModuleLabel,
  resolveAiModuleFromPath,
} from '@fnb/shared';
import { Sparkles, X } from 'lucide-react';
import * as React from 'react';
import { useLocation } from 'react-router-dom';

import { isPosTouchShellPath } from '@/components/touch-shell';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { useAiAssistantStore, type AiPetCorner } from '@/stores/ai-assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';

export const PET_SIZE_DESKTOP = 64;
export const PET_SIZE_MOBILE = 54;
export const PET_DRAG_THRESHOLD_PX = 6;
export const PET_DISMISS_HIT_RADIUS_PX = 68;
export const PET_DISMISS_BOTTOM_OFFSET_PX = 24;
export const PET_DISMISS_SIZE_PX = 56;
export const PET_BUBBLE_INITIAL_DELAY_MS = 1_500;
export const PET_BUBBLE_SHOW_MS = 12_000;
export const PET_BUBBLE_REST_MS = 5 * 60 * 1000;

export interface ViewportSize {
  width: number;
  height: number;
}

export interface PetCoordinates {
  x: number;
  y: number;
  size: number;
}

function getCurrentViewport(): ViewportSize {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800 };
  }
  return {
    width: window.innerWidth || 1280,
    height: window.innerHeight || 800,
  };
}

/** Computes safe screen coordinates for pinning the Lona 3D pet to one of the 4 screen corners. */
export function computePetCornerCoordinates(
  corner: AiPetCorner,
  viewport: ViewportSize,
  isTouchRoute: boolean,
): PetCoordinates {
  const isDesktop = viewport.width >= 640;
  const size = isDesktop ? PET_SIZE_DESKTOP : PET_SIZE_MOBILE;
  const sideInset = isDesktop ? 20 : 14;
  const topInset = isTouchRoute ? 58 : 72;
  const bottomInset = isTouchRoute ? (viewport.height <= 640 ? 146 : 86) : 20;

  const isLeft = corner === 'top-left' || corner === 'bottom-left';
  const isTop = corner === 'top-left' || corner === 'top-right';

  const x = isLeft ? sideInset : Math.max(sideInset, viewport.width - size - sideInset);
  const y = isTop ? topInset : Math.max(topInset, viewport.height - size - bottomInset);

  return { x, y, size };
}

/** Clamps dragged coordinates inside viewport bounds with a small safe margin. */
export function clampPetCoordinates(
  x: number,
  y: number,
  size: number,
  viewport: ViewportSize,
): { x: number; y: number } {
  const margin = 8;
  const maxX = Math.max(margin, viewport.width - size - margin);
  const maxY = Math.max(margin, viewport.height - size - margin);
  return {
    x: Math.min(maxX, Math.max(margin, x)),
    y: Math.min(maxY, Math.max(margin, y)),
  };
}

/** Resolves which of the 4 screen corners is closest to the pet center point. */
export function resolveNearestPetCorner(
  petCenterX: number,
  petCenterY: number,
  viewport: ViewportSize,
): AiPetCorner {
  const isLeft = petCenterX < viewport.width / 2;
  const isTop = petCenterY < viewport.height / 2;
  if (isTop && isLeft) return 'top-left';
  if (isTop && !isLeft) return 'top-right';
  if (!isTop && isLeft) return 'bottom-left';
  return 'bottom-right';
}

/** Checks whether the dragged pet center overlaps the bottom-center X dismiss circle. */
export function isPointOverDismissZone(
  petCenterX: number,
  petCenterY: number,
  viewport: ViewportSize,
): boolean {
  const dismissCenterX = viewport.width / 2;
  const dismissCenterY =
    viewport.height - PET_DISMISS_BOTTOM_OFFSET_PX - PET_DISMISS_SIZE_PX / 2;
  return Math.hypot(petCenterX - dismissCenterX, petCenterY - dismissCenterY) <= PET_DISMISS_HIT_RADIUS_PX;
}

interface ActiveDragSession {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  size: number;
  isDragging: boolean;
}

/**
 * Floating draggable 3D Lona pet pinned to 1 of 4 corners.
 * Displays rotating module-aware suggestion bubbles and snaps/snoozes for 2h via bottom X target.
 */
export function LonaFloatingPet() {
  const { settings } = useStoreSettings();
  const location = useLocation();
  const accessToken = useAuthStore((state) => state.accessToken);
  const user = useAuthStore((state) => state.user);

  const isOpen = useAiAssistantStore((state) => state.isOpen);
  const petCorner = useAiAssistantStore((state) => state.petCorner);
  const petDismissedUntil = useAiAssistantStore((state) => state.petDismissedUntil);
  const openDrawer = useAiAssistantStore((state) => state.openDrawer);
  const openDrawerWithPrompt = useAiAssistantStore((state) => state.openDrawerWithPrompt);
  const setPetCorner = useAiAssistantStore((state) => state.setPetCorner);
  const dismissPetForTwoHours = useAiAssistantStore((state) => state.dismissPetForTwoHours);
  const clearPetDismissal = useAiAssistantStore((state) => state.clearPetDismissal);

  const [viewport, setViewport] = React.useState<ViewportSize>(() => getCurrentViewport());
  const [dragPos, setDragPos] = React.useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [isOverDismiss, setIsOverDismiss] = React.useState(false);
  const [isHovered, setIsHovered] = React.useState(false);
  const [bubbleCycleVisible, setBubbleCycleVisible] = React.useState(false);
  const [isBubbleDismissed, setIsBubbleDismissed] = React.useState(false);
  const [suggestionIndex, setSuggestionIndex] = React.useState(0);

  const dragSessionRef = React.useRef<ActiveDragSession | null>(null);
  const cleanupDragRef = React.useRef<(() => void) | null>(null);

  const aiConfig = settings.aiAssistant;
  const isTouchRoute = isPosTouchShellPath(location.pathname);
  const activeModule = resolveAiModuleFromPath(location.pathname);
  const activeModuleLabel = getAiModuleLabel(activeModule);
  const isSnoozed = Boolean(petDismissedUntil && petDismissedUntil > Date.now());
  const isFeatureEnabled = Boolean(accessToken && user && aiConfig.enabled && aiConfig.petEnabled);
  const isVisible = isFeatureEnabled && !isOpen && !isSnoozed;

  // Keep viewport coordinates responsive across window resize / mobile orientation changes
  React.useEffect(() => {
    const handleResize = () => {
      setViewport(getCurrentViewport());
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Automatically wake Pet right when the 2-hour snooze expires (without requiring page reload)
  React.useEffect(() => {
    if (!petDismissedUntil) return;
    const remainingMs = petDismissedUntil - Date.now();
    if (remainingMs <= 0) {
      clearPetDismissal();
      return;
    }
    const timer = window.setTimeout(() => {
      clearPetDismissal();
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [petDismissedUntil, clearPetDismissal]);

  // Disabling Pet (or master AI switch) cancels any active 2h snooze so re-enabling shows Pet immediately
  React.useEffect(() => {
    if ((!aiConfig.enabled || !aiConfig.petEnabled) && petDismissedUntil !== null) {
      clearPetDismissal();
    }
  }, [aiConfig.enabled, aiConfig.petEnabled, petDismissedUntil, clearPetDismissal]);

  const suggestions = React.useMemo(
    () =>
      buildModuleAwareAiSuggestions({
        module: activeModule,
        principal: {
          isSuperAdmin: Boolean(user?.isSuperAdmin),
          permissions: user?.permissions,
          employeeId: user?.employeeId,
        },
        geminiEnabled: aiConfig.geminiEnabled,
        localEnabled: aiConfig.localEnabled,
        limit: 6,
      }),
    [
      activeModule,
      user?.isSuperAdmin,
      user?.permissions,
      user?.employeeId,
      aiConfig.geminiEnabled,
      aiConfig.localEnabled,
    ],
  );

  // Rotate module-specific suggestion bubble: show 12s -> rest 5min -> advance to next question
  React.useEffect(() => {
    setSuggestionIndex(0);
    setBubbleCycleVisible(false);
    setIsBubbleDismissed(false);

    if (!isVisible || suggestions.length === 0 || (!aiConfig.localEnabled && !aiConfig.geminiEnabled)) {
      return;
    }

    let timerId = 0;
    let cancelled = false;

    const scheduleShowCycle = () => {
      if (cancelled) return;
      setIsBubbleDismissed(false);
      setBubbleCycleVisible(true);
      timerId = window.setTimeout(() => {
        if (cancelled) return;
        setBubbleCycleVisible(false);
        timerId = window.setTimeout(() => {
          if (cancelled) return;
          setSuggestionIndex((prev) => (prev + 1) % suggestions.length);
          scheduleShowCycle();
        }, PET_BUBBLE_REST_MS);
      }, PET_BUBBLE_SHOW_MS);
    };

    timerId = window.setTimeout(scheduleShowCycle, PET_BUBBLE_INITIAL_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [isVisible, activeModule, suggestions.length, aiConfig.localEnabled, aiConfig.geminiEnabled]);

  // Clean up any dangling pointer listeners on unmount
  React.useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
      dragSessionRef.current = null;
    };
  }, []);

  if (!isVisible) {
    return null;
  }

  const anchored = computePetCornerCoordinates(petCorner, viewport, isTouchRoute);
  const isRightSideCorner = petCorner === 'bottom-right' || petCorner === 'top-right';
  const isTopSideCorner = petCorner === 'top-left' || petCorner === 'top-right';
  const dockedStyle = {
    left: isRightSideCorner ? undefined : anchored.x,
    right: isRightSideCorner ? viewport.width - anchored.x - anchored.size : undefined,
    top: isTopSideCorner ? anchored.y : undefined,
    bottom: isTopSideCorner ? undefined : viewport.height - anchored.y - anchored.size,
  };

  const petX = dragPos ? dragPos.x : anchored.x;
  const petY = dragPos ? dragPos.y : anchored.y;
  const isBubbleOnLeftOfPet = dragPos
    ? petX + anchored.size / 2 >= viewport.width / 2
    : isRightSideCorner;
  const isBubbleBelowPet = dragPos
    ? petY + anchored.size / 2 < viewport.height / 2
    : isTopSideCorner;
  const availableBubbleSpace = isBubbleOnLeftOfPet
    ? petX - 24
    : viewport.width - (petX + anchored.size) - 24;
  const bubbleMaxWidth = Math.max(150, Math.min(285, availableBubbleSpace));

  const currentSuggestion =
    suggestions.length > 0 ? suggestions[suggestionIndex % suggestions.length] : null;
  const showBubble =
    Boolean(currentSuggestion) &&
    !isDragging &&
    !isBubbleDismissed &&
    (bubbleCycleVisible || isHovered);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const pointerId = event.pointerId;
    const captureTarget = event.currentTarget;
    try {
      captureTarget.setPointerCapture?.(pointerId);
    } catch {
      // Ignore in synthetic test environments without pointer capture
    }

    const session: ActiveDragSession = {
      pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: anchored.x,
      originY: anchored.y,
      size: anchored.size,
      isDragging: false,
    };
    dragSessionRef.current = session;

    const cleanupListeners = () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
      try {
        captureTarget.releasePointerCapture?.(pointerId);
      } catch {
        // Ignore release errors when capture is unsupported
      }
      cleanupDragRef.current = null;
      dragSessionRef.current = null;
    };

    const onWindowPointerMove = (moveEvent: PointerEvent) => {
      const active = dragSessionRef.current;
      if (!active || moveEvent.pointerId !== active.pointerId) return;

      const dx = moveEvent.clientX - active.startX;
      const dy = moveEvent.clientY - active.startY;
      if (!active.isDragging && Math.hypot(dx, dy) < PET_DRAG_THRESHOLD_PX) {
        return;
      }

      if (!active.isDragging) {
        active.isDragging = true;
        setIsDragging(true);
      }

      const currentVp = getCurrentViewport();
      const clamped = clampPetCoordinates(
        active.originX + dx,
        active.originY + dy,
        active.size,
        currentVp,
      );
      setDragPos(clamped);
      setIsOverDismiss(
        isPointOverDismissZone(
          clamped.x + active.size / 2,
          clamped.y + active.size / 2,
          currentVp,
        ),
      );
    };

    const onWindowPointerUp = (upEvent: PointerEvent) => {
      const active = dragSessionRef.current;
      if (!active || upEvent.pointerId !== active.pointerId) return;
      cleanupListeners();

      if (!active.isDragging) {
        setDragPos(null);
        setIsDragging(false);
        setIsOverDismiss(false);
        openDrawer();
        return;
      }

      const currentVp = getCurrentViewport();
      const clamped = clampPetCoordinates(
        active.originX + (upEvent.clientX - active.startX),
        active.originY + (upEvent.clientY - active.startY),
        active.size,
        currentVp,
      );
      const centerX = clamped.x + active.size / 2;
      const centerY = clamped.y + active.size / 2;
      const droppedOnDismiss = isPointOverDismissZone(centerX, centerY, currentVp);

      setDragPos(null);
      setIsDragging(false);
      setIsOverDismiss(false);

      if (droppedOnDismiss) {
        dismissPetForTwoHours();
      } else {
        setPetCorner(resolveNearestPetCorner(centerX, centerY, currentVp));
      }
    };

    const onWindowPointerCancel = (cancelEvent: PointerEvent) => {
      const active = dragSessionRef.current;
      if (!active || cancelEvent.pointerId !== active.pointerId) return;
      cleanupListeners();
      setDragPos(null);
      setIsDragging(false);
      setIsOverDismiss(false);
    };

    cleanupDragRef.current = cleanupListeners;
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openDrawer();
    }
  };

  return (
    <>
      {isDragging ? (
        <div
          data-testid="lona-pet-dismiss-zone"
          data-over-dismiss={isOverDismiss ? 'true' : 'false'}
          aria-hidden="true"
          className="pointer-events-none fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 flex-col items-center gap-1.5"
        >
          <div
            className={cn(
              'flex h-14 w-14 items-center justify-center rounded-full border-2 shadow-lg backdrop-blur-md transition-all duration-150',
              isOverDismiss
                ? 'scale-110 border-rose-500 bg-rose-500/20 text-rose-500 shadow-rose-500/25'
                : 'border-muted-foreground/50 bg-background/85 text-muted-foreground',
            )}
          >
            <X className="h-6 w-6" />
          </div>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-[11px] font-medium shadow-sm backdrop-blur-sm transition-colors',
              isOverDismiss
                ? 'bg-rose-500 text-white'
                : 'bg-background/90 text-muted-foreground border border-border/60',
            )}
          >
            Thả để tắt 2 giờ
          </span>
        </div>
      ) : null}

      <div
        data-testid="lona-floating-pet-wrapper"
        data-corner={petCorner}
        data-dragging={isDragging ? 'true' : 'false'}
        style={{
          ...(dragPos ? { left: dragPos.x, top: dragPos.y } : dockedStyle),
          width: `${anchored.size}px`,
          height: `${anchored.size}px`,
        }}
        className={cn(
          'pointer-events-none fixed z-40 select-none',
          isDragging && 'z-50 cursor-grabbing',
        )}
      >
        {showBubble && currentSuggestion ? (
          <div
            data-testid="lona-floating-pet-bubble-card"
            data-side={isBubbleOnLeftOfPet ? 'left' : 'right'}
            data-module={activeModule}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            style={{ maxWidth: `min(${bubbleMaxWidth}px, calc(100vw - 104px))` }}
            className={cn(
              'pointer-events-auto absolute z-10 w-max min-w-0 sm:min-w-[205px] max-w-[min(285px,calc(100vw_-_104px))] rounded-2xl border border-border/80 bg-card/95 shadow-lg backdrop-blur-md transition-colors hover:border-primary/50 hover:bg-card',
              isBubbleOnLeftOfPet ? 'right-[calc(100%+12px)]' : 'left-[calc(100%+12px)]',
              isBubbleBelowPet ? 'top-0' : 'bottom-1',
            )}
          >
            <button
              type="button"
              data-testid="lona-floating-pet-bubble"
              data-side={isBubbleOnLeftOfPet ? 'left' : 'right'}
              data-module={activeModule}
              onClick={(event) => {
                event.stopPropagation();
                openDrawerWithPrompt(currentSuggestion.prompt);
              }}
              className="flex w-full items-start gap-2 rounded-2xl py-2.5 pl-3 pr-10 2xl:pr-8 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
            >
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span className="min-w-0 flex-1">
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Lona · {activeModuleLabel}
                </span>
                <span className="mt-0.5 block text-xs font-medium leading-snug text-foreground line-clamp-2">
                  {currentSuggestion.prompt}
                </span>
              </span>
            </button>
            <button
              type="button"
              data-testid="lona-pet-bubble-close"
              aria-label="Đóng gợi ý"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                setIsBubbleDismissed(true);
                setBubbleCycleVisible(false);
                setIsHovered(false);
              }}
              className="absolute right-1 top-1 2xl:right-1.5 2xl:top-1.5 flex h-9 w-9 2xl:h-6 2xl:w-6 items-center justify-center rounded-full text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : null}

        <div
          role="button"
          tabIndex={0}
          data-testid="lona-floating-pet"
          aria-label="Mở Trợ lý AI Lona (kéo để đổi góc hoặc thả vào dấu X để tắt 2 giờ)"
          onPointerDown={handlePointerDown}
          onKeyDown={handleKeyDown}
          onMouseEnter={() => {
            setIsBubbleDismissed(false);
            setIsHovered(true);
          }}
          onMouseLeave={() => setIsHovered(false)}
          className={cn(
            'pointer-events-auto group relative flex h-full w-full touch-none items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70',
            isDragging ? 'cursor-grabbing' : 'cursor-grab hover:scale-105',
            isOverDismiss && 'scale-90 opacity-80',
          )}
        >
          <img
            src="/images/lona-pet-3d.png"
            alt="Lona AI Pet"
            draggable={false}
            className={cn(
              'pointer-events-none h-full w-full object-contain drop-shadow-[0_6px_12px_rgba(15,23,42,0.35)]',
              !isDragging && 'lona-pet-float',
            )}
          />
        </div>
      </div>
    </>
  );
}
