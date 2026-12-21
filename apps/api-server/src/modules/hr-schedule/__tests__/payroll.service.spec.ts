import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PayrollService, computeAttendanceDurationHours } from '../payroll.service';

describe('PayrollService', () => {
  it('computes duration hours cleanly including overnight shifts', () => {
    expect(computeAttendanceDurationHours('08:00', '17:00')).toBe(9);
    expect(computeAttendanceDurationHours('18:00', '01:30')).toBe(7.5);
    expect(computeAttendanceDurationHours('08:00', '08:00')).toBe(0);
    expect(computeAttendanceDurationHours(undefined, '17:00')).toBe(0);
  });

  it('calculates Full-time (Full ca + Giờ lẻ) and Part-time salaries accurately using configured rates', async () => {
    const prisma = {
      employee: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 1,
            fullName: 'Nguyễn Văn Full',
            shortName: 'N.Full',
            isDeleted: false,
            position: { name: 'Thu ngân' },
            specialty: null,
          },
          {
            id: 2,
            fullName: 'Trần Thị Part',
            shortName: 'T.Part',
            isDeleted: false,
            position: { name: 'Phục vụ' },
            specialty: null,
          },
        ]),
      },
      workSchedule: {
        findMany: vi.fn().mockResolvedValue([
          {
            weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
            dayOfWeek: 0, // 2026-11-02
            timeSlot: 'Full-time',
            employeeIds: [
              { employeeId: 1, mode: 'FULL_SHIFT' },
            ],
          },
          {
            weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
            dayOfWeek: 1, // 2026-11-03
            timeSlot: 'Full-time',
            employeeIds: [
              { employeeId: 1, mode: 'CUSTOM_HOURS', startTime: '08:00', endTime: '14:00' }, // 6h
            ],
          },
          {
            weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
            dayOfWeek: 2, // 2026-11-04
            timeSlot: 'Part-time',
            employeeIds: [
              { employeeId: 2, mode: 'CUSTOM_HOURS', startTime: '17:30', endTime: '22:00' }, // 4.5h
            ],
          },
        ]),
      },
      masterData: {
        findUnique: vi.fn().mockResolvedValue({
          metadata: {
            defaultBaseSalary: 8400000, // 8.4M / 28 = 300k/day; 300k / 12 = 25k/h
            standardFullTimeDays: 28,
            standardHoursPerDay: 12,
            defaultPartTimeHourlyRate: 30000,
          },
        }),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const service = new PayrollService(prisma as never);
    const res = await service.getPayrollSummary({ fromDate: '2026-11-01', toDate: '2026-11-30' });

    const ftRow = res.items.find((r) => r.employeeId === 1)!;
    const ptRow = res.items.find((r) => r.employeeId === 2)!;

    expect(ftRow).toMatchObject({
      shiftType: 'FULL_TIME',
      fullShiftDays: 1,
      customHours: 6,
      totalSalary: 450000, // 300,000 * 1 + 25,000 * 6
    });
    expect(ptRow).toMatchObject({
      shiftType: 'PART_TIME',
      fullShiftDays: 0,
      customHours: 4.5,
      totalSalary: 135000, // 30,000 * 4.5
    });
    expect(res.summary.totalSalary).toBe(585000);
  });

  it('persists config updates and per-employee overrides with audit logging', async () => {
    const auditLogService = { record: vi.fn() };
    const posSocketGateway = { emitPayrollUpdated: vi.fn() };
    const prisma = {
      masterData: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
      employee: {
        findUnique: vi.fn().mockResolvedValue({ id: 5, fullName: 'Lê Minh', shortName: 'L.Minh' }),
        findMany: vi.fn().mockResolvedValue([{ id: 5, fullName: 'Lê Minh', shortName: 'L.Minh', isDeleted: false, position: null, specialty: null }]),
      },
      workSchedule: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    const service = new PayrollService(prisma as never, auditLogService as never, posSocketGateway as never);

    await service.updatePayrollConfig({
      defaultBaseSalary: 9000000,
      standardFullTimeDays: 28,
      standardHoursPerDay: 12,
      defaultPartTimeHourlyRate: 28000,
    });
    expect(prisma.masterData.upsert).toHaveBeenCalledTimes(1);
    expect(posSocketGateway.emitPayrollUpdated).toHaveBeenCalledTimes(1);
    expect(auditLogService.record).toHaveBeenCalledWith(expect.objectContaining({
      module: 'PAYROLL',
      action: 'Cấu hình tính lương',
    }));

    prisma.masterData.findMany = vi.fn().mockResolvedValue([]);
    await service.updateEmployeePayroll(5, {
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      shiftType: 'FULL_TIME',
      useCustomRate: true,
      customBaseSalary: 11200000,
      customHourlyRate: null,
      overrideFullShiftDays: 2,
      overrideCustomHours: 4,
      bonusOrAdjustment: 50000,
      note: 'Thưởng thêm',
    });
    expect(prisma.masterData.upsert).toHaveBeenCalledTimes(3);
    expect(posSocketGateway.emitPayrollUpdated).toHaveBeenCalledTimes(2);
    expect(auditLogService.record).toHaveBeenCalledWith(expect.objectContaining({
      module: 'PAYROLL',
      action: 'Chỉnh sửa lương nhân viên',
    }));
  });

  it('matches Vietnamese employee names and short names without diacritics in keyword filter', async () => {
    const prisma = {
      employee: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 1,
            fullName: 'Nguyễn Văn Anh',
            shortName: 'V.Anh',
            isDeleted: false,
            position: { name: 'Bếp nấu' },
            specialty: null,
          },
          {
            id: 2,
            fullName: 'Lê Thị Lan',
            shortName: 'T.Lan',
            isDeleted: false,
            position: { name: 'Phục vụ' },
            specialty: null,
          },
        ]),
      },
      workSchedule: { findMany: vi.fn().mockResolvedValue([]) },
      masterData: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const service = new PayrollService(prisma as never);
    const res = await service.getPayrollSummary({
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      keyword: 'van anh',
    });

    expect(res.items.map((item) => item.employeeId)).toEqual([1]);
    expect(res.summary.totalEmployees).toBe(1);
  });

  it('EC-HR-02: retains soft-deleted employees who worked or have period overrides in payroll while excluding unused deleted staff', async () => {
    const activeEmp = {
      id: 1,
      fullName: 'Nguyễn Đang Làm',
      shortName: 'Đ.Làm',
      isDeleted: false,
      position: { name: 'Thu ngân' },
      specialty: null,
    };
    const deletedWorkedEmp = {
      id: 9,
      fullName: 'Trần Nghỉ Giữa Tháng',
      shortName: 'T.Nghỉ',
      isDeleted: true,
      position: { name: 'Phục vụ' },
      specialty: null,
    };

    const prisma = {
      employee: {
        findMany: vi.fn().mockImplementation(async (args?: { where?: { isDeleted?: boolean; id?: { in: number[] } } }) => {
          if (args?.where?.isDeleted === false) return [activeEmp];
          if (args?.where?.id?.in) return [deletedWorkedEmp].filter((e) => args.where!.id!.in.includes(e.id));
          return [activeEmp];
        }),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      workSchedule: {
        findMany: vi.fn().mockResolvedValue([
          {
            weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
            dayOfWeek: 0,
            timeSlot: 'Part-time',
            employeeIds: [{ employeeId: 9, mode: 'CUSTOM_HOURS', startTime: '17:00', endTime: '22:00' }], // 5h
          },
        ]),
      },
      masterData: {
        findUnique: vi.fn().mockResolvedValue({
          metadata: {
            defaultBaseSalary: 7000000,
            standardFullTimeDays: 28,
            standardHoursPerDay: 12,
            defaultPartTimeHourlyRate: 30000,
          },
        }),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const service = new PayrollService(prisma as never);
    const res = await service.getPayrollSummary({ fromDate: '2026-11-01', toDate: '2026-11-30' });

    const deletedRow = res.items.find((r) => r.employeeId === 9);
    expect(deletedRow).toMatchObject({
      employeeId: 9,
      fullName: 'Trần Nghỉ Giữa Tháng',
      isDeleted: true,
      shiftType: 'PART_TIME',
      customHours: 5,
      totalSalary: 150000,
    });
    expect(res.summary.totalEmployees).toBe(2);
    expect(res.summary.totalSalary).toBe(150000);

    // NotFound & Validation error branches
    await expect(service.updatePayrollConfig({ defaultBaseSalary: -1 } as never)).rejects.toThrow();
    await expect(
      service.updateEmployeePayroll(999, {
        fromDate: '2026-11-01',
        toDate: '2026-11-30',
        shiftType: 'FULL_TIME',
        useCustomRate: false,
        bonusOrAdjustment: 0,
      }),
    ).rejects.toThrow();

    // Mixed Full-time custom hours, Part-time FULL_SHIFT, legacy numeric ID, out-of-range cell, custom profile & period override
    const ftEmp = { id: 11, fullName: 'NV Full-time', shortName: 'FT', isDeleted: false, position: { name: 'Bếp' }, specialty: null };
    const ptEmp = { id: 12, fullName: 'NV Part-time', shortName: 'PT', isDeleted: false, position: { name: 'Phục vụ' }, specialty: null };
    const richPrisma = {
      employee: {
        findMany: vi.fn().mockImplementation(async (args?: { where?: { isDeleted?: boolean } }) =>
          args?.where?.isDeleted === false ? [ftEmp, ptEmp] : [],
        ),
      },
      workSchedule: {
        findMany: vi.fn().mockResolvedValue([
          {
            weekStartDate: new Date('2026-10-26T00:00:00.000Z'), // dayOfWeek 0 = 2026-10-26 (out of Nov range)
            dayOfWeek: 0,
            timeSlot: 'Full-time',
            employeeIds: [11],
          },
          {
            weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
            dayOfWeek: 0,
            timeSlot: 'Full-time',
            employeeIds: [
              11, // legacy integer
              { employeeId: 12, mode: 'FULL_SHIFT' }, // part-timer doing full shift
              { employeeId: 11, mode: 'CUSTOM_HOURS', startTime: '08:00', endTime: '12:00' }, // 4h custom in Full-time slot
            ],
          },
          {
            weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
            dayOfWeek: 1,
            timeSlot: 'Part-time',
            employeeIds: [
              { employeeId: 12, mode: 'CUSTOM_HOURS', startTime: '17:00', endTime: '21:30' },
            ],
          },
        ]),
      },
      masterData: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([
          {
            normalizedName: 'payroll_emp_profile_11',
            metadata: { shiftType: 'FULL_TIME', useCustomRate: true, customBaseSalary: 8400000, customHourlyRate: null },
          },
          {
            normalizedName: 'payroll_emp_profile_12',
            metadata: { shiftType: 'PART_TIME', useCustomRate: true, customBaseSalary: null, customHourlyRate: 35000 },
          },
          {
            normalizedName: 'payroll_period_2026-11-01_2026-11-30_emp_11',
            metadata: { overrideFullShiftDays: 2, overrideCustomHours: 4, bonusOrAdjustment: 100000, note: 'Thưởng bếp' },
          },
        ]),
      },
    };
    const richRes = await new PayrollService(richPrisma as never).getPayrollSummary({ fromDate: '2026-11-01', toDate: '2026-11-30' });
    const row11 = richRes.items.find((i) => i.employeeId === 11);
    const row12 = richRes.items.find((i) => i.employeeId === 12);
    expect(row11).toMatchObject({ fullShiftDays: 2, customHours: 4, bonusOrAdjustment: 100000, note: 'Thưởng bếp' });
    expect(row12).toMatchObject({ shiftType: 'PART_TIME', fullShiftDays: 1, customHours: 4.5 });
  });

  it('reads existing payroll profile & period overrides before upsert to record true Before/After diff', async () => {
    const emp = {
      id: 15,
      fullName: 'Phạm Thị Hoa',
      shortName: 'T.Hoa',
      isDeleted: false,
      position: { name: 'Phục vụ' },
      specialty: null,
    };
    const prisma = {
      employee: {
        findUnique: vi.fn().mockResolvedValue(emp),
        findMany: vi.fn().mockResolvedValue([emp]),
      },
      workSchedule: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      masterData: {
        findMany: vi.fn().mockResolvedValue([
          {
            normalizedName: 'payroll_emp_profile_15',
            metadata: { shiftType: 'FULL_TIME', useCustomRate: false, customBaseSalary: null, customHourlyRate: null },
          },
          {
            normalizedName: 'payroll_period_2026-11-01_2026-11-30_emp_15',
            metadata: { overrideFullShiftDays: 20, overrideCustomHours: null, bonusOrAdjustment: 100000, note: 'Thưởng cũ' },
          },
        ]),
        upsert: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops)),
    };
    const auditLog = { record: vi.fn().mockResolvedValue(undefined) };
    const svc = new PayrollService(prisma as never, auditLog as never);

    await svc.updateEmployeePayroll(
      15,
      {
        fromDate: '2026-11-01',
        toDate: '2026-11-30',
        shiftType: 'PART_TIME',
        useCustomRate: true,
        customBaseSalary: null,
        customHourlyRate: 30000,
        overrideFullShiftDays: 18,
        overrideCustomHours: 6,
        bonusOrAdjustment: 250000,
        note: 'Chuyển part-time + thưởng lễ',
      },
      { id: 1 } as never,
    );

    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'PAYROLL',
        action: 'Chỉnh sửa lương nhân viên',
        metadata: expect.objectContaining({
          schemaVersion: 2,
          operationType: 'UPDATE',
          subject: 'Phạm Thị Hoa (2026-11-01 → 2026-11-30)',
          changes: expect.arrayContaining([
            expect.objectContaining({ field: 'Hình thức ca', from: 'Full-time', to: 'Part-time' }),
            expect.objectContaining({ field: 'Lương theo giờ riêng', from: 'Theo cấu hình chung', to: '30.000đ', kind: 'money' }),
            expect.objectContaining({ field: 'Thưởng / Điều chỉnh kỳ', from: '100.000đ', to: '250.000đ', kind: 'money' }),
            expect.objectContaining({ field: 'Ghi chú điều chỉnh', from: 'Thưởng cũ', to: 'Chuyển part-time + thưởng lễ' }),
          ]),
        }),
      }),
    );
  });

  it('aggregates multi-segment Part-time shifts using exact integer minutes (no rounding drift) including overnight and override precedence', async () => {
    const prisma = {
      employee: {
        findMany: vi.fn().mockImplementation(async (args?: { where?: { isDeleted?: boolean; id?: { in: number[] } } }) => {
          const deletedEmp = { id: 30, fullName: 'Đã Nghỉ Part', shortName: 'Đ.Part', isDeleted: true, position: null, specialty: null };
          if (args?.where?.id?.in) return [deletedEmp].filter((e) => args.where!.id!.in.includes(e.id));
          return [
            { id: 10, fullName: 'Nguyễn An', shortName: 'An', isDeleted: false, position: null, specialty: null },
            { id: 20, fullName: 'Trần Bình', shortName: 'Bình', isDeleted: false, position: null, specialty: null },
          ];
        }),
      },
      workSchedule: {
        findMany: vi.fn().mockResolvedValue([
          {
            weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
            dayOfWeek: 0, // 09:00-12:00 + 15:00-18:00 = 6h
            timeSlot: 'Part-time',
            employeeIds: [
              {
                employeeId: 10,
                mode: 'CUSTOM_HOURS',
                startTime: '09:00',
                endTime: '12:00',
                segments: [
                  { startTime: '09:00', endTime: '12:00' },
                  { startTime: '15:00', endTime: '18:00' },
                ],
              },
              {
                employeeId: 20,
                mode: 'CUSTOM_HOURS',
                startTime: '09:00',
                endTime: '09:20',
                segments: [
                  { startTime: '09:00', endTime: '09:20' },
                  { startTime: '10:00', endTime: '10:20' },
                  { startTime: '11:00', endTime: '11:20' },
                ],
              },
              {
                employeeId: 30,
                mode: 'CUSTOM_HOURS',
                startTime: '09:00',
                endTime: '12:00',
                segments: [
                  { startTime: '09:00', endTime: '12:00' }, // 3h
                  { startTime: '21:00', endTime: '01:00' }, // 4h overnight -> 7h total
                ],
              },
            ],
          },
          {
            weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
            dayOfWeek: 1, // + 2.5h = 8.5h total for employee 10
            timeSlot: 'Part-time',
            employeeIds: [
              {
                employeeId: 10,
                mode: 'CUSTOM_HOURS',
                startTime: '17:00',
                endTime: '19:30',
              },
            ],
          },
        ]),
      },
      masterData: {
        findUnique: vi.fn().mockResolvedValue({
          metadata: {
            defaultBaseSalary: 7000000,
            standardFullTimeDays: 28,
            standardHoursPerDay: 12,
            defaultPartTimeHourlyRate: 30000,
          },
        }),
        findMany: vi.fn().mockResolvedValue([
          {
            normalizedName: 'payroll_period_2026-11-01_2026-11-30_emp_20',
            metadata: { overrideCustomHours: 2.5, bonusOrAdjustment: 0, note: 'Chốt giờ tay' },
          },
        ]),
      },
    };

    const service = new PayrollService(prisma as never);
    const res = await service.getPayrollSummary({ fromDate: '2026-11-01', toDate: '2026-11-30' });

    expect(res.items.find((r) => r.employeeId === 10)).toMatchObject({
      shiftType: 'PART_TIME',
      scheduleCustomHours: 8.5,
      customHours: 8.5,
      totalSalary: 255000,
    });
    expect(res.items.find((r) => r.employeeId === 20)).toMatchObject({
      shiftType: 'PART_TIME',
      scheduleCustomHours: 1, // 20m + 20m + 20m = 60m exact (not 0.99h!)
      customHours: 2.5, // manual override wins
      totalSalary: 75000,
    });
    expect(res.items.find((r) => r.employeeId === 30)).toMatchObject({
      isDeleted: true,
      shiftType: 'PART_TIME',
      scheduleCustomHours: 7,
      totalSalary: 210000,
    });
    expect(res.summary.totalCustomHours).toBe(18);
    expect(res.summary.totalSalary).toBe(540000);
  });

  it('aggregates multiple salary advances per period, allows negative netSalary, keeps gross totalSalary, and retains deleted employees with advances (EC-HR-02)', async () => {
    const activeEmp = {
      id: 1,
      fullName: 'Nguyễn Minh Quân',
      shortName: 'M.Quân',
      isDeleted: false,
      position: { name: 'Thu ngân' },
      specialty: null,
    };
    const deletedAdvanceOnlyEmp = {
      id: 99,
      fullName: 'Lê Đã Nghỉ',
      shortName: 'Đ.Nghỉ',
      isDeleted: true,
      position: null,
      specialty: null,
    };

    const prisma = {
      employee: {
        findMany: vi.fn().mockImplementation(async (args?: { where?: { isDeleted?: boolean; id?: { in: number[] } } }) => {
          if (args?.where?.isDeleted === false) return [activeEmp];
          if (args?.where?.id?.in) return [deletedAdvanceOnlyEmp].filter((e) => args.where!.id!.in.includes(e.id));
          return [];
        }),
      },
      workSchedule: {
        findMany: vi.fn().mockResolvedValue([
          {
            weekStartDate: new Date('2026-12-07T00:00:00.000Z'),
            dayOfWeek: 0,
            timeSlot: 'Full-time',
            employeeIds: [{ employeeId: 1, mode: 'FULL_SHIFT' }], // 7,000,000 / 28 = 250,000
          },
        ]),
      },
      masterData: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
      },
      salaryAdvance: {
        findMany: vi.fn().mockResolvedValue([
          { employeeId: 1, amount: new Prisma.Decimal('200000.00') },
          { employeeId: 1, amount: new Prisma.Decimal('150000.00') }, // total 350,000 > 250,000 -> net -100,000
          { employeeId: 99, amount: new Prisma.Decimal('100000.00') }, // deleted employee with advance only
        ]),
      },
    };

    const service = new PayrollService(prisma as never);
    const res = await service.getPayrollSummary({ fromDate: '2026-12-01', toDate: '2026-12-31' });

    expect(prisma.salaryAdvance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isDeleted: false }),
      }),
    );

    const row1 = res.items.find((r) => r.employeeId === 1)!;
    const row99 = res.items.find((r) => r.employeeId === 99)!;
    expect(row1).toMatchObject({
      totalSalary: 250000,
      totalAdvances: 350000,
      advanceCount: 2,
      netSalary: -100000,
    });
    expect(row99).toMatchObject({
      isDeleted: true,
      totalSalary: 0,
      totalAdvances: 100000,
      advanceCount: 1,
      netSalary: -100000,
    });
    expect(res.summary).toMatchObject({
      totalEmployees: 2,
      totalSalary: 250000,
      totalAdvances: 450000,
      totalNetSalary: -200000,
    });
  });

  it('supports salary advance list/create/update/delete CRUD with AuditLog v2, socket emits, 404 and 422 guards', async () => {
    const now = new Date('2026-12-10T03:00:00.000Z');
    const emp = { id: 5, fullName: 'Lê Minh', shortName: 'L.Minh', user: { isSystemAccount: false } };
    const createdRow = {
      id: 41,
      employeeId: 5,
      advanceDate: new Date('2026-12-10T00:00:00.000Z'),
      amount: new Prisma.Decimal('500000.00'),
      paymentMethod: 'TRANSFER',
      note: 'Ứng đợt 1',
      createdBy: 1,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
      creator: { username: 'admin', employee: { fullName: 'Chủ Quán' } },
      employee: emp,
    };

    const prisma = {
      employee: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: number } }) => {
          if (where.id === 5) return emp;
          if (where.id === 900) return { id: 900, fullName: 'Sys', shortName: 'Sys', user: { isSystemAccount: true } };
          return null;
        }),
      },
      salaryAdvance: {
        findMany: vi.fn().mockResolvedValue([createdRow]),
        findFirst: vi.fn().mockImplementation(async ({ where }: { where: { id: number } }) =>
          where.id === 41 ? createdRow : null,
        ),
        create: vi.fn().mockResolvedValue(createdRow),
        update: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
          ...createdRow,
          ...data,
          amount: data.amount ?? createdRow.amount,
          advanceDate: data.advanceDate ?? createdRow.advanceDate,
        })),
      },
    };
    const auditLog = { record: vi.fn().mockResolvedValue(undefined) };
    const socket = { emitPayrollUpdated: vi.fn() };
    const actor = { id: 1, username: 'admin' } as never;

    const svc = new PayrollService(prisma as never, auditLog as never, socket as never);

    // Validation & 404 guards
    await expect(svc.listEmployeeAdvances(5, { fromDate: '2026-12-20', toDate: '2026-12-10' })).rejects.toThrow();
    await expect(svc.listEmployeeAdvances(999, { fromDate: '2026-12-01', toDate: '2026-12-31' })).rejects.toThrow();
    await expect(svc.createEmployeeAdvance(900, { advanceDate: '2026-12-10', amount: 100000, paymentMethod: 'TRANSFER' }, actor)).rejects.toThrow();
    await expect(svc.createEmployeeAdvance(5, { advanceDate: '2026-12-10', amount: -5, paymentMethod: 'TRANSFER' } as never, actor)).rejects.toThrow();
    await expect(svc.updateSalaryAdvance(999, { advanceDate: '2026-12-10', amount: 100000, paymentMethod: 'CASH' }, actor)).rejects.toThrow();
    await expect(svc.deleteSalaryAdvance(999, actor)).rejects.toThrow();

    // List
    const list = await svc.listEmployeeAdvances(5, { fromDate: '2026-12-01', toDate: '2026-12-31' });
    expect(list.totalAdvances).toBe(500000);
    expect(list.items[0]).toMatchObject({ id: 41, amount: 500000, paymentMethod: 'TRANSFER', createdByName: 'Chủ Quán' });

    // Create
    const created = await svc.createEmployeeAdvance(
      5,
      { advanceDate: '2026-12-10', amount: 500000, paymentMethod: 'TRANSFER', note: 'Ứng đợt 1' },
      actor,
    );
    expect(created.id).toBe(41);
    expect(socket.emitPayrollUpdated).toHaveBeenCalledWith({ employeeId: 5 });
    expect(auditLog.record).toHaveBeenCalledWith(expect.objectContaining({ module: 'PAYROLL', action: 'Ghi nhận ứng lương' }));

    // Update
    const updated = await svc.updateSalaryAdvance(
      41,
      { advanceDate: '2026-12-12', amount: 750000, paymentMethod: 'CASH', note: 'Điều chỉnh tiền mặt' },
      actor,
    );
    expect(updated).toMatchObject({ amount: 750000, paymentMethod: 'CASH', advanceDate: '2026-12-12' });
    expect(auditLog.record).toHaveBeenCalledWith(expect.objectContaining({
      module: 'PAYROLL',
      action: 'Chỉnh sửa phiếu ứng lương',
      metadata: expect.objectContaining({
        changes: expect.arrayContaining([
          expect.objectContaining({ field: 'Số tiền ứng', from: '500.000đ', to: '750.000đ', kind: 'money' }),
          expect.objectContaining({ field: 'Hình thức chi', from: 'Chuyển khoản', to: 'Tiền mặt' }),
        ]),
      }),
    }));

    // Delete (soft delete)
    const deleted = await svc.deleteSalaryAdvance(41, actor);
    expect(deleted).toEqual({ id: 41, deleted: true });
    expect(prisma.salaryAdvance.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 41 },
        data: expect.objectContaining({ isDeleted: true }),
      }),
    );
    expect(auditLog.record).toHaveBeenCalledWith(expect.objectContaining({ module: 'PAYROLL', action: 'Xoá phiếu ứng lương' }));
    expect(socket.emitPayrollUpdated).toHaveBeenCalledTimes(3);
  });
});
