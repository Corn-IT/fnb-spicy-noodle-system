import {
  classifySystemErrorCategory,
  getSystemErrorCategoryMeta,
  type ErrorIssueStatus,
  type ListSystemErrorsQuery,
  type SystemErrorIssueSummary,
} from '@fnb/shared';
import { type ColumnDef } from '@tanstack/react-table';
import {
  AlertOctagon,
  Bug,
  CheckCircle2,
  Eye,
  MessageSquareText,
  RefreshCw,
} from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { BaseTable } from '@/components/base-table/base-table';
import { PageHeader } from '@/components/layout/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { previewResolvedToast } from '@/hooks/use-app-messages';
import {
  useSystemErrorEventDetail,
  useSystemErrorIssueDetail,
  useSystemErrorsList,
  useUpdateSystemErrorStatus,
} from '@/features/system-errors/api/system-errors.api';
import { SystemErrorDetailDrawer } from '@/features/system-errors/components/system-error-detail-drawer';
import { cn } from '@/utils/cn';

function formatRelativeTime(iso: string): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(time));
}

function getSourceBadge(source: SystemErrorIssueSummary['source']) {
  switch (source) {
    case 'API':
      return { label: 'API', cls: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300' };
    case 'WEB_STAFF':
      return { label: 'WEB POS', cls: 'border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300' };
    case 'WEB_QR':
      return { label: 'WEB QR', cls: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300' };
    case 'PROCESS':
      return { label: 'PROCESS', cls: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300' };
  }
}

function getStatusBadge(status: ErrorIssueStatus) {
  switch (status) {
    case 'RESOLVED':
      return { label: 'Đã sửa', cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' };
    case 'IGNORED':
      return { label: 'Bỏ qua', cls: 'border-slate-500/35 bg-slate-500/10 text-slate-700 dark:text-slate-300' };
    default:
      return { label: 'Đang mở', cls: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300' };
  }
}

export function SystemErrorsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkedEventId = searchParams.get('id');
  const deepLinkedIssueId = searchParams.get('issueId');

  const [filter, setFilter] = React.useState<ListSystemErrorsQuery>({
    status: 'OPEN',
    source: 'ALL',
    severity: 'ALL',
    keyword: undefined,
    page: 1,
    limit: 20,
  });

  const [selectedIssueId, setSelectedIssueId] = React.useState<string | null>(deepLinkedIssueId);
  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(deepLinkedEventId);

  React.useEffect(() => {
    if (deepLinkedEventId) {
      setSelectedEventId(deepLinkedEventId);
    }
    if (deepLinkedIssueId) {
      setSelectedIssueId(deepLinkedIssueId);
    }
  }, [deepLinkedEventId, deepLinkedIssueId]);

  const listQuery = useSystemErrorsList(filter);
  const eventDetailQuery = useSystemErrorEventDetail(selectedIssueId ? null : selectedEventId);
  const issueDetailQuery = useSystemErrorIssueDetail(selectedIssueId, selectedEventId);
  const updateStatusMutation = useUpdateSystemErrorStatus();

  const activeDetail = selectedIssueId ? issueDetailQuery.data : eventDetailQuery.data;
  const isDetailLoading = selectedIssueId ? issueDetailQuery.isLoading : eventDetailQuery.isLoading;
  const isDetailError = selectedIssueId ? issueDetailQuery.isError : eventDetailQuery.isError;
  const isDrawerOpen = Boolean(selectedIssueId || selectedEventId);

  const handleCloseDrawer = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSelectedIssueId(null);
      setSelectedEventId(null);
      if (searchParams.has('id') || searchParams.has('issueId')) {
        const next = new URLSearchParams(searchParams);
        next.delete('id');
        next.delete('issueId');
        setSearchParams(next, { replace: true });
      }
    }
  };

  const handleOpenIssue = React.useCallback((issue: SystemErrorIssueSummary) => {
    setSelectedIssueId(issue.id);
    setSelectedEventId(issue.lastEventId);
  }, []);

  const handleSelectSampleEvent = (eventId: string) => {
    if (activeDetail?.issue.id && !selectedIssueId) {
      setSelectedIssueId(activeDetail.issue.id);
    }
    setSelectedEventId(eventId);
  };

  const handleUpdateStatus = async (
    issueId: string,
    status: ErrorIssueStatus,
    resolvedNote?: string,
  ) => {
    try {
      await updateStatusMutation.mutateAsync({
        issueId,
        payload: { status, ...(resolvedNote ? { resolvedNote } : {}) },
      });
      previewResolvedToast(
        {
          title:
            status === 'RESOLVED'
              ? 'Đã đánh dấu sự cố là Đã sửa'
              : status === 'IGNORED'
                ? 'Đã chuyển sự cố sang Bỏ qua'
                : 'Đã mở lại sự cố',
          isOverridden: false,
        },
        'success',
      );
    } catch (err) {
      previewResolvedToast(
        {
          title: 'Cập nhật trạng thái thất bại',
          description: err instanceof Error ? err.message : 'Vui lòng thử lại',
          isOverridden: false,
        },
        'destructive',
      );
    }
  };

  const columns = React.useMemo<ColumnDef<SystemErrorIssueSummary, unknown>[]>(
    () => [
      {
        id: 'status',
        header: 'Trạng thái',
        size: 110,
        cell: ({ row }) => {
          const st = getStatusBadge(row.original.status);
          return (
            <Badge variant="outline" className={cn('font-mono text-[11px]', st.cls)}>
              {st.label}
            </Badge>
          );
        },
      },
      {
        id: 'source',
        header: 'Nguồn',
        size: 100,
        cell: ({ row }) => {
          const src = getSourceBadge(row.original.source);
          return (
            <Badge variant="outline" className={cn('font-mono text-[11px]', src.cls)}>
              {src.label}
            </Badge>
          );
        },
      },
      {
        id: 'title',
        header: 'Sự cố & Route',
        meta: { flex: true },
        cell: ({ row }) => {
          const item = row.original;
          const catMeta = getSystemErrorCategoryMeta(
            classifySystemErrorCategory({
              source: item.source,
              route: item.route,
              errorCode: item.errorCode,
              statusCode: item.statusCode,
            }),
          );
          return (
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className={cn('text-[10px] font-semibold', catMeta.badgeClass)}>
                  {catMeta.icon} {catMeta.label}
                </Badge>
                {item.statusCode ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-bold text-foreground">
                    {item.statusCode}
                  </span>
                ) : null}
                <span className="font-mono text-xs font-semibold text-foreground break-all">
                  {item.title}
                </span>
              </div>
              <p className="line-clamp-2 text-xs text-muted-foreground break-words">
                {item.sampleMessage}
              </p>
            </div>
          );
        },
      },
      {
        id: 'frequency',
        header: 'Tần suất',
        size: 130,
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-foreground">
                {item.occurrenceCount}x · {item.affectedActorCount} nguồn
              </div>
              {item.hasStaffNote ? (
                <Badge
                  variant="outline"
                  className="border-amber-500/35 bg-amber-500/10 text-[10px] text-amber-800 dark:text-amber-300 gap-1"
                >
                  <MessageSquareText className="h-2.5 w-2.5" />
                  Có ghi chú
                </Badge>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'lastSeenAt',
        header: 'Lần cuối',
        size: 130,
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {formatRelativeTime(row.original.lastSeenAt)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: 'Thao tác',
        size: 110,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid={`system-error-view-${row.original.id}`}
            onClick={(e) => {
              e.stopPropagation();
              handleOpenIssue(row.original);
            }}
            className="h-8 gap-1 px-2.5 text-xs"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Chi tiết</span>
          </Button>
        ),
      },
    ],
    [handleOpenIssue],
  );

  const stats = listQuery.data?.stats;
  const totalPages = listQuery.data
    ? Math.max(1, Math.ceil(listQuery.data.total / listQuery.data.limit))
    : 1;

  return (
    <div data-testid="system-errors-page" className="space-y-4">
      <PageHeader
        path="/system-errors"
        icon={<Bug className="h-5 w-5 text-sky-600 dark:text-sky-400" />}
        defaultTitle="Nhật ký Sự cố Production"
        defaultSubtitle="Theo dõi lỗi API 5xx/4xx, crash trình duyệt POS/QR và xử lý nhanh theo liên kết từ Telegram."
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void listQuery.refetch()}
            disabled={listQuery.isFetching}
            className="gap-1.5"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', listQuery.isFetching && 'animate-spin')} />
            <span>Làm mới</span>
          </Button>
        }
      />

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Nhóm đang mở</span>
            <Bug className="h-4 w-4 text-rose-500" />
          </div>
          <div className="mt-1 text-2xl font-bold text-foreground">
            {stats?.openCount ?? 0}
          </div>
        </div>
        <div className="rounded-xl border bg-card p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Nghiêm trọng (5xx/Crash)</span>
            <AlertOctagon className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-1 text-2xl font-bold text-foreground">
            {stats?.criticalOpenCount ?? 0}
          </div>
        </div>
        <div className="rounded-xl border bg-card p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Sự kiện 24h qua</span>
            <RefreshCw className="h-4 w-4 text-sky-500" />
          </div>
          <div className="mt-1 text-2xl font-bold text-foreground">
            {stats?.eventsLast24h ?? 0}
          </div>
        </div>
        <div className="rounded-xl border bg-card p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Đã đánh dấu sửa</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-1 text-2xl font-bold text-foreground">
            {stats?.resolvedCount ?? 0}
          </div>
        </div>
      </div>

      {/* Table with Filters */}
      <BaseTable
        tableId="system-errors-table"
        data={listQuery.data?.items ?? []}
        columns={columns}
        isLoading={listQuery.isLoading}
        isFetching={listQuery.isFetching}
        isPlaceholderData={listQuery.isPlaceholderData}
        emptyMessage="Không có sự cố nào khớp bộ lọc hiện tại."
        searchPlaceholder="Tìm theo Request ID, route, thông báo lỗi, nhân viên..."
        searchValue={filter.keyword ?? ''}
        onSearchChange={(keyword) =>
          setFilter((prev) => ({
            ...prev,
            keyword: keyword.trim() || undefined,
            page: 1,
          }))
        }
        onRowClick={handleOpenIssue}
        toolbarLeft={
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <select
              aria-label="Lọc trạng thái sự cố"
              data-testid="system-errors-status-filter"
              value={filter.status}
              onChange={(e) =>
                setFilter((prev) => ({
                  ...prev,
                  status: e.target.value as ListSystemErrorsQuery['status'],
                  page: 1,
                }))
              }
              className="h-9 rounded-md border bg-background px-2.5 text-xs text-foreground"
            >
              <option value="OPEN">Đang mở (OPEN)</option>
              <option value="ALL">Tất cả trạng thái</option>
              <option value="RESOLVED">Đã sửa (RESOLVED)</option>
              <option value="IGNORED">Bỏ qua (IGNORED)</option>
            </select>

            <select
              aria-label="Lọc nguồn sự cố"
              data-testid="system-errors-source-filter"
              value={filter.source}
              onChange={(e) =>
                setFilter((prev) => ({
                  ...prev,
                  source: e.target.value as ListSystemErrorsQuery['source'],
                  page: 1,
                }))
              }
              className="h-9 rounded-md border bg-background px-2.5 text-xs text-foreground"
            >
              <option value="ALL">Mọi nguồn</option>
              <option value="API">Backend API</option>
              <option value="WEB_STAFF">Frontend POS</option>
              <option value="WEB_QR">Frontend QR</option>
              <option value="PROCESS">Tiến trình Node</option>
            </select>

            <select
              aria-label="Lọc mức độ sự cố"
              data-testid="system-errors-severity-filter"
              value={filter.severity}
              onChange={(e) =>
                setFilter((prev) => ({
                  ...prev,
                  severity: e.target.value as ListSystemErrorsQuery['severity'],
                  page: 1,
                }))
              }
              className="h-9 rounded-md border bg-background px-2.5 text-xs text-foreground"
            >
              <option value="ALL">Mọi mức độ</option>
              <option value="FATAL">FATAL</option>
              <option value="ERROR">ERROR (5xx/Crash)</option>
              <option value="WARNING">WARNING (4xx)</option>
            </select>
          </div>
        }
        pagination={
          listQuery.data
            ? {
                page: listQuery.data.page,
                limit: listQuery.data.limit,
                total: listQuery.data.total,
                totalPages,
                onPageChange: (page) => setFilter((prev) => ({ ...prev, page })),
              }
            : undefined
        }
      />

      <SystemErrorDetailDrawer
        open={isDrawerOpen}
        onOpenChange={handleCloseDrawer}
        detail={activeDetail}
        isLoading={isDetailLoading}
        isError={isDetailError}
        onSelectEvent={handleSelectSampleEvent}
        onUpdateStatus={handleUpdateStatus}
        isUpdatingStatus={updateStatusMutation.isPending}
      />
    </div>
  );
}
