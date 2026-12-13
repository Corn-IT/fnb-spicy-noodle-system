import { defaultUserPermissions, MIN_NEW_PASSWORD_LENGTH, NewPasswordSchema, resolveUserRoleDisplay, type MdmItem } from '@fnb/shared';
import { ExternalLink, Lock, ShieldCheck } from 'lucide-react';
import * as React from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tooltip } from '@/components/ui/tooltip';
import { useAppMessages } from '@/hooks/use-app-messages';
import { useAuthStore } from '@/stores/auth.store';

import {
  type EmployeeRecord,
  useCreateEmployeeMutation,
  useUpdateEmployeeMutation,
} from '../api/employees.api';

export interface EmployeeFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'create' | 'edit' | 'view';
  employee: EmployeeRecord | null;
  positions: MdmItem[];
  specialties: MdmItem[];
}

interface FormState {
  fullName: string;
  dob: string;
  phone: string;
  address: string;
  citizenId: string;
  citizenIdIssuedPlace: string;
  positionId: string;
  specialtyId: string;
  startDate: string;
  bankName: string;
  bankAccountNo: string;
  bankAccountName: string;
  avatarUrl: string;
  note: string;
  createAccount: boolean;
  username: string;
  password: string;
}

function buildInitial(employee: EmployeeRecord | null): FormState {
  if (!employee) {
    return {
      fullName: '',
      dob: '',
      phone: '',
      address: '',
      citizenId: '',
      citizenIdIssuedPlace: '',
      positionId: '',
      specialtyId: '',
      startDate: '',
      bankName: '',
      bankAccountNo: '',
      bankAccountName: '',
      avatarUrl: '',
      note: '',
      createAccount: false,
      username: '',
      password: '',
    };
  }
  return {
    fullName: employee.fullName,
    dob: employee.dob ?? '',
    phone: employee.phone ?? '',
    address: employee.address ?? '',
    citizenId: employee.citizenId ?? '',
    citizenIdIssuedPlace: employee.citizenIdIssuedPlace ?? '',
    positionId: String(employee.positionId),
    specialtyId: String(employee.specialtyId),
    startDate: employee.startDate ?? '',
    bankName: employee.bankName ?? '',
    bankAccountNo: employee.bankAccountNo ?? '',
    bankAccountName: employee.bankAccountName ?? '',
    avatarUrl: employee.avatarUrl ?? '',
    note: employee.note ?? '',
    createAccount: false,
    username: '',
    password: '',
  };
}

