import { isChunkLoadErrorMessage, resolveHttpErrorDefinition } from '@fnb/shared';
import * as React from 'react';

import { isGuestQrPathname } from '@/components/error-display/error-resolver';
import { reportClientError } from '@/lib/error-telemetry';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
}

/**
 * Top-level fallback protecting the entire React tree before/outside React Router.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const isChunk = isChunkLoadErrorMessage(error.message || '');
    void reportClientError({
      kind: isChunk ? 'CHUNK_LOAD_ERROR' : 'RUNTIME_CRASH',
      errorName: error.name || 'Error',
      errorMessage: error.message || 'Unhandled React tree crash',
      stackTrace: error.stack,
      componentStack: info.componentStack ?? undefined,
    });
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    const isChunk = isChunkLoadErrorMessage(this.state.error.message || '');
    const def = resolveHttpErrorDefinition({
      isChunkError: isChunk,
      isRuntimeError: !isChunk,
    });
    const isGuest =
      typeof window !== 'undefined' && isGuestQrPathname(window.location.pathname);

    return (
      <div
        data-testid="app-fatal-error-boundary"
        className="flex min-h-screen w-full items-center justify-center bg-background p-4 text-foreground"
      >
        <div className="w-full max-w-md rounded-2xl border bg-card p-6 shadow-md space-y-4">
          <div className="inline-flex rounded-full border border-rose-500/35 bg-rose-500/10 px-2.5 py-0.5 font-mono text-xs font-bold text-rose-700 dark:text-rose-300">
            {def.statusLabel}
          </div>
          <h1 className="text-lg font-bold">
            {isGuest ? def.guestTitle : def.defaultTitle}
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            {isGuest ? def.guestDescription : def.defaultDescription}
          </p>
          <p className="text-xs text-muted-foreground">
            {isGuest ? def.guestRecoveryHint : def.recoveryHint}
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-11 h-auto py-2 px-4 items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90 whitespace-normal text-center"
            >
              Tải lại trang
            </button>
            {!isGuest ? (
              <button
                type="button"
                onClick={() => {
                  window.location.href = '/pos';
                }}
                className="inline-flex min-h-11 h-auto py-2 px-4 items-center justify-center rounded-md border border-input bg-background text-sm font-medium hover:bg-accent whitespace-normal text-center"
              >
                Về trang chính POS
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }
}
