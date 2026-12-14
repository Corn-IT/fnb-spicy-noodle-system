import { type ErrorBreadcrumb } from '@fnb/shared';

const MAX_BREADCRUMBS = 15;
const ringBuffer: ErrorBreadcrumb[] = [];
let collectorsInstalled = false;

function redactBreadcrumbPath(raw: string): string {
  const withoutQuery = raw.split('?')[0] ?? raw;
  return withoutQuery.replace(/(\/(?:q|qr)\/)[^/\s]+/gi, '$1[REDACTED]').slice(0, 240);
}

export function pushBreadcrumb(entry: Omit<ErrorBreadcrumb, 'at'> & { at?: string }): void {
  const at = (entry.at ?? new Date().toISOString()).slice(0, 40);
  const label = redactBreadcrumbPath(entry.label).trim();
  if (!label) return;

  const item: ErrorBreadcrumb = {
    at,
    type: entry.type,
    label,
    ...(entry.meta ? { meta: entry.meta.trim().slice(0, 160) } : {}),
  };

  if (ringBuffer.length >= MAX_BREADCRUMBS) {
    ringBuffer.shift();
  }
  ringBuffer.push(item);
}

export function getBreadcrumbs(): ErrorBreadcrumb[] {
  return [...ringBuffer];
}

export function clearBreadcrumbs(): void {
  ringBuffer.length = 0;
}

function extractClickLabel(target: EventTarget | null): string | null {
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return null;
  }

  const actionable = target.closest('button, a, [role="button"], [data-testid]');
  if (!actionable) return null;

  const tag = actionable.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    const testId = actionable.getAttribute('data-testid');
    return testId ? `[${tag}:${testId}]` : `[${tag}]`;
  }

  const testId = actionable.getAttribute('data-testid');
  if (testId) return testId.slice(0, 120);

  const aria = actionable.getAttribute('aria-label');
  if (aria) return aria.trim().slice(0, 120);

  const text = (actionable.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 80) : `<${tag}>`;
}

export function installBreadcrumbCollectors(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || collectorsInstalled) {
    return () => undefined;
  }
  collectorsInstalled = true;

  pushBreadcrumb({
    type: 'NAV',
    label: window.location.pathname || '/',
  });

  const handleClick = (event: MouseEvent) => {
    const label = extractClickLabel(event.target);
    if (label) {
      pushBreadcrumb({ type: 'CLICK', label });
    }
  };

  const handlePopState = () => {
    pushBreadcrumb({ type: 'NAV', label: window.location.pathname || '/' });
  };

  const origPushState = window.history.pushState.bind(window.history);
  const origReplaceState = window.history.replaceState.bind(window.history);

  window.history.pushState = (...args: Parameters<History['pushState']>) => {
    origPushState(...args);
    pushBreadcrumb({ type: 'NAV', label: window.location.pathname || '/' });
  };

  window.history.replaceState = (...args: Parameters<History['replaceState']>) => {
    origReplaceState(...args);
    pushBreadcrumb({ type: 'NAV', label: window.location.pathname || '/' });
  };

  document.addEventListener('click', handleClick, { capture: true, passive: true });
  window.addEventListener('popstate', handlePopState);

  return () => {
    collectorsInstalled = false;
    document.removeEventListener('click', handleClick, { capture: true });
    window.removeEventListener('popstate', handlePopState);
    window.history.pushState = origPushState;
    window.history.replaceState = origReplaceState;
  };
}
