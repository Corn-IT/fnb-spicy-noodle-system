import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import * as React from 'react';

import { isEventFromToastViewport } from '@/components/ui/toast';
import { cn } from '@/utils/cn';

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;
export const SheetPortal = DialogPrimitive.Portal;

export const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-50 bg-black/60 backdrop-blur-sm transition-opacity',
      className,
    )}
    {...props}
  />
));
SheetOverlay.displayName = DialogPrimitive.Overlay.displayName;

export interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  side?: 'right' | 'left' | 'top' | 'bottom';
  /** Edge-to-edge layout without outer wrapper padding/gap; pair with flush Header/Body/Footer. */
  flush?: boolean;
}

const SWIPE_DISMISS_MIN_PX = 130;
const SWIPE_DISMISS_HEIGHT_RATIO = 0.28;
const SWIPE_QUICK_FLICK_MIN_PX = 85;
const SWIPE_QUICK_FLICK_MIN_VELOCITY = 0.75; // px/ms

function findScrollableAncestor(
  target: EventTarget | null,
  boundary: HTMLElement | null,
): HTMLElement | null {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function isEditableSwipeTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  SheetContentProps
>(
  (
    {
      side = 'right',
      flush = false,
      className,
      children,
      onPointerDownOutside,
      onInteractOutside,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
      ...props
    },
    ref,
  ) => {
    const internalRef = React.useRef<HTMLDivElement | null>(null);
    const overlayRef = React.useRef<HTMLDivElement | null>(null);
    const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
    const isDismissingRef = React.useRef(false);
    const cleanupTimersRef = React.useRef<number[]>([]);
    const swipeStateRef = React.useRef<{
      active: boolean;
      startX: number;
      startY: number;
      startTime: number;
      offsetY: number;
      scrollableEl: HTMLElement | null;
      direction: 'pending' | 'vertical' | 'cancelled';
    }>({
      active: false,
      startX: 0,
      startY: 0,
      startTime: 0,
      offsetY: 0,
      scrollableEl: null,
      direction: 'cancelled',
    });

    const clearScheduledTimers = React.useCallback(() => {
      for (const tid of cleanupTimersRef.current) {
        window.clearTimeout(tid);
      }
      cleanupTimersRef.current = [];
    }, []);

    React.useEffect(() => () => clearScheduledTimers(), [clearScheduledTimers]);

    const setMergedRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        internalRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref],
    );

    const clearInlineStyles = React.useCallback(() => {
      const el = internalRef.current;
      const overlay = overlayRef.current;
      if (el) {
        el.style.transition = '';
        el.style.transform = '';
      }
      if (overlay) {
        overlay.style.transition = '';
        overlay.style.opacity = '';
        overlay.style.pointerEvents = '';
      }
    }, []);

    const applyDragVisuals = React.useCallback((offsetY: number) => {
      const el = internalRef.current;
      const overlay = overlayRef.current;
      if (el) {
        el.style.transition = 'none';
        el.style.transform = offsetY > 0 ? `translateY(${offsetY}px)` : '';
      }
      if (overlay) {
        const sheetHeight = el ? el.getBoundingClientRect().height : 0;
        const fadeDistance = Math.max(sheetHeight * 1.1, 300);
        const nextOpacity = Math.max(0.15, 1 - offsetY / fadeDistance);
        overlay.style.transition = 'none';
        overlay.style.opacity = offsetY > 0 ? String(nextOpacity) : '';
      }
    }, []);

    const springBack = React.useCallback(() => {
      clearScheduledTimers();
      const el = internalRef.current;
      const overlay = overlayRef.current;
      if (el) {
        el.style.transition = 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = 'translateY(0px)';
      }
      if (overlay) {
        overlay.style.transition = 'opacity 240ms ease-out';
        overlay.style.opacity = '1';
      }
      const tid = window.setTimeout(() => {
        if (!isDismissingRef.current && !swipeStateRef.current.active) {
          clearInlineStyles();
        }
      }, 290);
      cleanupTimersRef.current.push(tid);
    }, [clearInlineStyles, clearScheduledTimers]);

    const animateDismiss = React.useCallback(() => {
      if (isDismissingRef.current) return;
      clearScheduledTimers();
      const el = internalRef.current;
      const overlay = overlayRef.current;
      const sheetHeight = el ? el.getBoundingClientRect().height : 0;
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const canAnimate = Boolean(el && !prefersReducedMotion && sheetHeight > 0);

      if (!canAnimate || !el) {
        clearInlineStyles();
        closeButtonRef.current?.click();
        return;
      }

      isDismissingRef.current = true;
      let completed = false;
      const finalize = () => {
        if (completed) return;
        completed = true;
        el.removeEventListener('transitionend', onTransitionEnd);
        isDismissingRef.current = false;
        clearInlineStyles();
        closeButtonRef.current?.click();
      };
      const onTransitionEnd = (event: TransitionEvent) => {
        if (event.target === el && event.propertyName === 'transform') {
          finalize();
        }
      };

      el.addEventListener('transitionend', onTransitionEnd);
      el.style.transition = 'transform 240ms cubic-bezier(0.32, 0.72, 0, 1)';
      el.style.transform = 'translateY(100%)';
      if (overlay) {
        overlay.style.transition = 'opacity 220ms ease-out';
        overlay.style.opacity = '0';
        overlay.style.pointerEvents = 'none';
      }
      const tid = window.setTimeout(finalize, 260);
      cleanupTimersRef.current.push(tid);
    }, [clearInlineStyles, clearScheduledTimers]);

    const releaseSwipe = React.useCallback(
      (offsetY: number, startTime: number, shouldEvaluateDismiss: boolean) => {
        if (!shouldEvaluateDismiss || offsetY <= 0) {
          springBack();
          return;
        }
        const el = internalRef.current;
        const sheetHeight = el ? el.getBoundingClientRect().height : 0;
        const distanceThreshold = Math.max(
          SWIPE_DISMISS_MIN_PX,
          Math.round(sheetHeight * SWIPE_DISMISS_HEIGHT_RATIO),
        );
        const elapsed = Math.max(1, Date.now() - startTime);
        const velocity = offsetY / elapsed;
        const isQuickFlick =
          offsetY >= SWIPE_QUICK_FLICK_MIN_PX && velocity >= SWIPE_QUICK_FLICK_MIN_VELOCITY;

        if (offsetY >= distanceThreshold || isQuickFlick) {
          animateDismiss();
        } else {
          springBack();
        }
      },
      [animateDismiss, springBack],
    );

    const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchStart?.(event);
      if (
        side !== 'bottom' ||
        isDismissingRef.current ||
        event.defaultPrevented ||
        event.touches.length !== 1
      ) {
        return;
      }
      if (isEditableSwipeTarget(event.target)) return;

      const scrollableEl = findScrollableAncestor(event.target, internalRef.current);
      if (scrollableEl && scrollableEl.scrollTop > 1) return;

      const touch = event.touches[0]!;
      swipeStateRef.current = {
        active: true,
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: Date.now(),
        offsetY: 0,
        scrollableEl,
        direction: 'pending',
      };
    };

    const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchMove?.(event);
      const state = swipeStateRef.current;
      if (side !== 'bottom' || !state.active || event.touches.length !== 1) return;

      const touch = event.touches[0]!;
      const dx = touch.clientX - state.startX;
      const dy = touch.clientY - state.startY;

      if (state.direction === 'pending') {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (
          dy <= 0 ||
          Math.abs(dx) > Math.abs(dy) ||
          (state.scrollableEl && state.scrollableEl.scrollTop > 1)
        ) {
          state.active = false;
          state.direction = 'cancelled';
          return;
        }
        state.direction = 'vertical';
      }

      if (state.direction === 'vertical') {
        const nextOffset = Math.max(0, dy);
        state.offsetY = nextOffset;
        applyDragVisuals(nextOffset);
      }
    };

    const finishTouchSwipe = (shouldEvaluateDismiss: boolean) => {
      const state = swipeStateRef.current;
      if (!state.active) return;
      const { offsetY, startTime } = state;
      state.active = false;
      state.offsetY = 0;
      state.direction = 'cancelled';
      releaseSwipe(offsetY, startTime, shouldEvaluateDismiss);
    };

    const handleTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchEnd?.(event);
      finishTouchSwipe(true);
    };

    const handleTouchCancel = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchCancel?.(event);
      finishTouchSwipe(false);
    };

    const handleDragHandlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
      if (
        side !== 'bottom' ||
        isDismissingRef.current ||
        event.pointerType === 'touch' ||
        event.button !== 0
      ) {
        return;
      }
      const startY = event.clientY;
      const startTime = Date.now();
      let latestOffset = 0;

      const onPointerMove = (moveEvent: PointerEvent) => {
        latestOffset = Math.max(0, moveEvent.clientY - startY);
        applyDragVisuals(latestOffset);
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        releaseSwipe(latestOffset, startTime, upEvent.type === 'pointerup');
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    };

    return (
      <SheetPortal>
        <SheetOverlay
          ref={overlayRef}
          className={side === 'bottom' ? 'animate-sheet-overlay-in' : undefined}
        />
        <DialogPrimitive.Content
          ref={setMergedRef}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchCancel}
          className={cn(
            'fixed z-50 flex flex-col bg-background shadow-2xl transition ease-in-out',
            flush ? 'gap-0 overflow-hidden p-0' : 'gap-4 p-4 sm:p-6',
            side === 'right' && 'inset-y-0 right-0 h-full h-dvh w-full max-w-lg border-l',
            side === 'right' && flush && 'sm:rounded-l-2xl',
            side === 'left' && 'inset-y-0 left-0 h-full h-dvh w-full max-w-lg border-r',
            side === 'top' && 'inset-x-0 top-0 border-b',
            side === 'bottom' && 'inset-x-0 bottom-0 border-t animate-sheet-slide-up',
            className,
          )}
          onPointerDownOutside={(event) => {
            if (isEventFromToastViewport(event)) {
              event.preventDefault();
              return;
            }
            onPointerDownOutside?.(event);
          }}
          onInteractOutside={(event) => {
            if (isEventFromToastViewport(event)) {
              event.preventDefault();
              return;
            }
            onInteractOutside?.(event);
          }}
          {...props}
        >
          {side === 'bottom' ? (
            <div
              data-testid="sheet-drag-handle"
              aria-hidden="true"
              onPointerDown={handleDragHandlePointerDown}
              className="mx-auto mt-1 mb-0.5 flex h-5 w-16 shrink-0 cursor-grab items-center justify-center touch-none active:cursor-grabbing"
            >
              <span className="h-1.5 w-11 rounded-full bg-muted-foreground/35" />
            </div>
          ) : null}
          {children}
          <DialogPrimitive.Close
            ref={closeButtonRef}
            className={cn(
              'absolute inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg opacity-75 transition-opacity hover:bg-accent hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring touch-ui:right-2 touch-ui:top-2 touch-ui:h-11 touch-ui:w-11',
              flush ? 'right-2.5 top-2.5 sm:right-3 sm:top-2.5' : 'right-2.5 top-2.5 sm:right-4 sm:top-4',
            )}
            aria-label="Đóng ngăn kéo"
          >
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </SheetPortal>
    );
  },
);
SheetContent.displayName = DialogPrimitive.Content.displayName;

