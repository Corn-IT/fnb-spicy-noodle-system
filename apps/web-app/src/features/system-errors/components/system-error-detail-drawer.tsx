import {
  classifySystemErrorCategory,
  explainSystemErrorPlainVi,
  getSystemErrorCategoryMeta,
  getSystemErrorImpactHint,
  type ErrorIssueStatus,
  type SystemErrorIssueDetailResponse,
} from '@fnb/shared';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  EyeOff,
  FileCode2,
  History,
  MessageSquareText,
  RotateCcw,
  Terminal,
  User,
} from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { cn } from '@/utils/cn';

export interface SystemErrorDetailDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail?: SystemErrorIssueDetailResponse;
  isLoading: boolean;
  isError: boolean;
  onSelectEvent: (eventId: string) => void;
  onUpdateStatus: (issueId: string, status: ErrorIssueStatus, resolvedNote?: string) => Promise<void>;
  isUpdatingStatus: boolean;
}

function formatDateTimeVn(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

function statusBadgeMeta(status: ErrorIssueStatus): { label: string; cls: string } {
  switch (status) {
    case 'RESOLVED':
      return {
        label: 'Đã sửa (RESOLVED)',
        cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      };
    case 'IGNORED':
      return {
        label: 'Bỏ qua (IGNORED)',
        cls: 'border-slate-500/35 bg-slate-500/10 text-slate-700 dark:text-slate-300',
      };
    default:
      return {
        label: 'Đang mở (OPEN)',
        cls: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
  }
}

export function SystemErrorDetailDrawer({
  open,
  onOpenChange,
  detail,
  isLoading,
  isError,
  onSelectEvent,
  onUpdateStatus,
  isUpdatingStatus,
}: SystemErrorDetailDrawerProps) {
  const [resolvedNote, setResolvedNote] = React.useState('');
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    setResolvedNote('');
    setCopiedKey(null);
  }, [detail?.issue.id, open]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const issue = detail?.issue;
  const event = detail?.selectedEvent;
  const recentEvents = detail?.recentEvents ?? [];
  const statusMeta = issue ? statusBadgeMeta(issue.status) : null;
  const category = issue
    ? classifySystemErrorCategory({
        source: issue.source,
        route: issue.route,
        errorCode: issue.errorCode,
        statusCode: issue.statusCode,
        qrTableName: event?.qrTableName ?? null,
      })
    : null;
  const categoryMeta = category ? getSystemErrorCategoryMeta(category) : null;
  const impactHint =
    issue && category
      ? getSystemErrorImpactHint({
          category,
          errorCode: issue.errorCode,
          statusCode: issue.statusCode,
          qrTableName: event?.qrTableName ?? null,
          errorMessage: event?.errorMessage ?? issue.sampleMessage,
        })
      : null;
  const plainExplanation = issue
    ? explainSystemErrorPlainVi({
        source: issue.source,
        route: issue.route,
        errorCode: issue.errorCode,
        statusCode: issue.statusCode,
        errorMessage: event?.errorMessage ?? issue.sampleMessage,
        qrTableName: event?.qrTableName ?? null,
      })
    : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        flush
        data-testid="system-error-detail-drawer"
        className="flex h-full w-full flex-col sm:max-w-2xl"
      >
        <SheetHeader flush>
          <div className="flex flex-wrap items-center gap-2">
            {statusMeta ? (
              <Badge variant="outline" className={cn('font-mono text-xs font-bold', statusMeta.cls)}>
                {statusMeta.label}
              </Badge>
            ) : null}
            {categoryMeta ? (
              <Badge variant="outline" className={cn('text-xs font-semibold', categoryMeta.badgeClass)}>
                {categoryMeta.icon} {categoryMeta.label}
              </Badge>
            ) : null}
            {issue ? (
              <Badge variant="outline" className="font-mono text-xs">
                {issue.source}
                {issue.statusCode ? ` · ${issue.statusCode}` : ''}
              </Badge>
            ) : null}
          </div>
          <SheetTitle className="min-w-0 break-words text-base sm:text-lg">
            {issue?.title ?? 'Chi tiết sự cố hệ thống'}
          </SheetTitle>
          <SheetDescription className="min-w-0 break-words text-xs">
            {issue
              ? `Xuất hiện ${issue.occurrenceCount} lần · ${issue.affectedActorCount} người/bàn · Lần cuối ${formatDateTimeVn(issue.lastSeenAt)}`
              : 'Đang tải thông tin chi tiết sự cố...'}
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4">
          {isLoading ? (
            <div className="rounded-xl border bg-muted/30 p-6 text-center text-sm text-muted-foreground">
              Đang tải dữ liệu chi tiết sự cố...
            </div>
          ) : isError || !issue || !event ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
              Không tìm thấy bản ghi sự cố hoặc sự cố đã quá hạn lưu trữ 30 ngày.
            </div>
          ) : (
            <>
              {plainExplanation ? (
                <div
                  data-testid="system-error-plain-explanation"
                  className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-3 text-xs text-sky-950 dark:text-sky-100"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">Giải thích dễ hiểu</span>
                    <Badge
                      variant="outline"
                      className={cn(
                        'text-[10px] font-semibold',
                        plainExplanation.actionTier === 'FIX_CODE'
                          ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          : plainExplanation.actionTier === 'ASSIST_USER'
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                            : 'border-slate-500/40 bg-slate-500/10 text-slate-700 dark:text-slate-300',
                      )}
                    >
                      {plainExplanation.actionLabel}
                    </Badge>
                  </div>
                  <div className="mt-1 font-semibold text-foreground">
                    {plainExplanation.headline}
                  </div>
                  <p className="mt-0.5 leading-relaxed opacity-90">
                    {plainExplanation.summary}
                  </p>
                </div>
              ) : null}
              {impactHint ? (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200">
                  <div className="font-semibold">Tác động &amp; Gợi ý xử lý</div>
                  <p className="mt-1 leading-relaxed">{impactHint}</p>
                </div>
              ) : null}
              {/* Sample Event Switcher */}
              {recentEvents.length > 0 ? (
                <div className="flex flex-col gap-1.5 rounded-xl border bg-muted/25 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <label
                    htmlFor="system-error-event-select"
                    className="flex items-center gap-1.5 text-xs font-semibold text-foreground shrink-0"
                  >
                    <History className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    <span>Mẫu sự kiện ({recentEvents.length} gần nhất):</span>
                  </label>
                  <select
                    id="system-error-event-select"
                    data-testid="system-error-sample-select"
                    value={event.id}
                    onChange={(e) => onSelectEvent(e.target.value)}
                    className="min-w-0 w-full sm:w-auto max-w-full rounded-md border bg-background px-2.5 py-1.5 text-xs text-foreground"
                  >
                    {recentEvents.map((sample, idx) => {
                      const actorText =
                        sample.actorUsername ??
                        sample.qrTableName ??
                        sample.actorType;
                      const noteMarker = sample.hasUserNote ? ' · 💬 Có ghi chú' : '';
                      return (
                        <option key={sample.id} value={sample.id}>
                          #{recentEvents.length - idx} — {formatDateTimeVn(sample.occurredAt)} · {actorText}{noteMarker}
                        </option>
                      );
                    })}
                  </select>
                </div>
              ) : null}

              {/* Error Headline & Message */}
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span className="font-bold">{event.errorName ?? 'Error'}</span>
                  {event.prismaCode ? <Badge variant="outline">Prisma {event.prismaCode}</Badge> : null}
                  {event.errorCode ? <Badge variant="outline">{event.errorCode}</Badge> : null}
                </div>
                <p className="min-w-0 break-words text-sm font-medium text-foreground">
                  {event.errorMessage}
                </p>
              </div>

              {/* Staff Note (if any) */}
              {event.userNote ? (
                <div
                  data-testid="detail-staff-note-card"
                  className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                    <span className="flex items-center gap-1.5">
                      <MessageSquareText className="h-3.5 w-3.5" />
                      Ghi chú từ {event.userNoteBy ?? 'Nhân viên'}
                    </span>
                    {event.userNoteAt ? (
                      <span className="font-normal opacity-80">{formatDateTimeVn(event.userNoteAt)}</span>
                    ) : null}
                  </div>
                  <p className="min-w-0 break-words text-sm text-amber-950 dark:text-amber-100">
                    &ldquo;{event.userNote}&rdquo;
                  </p>
                </div>
              ) : null}

              {/* 1. Context Card */}
              <div className="rounded-xl border bg-card p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-foreground">
                  <User className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  <span>1. Ngữ cảnh sự cố</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-muted-foreground">Event ID</div>
                    <div className="flex items-center gap-1.5 font-mono text-foreground min-w-0">
                      <span className="truncate">{event.id}</span>
                      <button
                        type="button"
                        onClick={() => void copyText('eventId', event.id)}
                        aria-label="Sao chép Event ID"
                        className="shrink-0 rounded p-1 hover:bg-muted"
                      >
                        {copiedKey === 'eventId' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      </button>
                    </div>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-muted-foreground">Request ID</div>
                    <div className="flex items-center gap-1.5 font-mono text-foreground min-w-0">
                      <span className="truncate">{event.requestId ?? 'Không có (Lỗi client)'}</span>
                      {event.requestId ? (
                        <button
                          type="button"
                          onClick={() => void copyText('requestId', event.requestId!)}
                          aria-label="Sao chép Request ID"
                          className="shrink-0 rounded p-1 hover:bg-muted"
                        >
                          {copiedKey === 'requestId' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-muted-foreground">Người thao tác / Bàn QR</div>
                    <div className="break-words font-medium text-foreground">
                      {event.actorUsername
                        ? `${event.actorUsername}${event.actorRole ? ` (${event.actorRole})` : ''}`
                        : event.qrTableName
                          ? `Khách QR — ${event.qrTableName}`
                          : event.actorType}
                    </div>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-muted-foreground">Thời điểm</div>
                    <div className="text-foreground">{formatDateTimeVn(event.occurredAt)}</div>
                  </div>
                  <div className="min-w-0 space-y-0.5 sm:col-span-2">
                    <div className="text-muted-foreground">Đường dẫn &amp; Handler</div>
                    <div className="font-mono break-all text-foreground">
                      {[event.method, event.path ?? event.pageUrl].filter(Boolean).join(' ')}
                      {event.handler ? ` (${event.handler})` : ''}
                    </div>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-muted-foreground">Thiết bị / Trình duyệt</div>
                    <div className="break-words text-foreground">
                      {[event.browser, event.deviceType, event.clientIp].filter(Boolean).join(' · ') || 'Không rõ'}
                    </div>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-muted-foreground">Phiên bản Build</div>
                    <div className="font-mono break-all text-foreground">
                      {event.buildVersion ?? 'Backend / Không gắn hash'}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Breadcrumbs Timeline */}
              {event.breadcrumbs && event.breadcrumbs.length > 0 ? (
                <div className="rounded-xl border bg-card p-3.5 space-y-2 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Clock className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    <span>2. Hành trình trước khi lỗi ({event.breadcrumbs.length} bước gần nhất)</span>
                  </div>
                  <ol className="space-y-1.5 font-mono">
                    {event.breadcrumbs.map((bc, idx) => (
                      <li
                        key={`${bc.at}-${idx}`}
                        className="flex flex-wrap items-baseline gap-2 rounded-md bg-muted/40 px-2.5 py-1.5"
                      >
                        <span className="text-[11px] text-muted-foreground shrink-0">
                          {formatDateTimeVn(bc.at)}
                        </span>
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                          {bc.type}
                        </Badge>
                        <span className="min-w-0 break-all text-foreground">{bc.label}</span>
                        {bc.meta ? (
                          <span className="text-[11px] text-muted-foreground">({bc.meta})</span>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}

              {/* 3. Request Payload Context */}
              {event.requestContext ? (
                <div className="rounded-xl border bg-card p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-foreground">
                      <FileCode2 className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                      <span>3. Request Payload (Đã che dữ liệu nhạy cảm)</span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs gap-1"
                      onClick={() => void copyText('payload', JSON.stringify(event.requestContext, null, 2))}
                    >
                      {copiedKey === 'payload' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      <span>Sao chép</span>
                    </Button>
                  </div>
                  <pre className="min-w-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-lg border bg-muted/40 p-2.5 font-mono text-[11px] text-foreground">
                    {JSON.stringify(event.requestContext, null, 2)}
                  </pre>
                </div>
              ) : null}

              {/* 4. Stack Trace & Component Stack */}
              {event.stackTrace || event.componentStack ? (
                <div className="rounded-xl border bg-card p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-foreground">
                      <Terminal className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                      <span>4. Stack Trace</span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs gap-1"
                      onClick={() =>
                        void copyText(
                          'stack',
                          [event.stackTrace, event.componentStack].filter(Boolean).join('\n\n'),
                        )
                      }
                    >
                      {copiedKey === 'stack' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      <span>Sao chép</span>
                    </Button>
                  </div>
                  {event.stackTrace ? (
                    <pre className="min-w-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-lg border bg-muted/40 p-2.5 font-mono text-[11px] text-foreground">
                      {event.stackTrace}
                    </pre>
                  ) : null}
                  {event.componentStack ? (
                    <pre className="min-w-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-lg border bg-muted/40 p-2.5 font-mono text-[11px] text-muted-foreground">
                      {event.componentStack}
                    </pre>
                  ) : null}
                </div>
              ) : null}

              {/* Resolution Audit Info */}
              {issue.resolvedAt && issue.resolvedNote ? (
                <div className="rounded-xl border bg-muted/30 p-3 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">Ghi chú xử lý:</span> {issue.resolvedNote} ({formatDateTimeVn(issue.resolvedAt)})
                </div>
              ) : null}
            </>
          )}
        </SheetBody>

        {issue ? (
          <SheetFooter flush className="flex-col items-stretch gap-2">
            <Input
              value={resolvedNote}
              onChange={(e) => setResolvedNote(e.target.value)}
              maxLength={500}
              placeholder="Ghi chú xử lý (vd: Đã fix null check ở commit abc123)..."
              className="h-8 text-xs"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {issue.status !== 'IGNORED' ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="system-error-ignore-btn"
                  disabled={isUpdatingStatus}
                  onClick={() => void onUpdateStatus(issue.id, 'IGNORED', resolvedNote || undefined)}
                  className="gap-1.5"
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  <span>Bỏ qua</span>
                </Button>
              ) : null}
              {issue.status !== 'OPEN' ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="system-error-reopen-btn"
                  disabled={isUpdatingStatus}
                  onClick={() => void onUpdateStatus(issue.id, 'OPEN')}
                  className="gap-1.5"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Mở lại</span>
                </Button>
              ) : null}
              {issue.status !== 'RESOLVED' ? (
                <Button
                  type="button"
                  size="sm"
                  data-testid="system-error-resolve-btn"
                  disabled={isUpdatingStatus}
                  onClick={() => void onUpdateStatus(issue.id, 'RESOLVED', resolvedNote || undefined)}
                  className="gap-1.5"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Đánh dấu Đã sửa</span>
                </Button>
              ) : null}
            </div>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
