import type { HandbookImage } from '@fnb/shared';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/utils/cn';

const MIN_SCALE = 1;
const MAX_SCALE = 3.5;
const SCALE_STEP = 0.5;

function clampScale(value: number): number {
  return Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, value)) * 100) / 100;
}

function pointerDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export interface HandbookImageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  image: HandbookImage;
  src?: string;
}

export function HandbookImageDialog({
  open,
  onOpenChange,
  image,
  src,
}: HandbookImageDialogProps) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const pinchStartRef = useRef<{ distance: number; scale: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  const clampOffset = useCallback((x: number, y: number, targetScale: number) => {
    if (targetScale <= 1) return { x: 0, y: 0 };
    const box = viewportRef.current?.getBoundingClientRect();
    const maxX = box ? Math.max(120, ((targetScale - 1) * box.width) / 2 + 80) : 400;
    const maxY = box ? Math.max(120, ((targetScale - 1) * box.height) / 2 + 80) : 400;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }, []);

  const resetZoom = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    pointersRef.current.clear();
    dragStartRef.current = null;
    pinchStartRef.current = null;
  }, []);

  useEffect(() => {
    if (!open) resetZoom();
  }, [open, resetZoom]);

  useEffect(() => {
    resetZoom();
  }, [src, resetZoom]);

  const applyScale = useCallback(
    (nextRaw: number) => {
      const next = clampScale(nextRaw);
      setScale(next);
      setOffset((prev) => clampOffset(prev.x, prev.y, next));
    },
    [clampOffset],
  );

  const handleZoomIn = () => applyScale(scale + SCALE_STEP);
  const handleZoomOut = () => applyScale(scale - SCALE_STEP);
  const handleToggleDoubleTap = () => applyScale(scale > 1.05 ? 1 : 2);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.currentTarget;
    if (typeof target.setPointerCapture === 'function') {
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Bỏ qua nếu trình duyệt không hỗ trợ capture cho loại con trỏ này.
      }
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointersRef.current.size === 2) {
      const [first, second] = [...pointersRef.current.values()];
      pinchStartRef.current = {
        distance: Math.max(1, pointerDistance(first!, second!)),
        scale,
      };
      dragStartRef.current = null;
      return;
    }

    if (pointersRef.current.size === 1) {
      if (event.pointerType === 'touch') {
        const now = Date.now();
        if (now - lastTapRef.current < 300) {
          lastTapRef.current = 0;
          handleToggleDoubleTap();
          return;
        }
        lastTapRef.current = now;
      }
      if (scale > 1) {
        dragStartRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          originX: offset.x,
          originY: offset.y,
        };
      }
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const [first, second] = [...pointersRef.current.values()];
      const currentDistance = pointerDistance(first!, second!);
      const ratio = currentDistance / pinchStartRef.current.distance;
      applyScale(pinchStartRef.current.scale * ratio);
      return;
    }

    if (dragStartRef.current && dragStartRef.current.pointerId === event.pointerId && scale > 1) {
      const dx = event.clientX - dragStartRef.current.startX;
      const dy = event.clientY - dragStartRef.current.startY;
      setOffset(clampOffset(dragStartRef.current.originX + dx, dragStartRef.current.originY + dy, scale));
    }
  };

  const handlePointerUpOrCancel = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (dragStartRef.current?.pointerId === event.pointerId) {
      dragStartRef.current = null;
    }
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    applyScale(scale + (event.deltaY < 0 ? 0.25 : -0.25));
  };

  const zoomPercent = Math.round(scale * 100);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        flush
        closeLabel="Đóng"
        className="flex max-h-[94dvh] w-[calc(100vw-0.75rem)] max-w-6xl flex-col overflow-hidden sm:w-[calc(100vw-2rem)]"
        data-testid="handbook-image-dialog"
      >
        <DialogHeader flush className="gap-1.5 pr-20 sm:pr-24">
          <DialogTitle className="text-center text-base leading-snug sm:text-lg">
            {image.alt}
          </DialogTitle>
          <div
            className="flex flex-wrap items-center justify-center gap-1.5"
            role="group"
            aria-label="Điều khiển thu phóng ảnh"
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label="Thu nhỏ ảnh"
              data-testid="handbook-zoom-out"
              disabled={scale <= MIN_SCALE}
              onClick={handleZoomOut}
              className="h-9 min-w-9 px-2.5"
            >
              <ZoomOut className="h-4 w-4" aria-hidden="true" />
            </Button>
            <span
              data-testid="handbook-zoom-level"
              className="min-w-[3.5rem] text-center text-xs font-semibold tabular-nums text-foreground"
            >
              {zoomPercent}%
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label="Phóng to thêm"
              data-testid="handbook-zoom-in"
              disabled={scale >= MAX_SCALE}
              onClick={handleZoomIn}
              className="h-9 min-w-9 px-2.5"
            >
              <ZoomIn className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label="Đặt lại thu phóng"
              data-testid="handbook-zoom-reset"
              disabled={scale === MIN_SCALE && offset.x === 0 && offset.y === 0}
              onClick={resetZoom}
              className="h-9 gap-1 px-2.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>100%</span>
            </Button>
          </div>
        </DialogHeader>

        <div
          ref={viewportRef}
          data-testid="handbook-zoom-viewport"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onDoubleClick={handleToggleDoubleTap}
          onWheel={handleWheel}
          className={cn(
            'relative flex min-h-[12rem] flex-1 select-none items-center justify-center overflow-hidden bg-muted/60 p-2 sm:min-h-[18rem] sm:p-4',
            scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in',
          )}
          style={{ touchAction: 'none' }}
        >
          {src ? (
            <img
              src={src}
              alt={image.alt}
              draggable={false}
              data-testid="handbook-zoom-image"
              data-scale={String(scale)}
              data-offset-x={String(Math.round(offset.x))}
              data-offset-y={String(Math.round(offset.y))}
              className="max-h-[58dvh] max-w-full object-contain transition-transform duration-75 will-change-transform"
              style={{
                transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
              }}
            />
          ) : null}
        </div>

        <div className="shrink-0 space-y-1 border-t bg-card px-3 py-2.5 text-center sm:px-5 sm:py-3">
          <DialogDescription className="mx-auto max-w-[62ch] max-h-20 overflow-y-auto text-center text-sm leading-relaxed text-foreground/85 sm:text-base">
            {image.caption}
          </DialogDescription>
          <p className="text-xs text-muted-foreground">
            Chạm đúp, kéo hai ngón hoặc dùng nút + / − để phóng to và kéo xem chữ nhỏ.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
