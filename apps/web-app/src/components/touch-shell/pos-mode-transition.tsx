import * as React from 'react';
import type { NavigateFunction } from 'react-router-dom';

import { exitAppFullscreen, requestAppFullscreen } from '@/hooks/use-fullscreen';
import { prefetchRouteChunk } from '@/lib/route-prefetch';
import { cn } from '@/utils/cn';

export type PosModeTransitionDirection = 'enter-touch' | 'exit-touch';

type TransitionPhase = 'idle' | 'covering';

interface TransitionState {
  phase: TransitionPhase;
  direction: PosModeTransitionDirection;
}

const DEFAULT_STATE: TransitionState = {
  phase: 'idle',
  direction: 'enter-touch',
};

let currentState: TransitionState = DEFAULT_STATE;
const listeners = new Set<() => void>();
let activeRunId = 0;

function setTransitionState(next: TransitionState): void {
  currentState = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): TransitionState {
  return currentState;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function waitNextFrame(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

export interface TransitionBetweenPosModesOptions {
  direction: PosModeTransitionDirection;
  targetPath: string;
  navigate: NavigateFunction;
}

/**
 * Điều phối chuyển cảnh mượt giữa POS Desktop và POS Cảm ứng:
 * 1. Kích hoạt Fullscreen (nếu hỗ trợ) ngay trong sự kiện click của người dùng.
 * 2. Che màn hình bằng lớp phủ đồng màu nền (fade 110ms) trong lúc đợi Fullscreen & chunk.
 * 3. Điều hướng trong `React.startTransition` để DOM/layout mới ổn định trước khi lộ diện.
 */
export async function transitionBetweenPosModes({
  direction,
  targetPath,
  navigate,
}: TransitionBetweenPosModesOptions): Promise<void> {
  if (typeof window === 'undefined') {
    navigate(targetPath);
    return;
  }

  const runId = ++activeRunId;
  const reduced = prefersReducedMotion();

  // Phải gọi Fullscreen API đồng bộ ngay trong event handler để trình duyệt chấp nhận user gesture.
  let fullscreenPromise: Promise<unknown> | null = null;
  if (direction === 'enter-touch') {
    if (
      typeof document !== 'undefined' &&
      !document.fullscreenElement &&
      typeof document.documentElement?.requestFullscreen === 'function'
    ) {
      fullscreenPromise = requestAppFullscreen();
    }
  } else if (typeof document !== 'undefined' && document.fullscreenElement) {
    fullscreenPromise = exitAppFullscreen();
  }

  const chunkPromise = prefetchRouteChunk(targetPath);

  if (reduced) {
    if (fullscreenPromise) {
      await Promise.race([fullscreenPromise.catch(() => false), waitMs(250)]);
    }
    await Promise.race([chunkPromise.catch(() => undefined), waitMs(300)]);
    if (runId !== activeRunId) return;
    React.startTransition(() => {
      navigate(targetPath);
    });
    return;
  }

  setTransitionState({ phase: 'covering', direction });

  const settleTasks: Promise<unknown>[] = [
    waitMs(95),
    Promise.race([chunkPromise.catch(() => undefined), waitMs(350)]),
  ];
  if (fullscreenPromise) {
    settleTasks.push(Promise.race([fullscreenPromise.catch(() => false), waitMs(350)]));
  }
  await Promise.all(settleTasks);

  if (runId !== activeRunId) return;

  React.startTransition(() => {
    navigate(targetPath);
  });

  // Đợi 2 khung hình ngắn để `useLayoutEffect` (data-pos-touch) và `ResizeObserver` hoàn tất trước khi mở màn.
  await waitNextFrame();
  await waitNextFrame();
  if (runId !== activeRunId) return;

  setTransitionState({ phase: 'idle', direction });
}

export function resetPosModeTransitionForTesting(): void {
  activeRunId += 1;
  setTransitionState(DEFAULT_STATE);
}

/** Lớp phủ chuyển cảnh toàn màn hình đồng bộ theme khi vào/thoát POS Cảm ứng. */
export function PosModeTransitionOverlay() {
  const state = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const isCovering = state.phase === 'covering';

  return (
    <div
      aria-hidden="true"
      data-testid="pos-mode-transition-overlay"
      data-phase={state.phase}
      className={cn(
        'fixed inset-0 z-[200] flex items-center justify-center bg-background transition-opacity motion-reduce:transition-none',
        isCovering
          ? 'pointer-events-auto opacity-100 duration-100 ease-out'
          : 'pointer-events-none opacity-0 duration-150 ease-in',
      )}
    >
      <div className="flex flex-col items-center gap-2 text-center select-none">
        <span className="h-7 w-7 rounded-full border-2 border-primary/30 border-t-primary animate-spin motion-reduce:animate-none" />
        <span className="text-xs font-semibold text-muted-foreground">
          {state.direction === 'enter-touch'
            ? 'Đang chuyển sang POS cảm ứng...'
            : 'Đang quay lại giao diện đầy đủ...'}
        </span>
      </div>
    </div>
  );
}
