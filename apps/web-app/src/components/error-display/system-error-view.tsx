import { type StoreMessagesMap, type SystemErrorCodeKey } from '@fnb/shared';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileQuestion,
  Home,
  Lock,
  LogIn,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ServerCrash,
  ShieldAlert,
  WifiOff,
  Wrench,
} from 'lucide-react';
import * as React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import {
  normalizeClientError,
  registerActiveErrorView,
  safeErrorClass,
  resolveStaffHomeDestination,
  type ErrorAudience,
  type NormalizedClientError,
} from '@/components/error-display/error-resolver';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useStoreSettings } from '@/hooks/use-store-settings';
import {
  buildErrorSignatureKey,
  getReportedEventId,
  reportClientError,
  submitErrorStaffNote,
  subscribeReportedEvents,
} from '@/lib/error-telemetry';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';

export interface SystemErrorViewProps {
  /** 'page': full-viewport screen; 'section': nested inside AppShell; 'guest': mobile QR customer screen */
  variant?: 'page' | 'section' | 'guest';
  error?: unknown;
  statusKeyOverride?: SystemErrorCodeKey;
  titleOverride?: string;
  descriptionOverride?: string;
  recoveryHintOverride?: string;
  customMessages?: StoreMessagesMap | null;
  /** Optional extra contextual text shown below the reason (e.g. @username on 403 RBAC) */
  accountContextNote?: React.ReactNode;
  onRetry?: () => void;
  onBack?: () => void;
  onGoHome?: () => void;
  /** Preview mode disables real browser navigation when rendered inside Gallery Dialog */
  previewMode?: boolean;
  testId?: string;
  className?: string;
}

