import type { EmployeeListItem } from '@fnb/shared';
import { type ColumnDef } from '@tanstack/react-table';
import { Eye, FileSpreadsheet, Pencil, Trash2 } from 'lucide-react';
import * as React from 'react';

import { AuditHistoryButton } from '@/components/audit-history-drawer/audit-history-drawer';
import { BaseTable } from '@/components/base-table/base-table';
import { SystemErrorView } from '@/components/error-display';
import { PageHeader } from '@/components/layout/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAppMessages } from '@/hooks/use-app-messages';
import { TruncatedTextWithTooltip } from '@/components/ui/truncated-text-with-tooltip';
import { exportToExcel, fetchAllPaginated } from '@/lib/excel-export';
import { useAuthStore } from '@/stores/auth.store';

import {
  fetchEmployeeExport,
  useEmployeeDetailQuery,
  useEmployeesQuery,
  useMdmLookupForEmployeesQuery,
  usePermanentDeleteEmployeeMutation,
  useSetEmployeeActiveMutation,
} from '../api/employees.api';
import { EmployeeFormDrawer } from './employee-form-drawer';

const MS_PER_DAY = 86_400_000;
const PERMANENT_DELETE_WAIT_DAYS = 30;

function getPermanentDeleteEligibility(employee: EmployeeListItem): {
  canPermanentDelete: boolean;
  remainingDays: number;
} {
  const refDateStr = employee.deletedAt ?? employee.createdAt;
  const refMs = Date.parse(refDateStr);
  if (!Number.isFinite(refMs)) {
    return { canPermanentDelete: false, remainingDays: PERMANENT_DELETE_WAIT_DAYS };
  }
  const elapsedDays = Math.floor((Date.now() - refMs) / MS_PER_DAY);
  const remainingDays = Math.max(0, PERMANENT_DELETE_WAIT_DAYS - elapsedDays);
  return {
    canPermanentDelete: elapsedDays >= PERMANENT_DELETE_WAIT_DAYS,
    remainingDays,
  };
}

