import { AUDIT_MODULE_CONFIG, type AuditChangeEntry, type AuditLogItem } from '@fnb/shared';
import { ArrowRight, ChevronDown, ChevronUp, Info, Lock, ShieldCheck } from 'lucide-react';
import * as React from 'react';

import {
  formatDateTime,
  resolveActionBadgeClass,
} from './audit-history-format';
import { parseAuditDetail } from './audit-history-parser';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/utils/cn';

export interface AuditHistoryDetailProps {
  item: AuditLogItem | null;
  isSuperAdmin: boolean;
  canViewEmployeeDetail?: boolean;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}

function CollapsibleDiffValue({
  text,
  collapsible,
  kind,
}: {
  text: string;
  collapsible?: boolean;
  kind?: AuditChangeEntry['kind'];
}) {
  const [expanded, setExpanded] = React.useState(false);
  const display = text === '' ? 'Trống' : text;
  const lines = display.split('\n');
  const isLong = Boolean(collapsible && (lines.length > 3 || display.length > 140)) || lines.length > 6 || display.length > 280;
  const preview =
    !expanded && isLong
      ? lines.length > 3
        ? `${lines.slice(0, 3).join('\n')}…`
        : `${display.slice(0, 140).trimEnd()}…`
      : display;

  return (
    <div className="min-w-0 space-y-1">
      <div
        className={cn(
          'whitespace-pre-line break-words text-xs leading-relaxed',
          kind === 'money' && 'font-medium tabular-nums',
          display === 'Trống' && 'italic text-muted-foreground',
        )}
      >
        {preview}
      </div>
      {isLong ? (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex min-h-10 sm:min-h-8 touch-ui:min-h-11 items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-primary-text hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {expanded ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" /> Thu gọn
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" /> Xem đầy đủ ({lines.length > 1 ? `${lines.length} dòng` : `${display.length} ký tự`})
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}

export function AuditHistoryDetail({
  item,
  isSuperAdmin,
  canViewEmployeeDetail,
  onClose,
  onCloseAutoFocus,
}: AuditHistoryDetailProps) {
  const parsed = React.useMemo(
    () =>
      item
        ? parseAuditDetail(item, {
            canViewEmployeeDetail: canViewEmployeeDetail ?? (item.module !== 'EMPLOYEES' || isSuperAdmin),
          })
        : null,
    [item, isSuperAdmin, canViewEmployeeDetail],
  );

  const moduleLabel = item ? AUDIT_MODULE_CONFIG[item.module]?.moduleLabel ?? item.module : '';
  const showGroupHeading = (parsed?.groupedChanges.length ?? 0) > 1 ||
    (parsed?.groupedChanges.length === 1 && parsed.groupedChanges[0]?.group !== 'Chi tiết thay đổi');

  return (
    <Dialog open={item !== null} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      {item && parsed ? (
        <DialogContent
          flush
          className="max-w-3xl"
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            onClose();
          }}
        >
          <DialogHeader flush>
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle>Chi tiết thao tác</DialogTitle>
              <Badge variant="outline" className={cn('text-xs', resolveActionBadgeClass(item.action))}>
                {item.action}
              </Badge>
              <Badge variant="secondary" className="text-[11px]">
                {parsed.operationLabel}
              </Badge>
            </div>
            <DialogDescription className="text-xs sm:text-sm">
              {moduleLabel}
              {parsed.subject ? (
                <span className="font-medium text-foreground"> · {parsed.subject}</span>
              ) : null}
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <div className="grid grid-cols-1 gap-2 rounded-lg border bg-muted/25 p-3 text-xs sm:grid-cols-3">
              <div className="min-w-0">
                <p className="text-muted-foreground">Nhân viên</p>
                <p className="mt-0.5 break-words font-medium text-foreground">
                  {item.actorFullName}{' '}
                  <span className="font-normal text-muted-foreground">(@{item.actorUsername})</span>
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Thời gian</p>
                <p className="mt-0.5 font-medium tabular-nums text-foreground">
                  {formatDateTime(item.createdAt)}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Mã bản ghi</p>
                <p className="mt-0.5 font-medium tabular-nums text-foreground">#{item.id}</p>
              </div>
            </div>

            {isSuperAdmin && (item.ipAddress || item.deviceLabel) ? (
              <div
                data-testid={`audit-client-info-${item.id}`}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-xs text-muted-foreground"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary-text" />
                <span className="min-w-0 break-words font-medium text-foreground">
                  IP: {item.ipAddress ?? 'Không rõ'} · {item.deviceLabel ?? 'Không rõ'}
                </span>
              </div>
            ) : null}

            {parsed.reason ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs sm:text-sm">
                <span className="font-semibold text-amber-800 dark:text-amber-200">Lý do / Ghi chú: </span>
                <span className="break-words text-foreground">{parsed.reason}</span>
              </div>
            ) : null}

            {parsed.privacyRestricted ? (
              <div
                data-testid={`audit-changes-${item.id}`}
                className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5 text-sm text-muted-foreground"
              >
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <p className="font-medium text-foreground">Quyền truy cập hạn chế</p>
                  <p className="mt-0.5 text-xs">
                    Bạn không có quyền xem chi tiết thay đổi nhân sự. Chỉ Super Admin hoặc tài khoản có quyền cập nhật nhân sự mới xem được thông tin Trước / Sau.
                  </p>
                </div>
              </div>
            ) : null}

            {!parsed.privacyRestricted && parsed.hasChanges ? (
              <div data-testid={`audit-changes-${item.id}`} className="space-y-3">
                {parsed.groupedChanges.map((section) => (
                  <section key={section.group} className="overflow-hidden rounded-lg border bg-card">
                    {showGroupHeading ? (
                      <div className="border-b bg-muted/40 px-3 py-2 text-xs font-semibold text-foreground">
                        {section.group}
                      </div>
                    ) : null}

                    {/* Desktop/tablet header row */}
                    <div className="hidden grid-cols-[minmax(9rem,13rem)_1fr_1fr] border-b bg-muted/20 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:grid">
                      <span>Trường thay đổi</span>
                      <span className="pl-2">Trước</span>
                      <span className="pl-2">Sau</span>
                    </div>

                    <div className="divide-y divide-border/70">
                      {section.entries.map((entry, idx) => (
                        <div
                          key={`${entry.field}-${idx}`}
                          className="grid grid-cols-1 gap-2 px-3 py-2.5 sm:grid-cols-[minmax(9rem,13rem)_1fr_1fr] sm:items-start sm:gap-3"
                        >
                          <div className="text-xs font-semibold text-foreground break-words">
                            {entry.field}
                          </div>

                          <div className="rounded-md border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5 text-rose-900 dark:border-rose-400/25 dark:bg-rose-950/30 dark:text-rose-100">
                            <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-rose-700/80 dark:text-rose-300/80 sm:hidden">
                              Trước
                            </span>
                            <CollapsibleDiffValue
                              text={entry.from}
                              collapsible={entry.collapsible}
                              kind={entry.kind}
                            />
                          </div>

                          <div className="rounded-md border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-1.5 text-emerald-950 dark:border-emerald-400/25 dark:bg-emerald-950/30 dark:text-emerald-100">
                            <span className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700/80 dark:text-emerald-300/80 sm:hidden">
                              <ArrowRight className="h-3 w-3" /> Sau
                            </span>
                            <CollapsibleDiffValue
                              text={entry.to}
                              collapsible={entry.collapsible}
                              kind={entry.kind}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : null}

            {!parsed.privacyRestricted && parsed.hasContext ? (
              <div
                data-testid={parsed.hasChanges ? undefined : `audit-changes-${item.id}`}
                className="space-y-3"
              >
                {parsed.contextGroups.map((group) => (
                  <section key={group.group} className="overflow-hidden rounded-lg border bg-card">
                    <div className="border-b bg-muted/40 px-3 py-2 text-xs font-semibold text-foreground">
                      {group.group}
                    </div>
                    <div className="divide-y divide-border/70">
                      {group.entries.map((ctx, idx) => (
                        <div
                          key={`${ctx.label}-${idx}`}
                          className="grid grid-cols-1 gap-1 px-3 py-2 text-xs sm:grid-cols-[minmax(10rem,14rem)_1fr] sm:gap-3"
                        >
                          <span className="font-medium text-muted-foreground">{ctx.label}</span>
                          <span
                            className={cn(
                              'whitespace-pre-line break-words text-foreground',
                              ctx.kind === 'money' && 'font-semibold tabular-nums',
                              ctx.kind === 'status' && 'font-semibold',
                            )}
                          >
                            {ctx.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : null}

            {!parsed.privacyRestricted && parsed.isLegacyPartial ? (
              <div
                data-testid={!parsed.hasChanges && !parsed.hasContext ? `audit-changes-${item.id}` : undefined}
                className="flex items-start gap-2.5 rounded-lg border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground"
              >
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <p>Bản ghi trước bản nâng cấp chưa lưu ảnh chụp chi tiết Trước/Sau.</p>
              </div>
            ) : null}

            {item.summary ? (
              <details className="rounded-lg border border-border/60 bg-muted/15 px-3 py-1.5 text-xs text-muted-foreground">
                <summary className="flex min-h-10 sm:min-h-7 cursor-pointer select-none items-center font-medium hover:text-foreground">
                  Xem mô tả tóm tắt gốc
                </summary>
                <p className="mt-1 pb-1 whitespace-pre-wrap break-words text-foreground/90">{item.summary}</p>
              </details>
            ) : null}
          </DialogBody>

          <DialogFooter flush>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-10 sm:min-h-9 touch-ui:min-h-11"
              onClick={onClose}
            >
              Đóng
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