export function EmployeeFormDrawer({
  open,
  onOpenChange,
  mode,
  employee,
  positions,
  specialties,
}: EmployeeFormDrawerProps) {
  const { notify, resolveErrorMessage } = useAppMessages();
  const currentUser = useAuthStore((s) => s.user);
  const isSuperAdmin = Boolean(currentUser?.isSuperAdmin);
  const canViewRbac = Boolean(currentUser?.isSuperAdmin || currentUser?.permissions.rbac.view);
  const inRouter = useInRouterContext();
  const [form, setForm] = React.useState<FormState>(() => buildInitial(employee));
  const [formError, setFormError] = React.useState<string | null>(null);
  const createMutation = useCreateEmployeeMutation();
  const updateMutation = useUpdateEmployeeMutation(employee?.id ?? 0);

  React.useEffect(() => {
    if (open) {
      setForm(buildInitial(employee));
      setFormError(null);
    }
  }, [open, employee]);

  const isReadonly = mode === 'view';
  const isCreate = mode === 'create';
  const isPending = createMutation.isPending || updateMutation.isPending;

  const update = (field: keyof FormState, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async () => {
    if (isReadonly) return;
    setFormError(null);

    const posId = Number(form.positionId);
    const specId = Number(form.specialtyId);

    if (!form.fullName.trim() || !posId || !specId) {
      setFormError('Vui lòng điền đầy đủ Họ tên, Chức vụ và Chuyên môn.');
      notify('employees.form.missingRequired', { variant: 'destructive' });
      return;
    }

    const shouldCreateAccount = isCreate && isSuperAdmin && form.createAccount;
    const trimmedUsername = form.username.trim();
    if (shouldCreateAccount) {
      if (trimmedUsername.length < 3) {
        setFormError('Tên đăng nhập phải có ít nhất 3 ký tự.');
        return;
      }
      const parsedPassword = NewPasswordSchema.safeParse(form.password);
      if (!parsedPassword.success) {
        setFormError(parsedPassword.error.issues[0]!.message);
        return;
      }
    }

    try {
      if (isCreate) {
        await createMutation.mutateAsync({
          fullName: form.fullName.trim(),
          dob: form.dob || null,
          phone: form.phone || null,
          address: form.address || null,
          citizenId: form.citizenId || null,
          citizenIdIssuedPlace: form.citizenIdIssuedPlace || null,
          positionId: posId,
          specialtyId: specId,
          startDate: form.startDate || null,
          bankName: form.bankName || null,
          bankAccountNo: form.bankAccountNo || null,
          bankAccountName: form.bankAccountName || null,
          avatarUrl: form.avatarUrl || null,
          attachmentUrls: [],
          note: form.note || null,
          account: shouldCreateAccount
            ? {
                username: trimmedUsername,
                password: form.password,
                permissions: defaultUserPermissions,
              }
            : undefined,
        });
        notify('employees.form.createSuccess', { variant: 'success' });
      } else {
        await updateMutation.mutateAsync({
          fullName: form.fullName.trim(),
          dob: form.dob || null,
          phone: form.phone || null,
          address: form.address || null,
          citizenId: form.citizenId || null,
          citizenIdIssuedPlace: form.citizenIdIssuedPlace || null,
          positionId: posId,
          specialtyId: specId,
          startDate: form.startDate || null,
          bankName: form.bankName || null,
          bankAccountNo: form.bankAccountNo || null,
          bankAccountName: form.bankAccountName || null,
          avatarUrl: form.avatarUrl || null,
          note: form.note || null,
        });
        notify('employees.form.updateSuccess', { variant: 'success' });
      }
      onOpenChange(false);
    } catch (error) {
      const resolvedErr = resolveErrorMessage(
        isCreate ? 'employees.form.createError' : 'employees.form.updateError',
        error,
        'Không thể lưu hồ sơ nhân viên. Vui lòng kiểm tra lại.',
      );
      const reason = resolvedErr.description ?? 'Không thể lưu hồ sơ nhân viên.';
      setFormError(reason);
      notify(isCreate ? 'employees.form.createError' : 'employees.form.updateError', {
        variant: 'destructive',
        vars: { reason },
      });
    }
  };

  const title =
    mode === 'create'
      ? 'Thêm nhân viên mới'
      : mode === 'edit'
        ? 'Chỉnh sửa hồ sơ nhân sự'
        : 'Chi tiết hồ sơ nhân sự';

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" flush className="w-full sm:max-w-lg" data-testid="employee-form-drawer">
        <SheetHeader flush>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {isCreate
              ? 'Nhập thông tin nhân viên và tuỳ chọn tạo tài khoản liên kết 1-1.'
              : employee?.user
                ? `Tài khoản: ${employee.user.username}`
                : 'Chưa có tài khoản đăng nhập.'}
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="flex flex-col gap-3">
          <FieldRow label="Họ và tên *">
            <Input data-testid="emp-fullname" value={form.fullName} readOnly={isReadonly} onChange={(e) => update('fullName', e.target.value)} />
          </FieldRow>
          <FieldRow label="Ngày sinh">
            <Input data-testid="emp-dob" type="date" value={form.dob} readOnly={isReadonly} onChange={(e) => update('dob', e.target.value)} />
          </FieldRow>
          <FieldRow label="Số điện thoại">
            <Input data-testid="emp-phone" value={form.phone} readOnly={isReadonly} onChange={(e) => update('phone', e.target.value)} />
          </FieldRow>
          <FieldRow label="Địa chỉ">
            <Input data-testid="emp-address" value={form.address} readOnly={isReadonly} onChange={(e) => update('address', e.target.value)} />
          </FieldRow>
          <FieldRow label="Số CCCD">
            <Input data-testid="emp-citizen-id" value={form.citizenId} readOnly={isReadonly} onChange={(e) => update('citizenId', e.target.value)} />
          </FieldRow>
          <FieldRow label="Nơi cấp CCCD">
            <Input data-testid="emp-citizen-issued" value={form.citizenIdIssuedPlace} readOnly={isReadonly} onChange={(e) => update('citizenIdIssuedPlace', e.target.value)} />
          </FieldRow>

          <FieldRow label="Chức vụ *">
            <Select value={form.positionId} onValueChange={(v) => update('positionId', v)} disabled={isReadonly}>
              <SelectTrigger
                data-testid="emp-position-select"
                className="h-auto min-h-9 gap-2 whitespace-normal text-left [&>span]:min-w-0 [&>span]:[overflow-wrap:anywhere] [&>svg]:shrink-0"
              >
                <SelectValue placeholder="Chọn chức vụ" />
              </SelectTrigger>
              <SelectContent className="[overflow-wrap:anywhere]">
                {positions.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>

          <FieldRow label="Chuyên môn *">
            <Select value={form.specialtyId} onValueChange={(v) => update('specialtyId', v)} disabled={isReadonly}>
              <SelectTrigger
                data-testid="emp-specialty-select"
                className="h-auto min-h-9 gap-2 whitespace-normal text-left [&>span]:min-w-0 [&>span]:[overflow-wrap:anywhere] [&>svg]:shrink-0"
              >
                <SelectValue placeholder="Chọn chuyên môn" />
              </SelectTrigger>
              <SelectContent className="[overflow-wrap:anywhere]">
                {specialties.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>

          <FieldRow label="Ngày bắt đầu">
            <Input data-testid="emp-start-date" type="date" value={form.startDate} readOnly={isReadonly} onChange={(e) => update('startDate', e.target.value)} />
          </FieldRow>

          <FieldRow label="Ngân hàng">
            <Input data-testid="emp-bank-name" value={form.bankName} readOnly={isReadonly} onChange={(e) => update('bankName', e.target.value)} />
          </FieldRow>
          <FieldRow label="Số tài khoản">
            <Input data-testid="emp-bank-account-no" value={form.bankAccountNo} readOnly={isReadonly} onChange={(e) => update('bankAccountNo', e.target.value)} />
          </FieldRow>
          <FieldRow label="Chủ tài khoản">
            <Input data-testid="emp-bank-account-name" value={form.bankAccountName} readOnly={isReadonly} onChange={(e) => update('bankAccountName', e.target.value)} />
          </FieldRow>
          <FieldRow label="Ghi chú">
            <Input data-testid="emp-note" value={form.note} readOnly={isReadonly} onChange={(e) => update('note', e.target.value)} />
          </FieldRow>

          {!isCreate && employee ? (
            <LinkedAccountSection
              employee={employee}
              mode={mode}
              canViewRbac={canViewRbac}
              inRouter={inRouter}
              onCloseDrawer={() => onOpenChange(false)}
            />
          ) : null}

          {isCreate && isSuperAdmin ? (
            <div className="mt-2 rounded-lg border p-3">
              <label
                htmlFor="create-account-checkbox"
                className="flex min-h-11 cursor-pointer items-center gap-2 py-1 text-sm font-medium"
              >
                <Checkbox
                  id="create-account-checkbox"
                  data-testid="create-account-checkbox"
                  className="shrink-0"
                  checked={form.createAccount}
                  onCheckedChange={(checked) => update('createAccount', !!checked)}
                />
                <span>Tạo tài khoản đăng nhập (liên kết 1-1)</span>
              </label>
              {form.createAccount ? (
                <div className="mt-3 flex flex-col gap-2">
                  <FieldRow label="Tên đăng nhập">
                    <Input data-testid="emp-username" value={form.username} onChange={(e) => update('username', e.target.value)} />
                  </FieldRow>
                  <FieldRow label="Mật khẩu">
                    <Input data-testid="emp-password" type="password" autoComplete="new-password"
                      placeholder={`Tối thiểu ${MIN_NEW_PASSWORD_LENGTH} ký tự`}
                      value={form.password} onChange={(e) => update('password', e.target.value)} />
                  </FieldRow>
                </div>
              ) : null}
            </div>
          ) : null}

          {formError ? (
            <div
              role="alert"
              data-testid="employee-form-error"
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
            >
              {formError}
            </div>
          ) : null}
        </SheetBody>

        {!isReadonly ? (
          <SheetFooter flush>
            <Button
              variant="outline"
              className="h-9 px-4 font-semibold active:scale-[0.98]"
              onClick={() => onOpenChange(false)}
            >
              Huỷ
            </Button>
            <Button
              data-testid="submit-employee-btn"
              className="h-9 px-4 font-semibold active:scale-[0.98] shadow-xs"
              onClick={handleSubmit}
              disabled={isPending}
            >
              {isCreate ? 'Tạo nhân viên' : 'Lưu thay đổi'}
            </Button>
          </SheetFooter>
        ) : (
          <SheetFooter flush>
            <Button
              variant="outline"
              className="h-9 px-4 font-semibold active:scale-[0.98]"
              onClick={() => onOpenChange(false)}
            >
              Đóng
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

const EDIT_ACCOUNT_LOCKED_TOOLTIP =
  'Không thể chỉnh sửa tài khoản tại đây. Vui lòng chuyển sang mục Phân quyền Hệ thống để gán hoặc cập nhật tài khoản.';

function RbacQuickJumpButton({
  keyword,
  onAfterNavigate,
}: {
  keyword: string;
  onAfterNavigate: () => void;
}) {
  const navigate = useNavigate();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-testid="emp-open-rbac-btn"
      className="h-7 px-2.5 text-xs font-semibold gap-1.5"
      onClick={() => {
        onAfterNavigate();
        navigate(`/rbac?keyword=${encodeURIComponent(keyword)}`);
      }}
    >
      <span>Mở Phân quyền Hệ thống</span>
      <ExternalLink className="h-3 w-3 shrink-0" />
    </Button>
  );
}

function LinkedAccountSection({
  employee,
  mode,
  canViewRbac,
  inRouter,
  onCloseDrawer,
}: {
  employee: EmployeeRecord;
  mode: 'create' | 'edit' | 'view';
  canViewRbac: boolean;
  inRouter: boolean;
  onCloseDrawer: () => void;
}) {
  const linkedUser = employee.user;
  const isEditMode = mode === 'edit';
  const roleDisplay = linkedUser
    ? resolveUserRoleDisplay({
        isSuperAdmin: linkedUser.isSuperAdmin,
        roleLabel: linkedUser.roleLabel,
        positionName: employee.position?.name,
      })
    : null;

  const accountFieldCard = (
    <div
      data-testid="emp-linked-account-card"
      title={isEditMode ? EDIT_ACCOUNT_LOCKED_TOOLTIP : undefined}
      className={
        isEditMode
          ? 'rounded-lg border bg-muted/40 p-3 opacity-90 cursor-not-allowed select-none'
          : 'rounded-lg border bg-muted/25 p-3'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isEditMode ? (
            <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-accent-text" aria-hidden="true" />
          )}
          <span className="text-sm font-semibold text-foreground truncate" data-testid="emp-linked-account-username">
            {linkedUser ? `@${linkedUser.username}` : 'Chưa được gán tài khoản đăng nhập'}
          </span>
        </div>

        {linkedUser ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {linkedUser.isSuperAdmin ? (
              <Badge
                variant="default"
                className="bg-amber-700 text-white text-[11px]"
                data-testid="emp-linked-account-role"
              >
                Super Admin
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-[11px]" data-testid="emp-linked-account-role">
                {roleDisplay}
              </Badge>
            )}
            <Badge
              variant={linkedUser.isActive ? 'success' : 'secondary'}
              className="text-[11px]"
              data-testid="emp-linked-account-status"
            >
              {linkedUser.isActive ? 'Hoạt động' : 'Vô hiệu'}
            </Badge>
          </div>
        ) : null}
      </div>

      {isEditMode ? (
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          Trường chỉ đọc — quản lý gán hoặc thay đổi tài khoản tại mục Phân quyền Hệ thống.
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="mt-1 flex flex-col gap-1.5" data-testid="emp-linked-account-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-medium text-muted-foreground">
          Tài khoản hệ thống (Liên kết 1-1)
        </label>
        {isEditMode && canViewRbac && inRouter ? (
          <RbacQuickJumpButton
            keyword={linkedUser?.username ?? employee.fullName}
            onAfterNavigate={onCloseDrawer}
          />
        ) : null}
      </div>

      {isEditMode ? (
        <Tooltip content={EDIT_ACCOUNT_LOCKED_TOOLTIP}>{accountFieldCard}</Tooltip>
      ) : (
        accountFieldCard
      )}
    </div>
  );
}
