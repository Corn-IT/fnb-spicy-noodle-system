import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CreateEmployeeSchema,
  EmployeeFilterQuerySchema,
  ErrorCodes,
  MdmCategory,
  UpdateEmployeeSchema,
  type AuditChangeEntry,
  type AuthPrincipal,
  type CreateEmployeeInput,
  type EmployeeExportResponse,
  type EmployeeFilterQuery,
  type EmployeeListItem,
  type EmployeeListResponse,
  type RevokedSessionNotice,
  type UpdateEmployeeInput,
} from '@fnb/shared';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  addChange,
  addCreateField,
  addDeleteField,
  buildAuditMetadata,
} from '../../common/audit/audit-change.util';
import { maskSensitiveIdentifier } from '../../common/security/redact.util';
import { compareEmployeesForDisplay } from '../../common/utils/display-order.util';
import { normalizeVietnameseString } from '../../common/utils/normalized-string.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { hashNewPassword } from '../../common/security/staff-password-policy';
import { dateOnly } from '../../common/utils/business-date.util';
import { MdmService } from '../mdm/mdm.service';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';
import { generateShortName } from './short-name.util';

const employeeRelations = {
  position: true,
  specialty: true,
  user: { select: { id: true, username: true, isActive: true, isSuperAdmin: true, isSystemAccount: true, roleLabel: true } },
} satisfies Prisma.EmployeeInclude;

type EmployeeRecord = Prisma.EmployeeGetPayload<{ include: typeof employeeRelations }>;

const mdmSummary = { select: { id: true, name: true, normalizedName: true, metadata: true } } as const;
const employeeListSelect = {
  id: true,
  fullName: true,
  shortName: true,
  dob: true,
  phone: true,
  note: true,
  isDeleted: true,
  deletedAt: true,
  createdAt: true,
  position: mdmSummary,
  specialty: mdmSummary,
  user: { select: { username: true, isSuperAdmin: true, isSystemAccount: true } },
} satisfies Prisma.EmployeeSelect;

type EmployeeListRecord = Prisma.EmployeeGetPayload<{ select: typeof employeeListSelect }>;

function toEmployeeListItem(employee: EmployeeListRecord): EmployeeListItem {
  const { id, fullName, shortName, dob, phone, note, isDeleted, deletedAt, createdAt, position, specialty, user } = employee;
  return {
    id, fullName, shortName, birthYear: dob?.getUTCFullYear() ?? null, phone, note, isDeleted,
    deletedAt: deletedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    position: position ? { id: position.id, name: position.name } : null,
    specialty: specialty ? { id: specialty.id, name: specialty.name } : null,
    user: user ? { username: user.username, isSuperAdmin: user.isSuperAdmin } : null,
  };
}