export interface SheetHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  flush?: boolean;
}

export function SheetHeader({
  flush = false,
  className,
  ...props
}: SheetHeaderProps) {
  return (
    <div
      className={cn(
        'flex flex-col text-left',
        flush
          ? 'shrink-0 space-y-1 rounded-b-2xl border-b border-border/80 bg-card px-3.5 py-2.5 pr-14 shadow-2xs sm:px-4 sm:py-3 sm:pr-12 touch-ui:pr-14'
          : 'space-y-2',
        className,
      )}
      {...props}
    />
  );
}

export function SheetBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y px-3.5 py-3 sm:px-4 sm:py-3.5',
        className,
      )}
      {...props}
    />
  );
}

export interface SheetFooterProps extends React.HTMLAttributes<HTMLDivElement> {
  flush?: boolean;
}

export function SheetFooter({
  flush = false,
  className,
  ...props
}: SheetFooterProps) {
  return (
    <div
      className={cn(
        'mt-auto flex',
        flush
          ? 'shrink-0 flex-row flex-wrap items-center justify-end gap-2 rounded-t-2xl border-t border-border/80 bg-card px-3.5 py-2.5 shadow-[0_-2px_10px_rgba(0,0,0,0.04)] sm:px-4 sm:py-3 [&>button]:h-auto [&>button]:min-h-9 [&>button]:max-w-full [&>button]:whitespace-normal [&>button]:py-1.5'
          : 'flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2',
        className,
      )}
      {...props}
    />
  );
}

export const SheetTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn('text-lg font-semibold text-foreground', className)}
    {...props}
  />
));
SheetTitle.displayName = DialogPrimitive.Title.displayName;

export const SheetDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-sm text-muted-foreground', className)}
    {...props}
  />
));
SheetDescription.displayName = DialogPrimitive.Description.displayName;
