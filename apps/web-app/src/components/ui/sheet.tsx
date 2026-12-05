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
}

const SWIPE_DISMISS_DISTANCE_PX = 90;
const SWIPE_QUICK_FLICK_DISTANCE_PX = 40;
const SWIPE_QUICK_FLICK_MAX_MS = 260;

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
    const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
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

    const resetTransform = React.useCallback((animate: boolean) => {
      const el = internalRef.current;
      if (!el) return;
      el.style.transition = animate ? 'transform 180ms ease-out' : '';
      el.style.transform = '';
    }, []);

    const finishSwipe = React.useCallback(
      (shouldEvaluateDismiss: boolean) => {
        const state = swipeStateRef.current;
        if (!state.active) return;
        const { offsetY, startTime } = state;
        const elapsed = Math.max(1, Date.now() - startTime);
        const isQuickFlick =
          offsetY >= SWIPE_QUICK_FLICK_DISTANCE_PX && elapsed <= SWIPE_QUICK_FLICK_MAX_MS;

        state.active = false;
        state.offsetY = 0;
        state.direction = 'cancelled';
        resetTransform(true);

        if (
          shouldEvaluateDismiss &&
          (offsetY >= SWIPE_DISMISS_DISTANCE_PX || isQuickFlick)
        ) {
          closeButtonRef.current?.click();
        }
      },
      [resetTransform],
    );

    const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchStart?.(event);
      if (side !== 'bottom' || event.defaultPrevented || event.touches.length !== 1) return;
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
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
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
        const el = internalRef.current;
        if (el) {
          el.style.transition = 'none';
          el.style.transform = nextOffset > 0 ? `translateY(${nextOffset}px)` : '';
        }
      }
    };

    const handleTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchEnd?.(event);
      finishSwipe(true);
    };

    const handleTouchCancel = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchCancel?.(event);
      finishSwipe(false);
    };

    const handleDragHandlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
      if (side !== 'bottom' || event.pointerType === 'touch' || event.button !== 0) return;
      const startY = event.clientY;
      const startTime = Date.now();
      let latestOffset = 0;

      const onPointerMove = (moveEvent: PointerEvent) => {
        latestOffset = Math.max(0, moveEvent.clientY - startY);
        const el = internalRef.current;
        if (el) {
          el.style.transition = 'none';
          el.style.transform = latestOffset > 0 ? `translateY(${latestOffset}px)` : '';
        }
      };

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        resetTransform(true);
        const elapsed = Math.max(1, Date.now() - startTime);
        const isQuickFlick =
          latestOffset >= SWIPE_QUICK_FLICK_DISTANCE_PX && elapsed <= SWIPE_QUICK_FLICK_MAX_MS;
        if (latestOffset >= SWIPE_DISMISS_DISTANCE_PX || isQuickFlick) {
          closeButtonRef.current?.click();
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    };

    return (
      <SheetPortal>
        <SheetOverlay />
        <DialogPrimitive.Content
          ref={setMergedRef}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchCancel}
          className={cn(
            'fixed z-50 flex flex-col gap-4 bg-background p-4 sm:p-6 shadow-2xl transition ease-in-out',
            side === 'right' && 'inset-y-0 right-0 h-full w-full max-w-lg border-l',
            side === 'left' && 'inset-y-0 left-0 h-full w-full max-w-lg border-r',
            side === 'top' && 'inset-x-0 top-0 border-b',
            side === 'bottom' && 'inset-x-0 bottom-0 border-t',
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
            className="absolute right-2.5 top-2.5 sm:right-4 sm:top-4 inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-md opacity-75 transition-opacity hover:bg-accent hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring touch-ui:right-2 touch-ui:top-2 touch-ui:h-11 touch-ui:w-11"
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

export function SheetHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col space-y-2 text-left', className)} {...props} />;
}

export function SheetFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('mt-auto flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2', className)}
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