export function EmployeesPage() {
  const { notify, resolveMessage, resolveErrorMessage } = useAppMessages();
  const user = useAuthStore((s) => s.user);
  const canCreate = Boolean(user?.isSuperAdmin || user?.permissions.employees.create);
  const canUpdate = Boolean(user?.isSuperAdmin || user?.permissions.employees.update);
  const canDelete = Boolean(user?.isSuperAdmin || user?.permissions.employees.delete);
  const canExport = Boolean(user?.isSuperAdmin || user?.permissions.employees.export);

  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(20);
  const [keyword, setKeyword] = React.useState('');
  const [employeeStatus, setEmployeeStatus] = React.useState<'active' | 'inactive' | 'all'>('active');
  const [positionId, setPositionId] = React.useState<number | undefined>(undefined);
  const [specialtyId, setSpecialtyId] = React.useState<number | undefined>(undefined);
  const [isExporting, setIsExporting] = React.useState(false);

  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [drawerMode, setDrawerMode] = React.useState<'create' | 'edit' | 'view'>('create');
  const [selectedEmployee, setSelectedEmployee] = React.useState<EmployeeListItem | null>(null);
  const detailId = drawerOpen && canUpdate ? (selectedEmployee?.id ?? null) : null;
  const employeeDetail = useEmployeeDetailQuery(detailId);

  const [permanentDeleteTarget, setPermanentDeleteTarget] = React.useState<EmployeeListItem | null>(null);
  const [statusTarget, setStatusTarget] = React.useState<{ employee: EmployeeListItem; isActive: boolean } | null>(null);

  const employeesQuery = useEmployeesQuery({
    page,
    limit,
    keyword: keyword || undefined,
    positionId,
    specialtyId,
    includeDeleted: employeeStatus !== 'active',
    inactiveOnly: employeeStatus === 'inactive',
  });
  const { data, isLoading } = employeesQuery;

  const { data: positions } = useMdmLookupForEmployeesQuery('POSITION');
  const { data: specialties } = useMdmLookupForEmployeesQuery('SPECIALTY');

  const permanentDeleteMutation = usePermanentDeleteEmployeeMutation();
  const statusMutation = useSetEmployeeActiveMutation();

  const handleView = (emp: EmployeeListItem) => {
    setSelectedEmployee(emp);
    setDrawerMode('view');
    setDrawerOpen(true);
  };

  const handleEdit = (emp: EmployeeListItem) => {
    setSelectedEmployee(emp);
    setDrawerMode('edit');
    setDrawerOpen(true);
  };

  const handleCreate = () => {
    setSelectedEmployee(null);
    setDrawerMode('create');
    setDrawerOpen(true);
  };

  const handleConfirmPermanentDelete = async () => {
    if (!permanentDeleteTarget) return;
    try {
      await permanentDeleteMutation.mutateAsync(permanentDeleteTarget.id);
      notify('employees.delete.permanentSuccess', {
        variant: 'success',
        vars: { fullName: permanentDeleteTarget.fullName },
      });
    } catch (error) {
      const resolvedErr = resolveErrorMessage(
        'employees.delete.permanentError',
        error,
        'Vui lòng thử lại.',
      );
      notify('employees.delete.permanentError', {
        variant: 'destructive',
        vars: { reason: resolvedErr.description ?? 'Vui lòng thử lại.' },
      });
    } finally {
      setPermanentDeleteTarget(null);
    }
  };

  const handleExportExcel = async () => {
    setIsExporting(true);
    try {
      const allRows = await fetchAllPaginated((exportPage, exportLimit) =>
        fetchEmployeeExport({
          page: exportPage,
          limit: exportLimit,
          keyword: keyword || undefined,
          positionId,
          specialtyId,
          includeDeleted: employeeStatus !== 'active',
          inactiveOnly: employeeStatus === 'inactive',
        }),
      );
      exportToExcel({
        filename: `nhan-su-${new Date().toISOString().slice(0, 10)}.xlsx`,
        sheetName: 'HoSoNhanSu',
        rows: allRows,
        columns: [
          { header: 'STT', value: (_, idx) => idx + 1, width: 8 },
          { header: 'Tên nhân viên', key: 'fullName', width: 26 },
          { header: 'Tên viết tắt', key: 'shortName', width: 14 },
          { header: 'Số điện thoại', key: 'phone', width: 16 },
          { header: 'Năm sinh', key: 'birthYear', width: 12 },
          { header: 'Chức vụ', key: 'positionName', width: 18 },
          { header: 'Chuyên môn', key: 'specialtyName', width: 18 },
          {
            header: 'Trạng thái',
            value: (row) => (row.isDeleted ? 'Tạm ngưng' : 'Đang hoạt động'),
            width: 16,
          },
          { header: 'Tài khoản', key: 'username', width: 16 },
          { header: 'Ghi chú', key: 'note', width: 28 },
        ],
      });
      notify('employees.exportExcelSuccess', {
        variant: 'success',
        vars: { count: allRows.length },
      });
    } catch (error) {
      const resolvedErr = resolveErrorMessage(
        'employees.exportExcelError',
        error,
        'Vui lòng thử lại.',
      );
      notify('employees.exportExcelError', {
        variant: 'destructive',
        vars: { reason: resolvedErr.description ?? 'Vui lòng thử lại.' },
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleConfirmStatusChange = async () => {
    if (!statusTarget) return;
    try {
      await statusMutation.mutateAsync({
        employeeId: statusTarget.employee.id,
        isActive: statusTarget.isActive,
      });
      const detail = statusTarget.employee.user
        ? `Tài khoản ${statusTarget.employee.user.username} đã được ${statusTarget.isActive ? 'mở lại' : 'vô hiệu hoá'}.`
        : 'Trạng thái hồ sơ nhân viên đã được cập nhật.';
      notify(
        statusTarget.isActive
          ? 'employees.status.activateSuccess'
          : 'employees.status.deactivateSuccess',
        {
          variant: 'success',
          vars: { detail },
        },
      );
    } catch (error) {
      const resolvedErr = resolveErrorMessage(
        'employees.status.updateError',
        error,
        'Vui lòng thử lại.',
      );
      notify('employees.status.updateError', {
        variant: 'destructive',
        vars: { reason: resolvedErr.description ?? 'Vui lòng thử lại.' },
      });
    } finally {
      setStatusTarget(null);
    }
  };

  const renderEmployeeStatus = React.useCallback(
    (emp: EmployeeListItem) => {
      const isDeleted = emp.isDeleted;
      const isSuperAdminAccount = Boolean(emp.user?.isSuperAdmin);
      if (isSuperAdminAccount) {
        const superAdminTooltip =
          'Tài khoản Super Admin mặc định luôn hoạt động và không thể tạm ngưng';
        return (
          <span title={superAdminTooltip} className="inline-flex cursor-not-allowed">
            <button
              type="button"
              disabled
              title={superAdminTooltip}
              aria-label={`${superAdminTooltip}: ${emp.fullName}`}
              data-testid={`toggle-employee-active-btn-${emp.id}`}
              className="inline-flex cursor-not-allowed items-center rounded-md opacity-100"
            >
              <Badge variant="success" className="cursor-not-allowed opacity-100">
                Đang hoạt động
              </Badge>
            </button>
          </span>
        );
      }
      const badge = (
        <Badge
          variant={isDeleted ? 'secondary' : 'success'}
          className={canUpdate ? 'cursor-pointer transition-opacity hover:opacity-85' : undefined}
        >
          {isDeleted ? 'Tạm ngưng' : 'Đang hoạt động'}
        </Badge>
      );
      if (!canUpdate) {
        return badge;
      }
      const tooltip = isDeleted
        ? 'Bấm để kích hoạt lại nhân sự'
        : 'Bấm để tạm ngưng nhân sự';
      return (
        <button
          type="button"
          title={tooltip}
          aria-label={`${tooltip}: ${emp.fullName}`}
          data-testid={`toggle-employee-active-btn-${emp.id}`}
          onClick={(e) => {
            e.stopPropagation();
            setStatusTarget({ employee: emp, isActive: isDeleted });
          }}
          className="inline-flex min-h-9 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring 2xl:min-h-0"
        >
          {badge}
        </button>
      );
    },
    [canUpdate],
  );

  const renderEmployeeActions = React.useCallback(
    (emp: EmployeeListItem) => {
      const { canPermanentDelete, remainingDays } = getPermanentDeleteEligibility(emp);
      const deleteTooltip = canPermanentDelete
        ? 'Xoá vĩnh viễn nhân sự'
        : `Cần đủ ${PERMANENT_DELETE_WAIT_DAYS} ngày tạm ngưng trước khi xoá vĩnh viễn (còn ${remainingDays} ngày)`;
      return (
        <div
          className="flex items-center gap-1 whitespace-nowrap"
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title="Xem chi tiết hồ sơ"
            aria-label="Xem chi tiết hồ sơ"
            className="h-9 w-9 lg:h-8 lg:w-8 p-0 active:scale-95 transition-transform"
            data-testid={`view-employee-btn-${emp.id}`}
            onClick={() => handleView(emp)}
          >
            <Eye className="h-4 w-4" />
          </Button>
          {canUpdate && !emp.isDeleted ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title="Chỉnh sửa hồ sơ"
              aria-label="Chỉnh sửa hồ sơ"
              className="h-9 w-9 lg:h-8 lg:w-8 p-0 active:scale-95 transition-transform"
              data-testid={`edit-employee-btn-${emp.id}`}
              onClick={() => handleEdit(emp)}
            >
              <Pencil className="h-4 w-4" />
            </Button>
          ) : null}
          {canDelete && emp.isDeleted && !emp.user?.isSuperAdmin ? (
            <span
              title={deleteTooltip}
              className={canPermanentDelete ? 'inline-flex' : 'inline-flex cursor-not-allowed'}
            >
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!canPermanentDelete}
                title={deleteTooltip}
                aria-label={deleteTooltip}
                className="h-9 w-9 lg:h-8 lg:w-8 p-0 active:scale-95 transition-transform disabled:pointer-events-none disabled:opacity-40"
                data-testid={`delete-employee-btn-${emp.id}`}
                onClick={() => {
                  if (canPermanentDelete) {
                    setPermanentDeleteTarget(emp);
                  }
                }}
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </span>
          ) : null}
        </div>
      );
    },
    [canUpdate, canDelete],
  );

  const columns = React.useMemo<ColumnDef<EmployeeListItem, unknown>[]>(
    () => [
      {
        id: 'stt',
        header: 'STT',
        size: 52,
        enableResizing: false,
        cell: ({ row }) => (page - 1) * limit + row.index + 1,
      },
      {
        accessorKey: 'fullName',
        header: 'Tên nhân viên',
        size: 185,
        cell: ({ row }) => (
          <div className="flex flex-col gap-0.5">
            <span className="font-medium">{row.original.fullName}</span>
            <Badge
              variant="secondary"
              className="w-fit text-xs"
              data-testid={`short-name-badge-${row.original.id}`}
            >
              {row.original.shortName}
            </Badge>
          </div>
        ),
      },
      {
        accessorKey: 'phone',
        header: 'Số điện thoại',
        size: 128,
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap">{row.original.phone || '—'}</span>
        ),
      },
      {
        accessorKey: 'birthYear',
        header: 'Năm sinh',
        size: 92,
        cell: ({ row }) => row.original.birthYear ?? '—',
      },
      {
        id: 'position',
        header: 'Chức vụ',
        size: 130,
        cell: ({ row }) => row.original.position?.name ?? '—',
      },
      {
        id: 'specialty',
        header: 'Chuyên môn',
        size: 130,
        cell: ({ row }) => row.original.specialty?.name ?? '—',
      },
      {
        id: 'status',
        header: 'Trạng thái',
        size: 148,
        cell: ({ row }) => renderEmployeeStatus(row.original),
      },
      {
        accessorKey: 'note',
        header: 'Ghi chú',
        size: 155,
        cell: ({ row }) => (
          <div className="max-w-[155px] min-w-0">
            <TruncatedTextWithTooltip text={row.original.note} />
          </div>
        ),
      },
      {
        id: 'actions',
        header: 'Thao tác',
        size: 132,
        minSize: 124,
        enableResizing: false,
        cell: ({ row }) => renderEmployeeActions(row.original),
      },
    ],
    [page, limit, renderEmployeeStatus, renderEmployeeActions],
  );

  const totalPages = data ? Math.ceil(data.total / limit) : 1;

  if (!data && employeesQuery.isError) {
    return (
      <SystemErrorView
        variant="section"
        error={employeesQuery.error}
        onRetry={() => void employeesQuery.refetch()}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        path="/employees"
        defaultTitle="Quản lý Hồ sơ Nhân sự"
        actions={
          <>
            <AuditHistoryButton module="EMPLOYEES" />
            {canExport ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="export-employees-excel-btn"
                disabled={isExporting}
                onClick={handleExportExcel}
                className="font-semibold"
              >
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{isExporting ? 'Đang xuất...' : 'Xuất file Excel'}</span>
              </Button>
            ) : null}
            {canCreate ? (
              <Button
                data-testid="create-employee-btn"
                onClick={handleCreate}
                className="font-bold shadow-xs active:scale-[0.98]"
              >
                <span>Thêm nhân viên</span>
              </Button>
            ) : null}
          </>
        }
      />

      <BaseTable<EmployeeListItem>
        tableId="employees"
        data={data?.items ?? []}
        columns={columns}
        isLoading={isLoading}
        isFetching={employeesQuery.isFetching}
        isPlaceholderData={employeesQuery.isPlaceholderData}
        emptyMessage="Không tìm thấy nhân viên nào."
        searchPlaceholder="Tìm kiếm theo tên hoặc SĐT..."
        searchValue={keyword}
        onSearchChange={(nextKeyword) => {
          setKeyword(nextKeyword);
          setPage(1);
        }}
        toolbarLeft={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={positionId ? String(positionId) : 'all'}
              onValueChange={(v) => {
                setPositionId(v === 'all' ? undefined : Number(v));
                setPage(1);
              }}
            >
              <SelectTrigger className="w-36 sm:w-40" data-testid="position-filter">
                <SelectValue placeholder="Chức vụ" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tất cả chức vụ</SelectItem>
                {positions?.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={specialtyId ? String(specialtyId) : 'all'}
              onValueChange={(v) => {
                setSpecialtyId(v === 'all' ? undefined : Number(v));
                setPage(1);
              }}
            >
              <SelectTrigger className="w-40 sm:w-44" data-testid="specialty-filter">
                <SelectValue placeholder="Chuyên môn" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tất cả chuyên môn</SelectItem>
                {specialties?.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <select
              aria-label="Lọc trạng thái nhân viên"
              data-testid="employee-status-filter"
              value={employeeStatus}
              onChange={(event) => {
                setEmployeeStatus(event.target.value as 'active' | 'inactive' | 'all');
                setPage(1);
              }}
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
            >
              <option value="active">Đang hoạt động</option>
              <option value="inactive">Tạm ngưng</option>
              <option value="all">Tất cả trạng thái</option>
            </select>
          </div>
        }
        renderMobileCard={(emp, rowIndex) => (
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-border/60">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="font-bold text-sm text-foreground break-words">
                  {emp.fullName}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant="secondary"
                    className="w-fit text-xs"
                    data-testid={`short-name-badge-${emp.id}`}
                  >
                    {emp.shortName}
                  </Badge>
                  {emp.user?.username ? (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      @{emp.user.username}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {renderEmployeeStatus(emp)}
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-mono text-muted-foreground">
                  #{(page - 1) * limit + rowIndex + 1}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
              <div>
                <span className="text-muted-foreground">SĐT: </span>
                <span className="font-medium tabular-nums">{emp.phone || '—'}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Năm sinh: </span>
                <span className="font-medium tabular-nums">{emp.birthYear ?? '—'}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Chức vụ: </span>
                <span className="font-medium">{emp.position?.name ?? '—'}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Chuyên môn: </span>
                <span className="font-medium">{emp.specialty?.name ?? '—'}</span>
              </div>
            </div>

            {emp.note ? (
              <p className="text-xs text-muted-foreground break-words">
                <span className="font-medium text-foreground">Ghi chú:</span> {emp.note}
              </p>
            ) : null}

            <div className="flex items-center justify-end pt-2 border-t border-border/60">
              {renderEmployeeActions(emp)}
            </div>
          </div>
        )}
        pagination={{
          page,
          limit,
          total: data?.total ?? 0,
          totalPages,
          onPageChange: setPage,
          onLimitChange: setLimit,
        }}
      />

      <EmployeeFormDrawer
        open={drawerOpen && (drawerMode === 'create' || (detailId !== null && employeeDetail.isSuccess))}
        onOpenChange={setDrawerOpen}
        mode={drawerMode}
        employee={employeeDetail.data ?? null}
        positions={positions ?? []}
        specialties={specialties ?? []}
      />

      {drawerOpen && selectedEmployee && !canUpdate && drawerMode === 'view' ? (
        <Dialog open onOpenChange={setDrawerOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{selectedEmployee.fullName}</DialogTitle>
              <DialogDescription>{selectedEmployee.isDeleted ? 'Tạm ngưng' : 'Đang hoạt động'}</DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt>Tên viết tắt</dt><dd>{selectedEmployee.shortName}</dd>
              <dt>Số điện thoại</dt><dd>{selectedEmployee.phone ?? '—'}</dd>
              <dt>Năm sinh</dt><dd>{selectedEmployee.birthYear ?? '—'}</dd>
              <dt>Chức vụ</dt><dd>{selectedEmployee.position?.name ?? '—'}</dd>
              <dt>Chuyên môn</dt><dd>{selectedEmployee.specialty?.name ?? '—'}</dd>
              <dt>Ghi chú</dt><dd className="break-words">{selectedEmployee.note ?? '—'}</dd>
            </dl>
          </DialogContent>
        </Dialog>
      ) : null}

      {detailId !== null && !employeeDetail.isSuccess ? (
        <Dialog open onOpenChange={setDrawerOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Hồ sơ nhân sự</DialogTitle>
              <DialogDescription>{selectedEmployee?.fullName}</DialogDescription>
            </DialogHeader>
            {employeeDetail.isError ? (
              <SystemErrorView variant="section" error={employeeDetail.error} onRetry={() => void employeeDetail.refetch()} />
            ) : <p role="status" className="text-sm text-muted-foreground">Đang tải hồ sơ…</p>}
          </DialogContent>
        </Dialog>
      ) : null}

      {(() => {
        const deleteConfirmCopy = resolveMessage('employees.confirm.permanentDelete', {
          fullName: permanentDeleteTarget?.fullName ?? '',
          accountNote: permanentDeleteTarget?.user
            ? ` cùng tài khoản ${permanentDeleteTarget.user.username}`
            : '',
        });
        const statusConfirmCopy = resolveMessage('employees.confirm.toggleStatus', {
          actionTitle: statusTarget?.isActive ? 'Kích hoạt nhân viên' : 'Tạm ngưng nhân viên',
          detail: statusTarget?.isActive
            ? `Hồ sơ ${statusTarget.employee.fullName} sẽ được kích hoạt lại${statusTarget.employee.user ? ` cùng tài khoản ${statusTarget.employee.user.username}` : ''}. Nhân viên có tài khoản sẽ đăng nhập được sau thao tác này.`
            : `Hồ sơ ${statusTarget?.employee.fullName ?? 'nhân viên'} sẽ bị tạm ngưng${statusTarget?.employee.user ? ` và tài khoản ${statusTarget.employee.user.username} không thể đăng nhập` : ''}. Có thể kích hoạt lại sau.`,
        });
        return (
          <>
            <Dialog
              open={permanentDeleteTarget !== null}
              onOpenChange={(open) => {
                if (!open) setPermanentDeleteTarget(null);
              }}
            >
              <DialogContent data-testid="delete-employee-dialog">
                <DialogHeader>
                  <DialogTitle>{deleteConfirmCopy.title}</DialogTitle>
                  <DialogDescription>{deleteConfirmCopy.description}</DialogDescription>
                </DialogHeader>
                <DialogFooter className="gap-2 sm:gap-0">
                  <Button
                    variant="outline"
                    className="font-semibold active:scale-[0.98] transition-transform select-none"
                    onClick={() => setPermanentDeleteTarget(null)}
                  >
                    Huỷ bỏ
                  </Button>
                  <Button
                    variant="destructive"
                    className="font-semibold active:scale-[0.98] transition-transform select-none shadow-xs"
                    data-testid="confirm-delete-employee-btn"
                    onClick={handleConfirmPermanentDelete}
                    disabled={permanentDeleteMutation.isPending}
                  >
                    Xoá vĩnh viễn
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Dialog open={statusTarget !== null} onOpenChange={(open) => { if (!open) setStatusTarget(null); }}>
              <DialogContent data-testid="employee-status-confirm-dialog">
                <DialogHeader>
                  <DialogTitle>{statusConfirmCopy.title}</DialogTitle>
                  <DialogDescription>{statusConfirmCopy.description}</DialogDescription>
                </DialogHeader>
                <DialogFooter className="gap-2 sm:gap-0">
                  <Button
                    type="button"
                    variant="outline"
                    className="font-semibold active:scale-[0.98] transition-transform select-none"
                    onClick={() => setStatusTarget(null)}
                  >
                    Huỷ bỏ
                  </Button>
                  <Button
                    type="button"
                    data-testid="confirm-employee-status-btn"
                    className="font-semibold active:scale-[0.98] transition-transform select-none shadow-xs"
                    variant={statusTarget?.isActive ? 'default' : 'destructive'}
                    disabled={statusMutation.isPending}
                    onClick={handleConfirmStatusChange}
                  >
                    {statusTarget?.isActive ? 'Kích hoạt' : 'Tạm ngưng'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        );
      })()}
    </div>
  );
}
