import { Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CreateSalaryAdvanceSchema,
  ErrorCodes,
  PayrollConfigSchema,
  PayrollQuerySchema,
  PayrollSummaryResponseSchema,
  SalaryAdvanceListQuerySchema,
  SalaryAdvanceListResponseSchema,
  SalaryAdvanceSchema,
  UpdateEmployeePayrollSchema,
  UpdatePayrollConfigSchema,
  UpdateSalaryAdvanceSchema,
  computeAttendanceTotalMinutes,
  computeSegmentDurationMinutes,
  type AuditChangeEntry,
  type AuthPrincipal,
  type CreateSalaryAdvanceInput,
  type PayrollConfig,
  type PayrollQuery,
  type PayrollRow,
  type PayrollShiftType,
  type SalaryAdvance,
  type SalaryAdvanceListQuery,
  type SalaryAdvancePaymentMethod,
  type ScheduleTimeSegment,
  type UpdateEmployeePayrollInput,
  type UpdatePayrollConfigInput,
  type UpdateSalaryAdvanceInput,
} from '@fnb/shared';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  addChange,
  addDeleteField,
  buildAuditMetadata,
  diffField,
  formatMoneyForAudit,
} from '../../common/audit/audit-change.util';
import { compareEmployeesForDisplay } from '../../common/utils/display-order.util';
import { normalizeVietnameseString } from '../../common/utils/normalized-string.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { dateOnly } from '../../common/utils/business-date.util';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';

const SYSTEM_CONFIG_CATEGORY = 'SYSTEM_CONFIG';
const PAYROLL_CONFIG_KEY = 'payroll_config';
const PAYROLL_EMP_PREFIX = 'payroll_emp_profile_';
const PAYROLL_PERIOD_PREFIX = 'payroll_period_';

const DEFAULT_PAYROLL_CONFIG: PayrollConfig = {
  defaultBaseSalary: 7000000,
  standardFullTimeDays: 28,
  standardHoursPerDay: 12,
  defaultPartTimeHourlyRate: 25000,
};

interface EmployeePayrollProfile {
  shiftType?: PayrollShiftType;
  useCustomRate?: boolean;
  customBaseSalary?: number | null;
  customHourlyRate?: number | null;
}

interface PeriodPayrollOverride {
  overrideFullShiftDays?: number | null;
  overrideCustomHours?: number | null;
  bonusOrAdjustment?: number;
  note?: string | null;
}

interface AggregatedAttendance {
  fullShiftDays: number;
  customMinutes: number;
  fullTimeSlots: number;
  partTimeSlots: number;
}

export function computeAttendanceDurationHours(startTime?: string, endTime?: string): number {
  const minutes = computeSegmentDurationMinutes(startTime, endTime);
  if (minutes === 0) return 0;
  return Math.round((minutes / 60) * 100) / 100;
}

