import {
  AUDIT_MODULE_CONFIG,
  type AuditLogItem,
  type AuditLogListResponse,
  type AuditModule,
} from '@fnb/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronLeft, ChevronRight, History, RefreshCw, Search } from 'lucide-react';
import * as React from 'react';

import { AuditTimelineSkeleton } from '@/components/loading';
import { AuditHistoryDetail } from './audit-history-detail';
import { formatCompactAuditSummary, formatDateTime, getAuditChangeCount, getAuditIdentity, resolveActionBadgeClass } from './audit-history-format';
import { Badge } from '@/components/ui/badge';
import { isToastTarget } from '@/components/ui/toast';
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
import { apiClient } from '@/lib/api-client';
import { safeStructuredClone } from '@/lib/browser-polyfills';
import { useCommitSearch } from '@/lib/use-commit-search';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';

export interface AuditHistoryDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  module: AuditModule;
  title?: string;
  initialKeyword?: string;
}

export function AuditHistoryDrawer({
  open,
  onOpenChange,
  module,
  title,
  initialKeyword,
}: AuditHistoryDrawerProps) {
  const user = useAuthStore((s) => s.user);
  const isSuperAdmin = user?.isSuperAdmin ?? false;
  const canViewEmployeeDetail = isSuperAdmin || Boolean(user?.permissions?.employees?.update);
  const moduleConfig = AUDIT_MODULE_CONFIG[module];
  const [selectedEntry, setSelectedEntry] = React.useState<AuditLogItem | null>(null);
  const detailTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const [selectedAction, setSelectedAction] = React.useState('');
  const [dropdownOpen, setDropdownOpen] = React.useState(false);
  const [keyword, setKeyword] = React.useState(initialKeyword ?? '');
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');
  const [page, setPage] = React.useState(1);
  const pageSize = 20;
  const dropdownRef = React.useRef<HTMLDivElement>(null);

  const commitKeyword = React.useCallback((nextValue: string) => {
    setKeyword(nextValue.trim());
    setPage(1);
  }, []);
  const keywordSearch = useCommitSearch(keyword, commitKeyword);

  React.useEffect(() => {
    setSelectedAction('');
    setDropdownOpen(false);
    setPage(1);
  }, [module]);

  React.useEffect(() => {
    if (!open || initialKeyword === undefined) return;
    const normalized = initialKeyword.trim();
    setSelectedAction('');
    setFromDate('');
    setToDate('');
    setKeyword(normalized);
    setPage(1);
  }, [open, initialKeyword]);

  React.useEffect(() => {
    if (!dropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (isToastTarget(event.target)) return;
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [dropdownOpen]);

  React.useEffect(() => {
    setSelectedEntry(null);
  }, [open, module, selectedAction, keyword, fromDate, toDate, page, initialKeyword]);

  const query = useQuery({
    queryKey: ['audit-logs', module, selectedAction, keyword, fromDate, toDate, page],
    queryFn: () =>
      apiClient.get<AuditLogListResponse>(`/api/v1/audit-logs/${module}`, {
        params: {
          page,
          limit: pageSize,
          action: selectedAction || undefined,
          keyword: keyword || undefined,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
        },
      }),
    enabled: open,
    placeholderData: keepPreviousData,
  });

  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = query.data?.items ?? [];

  const handleResetFilters = () => {
    setSelectedAction('');
    setDropdownOpen(false);
    keywordSearch.clear();
    setKeyword('');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const selectedActionLabel =
    moduleConfig.actions.find((opt) => opt.value === selectedAction)?.label ?? 'Tất cả';

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        flush
        className="w-full sm:max-w-3xl"
        onEscapeKeyDown={(event) => {
          // Radix installs nested layer listeners in an effect, so an early Escape can reach the drawer.
          if (selectedEntry) {
            event.preventDefault();
            setSelectedEntry(null);
            return;
          }
          if (dropdownOpen) {
            event.preventDefault();
            setDropdownOpen(false);
          }
        }}
      >
        <SheetHeader flush>
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-accent-text shrink-0" />
            <SheetTitle>
              {title ?? moduleConfig.title}
            </SheetTitle>
          </div>
          <SheetDescription>
            {moduleConfig.subtitle}
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="py-2.5 sm:py-3">
          <div className="mb-3 space-y-2.5 border-b border-border/80 pb-3">
            <div className="flex min-h-9 items-stretch rounded-md border border-input bg-background shadow-sm focus-within:ring-1 focus-within:ring-ring">
            <div ref={dropdownRef} className="relative flex shrink-0 border-r border-input">
              <button
                type="button"
                role="combobox"
                aria-expanded={dropdownOpen}
                aria-haspopup="listbox"
                aria-label={`Bộ lọc thao tác ${moduleConfig.moduleLabel}`}
                data-testid="audit-action-filter-trigger"
                onClick={() => setDropdownOpen((prev) => !prev)}
                className="flex min-h-9 max-w-[190px] items-center justify-between gap-2 rounded-l-md bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent focus:outline-none"
              >
                <span className="truncate">{selectedActionLabel}</span>
                <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform', dropdownOpen && 'rotate-180')} />
              </button>
              {dropdownOpen ? (
                <div
                  role="listbox"
                  aria-label={`Tuỳ chọn thao tác ${moduleConfig.moduleLabel}`}
                  className="absolute left-0 top-full z-50 mt-1 max-h-64 min-w-[200px] overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg"
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={selectedAction === ''}
                    onClick={() => {
                      setSelectedAction('');
                      setDropdownOpen(false);
                      setPage(1);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between rounded-sm px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
                      selectedAction === '' && 'bg-accent/70 font-semibold text-accent-foreground',
                    )}
                  >
                    <span>Tất cả</span>
                    {selectedAction === '' ? <Check className="h-3.5 w-3.5 shrink-0 text-accent-text" /> : null}
                  </button>
                  {moduleConfig.actions.map((opt) => {
                    const isSelected = selectedAction === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          setSelectedAction(isSelected ? '' : opt.value);
                          setDropdownOpen(false);
                          setPage(1);
                        }}
                        className={cn(
                          'flex w-full items-center justify-between rounded-sm px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
                          isSelected && 'bg-accent/70 font-semibold text-accent-foreground',
                        )}
                      >
                        <span className="truncate">{opt.label}</span>
                        {isSelected ? <Check className="h-3.5 w-3.5 shrink-0 text-accent-text" /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <div ref={keywordSearch.containerRef} className="flex flex-1 items-center">
              <div className="relative flex flex-1 items-center">
                <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-muted-foreground" />
                <input
                  {...keywordSearch.inputProps}
                  placeholder={
                    isSuperAdmin
                      ? 'Tìm theo tên, tài khoản, IP, thiết bị hoặc nội dung...'
                      : 'Tìm theo tên, tài khoản hoặc nội dung...'
                  }
                  className="h-9 w-full bg-transparent pl-8 pr-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
              </div>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleResetFilters}
                className="mr-1.5 min-h-8 shrink-0 rounded px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                Đặt lại
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>Từ</span>
              <Input
                type="date"
                value={fromDate}
                onChange={(event) => {
                  const nextFrom = event.target.value;
                  setFromDate(nextFrom);
                  if (toDate && nextFrom && toDate < nextFrom) {
                    setToDate(nextFrom);
                  }
                  setPage(1);
                }}
                className="h-8 w-36 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>Đến</span>
              <Input
                type="date"
                value={toDate}
                min={fromDate || undefined}
                onChange={(event) => {
                  const nextTo = event.target.value;
                  setToDate(fromDate && nextTo && nextTo < fromDate ? fromDate : nextTo);
                  setPage(1);
                }}
                className="h-8 w-36 text-xs"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ml-auto h-8 px-2 text-xs"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
            >
              <RefreshCw className={cn('mr-1 h-3.5 w-3.5', query.isFetching && 'animate-spin')} />
              Làm mới
            </Button>
          </div>
          </div>

          {query.isLoading ? (
            <AuditTimelineSkeleton />
          ) : query.isError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
              Không thể tải lịch sử thao tác. Vui lòng thử lại sau.
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              Chưa có lịch sử thao tác nào phù hợp với bộ lọc hiện tại.
            </div>
          ) : (
            <div
              data-testid="audit-record-list"
              className={cn(
                'overflow-x-auto rounded-lg border border-border bg-card shadow-sm transition-opacity duration-150',
                (query.isFetching || query.isPlaceholderData) && 'opacity-65',
              )}
            >
              <table className="block w-full border-collapse text-left text-sm sm:table">
                <thead className="sr-only border-b border-border bg-muted/60 text-xs font-semibold uppercase tracking-wide text-muted-foreground sm:not-sr-only sm:table-header-group">
                  <tr>
                    <th className="whitespace-nowrap px-3 py-2.5">Nhân viên</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Thời gian</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Thao tác hành động</th>
                  </tr>
                </thead>
                <tbody className="block divide-y divide-border sm:table-row-group">
                  {items.map((item: AuditLogItem) => {
                    const identity = getAuditIdentity(module, item.metadata);
                    const compactSummary = formatCompactAuditSummary(item);
                    const changeCount = getAuditChangeCount(item.metadata);
                    return (
                      <tr key={item.id} className="grid grid-cols-2 align-top transition-colors hover:bg-muted/30 sm:table-row">
                        <td className="min-w-0 break-words px-3 py-2.5">
                          <div className="font-medium text-foreground">{item.actorFullName}</div>
                          <div className="text-xs text-muted-foreground">@{item.actorUsername}</div>
                        </td>
                        <td className="px-3 py-2.5 text-xs tabular-nums text-muted-foreground sm:whitespace-nowrap">
                          {formatDateTime(item.createdAt)}
                        </td>
                        <td className="col-span-2 min-w-0 px-3 pb-2.5 sm:py-2.5">
                          <div className="flex min-w-0 flex-col items-start gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="outline" className={cn('whitespace-normal text-left', resolveActionBadgeClass(item.action))}>
                                {compactSummary}
                              </Badge>
                              {changeCount > 0 ? (
                                <Badge variant="secondary" className="text-[10px]">
                                  {changeCount} mục Trước/Sau
                                </Badge>
                              ) : null}
                            </div>
                            {identity ? <p className="w-full max-w-[min(17rem,55vw)] truncate text-xs text-muted-foreground" title={identity}>{identity}</p> : null}
                            <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs touch-ui:h-11"
                              onClick={(event) => {
                                detailTriggerRef.current = event.currentTarget;
                                setSelectedEntry(safeStructuredClone(item));
                              }}>Xem chi tiết</Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SheetBody>

        <SheetFooter flush className="justify-between text-xs text-muted-foreground">
          <span>
            Tổng {total} bản ghi • Trang {page}/{totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Trang trước"
              className="h-9 2xl:h-7 px-2.5 2xl:px-2"
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              disabled={page <= 1 || query.isFetching}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Trang sau"
              className="h-9 2xl:h-7 px-2.5 2xl:px-2"
              onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
              disabled={page >= totalPages || query.isFetching}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </SheetFooter>
        <AuditHistoryDetail
          item={selectedEntry}
          isSuperAdmin={isSuperAdmin}
          canViewEmployeeDetail={canViewEmployeeDetail}
          onClose={() => setSelectedEntry(null)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            detailTriggerRef.current?.focus();
          }} />
      </SheetContent>
    </Sheet>
  );
}

export interface AuditHistoryButtonProps {
  module: AuditModule;
  title?: string;
  label?: string;
  className?: string;
  size?: 'default' | 'sm' | 'lg' | 'icon';
}

export function AuditHistoryButton({
  module,
  title,
  label = 'Lịch sử thao tác',
  className,
  size = 'sm',
}: AuditHistoryButtonProps) {
  const [open, setOpen] = React.useState(false);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={size}
        onClick={() => setOpen(true)}
        className={cn('gap-1.5 whitespace-nowrap', className)}
      >
        <History className="h-4 w-4 shrink-0" />
        <span>{label}</span>
      </Button>
      <AuditHistoryDrawer
        open={open}
        onOpenChange={setOpen}
        module={module}
        title={title}
      />
    </>
  );
}