function getErrorIconAndStyle(err: NormalizedClientError) {
  switch (err.key) {
    case '403':
      return {
        Icon: ShieldAlert,
        iconBg: 'bg-rose-500/12 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400',
        badgeCls: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
    case '401':
      return {
        Icon: Lock,
        iconBg: 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
        badgeCls: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
      };
    case '404':
      return {
        Icon: FileQuestion,
        iconBg: 'bg-sky-500/12 text-sky-600 dark:bg-sky-500/20 dark:text-sky-400',
        badgeCls: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300',
      };
    case '408':
    case '504':
    case '429':
      return {
        Icon: Clock,
        iconBg: 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
        badgeCls: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
      };
    case 'NETWORK_ERROR':
      return {
        Icon: WifiOff,
        iconBg: 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
        badgeCls: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
      };
    case 'CHUNK_LOAD_ERROR':
      return {
        Icon: RefreshCw,
        iconBg: 'bg-sky-500/12 text-sky-600 dark:bg-sky-500/20 dark:text-sky-400',
        badgeCls: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300',
      };
    case '502':
    case '503':
      return {
        Icon: Wrench,
        iconBg: 'bg-orange-500/15 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300',
        badgeCls: 'border-orange-500/35 bg-orange-500/10 text-orange-800 dark:text-orange-300',
      };
    case '500':
    case 'RUNTIME_CRASH':
      return {
        Icon: ServerCrash,
        iconBg: 'bg-rose-500/12 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400',
        badgeCls: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        Icon: AlertTriangle,
        iconBg: 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
        badgeCls: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
      };
  }
}

export function SystemErrorView({
  variant = 'section',
  error,
  statusKeyOverride,
  titleOverride,
  descriptionOverride,
  recoveryHintOverride,
  customMessages,
  accountContextNote,
  onRetry,
  onBack,
  onGoHome,
  previewMode = false,
  testId = 'system-error-view',
  className,
}: SystemErrorViewProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const { settings } = useStoreSettings();

  const [showTechDetails, setShowTechDetails] = React.useState(false);
  const [copiedTrace, setCopiedTrace] = React.useState(false);
  const [noteInput, setNoteInput] = React.useState('');
  const [noteSubmitting, setNoteSubmitting] = React.useState(false);
  const [noteSubmittedText, setNoteSubmittedText] = React.useState<string | null>(null);
  const [noteError, setNoteError] = React.useState<string | null>(null);
  const copyTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(copyTimer.current), []);
  React.useEffect(() => {
    if (previewMode || variant !== 'section') return;
    return registerActiveErrorView();
  }, [previewMode, variant]);
  const [occurredAt] = React.useState(() => new Date().toISOString());

  const audience: ErrorAudience = variant === 'guest' ? 'guest' : 'staff';
  const normalized = React.useMemo(
    () =>
      normalizeClientError(error, {
        statusKeyOverride,
        titleOverride,
        reasonOverride: descriptionOverride,
        recoveryHintOverride,
        audience,
        customMessages,
        path: location.pathname,
      }),
    [
      audience,
      customMessages,
      descriptionOverride,
      error,
      location.pathname,
      location.search,
      recoveryHintOverride,
      statusKeyOverride,
      titleOverride,
    ],
  );

  const staffHome = React.useMemo(
    () => resolveStaffHomeDestination(user, settings),
    [user, settings],
  );
  const { Icon, iconBg, badgeCls } = getErrorIconAndStyle(normalized);

  const handleBack = () => {
    if (previewMode) return;
    if (onBack) {
      onBack();
      return;
    }
    if (typeof window !== 'undefined' && window.history.length > 1) {
      navigate(-1);
    } else {
      navigate(staffHome.path);
    }
  };

  const handleGoHome = () => {
    if (previewMode) return;
    if (onGoHome) {
      onGoHome();
      return;
    }
    if (normalized.key === '401' || !user) {
      navigate('/login', { state: { from: location } });
      return;
    }
    navigate(staffHome.path);
  };

  const handleRetry = () => {
    if (previewMode) return;
    if (onRetry) {
      onRetry();
      return;
    }
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  const errorClass = safeErrorClass(error);
  const browser = typeof navigator === 'undefined' ? 'Unknown' :
    navigator.userAgent.match(/(?:Edg|Chrome|Firefox|Version)\/[\d.]+/)?.[0] ?? 'Unknown';
  const entryAsset = typeof document === 'undefined' ? undefined : Array.from(document.scripts).map((script) => {
    try {
      const url = new URL(script.src, window.location.href);
      return url.origin === window.location.origin && /^\/assets\/(?:index|main)-[\w-]+\.js$/.test(url.pathname) ? url.pathname.split('/').pop() : undefined;
    } catch { return undefined; }
  }).find(Boolean);
  const safeRequestId = normalized.requestId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(normalized.requestId) ? normalized.requestId : undefined;
  const clientReportKind =
    normalized.key === 'CHUNK_LOAD_ERROR'
      ? 'CHUNK_LOAD_ERROR'
      : normalized.key === 'NETWORK_ERROR'
        ? 'NETWORK_ERROR'
        : normalized.key === '502' || normalized.key === '503' || normalized.key === '504'
          ? 'GATEWAY_ERROR'
          : 'RUNTIME_CRASH';
  const clientErrorMessage =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : normalized.reason || normalized.title;
  const signatureKey = buildErrorSignatureKey({
    kind: clientReportKind,
    pageUrl: normalized.path ?? location.pathname,
    errorMessage: clientErrorMessage,
    statusCode: normalized.statusCode ?? undefined,
    requestId: safeRequestId,
  });

  const reportedClientEventId = React.useSyncExternalStore(
    subscribeReportedEvents,
    () =>
      getReportedEventId(signatureKey) ??
      (safeRequestId ? getReportedEventId(`req:${safeRequestId}`) : undefined),
    () => undefined,
  );
  const [localReportedEventId, setLocalReportedEventId] = React.useState<string | undefined>(undefined);
  const resolvedClientEventId = reportedClientEventId ?? localReportedEventId;

  React.useEffect(() => {
    if (previewMode || safeRequestId) return;
    if (
      normalized.key !== 'RUNTIME_CRASH' &&
      normalized.key !== 'CHUNK_LOAD_ERROR' &&
      normalized.key !== 'DATA_VALIDATION_ERROR'
    ) {
      return;
    }
    if (getReportedEventId(signatureKey)) return;
    let active = true;
    void reportClientError({
      kind: clientReportKind,
      errorName: errorClass,
      errorMessage: clientErrorMessage,
      stackTrace: error instanceof Error ? error.stack : undefined,
      pageUrl: normalized.path ?? location.pathname,
      statusCode: normalized.statusCode ?? undefined,
      errorCode: normalized.errorCode ?? normalized.key,
    }).then((eventId) => {
      if (active && eventId) {
        setLocalReportedEventId(eventId);
      }
    });
    return () => {
      active = false;
    };
  }, [
    clientErrorMessage,
    clientReportKind,
    error,
    errorClass,
    location.pathname,
    normalized.errorCode,
    normalized.key,
    normalized.path,
    normalized.statusCode,
    previewMode,
    safeRequestId,
    signatureKey,
  ]);

  const staffNoteTarget = resolvedClientEventId
    ? { eventId: resolvedClientEventId }
    : safeRequestId
      ? { requestId: safeRequestId }
      : null;
  const canShowStaffNote =
    !previewMode &&
    variant !== 'guest' &&
    Boolean(user) &&
    normalized.key !== '401' &&
    staffNoteTarget !== null;

  const handleSubmitStaffNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffNoteTarget || noteSubmitting || noteSubmittedText) return;
    const trimmed = noteInput.trim();
    if (!trimmed) {
      setNoteError('Vui lòng nhập mô tả ngắn trước khi gửi.');
      return;
    }
    setNoteSubmitting(true);
    setNoteError(null);
    try {
      const res = await submitErrorStaffNote({
        ...staffNoteTarget,
        note: trimmed,
      });
      setNoteSubmittedText(res.userNote);
      setNoteInput('');
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : 'Không thể gửi ghi chú lúc này.');
    } finally {
      setNoteSubmitting(false);
    }
  };
  const handleCopyTrace = async () => {
    const traceSummary = [
      `Mã lỗi: ${normalized.key}`,
      safeRequestId ? `RequestId: ${safeRequestId}` : null,
      normalized.path ? `Path: ${normalized.path}` : null,
      `Time: ${occurredAt}`,
      `Class: ${errorClass}`,
      `Browser: ${browser}`,
      entryAsset ? `Build: ${entryAsset}` : null,
    ].filter(Boolean).join(' | ');

    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(traceSummary);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied && typeof document !== 'undefined' && document.body) {
      const textarea = document.createElement('textarea');
      textarea.value = traceSummary;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, traceSummary.length);
      try {
        copied = typeof document.execCommand === 'function' && document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        document.body.removeChild(textarea);
      }
    }
    if (copied) {
      setCopiedTrace(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedTrace(false), 2500);
    }
  };

  const wrapperCls =
    variant === 'page'
      ? 'flex min-h-screen w-full justify-center bg-background p-4 sm:p-6 text-foreground'
      : variant === 'guest'
        ? 'mx-auto flex min-h-screen w-full max-w-md justify-center bg-background p-4 text-foreground'
        : 'flex min-h-[60vh] w-full justify-center p-3 sm:p-6';

  const cardWidthCls = variant === 'guest' ? 'max-w-md' : 'max-w-xl';

  return (
    <div data-testid={testId} data-error-key={normalized.key} className={cn(wrapperCls, className)}>
      <div
        className={cn(
          'my-auto w-full rounded-2xl border bg-card p-4 sm:p-7 shadow-sm space-y-4 text-left',
          cardWidthCls,
        )}
      >
        {/* Header: Icon + Status Badge + Title */}
        <div className="flex flex-col items-center text-center space-y-3">
          <div className={cn('flex h-14 w-14 items-center justify-center rounded-2xl', iconBg)}>
            <Icon className="h-7 w-7" />
          </div>
          <Badge
            variant="outline"
            data-testid="error-status-badge"
            className={cn(
              'max-w-full whitespace-normal text-center px-2.5 py-0.5 font-mono text-xs font-bold tracking-wide',
              badgeCls,
            )}
          >
            {normalized.statusLabel}
          </Badge>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-foreground break-words">
            {normalized.title}
          </h1>
          {accountContextNote ? (
            <div className="text-xs sm:text-sm text-muted-foreground break-words">
              {accountContextNote}
            </div>
          ) : null}
        </div>

        {/* Layer 1: Reason & Actionable Recovery */}
        <div className="space-y-2.5 rounded-xl border bg-muted/40 p-3.5 sm:p-4 text-xs sm:text-sm">
          <div>
            <div className="font-semibold text-foreground mb-0.5">Vì sao lỗi này xảy ra?</div>
            <p className="text-muted-foreground leading-relaxed break-words">{normalized.reason}</p>
          </div>

          {normalized.fieldErrors.length > 0 ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-1 text-xs">
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                Chi tiết dữ liệu chưa hợp lệ:
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-amber-900/90 dark:text-amber-200/90 break-words">
                {normalized.fieldErrors.map((entry) => (
                  <li key={entry.field}>
                    <span className="font-mono font-semibold">{entry.field}</span>:{' '}
                    {entry.messages.join(', ')}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="border-t pt-2.5">
            <div className="font-semibold text-foreground mb-0.5">Hướng dẫn xử lý & Quay lại</div>
            <p className="text-muted-foreground leading-relaxed break-words">
              {normalized.recoveryHint}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        {variant === 'guest' ? (
          <div className="flex flex-col gap-2 pt-1">
            <Button
              type="button"
              data-testid="error-retry-btn"
              onClick={handleRetry}
              className="w-full min-h-11 h-auto py-2.5 px-3 font-bold gap-2 whitespace-normal text-center leading-snug"
            >
              <RefreshCw className="h-4 w-4 shrink-0" />
              <span>Tải lại thực đơn</span>
            </Button>
            <p className="text-center text-xs text-muted-foreground break-words">
              Nếu vẫn chưa mở được, vui lòng gọi nhân viên quầy hoặc quét lại mã QR đặt trên bàn.
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {(onRetry ||
              normalized.key === '500' ||
              normalized.key === '502' ||
              normalized.key === '503' ||
              normalized.key === '504' ||
              normalized.key === '408' ||
              normalized.key === '429' ||
              normalized.key === 'NETWORK_ERROR' ||
              normalized.key === 'CHUNK_LOAD_ERROR' ||
              normalized.key === 'DATA_VALIDATION_ERROR' ||
              normalized.key === 'RUNTIME_CRASH') && (
              <Button
                type="button"
                variant={normalized.key === '404' || normalized.key === '403' ? 'outline' : 'default'}
                data-testid="error-retry-btn"
                onClick={handleRetry}
                className="min-h-10 h-auto py-2 gap-1.5 whitespace-normal text-center leading-snug"
              >
                <RefreshCw className="h-4 w-4 shrink-0" />
                <span>
                  {normalized.key === 'CHUNK_LOAD_ERROR' ? 'Tải lại trang mới' : 'Thử tải lại'}
                </span>
              </Button>
            )}

            {normalized.key !== '401' ? (
              <Button
                type="button"
                variant="outline"
                data-testid="error-back-btn"
                onClick={handleBack}
                className="min-h-10 h-auto py-2 gap-1.5 whitespace-normal text-center leading-snug"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" />
                <span>Quay lại trang trước</span>
              </Button>
            ) : null}

            <Button
              type="button"
              variant={
                normalized.key === '404' || normalized.key === '403' || normalized.key === '401'
                  ? 'default'
                  : 'outline'
              }
              data-testid="error-home-btn"
              onClick={handleGoHome}
              className="min-h-10 h-auto py-2 gap-1.5 whitespace-normal text-center leading-snug"
            >
              {normalized.key === '401' || !user ? (
                <>
                  <LogIn className="h-4 w-4 shrink-0" />
                  <span>Đăng nhập lại</span>
                </>
              ) : (
                <>
                  <Home className="h-4 w-4 shrink-0" />
                  <span>Về {staffHome.label}</span>
                </>
              )}
            </Button>
          </div>
        )}

        {/* Staff-only quick note box (hidden on Guest QR & Preview) */}
        {canShowStaffNote ? (
          <div
            data-testid="error-staff-note-panel"
            className="rounded-xl border bg-muted/25 p-3.5 text-xs space-y-2"
          >
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <MessageSquarePlus className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
              <span>Báo nhanh cho kỹ thuật (tuỳ chọn)</span>
            </div>
            {noteSubmittedText ? (
              <div
                data-testid="error-staff-note-submitted"
                className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-emerald-800 dark:text-emerald-200"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-semibold">Đã ghi nhận ghi chú cho kỹ thuật viên</div>
                  <div className="break-words">&ldquo;{noteSubmittedText}&rdquo;</div>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmitStaffNote(e)} className="space-y-2">
                <textarea
                  data-testid="error-staff-note-input"
                  value={noteInput}
                  onChange={(e) => {
                    setNoteInput(e.target.value);
                    if (noteError) setNoteError(null);
                  }}
                  maxLength={500}
                  rows={2}
                  placeholder="Mô tả nhanh thao tác vừa làm trước khi gặp lỗi (tối đa 500 ký tự)..."
                  className="w-full rounded-lg border bg-background px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                {noteError ? (
                  <p className="text-[11px] font-medium text-destructive">{noteError}</p>
                ) : null}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    Hệ thống đã tự ghi nhận sự cố ({noteInput.trim().length}/500)
                  </span>
                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    data-testid="error-staff-note-submit"
                    disabled={noteSubmitting || noteInput.trim().length === 0}
                    className="h-8 gap-1.5 px-2.5 text-xs shrink-0"
                  >
                    <Send className="h-3 w-3" />
                    <span>{noteSubmitting ? 'Đang gửi...' : 'Gửi ghi chú bổ sung'}</span>
                  </Button>
                </div>
              </form>
            )}
          </div>
        ) : null}

        {/* Layer 2: Collapsible Technical Details (zero stack trace leak) */}
        <div className="border-t pt-3">
          <button
            type="button"
            data-testid="error-tech-details-toggle"
            onClick={() => setShowTechDetails((prev) => !prev)}
            className="flex min-h-10 2xl:min-h-8 w-full items-center justify-between gap-2 py-2 text-left text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <span>Chi tiết kỹ thuật (dành cho tra cứu sự cố)</span>
            {showTechDetails ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>

          {showTechDetails ? (
            <div
              data-testid="error-tech-details-panel"
              className="mt-2.5 space-y-2 rounded-lg border bg-muted/30 p-3 text-xs font-mono text-muted-foreground"
            >
              <div className="space-y-1.5">
                <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 break-all">
                  <span>Mã trạng thái:</span>
                  <span className="text-foreground font-semibold">{normalized.statusLabel}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 break-all">
                  <span>Mã hệ thống:</span>
                  <span className="text-foreground">{normalized.errorCode ?? normalized.key}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 break-all">
                  <span>Request ID:</span>
                  <span className="text-foreground">
                    {safeRequestId ?? 'Không có (Lỗi client/proxy)'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 break-all">
                  <span>Đường dẫn:</span>
                  <span className="text-foreground">{normalized.path ?? '/'}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 break-all">
                  <span>Thời điểm:</span>
                  <span className="text-foreground">{occurredAt}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 break-all">
                  <span>Loại lỗi:</span>
                  <span>{errorClass}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 break-all">
                  <span>Trình duyệt:</span>
                  <span>{browser}</span>
                </div>
                {entryAsset ? (
                  <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 break-all">
                    <span>Phiên bản:</span>
                    <span>{entryAsset}</span>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t font-sans">
                <span className="text-[11px] text-muted-foreground">
                  Stack trace & thông tin máy chủ nội bộ đã được ẩn để bảo mật.
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="error-copy-trace-btn"
                  onClick={() => void handleCopyTrace()}
                  className="h-9 2xl:h-7 px-2.5 2xl:px-2 text-xs gap-1 shrink-0"
                >
                  {copiedTrace ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copiedTrace ? 'Đã chép' : 'Sao chép mã'}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