function addDaysIso(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function toRecordObject(val: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

function formatAdvancePaymentMethodLabel(method: string): string {
  return method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản';
}

function formatAdvanceDateIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function serializeSalaryAdvance(record: {
  id: number;
  employeeId: number;
  advanceDate: Date;
  amount: Prisma.Decimal;
  paymentMethod: string;
  note: string | null;
  createdBy: number;
  createdAt: Date;
  updatedAt: Date;
  creator?: { username: string; employee?: { fullName: string } | null } | null;
}): SalaryAdvance {
  const paymentMethod: SalaryAdvancePaymentMethod =
    record.paymentMethod === 'CASH' ? 'CASH' : 'TRANSFER';
  return SalaryAdvanceSchema.parse({
    id: record.id,
    employeeId: record.employeeId,
    advanceDate: formatAdvanceDateIso(record.advanceDate),
    amount: Number(record.amount.toFixed(2)),
    paymentMethod,
    note: record.note ?? null,
    createdBy: record.createdBy,
    createdByName: record.creator?.employee?.fullName ?? record.creator?.username ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  });
}

@Injectable()
export class PayrollService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(AuditLogService) private readonly auditLogService?: AuditLogService,
    @Optional() @Inject(PosSocketGateway) private readonly posSocketGateway?: PosSocketGateway,
  ) {}

  async getPayrollSummary(query: PayrollQuery) {
    const parsed = PayrollQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Bộ lọc kỳ tính lương không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    const { fromDate, toDate, keyword } = parsed.data;
    const config = await this.loadPayrollConfig();

    const searchFromMonday = addDaysIso(fromDate, -6);
    const periodPrefixForRange = `${PAYROLL_PERIOD_PREFIX}${fromDate}_${toDate}_emp_`;

    const [rawEmployees, scheduleCells, configRows, advanceRows] = await Promise.all([
      this.prisma.employee.findMany({
        where: { isDeleted: false, NOT: { user: { is: { isSystemAccount: true } } } },
        orderBy: [{ id: 'asc' }],
        include: {
          position: { select: { name: true, normalizedName: true, metadata: true } },
          specialty: { select: { name: true, normalizedName: true, metadata: true } },
          user: { select: { username: true, isSuperAdmin: true, isActive: true } },
        },
      }),
      this.prisma.workSchedule.findMany({
        where: {
          weekStartDate: {
            gte: dateOnly(searchFromMonday),
            lte: dateOnly(toDate),
          },
        },
        select: {
          weekStartDate: true,
          dayOfWeek: true,
          timeSlot: true,
          employeeIds: true,
        },
      }),
      typeof this.prisma.masterData?.findMany === 'function'
        ? this.prisma.masterData.findMany({
            where: {
              category: SYSTEM_CONFIG_CATEGORY,
              OR: [
                { normalizedName: { startsWith: PAYROLL_EMP_PREFIX } },
                { normalizedName: { startsWith: periodPrefixForRange } },
              ],
            },
            select: { normalizedName: true, metadata: true },
          })
        : Promise.resolve([]),
      typeof this.prisma.salaryAdvance?.findMany === 'function'
        ? this.prisma.salaryAdvance.findMany({
            where: {
              isDeleted: false,
              advanceDate: {
                gte: dateOnly(fromDate),
                lte: dateOnly(toDate),
              },
            },
            select: { employeeId: true, amount: true },
          })
        : Promise.resolve([]),
    ]);

    const advancesByEmpId = new Map<number, { total: Prisma.Decimal; count: number }>();
    for (const adv of advanceRows) {
      const current = advancesByEmpId.get(adv.employeeId) ?? {
        total: new Prisma.Decimal(0),
        count: 0,
      };
      current.total = current.total.plus(adv.amount);
      current.count += 1;
      advancesByEmpId.set(adv.employeeId, current);
    }

    const empProfileMap = new Map<number, EmployeePayrollProfile>();
    const periodOverrideMap = new Map<number, PeriodPayrollOverride>();

    for (const row of configRows) {
      const meta = toRecordObject(row.metadata);
      if (row.normalizedName.startsWith(PAYROLL_EMP_PREFIX)) {
        const empId = Number(row.normalizedName.slice(PAYROLL_EMP_PREFIX.length));
        if (Number.isSafeInteger(empId) && empId > 0) {
          empProfileMap.set(empId, {
            shiftType: meta.shiftType === 'PART_TIME' ? 'PART_TIME' : meta.shiftType === 'FULL_TIME' ? 'FULL_TIME' : undefined,
            useCustomRate: meta.useCustomRate === true,
            customBaseSalary: typeof meta.customBaseSalary === 'number' ? meta.customBaseSalary : null,
            customHourlyRate: typeof meta.customHourlyRate === 'number' ? meta.customHourlyRate : null,
          });
        }
      } else if (row.normalizedName.startsWith(periodPrefixForRange)) {
        const empId = Number(row.normalizedName.slice(periodPrefixForRange.length));
        if (Number.isSafeInteger(empId) && empId > 0) {
          periodOverrideMap.set(empId, {
            overrideFullShiftDays: typeof meta.overrideFullShiftDays === 'number' ? meta.overrideFullShiftDays : null,
            overrideCustomHours: typeof meta.overrideCustomHours === 'number' ? meta.overrideCustomHours : null,
            bonusOrAdjustment: typeof meta.bonusOrAdjustment === 'number' ? meta.bonusOrAdjustment : 0,
            note: typeof meta.note === 'string' ? meta.note : null,
          });
        }
      }
    }

    const attendanceByEmpId = new Map<number, AggregatedAttendance>();
    const ensureAgg = (empId: number): AggregatedAttendance => {
      let agg = attendanceByEmpId.get(empId);
      if (!agg) {
        agg = { fullShiftDays: 0, customMinutes: 0, fullTimeSlots: 0, partTimeSlots: 0 };
        attendanceByEmpId.set(empId, agg);
      }
      return agg;
    };

    for (const cell of scheduleCells) {
      const mondayIso = cell.weekStartDate.toISOString().slice(0, 10);
      const cellDate = addDaysIso(mondayIso, cell.dayOfWeek);
      if (cellDate < fromDate || cellDate > toDate) continue;

      const isFullTimeSlot = cell.timeSlot.toLowerCase().includes('full');
      const isPartTimeSlot = cell.timeSlot.toLowerCase().includes('part');
      const entries = Array.isArray(cell.employeeIds) ? cell.employeeIds : [];

      for (const entry of entries) {
        let empId = 0;
        let mode: 'FULL_SHIFT' | 'CUSTOM_HOURS' | undefined;
        let startTime: string | undefined;
        let endTime: string | undefined;
        let segments: ScheduleTimeSegment[] | undefined;

        if (typeof entry === 'number' && Number.isSafeInteger(entry) && entry > 0) {
          empId = entry;
        } else if (entry && typeof entry === 'object' && 'employeeId' in entry) {
          const obj = entry as {
            employeeId?: unknown;
            mode?: unknown;
            startTime?: unknown;
            endTime?: unknown;
            segments?: unknown;
          };
          if (typeof obj.employeeId === 'number' && Number.isSafeInteger(obj.employeeId) && obj.employeeId > 0) {
            empId = obj.employeeId;
            if (obj.mode === 'FULL_SHIFT' || obj.mode === 'CUSTOM_HOURS') mode = obj.mode;
            if (typeof obj.startTime === 'string') startTime = obj.startTime;
            if (typeof obj.endTime === 'string') endTime = obj.endTime;
            if (Array.isArray(obj.segments)) {
              const parsedSegments = obj.segments.flatMap((seg) => {
                if (!seg || typeof seg !== 'object') return [];
                const s = seg as { startTime?: unknown; endTime?: unknown };
                return typeof s.startTime === 'string' && typeof s.endTime === 'string'
                  ? [{ startTime: s.startTime, endTime: s.endTime }]
                  : [];
              });
              if (parsedSegments.length > 0) segments = parsedSegments;
            }
          }
        }

        if (empId <= 0) continue;
        const agg = ensureAgg(empId);
        if (isFullTimeSlot) agg.fullTimeSlots += 1;
        if (isPartTimeSlot) agg.partTimeSlots += 1;

        if (isFullTimeSlot) {
          if (mode === 'FULL_SHIFT' || (!mode && !startTime && !endTime && !segments?.length)) {
            agg.fullShiftDays += 1;
          } else {
            agg.customMinutes += computeAttendanceTotalMinutes({ startTime, endTime, segments });
          }
        } else {
          if (mode === 'FULL_SHIFT') {
            agg.fullShiftDays += 1;
          } else {
            agg.customMinutes += computeAttendanceTotalMinutes({ startTime, endTime, segments });
          }
        }
      }
    }

    // EC-HR-02: Include soft-deleted employees who have attendance, manual period overrides, or salary advances in [fromDate, toDate]
    const activeIds = new Set(rawEmployees.map((emp) => emp.id));
    const missingReferencedIds = Array.from(
      new Set([...attendanceByEmpId.keys(), ...periodOverrideMap.keys(), ...advancesByEmpId.keys()]),
    ).filter((id) => !activeIds.has(id));

    const deletedReferencedEmployees =
      missingReferencedIds.length > 0
        ? await this.prisma.employee.findMany({
            where: { id: { in: missingReferencedIds }, NOT: { user: { is: { isSystemAccount: true } } } },
            orderBy: [{ id: 'asc' }],
            include: {
              position: { select: { name: true, normalizedName: true, metadata: true } },
              specialty: { select: { name: true, normalizedName: true, metadata: true } },
              user: { select: { username: true, isSuperAdmin: true, isActive: true } },
            },
          })
        : [];

    const employees = [...rawEmployees, ...deletedReferencedEmployees].sort(compareEmployeesForDisplay);

    const normalizedKeyword = normalizeVietnameseString(keyword ?? '');
    const rows: PayrollRow[] = [];

    for (const emp of employees) {
      if (normalizedKeyword) {
        const matches =
          normalizeVietnameseString(emp.fullName).includes(normalizedKeyword) ||
          normalizeVietnameseString(emp.shortName).includes(normalizedKeyword);
        if (!matches) continue;
      }

      const agg = attendanceByEmpId.get(emp.id) ?? {
        fullShiftDays: 0,
        customMinutes: 0,
        fullTimeSlots: 0,
        partTimeSlots: 0,
      };
      const scheduleCustomHours = Math.round((agg.customMinutes / 60) * 100) / 100;
      const profile = empProfileMap.get(emp.id);
      const override = periodOverrideMap.get(emp.id);

      const inferredShiftType: PayrollShiftType =
        agg.partTimeSlots > 0 && agg.fullTimeSlots === 0 ? 'PART_TIME' : 'FULL_TIME';
      const shiftType: PayrollShiftType = profile?.shiftType ?? inferredShiftType;

      const useCustomRate = Boolean(profile?.useCustomRate);
      const appliedBaseSalary =
        useCustomRate && profile?.customBaseSalary != null
          ? profile.customBaseSalary
          : config.defaultBaseSalary;
      const appliedHourlyRate =
        shiftType === 'FULL_TIME'
          ? Math.round((appliedBaseSalary / config.standardFullTimeDays / config.standardHoursPerDay) * 100) / 100
          : useCustomRate && profile?.customHourlyRate != null
            ? profile.customHourlyRate
            : config.defaultPartTimeHourlyRate;

      const fullShiftDays =
        override?.overrideFullShiftDays !== undefined && override?.overrideFullShiftDays !== null
          ? override.overrideFullShiftDays
          : agg.fullShiftDays;
      const customHours =
        override?.overrideCustomHours !== undefined && override?.overrideCustomHours !== null
          ? override.overrideCustomHours
          : scheduleCustomHours;
      const bonusOrAdjustment = override?.bonusOrAdjustment ?? 0;

      const hasManualOverride = Boolean(
        useCustomRate ||
          override?.overrideFullShiftDays != null ||
          override?.overrideCustomHours != null ||
          bonusOrAdjustment !== 0 ||
          override?.note,
      );

      let totalSalary = 0;
      if (shiftType === 'FULL_TIME') {
        const dailyRate = appliedBaseSalary / config.standardFullTimeDays;
        const ftHourlyRate = dailyRate / config.standardHoursPerDay;
        totalSalary = Math.round(fullShiftDays * dailyRate + customHours * ftHourlyRate + bonusOrAdjustment);
      } else {
        totalSalary = Math.round(
          customHours * appliedHourlyRate +
            fullShiftDays * config.standardHoursPerDay * appliedHourlyRate +
            bonusOrAdjustment,
        );
      }

      const advAgg = advancesByEmpId.get(emp.id);
      const totalAdvances = advAgg ? Number(advAgg.total.toFixed(2)) : 0;
      const advanceCount = advAgg?.count ?? 0;
      const netSalary = Math.round((totalSalary - totalAdvances) * 100) / 100;

      rows.push({
        employeeId: emp.id,
        fullName: emp.fullName,
        shortName: emp.shortName,
        isDeleted: emp.isDeleted,
        positionName: emp.position?.name ?? null,
        specialtyName: emp.specialty?.name ?? null,
        shiftType,
        scheduleFullShiftDays: agg.fullShiftDays,
        scheduleCustomHours,
        fullShiftDays,
        customHours,
        hasManualOverride,
        useCustomRate,
        appliedBaseSalary,
        appliedHourlyRate,
        bonusOrAdjustment,
        note: override?.note ?? null,
        totalSalary,
        totalAdvances,
        advanceCount,
        netSalary,
      });
    }

    const totalFullShiftDays = Math.round(rows.reduce((sum, r) => sum + r.fullShiftDays, 0) * 100) / 100;
    const totalCustomHours = Math.round(rows.reduce((sum, r) => sum + r.customHours, 0) * 100) / 100;
    const totalSalary = rows.reduce((sum, r) => sum + r.totalSalary, 0);
    const totalAdvances = Math.round(rows.reduce((sum, r) => sum + r.totalAdvances, 0) * 100) / 100;
    const totalNetSalary = Math.round((totalSalary - totalAdvances) * 100) / 100;

    return PayrollSummaryResponseSchema.parse({
      fromDate,
      toDate,
      config,
      items: rows,
      summary: {
        totalEmployees: rows.length,
        totalFullShiftDays,
        totalCustomHours,
        totalSalary,
        totalAdvances,
        totalNetSalary,
      },
    });
  }

  async updatePayrollConfig(input: UpdatePayrollConfigInput, actor?: AuthPrincipal) {
    const parsed = UpdatePayrollConfigSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Cấu hình tính lương không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    const previous = await this.loadPayrollConfig();
    const nextConfig = parsed.data;

    await this.prisma.masterData.upsert({
      where: {
        category_normalizedName: {
          category: SYSTEM_CONFIG_CATEGORY,
          normalizedName: PAYROLL_CONFIG_KEY,
        },
      },
      create: {
        category: SYSTEM_CONFIG_CATEGORY,
        name: 'Cấu hình Bảng tính lương',
        normalizedName: PAYROLL_CONFIG_KEY,
        isActive: true,
        metadata: nextConfig as unknown as Prisma.InputJsonObject,
      },
      update: {
        isActive: true,
        metadata: nextConfig as unknown as Prisma.InputJsonObject,
      },
    });

    const changes: AuditChangeEntry[] = [];
    if (previous.defaultBaseSalary !== nextConfig.defaultBaseSalary) {
      addChange(
        changes,
        'Lương cơ bản mặc định',
        formatMoneyForAudit(previous.defaultBaseSalary),
        formatMoneyForAudit(nextConfig.defaultBaseSalary),
        { group: 'Mức lương mặc định', kind: 'money' },
      );
    }
    if (previous.standardFullTimeDays !== nextConfig.standardFullTimeDays) {
      addChange(
        changes,
        'Số ngày chuẩn Full-time',
        String(previous.standardFullTimeDays),
        String(nextConfig.standardFullTimeDays),
        { group: 'Định mức thời gian' },
      );
    }
    if (previous.standardHoursPerDay !== nextConfig.standardHoursPerDay) {
      addChange(
        changes,
        'Số giờ chuẩn 1 ngày Full ca',
        String(previous.standardHoursPerDay),
        String(nextConfig.standardHoursPerDay),
        { group: 'Định mức thời gian' },
      );
    }
    if (previous.defaultPartTimeHourlyRate !== nextConfig.defaultPartTimeHourlyRate) {
      addChange(
        changes,
        'Lương theo giờ Part-time mặc định',
        formatMoneyForAudit(previous.defaultPartTimeHourlyRate),
        formatMoneyForAudit(nextConfig.defaultPartTimeHourlyRate),
        { group: 'Mức lương mặc định', kind: 'money' },
      );
    }

    await this.auditLogService?.record({
      module: 'PAYROLL',
      action: 'Cấu hình tính lương',
      detail: `Lương CB ${formatMoneyForAudit(nextConfig.defaultBaseSalary)} / ${nextConfig.standardFullTimeDays} ngày (${nextConfig.standardHoursPerDay}h), Part-time ${formatMoneyForAudit(nextConfig.defaultPartTimeHourlyRate)}/h`,
      message: 'cập nhật cấu hình công thức Bảng tính lương',
      actor,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: 'Cấu hình công thức Bảng tính lương',
        changes,
        extra: { ...nextConfig },
      }),
    });

    this.posSocketGateway?.emitPayrollUpdated();

    return nextConfig;
  }

  async updateEmployeePayroll(
    employeeId: number,
    input: UpdateEmployeePayrollInput,
    actor?: AuthPrincipal,
  ) {
    const parsed = UpdateEmployeePayrollSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Dữ liệu chỉnh sửa lương nhân viên không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, fullName: true, shortName: true, user: { select: { isSystemAccount: true } } },
    });
    if (!employee || employee.user?.isSystemAccount) {
      throw new NotFoundException({ message: 'Không tìm thấy hồ sơ nhân viên' });
    }

    const data = parsed.data;
    const empProfileKey = `${PAYROLL_EMP_PREFIX}${employeeId}`;
    const periodKey = `${PAYROLL_PERIOD_PREFIX}${data.fromDate}_${data.toDate}_emp_${employeeId}`;

    let prevProfileRaw: Record<string, unknown> | null = null;
    let prevPeriodRaw: Record<string, unknown> | null = null;
    if (typeof this.prisma.masterData?.findMany === 'function' && this.auditLogService) {
      const existingMetaRows = await this.prisma.masterData.findMany({
        where: {
          category: SYSTEM_CONFIG_CATEGORY,
          normalizedName: { in: [empProfileKey, periodKey] },
        },
        select: { normalizedName: true, metadata: true },
      });
      for (const row of existingMetaRows) {
        if (!row?.metadata || typeof row.metadata !== 'object' || Array.isArray(row.metadata)) continue;
        if (row.normalizedName === empProfileKey) {
          prevProfileRaw = row.metadata as Record<string, unknown>;
        } else if (row.normalizedName === periodKey) {
          prevPeriodRaw = row.metadata as Record<string, unknown>;
        }
      }
    }

    const empProfileMeta: Prisma.InputJsonObject = {
      shiftType: data.shiftType,
      useCustomRate: data.useCustomRate,
      customBaseSalary: data.customBaseSalary ?? null,
      customHourlyRate: data.customHourlyRate ?? null,
    };

    const periodMeta: Prisma.InputJsonObject = {
      overrideFullShiftDays: data.overrideFullShiftDays ?? null,
      overrideCustomHours: data.overrideCustomHours ?? null,
      bonusOrAdjustment: data.bonusOrAdjustment,
      note: data.note ?? null,
    };

    await this.prisma.$transaction([
      this.prisma.masterData.upsert({
        where: {
          category_normalizedName: {
            category: SYSTEM_CONFIG_CATEGORY,
            normalizedName: empProfileKey,
          },
        },
        create: {
          category: SYSTEM_CONFIG_CATEGORY,
          name: `Cấu hình lương ${employee.shortName}`,
          normalizedName: empProfileKey,
          isActive: true,
          metadata: empProfileMeta,
        },
        update: {
          isActive: true,
          metadata: empProfileMeta,
        },
      }),
      this.prisma.masterData.upsert({
        where: {
          category_normalizedName: {
            category: SYSTEM_CONFIG_CATEGORY,
            normalizedName: periodKey,
          },
        },
        create: {
          category: SYSTEM_CONFIG_CATEGORY,
          name: `Điều chỉnh lương ${employee.shortName} (${data.fromDate}→${data.toDate})`,
          normalizedName: periodKey,
          isActive: true,
          metadata: periodMeta,
        },
        update: {
          isActive: true,
          metadata: periodMeta,
        },
      }),
    ]);

    const fmtShift = (s: unknown) => (s === 'PART_TIME' ? 'Part-time' : s === 'FULL_TIME' ? 'Full-time' : 'Mặc định');
    const fmtOptMoney = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) ? formatMoneyForAudit(v) : 'Theo cấu hình chung';
    const fmtOptNum = (v: unknown, unit: string) =>
      typeof v === 'number' && Number.isFinite(v) ? `${v} ${unit}` : 'Theo chấm công';

    const changes: AuditChangeEntry[] = [];
    const oldShift = prevProfileRaw ? fmtShift(prevProfileRaw.shiftType) : 'Chưa cấu hình';
    const newShift = fmtShift(data.shiftType);
    diffField(changes, 'Hình thức ca', oldShift, newShift, { group: 'Cấu hình lương nhân sự' });

    const oldCustomRate = prevProfileRaw ? (prevProfileRaw.useCustomRate ? 'Áp dụng mức riêng' : 'Theo mức chung') : 'Theo mức chung';
    const newCustomRate = data.useCustomRate ? 'Áp dụng mức riêng' : 'Theo mức chung';
    diffField(changes, 'Áp dụng mức lương riêng', oldCustomRate, newCustomRate, {
      group: 'Cấu hình lương nhân sự',
      kind: 'status',
    });

    diffField(
      changes,
      'Lương cơ bản riêng',
      fmtOptMoney(prevProfileRaw?.customBaseSalary),
      fmtOptMoney(data.customBaseSalary),
      { group: 'Cấu hình lương nhân sự', kind: 'money' },
    );
    diffField(
      changes,
      'Lương theo giờ riêng',
      fmtOptMoney(prevProfileRaw?.customHourlyRate),
      fmtOptMoney(data.customHourlyRate),
      { group: 'Cấu hình lương nhân sự', kind: 'money' },
    );
    diffField(
      changes,
      'Ngày công Full-time điều chỉnh',
      fmtOptNum(prevPeriodRaw?.overrideFullShiftDays, 'ngày'),
      fmtOptNum(data.overrideFullShiftDays, 'ngày'),
      { group: `Điều chỉnh kỳ ${data.fromDate} → ${data.toDate}` },
    );
    diffField(
      changes,
      'Giờ làm tuỳ chỉnh / Part-time',
      fmtOptNum(prevPeriodRaw?.overrideCustomHours, 'giờ'),
      fmtOptNum(data.overrideCustomHours, 'giờ'),
      { group: `Điều chỉnh kỳ ${data.fromDate} → ${data.toDate}` },
    );
    diffField(
      changes,
      'Thưởng / Điều chỉnh kỳ',
      formatMoneyForAudit(typeof prevPeriodRaw?.bonusOrAdjustment === 'number' ? prevPeriodRaw.bonusOrAdjustment : 0),
      formatMoneyForAudit(data.bonusOrAdjustment),
      { group: `Điều chỉnh kỳ ${data.fromDate} → ${data.toDate}`, kind: 'money' },
    );
    diffField(
      changes,
      'Ghi chú điều chỉnh',
      typeof prevPeriodRaw?.note === 'string' && prevPeriodRaw.note ? prevPeriodRaw.note : 'Trống',
      data.note?.trim() ? data.note.trim() : 'Trống',
      { group: `Điều chỉnh kỳ ${data.fromDate} → ${data.toDate}` },
    );

    await this.auditLogService?.record({
      module: 'PAYROLL',
      action: 'Chỉnh sửa lương nhân viên',
      detail: `${employee.fullName} (@${employee.shortName}) kỳ ${data.fromDate} → ${data.toDate}`,
      message: `chỉnh sửa bảng lương của nhân viên ${employee.fullName} (ca ${data.shiftType === 'FULL_TIME' ? 'Full-time' : 'Part-time'})`,
      actor,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: `${employee.fullName} (${data.fromDate} → ${data.toDate})`,
        reason: data.note?.trim() || undefined,
        changes,
        extra: {
          employeeId,
          employeeName: employee.fullName,
          fromDate: data.fromDate,
          toDate: data.toDate,
          shiftType: data.shiftType,
          useCustomRate: data.useCustomRate,
          customBaseSalary: data.customBaseSalary ?? null,
          customHourlyRate: data.customHourlyRate ?? null,
          overrideFullShiftDays: data.overrideFullShiftDays ?? null,
          overrideCustomHours: data.overrideCustomHours ?? null,
          bonusOrAdjustment: data.bonusOrAdjustment,
          note: data.note ?? null,
        },
      }),
    });

    const summary = await this.getPayrollSummary({
      fromDate: data.fromDate,
      toDate: data.toDate,
    });
    this.posSocketGateway?.emitPayrollUpdated({ employeeId });
    return summary.items.find((item) => item.employeeId === employeeId) ?? null;
  }

  async listEmployeeAdvances(employeeId: number, query: SalaryAdvanceListQuery) {
    const parsed = SalaryAdvanceListQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Bộ lọc kỳ ứng lương không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, fullName: true, shortName: true, user: { select: { isSystemAccount: true } } },
    });
    if (!employee || employee.user?.isSystemAccount) {
      throw new NotFoundException({ message: 'Không tìm thấy hồ sơ nhân viên' });
    }

    const { fromDate, toDate } = parsed.data;
    const rows = await this.prisma.salaryAdvance.findMany({
      where: {
        employeeId,
        isDeleted: false,
        advanceDate: {
          gte: dateOnly(fromDate),
          lte: dateOnly(toDate),
        },
      },
      orderBy: [{ advanceDate: 'desc' }, { id: 'desc' }],
      include: {
        creator: {
          select: {
            username: true,
            employee: { select: { fullName: true } },
          },
        },
      },
    });

    const totalDecimal = rows.reduce(
      (sum, row) => sum.plus(row.amount),
      new Prisma.Decimal(0),
    );

    return SalaryAdvanceListResponseSchema.parse({
      employeeId: employee.id,
      fullName: employee.fullName,
      shortName: employee.shortName,
      fromDate,
      toDate,
      totalAdvances: Number(totalDecimal.toFixed(2)),
      items: rows.map(serializeSalaryAdvance),
    });
  }

  async createEmployeeAdvance(
    employeeId: number,
    input: CreateSalaryAdvanceInput,
    actor: AuthPrincipal,
  ): Promise<SalaryAdvance> {
    const parsed = CreateSalaryAdvanceSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Dữ liệu phiếu ứng lương không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, fullName: true, shortName: true, user: { select: { isSystemAccount: true } } },
    });
    if (!employee || employee.user?.isSystemAccount) {
      throw new NotFoundException({ message: 'Không tìm thấy hồ sơ nhân viên' });
    }

    const data = parsed.data;
    const created = await this.prisma.salaryAdvance.create({
      data: {
        employeeId,
        advanceDate: dateOnly(data.advanceDate),
        amount: new Prisma.Decimal(data.amount),
        paymentMethod: data.paymentMethod,
        note: data.note?.trim() || null,
        createdBy: actor.id,
      },
      include: {
        creator: {
          select: {
            username: true,
            employee: { select: { fullName: true } },
          },
        },
      },
    });

    const changes: AuditChangeEntry[] = [];
    addChange(changes, 'Ngày ứng', '—', data.advanceDate, { group: 'Phiếu ứng lương' });
    addChange(changes, 'Số tiền ứng', '—', formatMoneyForAudit(data.amount), {
      group: 'Phiếu ứng lương',
      kind: 'money',
    });
    addChange(
      changes,
      'Hình thức chi',
      '—',
      formatAdvancePaymentMethodLabel(data.paymentMethod),
      { group: 'Phiếu ứng lương' },
    );
    if (data.note?.trim()) {
      addChange(changes, 'Ghi chú', '—', data.note.trim(), { group: 'Phiếu ứng lương' });
    }

    await this.auditLogService?.record({
      module: 'PAYROLL',
      action: 'Ghi nhận ứng lương',
      detail: `${employee.fullName} (@${employee.shortName}) ứng ${formatMoneyForAudit(data.amount)} ngày ${data.advanceDate}`,
      message: `ghi nhận phiếu ứng lương ${formatMoneyForAudit(data.amount)} cho nhân viên ${employee.fullName}`,
      actor,
      metadata: buildAuditMetadata({
        operationType: 'CREATE',
        subject: `${employee.fullName} (${data.advanceDate})`,
        reason: data.note?.trim() || undefined,
        changes,
        extra: {
          advanceId: created.id,
          employeeId,
          employeeName: employee.fullName,
          advanceDate: data.advanceDate,
          amount: data.amount,
          paymentMethod: data.paymentMethod,
          note: data.note?.trim() || null,
        },
      }),
    });

    this.posSocketGateway?.emitPayrollUpdated({ employeeId });
    return serializeSalaryAdvance(created);
  }

  async updateSalaryAdvance(
    advanceId: number,
    input: UpdateSalaryAdvanceInput,
    actor: AuthPrincipal,
  ): Promise<SalaryAdvance> {
    const parsed = UpdateSalaryAdvanceSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Dữ liệu chỉnh sửa phiếu ứng lương không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    const existing = await this.prisma.salaryAdvance.findFirst({
      where: { id: advanceId, isDeleted: false },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            shortName: true,
            user: { select: { isSystemAccount: true } },
          },
        },
      },
    });
    if (!existing || existing.employee.user?.isSystemAccount) {
      throw new NotFoundException({ message: 'Không tìm thấy phiếu ứng lương' });
    }

    const data = parsed.data;
    const nextNote = data.note?.trim() || null;
    const updated = await this.prisma.salaryAdvance.update({
      where: { id: advanceId },
      data: {
        advanceDate: dateOnly(data.advanceDate),
        amount: new Prisma.Decimal(data.amount),
        paymentMethod: data.paymentMethod,
        note: nextNote,
      },
      include: {
        creator: {
          select: {
            username: true,
            employee: { select: { fullName: true } },
          },
        },
      },
    });

    const prevDate = formatAdvanceDateIso(existing.advanceDate);
    const prevAmount = Number(existing.amount.toFixed(2));
    const changes: AuditChangeEntry[] = [];
    diffField(changes, 'Ngày ứng', prevDate, data.advanceDate, { group: 'Phiếu ứng lương' });
    diffField(
      changes,
      'Số tiền ứng',
      formatMoneyForAudit(prevAmount),
      formatMoneyForAudit(data.amount),
      { group: 'Phiếu ứng lương', kind: 'money' },
    );
    diffField(
      changes,
      'Hình thức chi',
      formatAdvancePaymentMethodLabel(existing.paymentMethod),
      formatAdvancePaymentMethodLabel(data.paymentMethod),
      { group: 'Phiếu ứng lương' },
    );
    diffField(
      changes,
      'Ghi chú',
      existing.note?.trim() || 'Trống',
      nextNote || 'Trống',
      { group: 'Phiếu ứng lương' },
    );

    await this.auditLogService?.record({
      module: 'PAYROLL',
      action: 'Chỉnh sửa phiếu ứng lương',
      detail: `${existing.employee.fullName} (@${existing.employee.shortName}) phiếu #${advanceId}`,
      message: `chỉnh sửa phiếu ứng lương #${advanceId} của nhân viên ${existing.employee.fullName}`,
      actor,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: `${existing.employee.fullName} (Phiếu ứng #${advanceId})`,
        reason: nextNote || undefined,
        changes,
        extra: {
          advanceId,
          employeeId: existing.employeeId,
          employeeName: existing.employee.fullName,
          advanceDate: data.advanceDate,
          amount: data.amount,
          paymentMethod: data.paymentMethod,
          note: nextNote,
        },
      }),
    });

    this.posSocketGateway?.emitPayrollUpdated({ employeeId: existing.employeeId });
    return serializeSalaryAdvance(updated);
  }

  async deleteSalaryAdvance(
    advanceId: number,
    actor: AuthPrincipal,
  ): Promise<{ id: number; deleted: true }> {
    const existing = await this.prisma.salaryAdvance.findFirst({
      where: { id: advanceId, isDeleted: false },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            shortName: true,
            user: { select: { isSystemAccount: true } },
          },
        },
      },
    });
    if (!existing || existing.employee.user?.isSystemAccount) {
      throw new NotFoundException({ message: 'Không tìm thấy phiếu ứng lương' });
    }

    await this.prisma.salaryAdvance.update({
      where: { id: advanceId },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
      },
    });

    const prevDate = formatAdvanceDateIso(existing.advanceDate);
    const prevAmount = Number(existing.amount.toFixed(2));
    const changes: AuditChangeEntry[] = [];
    addDeleteField(
      changes,
      'Phiếu ứng lương',
      `${formatMoneyForAudit(prevAmount)} (${prevDate}, ${formatAdvancePaymentMethodLabel(existing.paymentMethod)})`,
      { group: 'Phiếu ứng lương', deletedTo: 'Đã xoá mềm' },
    );
    if (existing.note?.trim()) {
      addDeleteField(changes, 'Ghi chú', existing.note.trim(), {
        group: 'Phiếu ứng lương',
        deletedTo: 'Đã xoá mềm',
      });
    }

    await this.auditLogService?.record({
      module: 'PAYROLL',
      action: 'Xoá phiếu ứng lương',
      detail: `${existing.employee.fullName} (@${existing.employee.shortName}) phiếu #${advanceId} (${formatMoneyForAudit(prevAmount)})`,
      message: `xoá phiếu ứng lương #${advanceId} (${formatMoneyForAudit(prevAmount)}) của nhân viên ${existing.employee.fullName}`,
      actor,
      metadata: buildAuditMetadata({
        operationType: 'DELETE',
        subject: `${existing.employee.fullName} (Phiếu ứng #${advanceId})`,
        changes,
        extra: {
          advanceId,
          employeeId: existing.employeeId,
          employeeName: existing.employee.fullName,
          advanceDate: prevDate,
          amount: prevAmount,
          paymentMethod: existing.paymentMethod,
        },
      }),
    });

    this.posSocketGateway?.emitPayrollUpdated({ employeeId: existing.employeeId });
    return { id: advanceId, deleted: true };
  }

  private async loadPayrollConfig(): Promise<PayrollConfig> {
    if (typeof this.prisma.masterData?.findUnique !== 'function') {
      return DEFAULT_PAYROLL_CONFIG;
    }
    const row = await this.prisma.masterData.findUnique({
      where: {
        category_normalizedName: {
          category: SYSTEM_CONFIG_CATEGORY,
          normalizedName: PAYROLL_CONFIG_KEY,
        },
      },
      select: { metadata: true },
    });
    if (!row) return DEFAULT_PAYROLL_CONFIG;
    const parsed = PayrollConfigSchema.safeParse(row.metadata);
    return parsed.success ? parsed.data : DEFAULT_PAYROLL_CONFIG;
  }
}