@Injectable()
export class EmployeesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MdmService) private readonly mdmService: MdmService,
    @Optional() @Inject(AuditLogService) private readonly auditLogService?: AuditLogService,
    @Optional() @Inject(PosSocketGateway) private readonly posSocketGateway?: PosSocketGateway,
  ) {}

  async listEmployees(input: EmployeeFilterQuery): Promise<EmployeeListResponse> {
    const result = await this.readEmployeePage(input);
    return { ...result, items: result.items.map(toEmployeeListItem) };
  }

  async exportEmployees(input: EmployeeFilterQuery): Promise<EmployeeExportResponse> {
    const result = await this.readEmployeePage(input);
    return {
      ...result,
      items: result.items.map(({ fullName, shortName, phone, dob, position, specialty, isDeleted, user, note }) => ({
        fullName, shortName, phone, birthYear: dob?.getUTCFullYear() ?? null,
        positionName: position?.name ?? null, specialtyName: specialty?.name ?? null,
        isDeleted, username: user?.username ?? null, note,
      })),
    };
  }

  async getEmployeeSummary(id: number): Promise<EmployeeListItem> {
    const employee = await this.prisma.employee.findUnique({ where: { id }, select: employeeListSelect });
    if (!employee || employee.user?.isSystemAccount) throw new NotFoundException('Không tìm thấy hồ sơ nhân viên');
    return toEmployeeListItem(employee);
  }

  private async readEmployeePage(input: EmployeeFilterQuery) {
    const { page, limit, keyword, positionId, specialtyId, includeDeleted, inactiveOnly } = this.parseEmployeeFilter(input);
    const where: Prisma.EmployeeWhereInput = {
      NOT: { user: { is: { isSystemAccount: true } } },
      ...(inactiveOnly ? { isDeleted: true } : includeDeleted ? {} : { isDeleted: false }),
      ...(positionId ? { positionId } : {}),
      ...(specialtyId ? { specialtyId } : {}),
    };
    const employees = await this.prisma.employee.findMany({
      where,
      select: employeeListSelect,
      orderBy: [{ id: 'asc' }],
    });
    const trimmedKeyword = keyword?.trim() ?? '';
    const rawKeywordLower = trimmedKeyword.toLowerCase();
    const normalizedKeyword = normalizeVietnameseString(trimmedKeyword);
    const filtered = trimmedKeyword
      ? employees.filter((employee) => {
          if (normalizedKeyword) {
            if (
              normalizeVietnameseString(employee.fullName).includes(normalizedKeyword) ||
              normalizeVietnameseString(employee.shortName).includes(normalizedKeyword)
            ) {
              return true;
            }
          }
          return (
            employee.fullName.toLowerCase().includes(rawKeywordLower) ||
            employee.shortName.toLowerCase().includes(rawKeywordLower) ||
            (employee.phone ?? '').toLowerCase().includes(rawKeywordLower) ||
            (employee.user?.username ?? '').toLowerCase().includes(rawKeywordLower)
          );
        })
      : employees;
    const sorted = [...filtered].sort(compareEmployeesForDisplay);
    const paged = sorted.slice((page - 1) * limit, page * limit);
    return { page, limit, total: sorted.length, items: paged };
  }

  async getEmployee(id: number): Promise<EmployeeRecord> {
    const employee = await this.prisma.employee.findUnique({ where: { id }, include: employeeRelations });
    if (!employee || employee.user?.isSystemAccount) throw new NotFoundException('Không tìm thấy hồ sơ nhân viên');
    return employee;
  }

  async createEmployee(
    input: CreateEmployeeInput,
    actor: Pick<AuthPrincipal, 'isSuperAdmin'> & { id?: number },
  ): Promise<EmployeeRecord> {
    const parsed = CreateEmployeeSchema.safeParse(input);
    if (!parsed.success) throw this.invalidEmployeeData(parsed.error.flatten().fieldErrors);
    const employeeInput = parsed.data;
    if (employeeInput.account && !actor.isSuperAdmin) {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
        message: 'Chỉ Super Admin mới được tạo tài khoản đăng nhập',
      });
    }
    const passwordHash = employeeInput.account
      ? await hashNewPassword(this.prisma, employeeInput.account.password, 'account.password', [employeeInput.account.username, employeeInput.fullName])
      : undefined;
    let employeeId: number | undefined;

    try {
      await this.prisma.$transaction(async (tx) => {
        const position = await this.resolveMdmReference(MdmCategory.POSITION, employeeInput.positionId, tx);
        const specialty = await this.resolveMdmReference(MdmCategory.SPECIALTY, employeeInput.specialtyId, tx);
        const created = await tx.employee.create({
          data: {
            fullName: employeeInput.fullName,
            shortName: '#pending',
            dob: employeeInput.dob ? dateOnly(employeeInput.dob) : null,
            phone: employeeInput.phone,
            address: employeeInput.address,
            citizenId: employeeInput.citizenId,
            citizenIdIssuedPlace: employeeInput.citizenIdIssuedPlace,
            positionId: position.id,
            specialtyId: specialty.id,
            startDate: employeeInput.startDate ? dateOnly(employeeInput.startDate) : null,
            bankName: employeeInput.bankName,
            bankAccountNo: employeeInput.bankAccountNo,
            bankAccountName: employeeInput.bankAccountName,
            avatarUrl: employeeInput.avatarUrl,
            attachmentUrls: employeeInput.attachmentUrls as Prisma.InputJsonArray,
            note: employeeInput.note,
          },
          select: { id: true },
        });
        employeeId = created.id;

        const existingEmployees = await tx.employee.findMany({
          where: { id: { not: created.id }, isDeleted: false, NOT: { user: { is: { isSystemAccount: true } } } },
          select: { id: true, shortName: true },
        });
        await tx.employee.update({
          where: { id: created.id },
          data: { shortName: generateShortName(employeeInput.fullName, existingEmployees, created.id) },
        });

        if (employeeInput.account && passwordHash) {
          await tx.user.create({
            data: {
              employeeId: created.id,
              username: employeeInput.account.username,
              passwordHash,
              roleLabel: employeeInput.account.roleLabel?.trim() || null,
              permissions: employeeInput.account.permissions as Prisma.InputJsonObject,
            },
          });
        }
      });
    } catch (error) {
      this.rethrowEmployeeConstraint(error);
    }

    if (!employeeId) throw new Error('Không thể tạo hồ sơ nhân viên');
    const createdEmployee = await this.getEmployee(employeeId);
    if (actor.id) {
      const createChanges: AuditChangeEntry[] = [];
      addCreateField(createChanges, 'Họ và tên', createdEmployee.fullName, { group: 'Thông tin cá nhân' });
      addCreateField(createChanges, 'Tên viết tắt', createdEmployee.shortName, { group: 'Thông tin cá nhân' });
      if (createdEmployee.phone) {
        addCreateField(createChanges, 'Số điện thoại', createdEmployee.phone, { group: 'Thông tin cá nhân' });
      }
      if (createdEmployee.citizenId) {
        addCreateField(createChanges, 'Số CCCD', maskSensitiveIdentifier(createdEmployee.citizenId), {
          group: 'Thông tin cá nhân',
        });
      }
      if (createdEmployee.address) {
        addCreateField(createChanges, 'Địa chỉ', createdEmployee.address, { group: 'Thông tin cá nhân' });
      }
      addCreateField(createChanges, 'Chức vụ', createdEmployee.position?.name ?? 'Chưa chọn', {
        group: 'Công việc & Ngân hàng',
      });
      if (createdEmployee.specialty?.name) {
        addCreateField(createChanges, 'Chuyên môn', createdEmployee.specialty.name, {
          group: 'Công việc & Ngân hàng',
        });
      }
      if (createdEmployee.bankName || createdEmployee.bankAccountNo) {
        addCreateField(createChanges, 'Ngân hàng', createdEmployee.bankName ?? 'Chưa chọn', {
          group: 'Công việc & Ngân hàng',
        });
        if (createdEmployee.bankAccountNo) {
          addCreateField(createChanges, 'STK', maskSensitiveIdentifier(createdEmployee.bankAccountNo), {
            group: 'Công việc & Ngân hàng',
          });
        }
      }
      if (createdEmployee.user?.username) {
        addCreateField(createChanges, 'Tài khoản đăng nhập', `@${createdEmployee.user.username}`, {
          group: 'Công việc & Ngân hàng',
        });
      }

      await this.auditLogService?.record({
        module: 'EMPLOYEES',
        action: 'Thêm nhân sự',
        detail: `${createdEmployee.fullName} (${createdEmployee.shortName})`,
        message: `thêm hồ sơ nhân sự ${createdEmployee.fullName} (${createdEmployee.shortName})`,
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'CREATE',
          subject: `${createdEmployee.fullName} (${createdEmployee.shortName})`,
          changes: createChanges,
          extra: { employeeId: createdEmployee.id, employeeName: createdEmployee.fullName },
        }),
      });
    }
    this.posSocketGateway?.emitScheduleUpdated();
    this.posSocketGateway?.emitEmployeesUpdated?.();
    return createdEmployee;
  }

  async updateEmployee(id: number, input: UpdateEmployeeInput, actor?: AuthPrincipal): Promise<EmployeeRecord> {
    const parsed = UpdateEmployeeSchema.safeParse(input);
    if (!parsed.success) throw this.invalidEmployeeData(parsed.error.flatten().fieldErrors);
    const employeeInput = parsed.data;

    let previousEmployee: Record<string, unknown> | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const existing = await tx.employee.findUnique({
          where: { id },
          include: { position: true, specialty: true, user: { select: { isSystemAccount: true } } },
        });
        if (!existing || existing.user?.isSystemAccount) throw new NotFoundException('Không tìm thấy hồ sơ nhân viên');
        if (existing.isDeleted) throw this.employeeDeleted();
        previousEmployee = existing as unknown as Record<string, unknown>;

        const data: Prisma.EmployeeUncheckedUpdateInput = {};
        if (employeeInput.fullName !== undefined) data.fullName = employeeInput.fullName;
        if (employeeInput.dob !== undefined) data.dob = employeeInput.dob ? dateOnly(employeeInput.dob) : null;
        if (employeeInput.phone !== undefined) data.phone = employeeInput.phone;
        if (employeeInput.address !== undefined) data.address = employeeInput.address;
        if (employeeInput.citizenId !== undefined) data.citizenId = employeeInput.citizenId;
        if (employeeInput.citizenIdIssuedPlace !== undefined) data.citizenIdIssuedPlace = employeeInput.citizenIdIssuedPlace;
        if (employeeInput.startDate !== undefined) data.startDate = employeeInput.startDate ? dateOnly(employeeInput.startDate) : null;
        if (employeeInput.bankName !== undefined) data.bankName = employeeInput.bankName;
        if (employeeInput.bankAccountNo !== undefined) data.bankAccountNo = employeeInput.bankAccountNo;
        if (employeeInput.bankAccountName !== undefined) data.bankAccountName = employeeInput.bankAccountName;
        if (employeeInput.avatarUrl !== undefined) data.avatarUrl = employeeInput.avatarUrl;
        if (employeeInput.attachmentUrls !== undefined) data.attachmentUrls = employeeInput.attachmentUrls as Prisma.InputJsonArray;
        if (employeeInput.note !== undefined) data.note = employeeInput.note;
        if (employeeInput.positionId !== undefined) {
          data.positionId = (await this.resolveMdmReference(MdmCategory.POSITION, employeeInput.positionId, tx)).id;
        }
        if (employeeInput.specialtyId !== undefined) {
          data.specialtyId = (await this.resolveMdmReference(MdmCategory.SPECIALTY, employeeInput.specialtyId, tx)).id;
        }
        if (employeeInput.fullName !== undefined) {
          const existingEmployees = await tx.employee.findMany({
            where: { id: { not: id }, isDeleted: false, NOT: { user: { is: { isSystemAccount: true } } } },
            select: { id: true, shortName: true },
          });
          data.shortName = generateShortName(employeeInput.fullName, existingEmployees, id);
        }
        await tx.employee.update({ where: { id }, data });
      });
    } catch (error) {
      this.rethrowEmployeeConstraint(error);
    }

    const updatedEmployee = await this.getEmployee(id);
    if (actor) {
      const toDateLabel = (v: unknown) => {
        if (!v) return 'Trống';
        if (v instanceof Date) {
          return `${String(v.getUTCDate()).padStart(2, '0')}/${String(v.getUTCMonth() + 1).padStart(2, '0')}/${v.getUTCFullYear()}`;
        }
        if (typeof v === 'string' && v.length >= 10) {
          const [y, m, d] = v.slice(0, 10).split('-');
          return d && m && y ? `${d}/${m}/${y}` : v;
        }
        return String(v);
      };
      const toText = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : 'Trống');
      const changes: AuditChangeEntry[] = [];
      const prev = previousEmployee as Record<string, unknown> | null;
      if (prev) {
        if (prev.fullName !== undefined && toText(prev.fullName) !== toText(updatedEmployee.fullName)) {
          addChange(changes, 'Họ và tên', toText(prev.fullName), toText(updatedEmployee.fullName), {
            group: 'Thông tin cá nhân',
          });
        }
        if ('dob' in prev && toDateLabel(prev.dob) !== toDateLabel(updatedEmployee.dob)) {
          addChange(changes, 'Ngày sinh', toDateLabel(prev.dob), toDateLabel(updatedEmployee.dob), {
            group: 'Thông tin cá nhân',
          });
        }
        if ('phone' in prev && toText(prev.phone) !== toText(updatedEmployee.phone)) {
          addChange(changes, 'Số điện thoại', toText(prev.phone), toText(updatedEmployee.phone), {
            group: 'Thông tin cá nhân',
          });
        }
        if ('address' in prev && toText(prev.address) !== toText(updatedEmployee.address)) {
          addChange(changes, 'Địa chỉ', toText(prev.address), toText(updatedEmployee.address), {
            group: 'Thông tin cá nhân',
          });
        }
        if ('citizenId' in prev && toText(prev.citizenId) !== toText(updatedEmployee.citizenId)) {
          addChange(
            changes,
            'Số CCCD',
            maskSensitiveIdentifier(prev.citizenId),
            maskSensitiveIdentifier(updatedEmployee.citizenId),
            { group: 'Thông tin cá nhân' },
          );
        }
        if (
          'citizenIdIssuedPlace' in prev &&
          toText(prev.citizenIdIssuedPlace) !== toText(updatedEmployee.citizenIdIssuedPlace)
        ) {
          addChange(
            changes,
            'Nơi cấp CCCD',
            toText(prev.citizenIdIssuedPlace),
            toText(updatedEmployee.citizenIdIssuedPlace),
            { group: 'Thông tin cá nhân' },
          );
        }
        if ('startDate' in prev && toDateLabel(prev.startDate) !== toDateLabel(updatedEmployee.startDate)) {
          addChange(changes, 'Ngày vào làm', toDateLabel(prev.startDate), toDateLabel(updatedEmployee.startDate), {
            group: 'Công việc',
          });
        }
        const prevPosName = (prev.position as { name?: string } | null | undefined)?.name;
        if (prevPosName !== undefined && toText(prevPosName) !== toText(updatedEmployee.position?.name)) {
          addChange(changes, 'Chức vụ', toText(prevPosName), toText(updatedEmployee.position?.name), {
            group: 'Công việc',
          });
        }
        const prevSpecName = (prev.specialty as { name?: string } | null | undefined)?.name;
        if (prevSpecName !== undefined && toText(prevSpecName) !== toText(updatedEmployee.specialty?.name)) {
          addChange(changes, 'Chuyên môn', toText(prevSpecName), toText(updatedEmployee.specialty?.name), {
            group: 'Công việc',
          });
        }
        if ('bankName' in prev && toText(prev.bankName) !== toText(updatedEmployee.bankName)) {
          addChange(changes, 'Ngân hàng', toText(prev.bankName), toText(updatedEmployee.bankName), {
            group: 'Tài khoản ngân hàng',
          });
        }
        if ('bankAccountNo' in prev && toText(prev.bankAccountNo) !== toText(updatedEmployee.bankAccountNo)) {
          addChange(
            changes,
            'STK',
            maskSensitiveIdentifier(prev.bankAccountNo),
            maskSensitiveIdentifier(updatedEmployee.bankAccountNo),
            { group: 'Tài khoản ngân hàng' },
          );
        }
        if ('bankAccountName' in prev && toText(prev.bankAccountName) !== toText(updatedEmployee.bankAccountName)) {
          addChange(
            changes,
            'Chủ TK',
            toText(prev.bankAccountName),
            toText(updatedEmployee.bankAccountName),
            { group: 'Tài khoản ngân hàng' },
          );
        }
        if ('note' in prev && toText(prev.note) !== toText(updatedEmployee.note)) {
          addChange(changes, 'Ghi chú', toText(prev.note), toText(updatedEmployee.note), { group: 'Ghi chú' });
        }
      }
      await this.auditLogService?.record({
        module: 'EMPLOYEES',
        action: 'Cập nhật hồ sơ',
        detail: `${updatedEmployee.fullName} (${updatedEmployee.shortName})`,
        message: 'cập nhật hồ sơ nhân sự',
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'UPDATE',
          subject: `${updatedEmployee.fullName} (${updatedEmployee.shortName})`,
          changes,
          extra: {
            employeeId: id,
            employeeName: updatedEmployee.fullName,
          },
        }),
      });
    }
    this.posSocketGateway?.emitScheduleUpdated();
    this.posSocketGateway?.emitEmployeesUpdated?.();
    return updatedEmployee;
  }

  async softDeleteEmployee(id: number, actor?: AuthPrincipal): Promise<{ id: number; isDeleted: true }> {
    const res = await this.changeEmployeeStatus(id, false, true);
    if (actor) {
      const changes: AuditChangeEntry[] = [];
      addChange(changes, 'Trạng thái', 'Đang làm việc', 'Tạm ngưng (Đã xoá mềm)', {
        group: 'Trạng thái hồ sơ',
        kind: 'status',
      });
      await this.auditLogService?.record({
        module: 'EMPLOYEES',
        action: 'Xoá hồ sơ nhân sự',
        detail: `${res.fullName} (${res.shortName})`,
        message: 'tạm ngưng hồ sơ nhân sự',
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: `${res.fullName} (${res.shortName})`,
          changes,
          extra: { employeeId: id, employeeName: res.fullName },
        }),
      });
    }
    this.posSocketGateway?.emitScheduleUpdated();
    this.posSocketGateway?.emitEmployeesUpdated?.();
    return { id: res.id, isDeleted: true };
  }

  async permanentDeleteEmployee(id: number, actor?: AuthPrincipal): Promise<{ id: number; deleted: true }> {
    const res = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.employee.findUnique({
        where: { id },
        select: {
          id: true,
          fullName: true,
          shortName: true,
          isDeleted: true,
          deletedAt: true,
          createdAt: true,
          user: { select: { isSuperAdmin: true, isSystemAccount: true } },
        },
      });
      if (!existing || existing.user?.isSystemAccount) throw new NotFoundException('Không tìm thấy hồ sơ nhân viên');
      if (existing.user?.isSuperAdmin) {
        throw new ForbiddenException({
          code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
          message: 'Không thể xoá vĩnh viễn tài khoản Super Admin',
        });
      }
      if (!existing.isDeleted) {
        throw new ConflictException('Chỉ được phép xoá vĩnh viễn nhân sự đang ở trạng thái Tạm ngưng');
      }
      const suspendedAt = existing.deletedAt ?? existing.createdAt;
      const elapsedDays = Math.floor((Date.now() - suspendedAt.getTime()) / (24 * 60 * 60 * 1000));
      if (elapsedDays < 30) {
        const remaining = 30 - elapsedDays;
        throw new ConflictException(`Nhân sự mới tạm ngưng ${elapsedDays} ngày, cần đủ 30 ngày mới được phép xoá vĩnh viễn (còn ${remaining} ngày)`);
      }

      try {
        await tx.user.deleteMany({ where: { employeeId: id } });
        await tx.employee.delete({ where: { id } });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
          throw new ConflictException('Không thể xoá vĩnh viễn nhân sự vì tài khoản này đã có dữ liệu lịch sử nhập kho, kết ca, ứng lương hoặc phân ca.');
        }
        throw error;
      }
      return { id, fullName: existing.fullName, shortName: existing.shortName };
    });

    if (actor) {
      const deleteChanges: AuditChangeEntry[] = [];
      addDeleteField(deleteChanges, 'Họ và tên', `${res.fullName} (${res.shortName})`, {
        group: 'Hồ sơ xoá vĩnh viễn',
        deletedTo: 'Đã xoá vĩnh viễn khỏi hệ thống',
      });
      addChange(deleteChanges, 'Trạng thái hồ sơ', 'Tạm ngưng (>= 30 ngày)', 'Đã xoá vĩnh viễn', {
        group: 'Trạng thái hồ sơ',
        kind: 'status',
      });
      await this.auditLogService?.record({
        module: 'EMPLOYEES',
        action: 'Xoá vĩnh viễn nhân sự',
        detail: `${res.fullName} (${res.shortName})`,
        message: 'xoá vĩnh viễn hồ sơ nhân sự',
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'DELETE',
          subject: `${res.fullName} (${res.shortName})`,
          changes: deleteChanges,
          extra: { employeeId: id, employeeName: res.fullName },
        }),
      });
    }
    this.posSocketGateway?.emitScheduleUpdated();
    this.posSocketGateway?.emitEmployeesUpdated?.();
    return { id: res.id, deleted: true };
  }

  async setEmployeeActiveStatus(id: number, isActive: boolean, actor?: AuthPrincipal): Promise<{ id: number; isDeleted: boolean; isActive: boolean }> {
    const res = await this.changeEmployeeStatus(id, isActive);
    if (actor) {
      const changes: AuditChangeEntry[] = [];
      if (res.wasActive !== isActive) {
        addChange(
          changes,
          'Trạng thái',
          res.wasActive ? 'Đang làm việc' : 'Tạm ngưng',
          isActive ? 'Đang làm việc' : 'Tạm ngưng',
          { group: 'Trạng thái hồ sơ', kind: 'status' },
        );
      }
      await this.auditLogService?.record({
        module: 'EMPLOYEES',
        action: isActive ? 'Khôi phục nhân sự' : 'Ngưng hoạt động',
        detail: `${res.fullName} (${res.shortName})`,
        message: isActive ? 'khôi phục hoạt động nhân sự' : 'tạm ngưng hoạt động nhân sự',
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: `${res.fullName} (${res.shortName})`,
          changes,
          extra: {
            employeeId: id,
            employeeName: res.fullName,
            isActive,
          },
        }),
      });
    }
    this.posSocketGateway?.emitScheduleUpdated();
    this.posSocketGateway?.emitEmployeesUpdated?.();
    return { id: res.id, isDeleted: !isActive, isActive };
  }

  private async changeEmployeeStatus(id: number, isActive: boolean, rejectAlreadyInactive = false) {
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id} FOR UPDATE`;
      const employee = await tx.employee.findUnique({
        where: { id },
        select: { id: true, fullName: true, shortName: true, isDeleted: true },
      });
      if (!employee) throw new NotFoundException('Không tìm thấy hồ sơ nhân viên');

      // Login takes the same user lock before writing its session in production.
      const [account] = await tx.$queryRaw<Array<{
        id: number;
        isActive: boolean;
        isSuperAdmin: boolean;
        isSystemAccount: boolean;
        activeSessionId: string | null;
      }>>`
        SELECT id, is_active AS "isActive", is_super_admin AS "isSuperAdmin",
               is_system_account AS "isSystemAccount",
               active_session_id AS "activeSessionId"
        FROM users WHERE employee_id = ${id} FOR UPDATE
      `;
      if (account?.isSystemAccount) {
        throw new NotFoundException('Không tìm thấy hồ sơ nhân viên');
      }
      if (!isActive && account?.isSuperAdmin) {
        throw new ForbiddenException({
          code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
          message: 'Tài khoản Super Admin mặc định luôn hoạt động và không thể tạm ngưng',
        });
      }
      if (rejectAlreadyInactive && employee.isDeleted) throw this.employeeDeleted();

      const now = new Date();
      const isDeleted = !isActive;
      if (employee.isDeleted !== isDeleted) {
        await tx.employee.update({ where: { id }, data: { isDeleted, deletedAt: isDeleted ? now : null } });
      }

      let revokedSession: { id: string; notice: RevokedSessionNotice } | null = null;
      if (account && (!isActive || !account.isActive || employee.isDeleted)) {
        const notice: RevokedSessionNotice = { reason: 'ACCOUNT_DISABLED', at: now.toISOString() };
        await tx.user.update({
          where: { id: account.id },
          data: {
            isActive,
            activeSessionId: null,
            activeSessionAt: null,
            activeSessionIp: null,
            activeSessionDevice: null,
            activeSessionAgent: null,
            activeSessionMfaVerified: false,
            ...(!isActive || account.activeSessionId ? { lastRevokedNotice: notice } : {}),
          },
        });
        if (account.activeSessionId) revokedSession = { id: account.activeSessionId, notice };
      }

      return { ...employee, wasActive: !employee.isDeleted, revokedSession };
    });
    if (result.revokedSession) {
      this.posSocketGateway?.emitSessionRevoked(result.revokedSession.id, result.revokedSession.notice);
    }
    return result;
  }

  private parseEmployeeFilter(input: EmployeeFilterQuery) {
    const parsed = EmployeeFilterQuerySchema.safeParse(input);
    if (!parsed.success) throw this.invalidEmployeeData(parsed.error.flatten().fieldErrors);
    return parsed.data;
  }

  private async resolveMdmReference(
    category: typeof MdmCategory.POSITION | typeof MdmCategory.SPECIALTY,
    id: number,
    tx: Prisma.TransactionClient,
  ) {
    const selected = await tx.masterData.findUnique({ where: { id }, select: { id: true, category: true, name: true, isActive: true } });
    if (!selected || selected.category !== category || !selected.isActive) {
      throw new NotFoundException(`Không tìm thấy danh mục ${category} đang hoạt động`);
    }
    return this.mdmService.findOrCreate(category, selected.name, {}, tx);
  }

  private invalidEmployeeData(details: unknown): UnprocessableEntityException {
    return new UnprocessableEntityException({
      code: ErrorCodes.VALIDATION_FAILED,
      message: 'Dữ liệu nhân viên không hợp lệ',
      details: { fieldErrors: details },
    });
  }

  private employeeDeleted(): NotFoundException {
    return new NotFoundException({ code: ErrorCodes.HR_EMPLOYEE_DELETED, message: 'Nhân viên đã được xoá' });
  }

  private rethrowEmployeeConstraint(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const target = Array.isArray(error.meta?.target)
        ? error.meta.target.map(String).join(' ').toLowerCase()
        : String(error.meta?.target ?? '').toLowerCase();
      if (target.includes('citizen_id') || target.includes('citizenid')) {
        throw new ConflictException({
          code: ErrorCodes.HR_CITIZEN_ID_DUPLICATE,
          message: 'Số CCCD đã được sử dụng',
        });
      }
      if (target.includes('username')) {
        throw new ConflictException({ code: ErrorCodes.HR_USERNAME_TAKEN, message: 'Tên đăng nhập đã được sử dụng' });
      }
      if (target.includes('employee_id') || target.includes('employeeid')) {
        throw new ConflictException({
          code: ErrorCodes.HR_EMPLOYEE_ACCOUNT_EXISTS,
          message: 'Nhân viên đã có tài khoản đăng nhập',
        });
      }
    }
    throw error;
  }
}
