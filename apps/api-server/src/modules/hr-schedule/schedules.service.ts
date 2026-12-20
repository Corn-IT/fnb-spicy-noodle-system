import { isDeepStrictEqual } from 'node:util';
import { ForbiddenException, Inject, Injectable, Optional, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BulkSaveScheduleRequestSchema,
  CopyPreviousWeekRequestSchema,
  ErrorCodes,
  ScheduleWeekQuerySchema,
  extractScheduleTimeSegments,
  formatScheduleSegmentsText,
  isFullTimeScheduleSlot,
  normalizeTime24,
  sortScheduleTimeSegments,
  type AuditChangeEntry,
  type AuthPrincipal,
  type BulkSaveScheduleRequest,
  type CopyPreviousWeekRequest,
  type ScheduleAttendanceEntry,
  type ScheduleCell,
  type ScheduleTimeSegment,
} from '@fnb/shared';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { addChange, buildAuditMetadata } from '../../common/audit/audit-change.util';
import { compareEmployeesForDisplay } from '../../common/utils/display-order.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { dateOnly } from '../../common/utils/business-date.util';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';

type ScheduleEmployee = {
  id: number;
  fullName: string;
  shortName: string;
  isDeleted: boolean;
  specialtyCode: string | null;
};
type ExistingScheduleCell = { id: number; dayOfWeek: number; timeSlot: string; employeeIds: Prisma.JsonValue };
type ScheduleAssignmentsCell = Omit<ExistingScheduleCell, 'id'>;
type ScheduleAssignments = Map<string, ScheduleAttendanceEntry>;
type ScheduleActor = Pick<AuthPrincipal, 'id' | 'isSuperAdmin' | 'permissions'>;

@Injectable()
export class SchedulesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(AuditLogService) private readonly auditLogService?: AuditLogService,
    @Optional() @Inject(PosSocketGateway) private readonly posSocketGateway?: PosSocketGateway,
  ) {}

  async getScheduleWeek(weekStartDate: string) {
    const cells = await this.readWeekCells(weekStartDate);
    const assignedIds = [...new Set(cells.flatMap((cell) => this.readEmployeeIds(cell.employeeIds)))];
    const scheduleEmployeeInclude = {
      position: { select: { name: true, normalizedName: true, metadata: true } },
      specialty: { select: { name: true, normalizedName: true, metadata: true } },
      user: { select: { username: true, isSuperAdmin: true, isActive: true } },
    } as const;
    const assignedEmployees = assignedIds.length === 0
      ? []
      : await this.prisma.employee.findMany({
        where: { id: { in: assignedIds }, NOT: { user: { is: { isSystemAccount: true } } } },
        include: scheduleEmployeeInclude,
      });
    const rawAvailableEmployees = await this.prisma.employee.findMany({
      where: { isDeleted: false, NOT: { user: { is: { isSystemAccount: true } } } },
      orderBy: [{ id: 'asc' }],
      include: scheduleEmployeeInclude,
    });
    const availableEmployees = [...rawAvailableEmployees].sort(compareEmployeesForDisplay);
    const employeeById = new Map<number, ScheduleEmployee>(assignedEmployees.map((employee) => [
      employee.id,
      this.toScheduleEmployee(employee),
    ]));

    return {
      weekStartDate,
      cells: cells.map((cell) => {
        const employeeIds = this.readEmployeeIds(cell.employeeIds);
        const attendances = this.readAttendances(cell.employeeIds);
        return {
          id: cell.id,
          dayOfWeek: cell.dayOfWeek,
          timeSlot: cell.timeSlot,
          employeeIds,
          attendances,
          employees: employeeIds.map((employeeId) => employeeById.get(employeeId) ?? this.missingScheduleEmployee(employeeId)),
        };
      }),
      availableEmployees: availableEmployees.map((employee) => this.toScheduleEmployee(employee)),
    };
  }

  async getOwnScheduleWeek(weekStartDate: string, account: { id: number; employeeId: number }) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: account.employeeId, isDeleted: false, user: { id: account.id, isActive: true } },
      select: { id: true },
    });
    if (!employee) return [];

    const cells = await this.readWeekCells(weekStartDate);
    return cells.flatMap(({ dayOfWeek, timeSlot, employeeIds }) => {
      const attendance = this.readAttendances(employeeIds).find(({ employeeId }) => employeeId === employee.id);
      if (!attendance) return [];
      const { mode, startTime, endTime, segments } = attendance;
      return [{ dayOfWeek, timeSlot, mode, startTime, endTime, ...(segments ? { segments } : {}) }];
    });
  }

  private async readWeekCells(weekStartDate: string) {
    const parsed = ScheduleWeekQuerySchema.safeParse({ weekStartDate });
    if (!parsed.success) throw this.invalidScheduleData(parsed.error.flatten().fieldErrors);
    return this.prisma.workSchedule.findMany({
      where: { weekStartDate: dateOnly(parsed.data.weekStartDate) },
      orderBy: [{ dayOfWeek: 'asc' }, { timeSlot: 'asc' }],
      select: { id: true, dayOfWeek: true, timeSlot: true, employeeIds: true },
    });
  }

  async bulkSaveSchedule(input: BulkSaveScheduleRequest, actor: ScheduleActor) {
    const parsed = BulkSaveScheduleRequestSchema.safeParse(input);
    if (!parsed.success) throw this.invalidScheduleData(parsed.error.flatten().fieldErrors);
    const weekStartDate = dateOnly(parsed.data.weekStartDate);

    let previousCellsSnapshot: Array<{ dayOfWeek: number; timeSlot: string; employeeIds: unknown }> = [];
    await this.prisma.$transaction(async (tx) => {
      await this.lockScheduleWeek(tx, parsed.data.weekStartDate);
      const existingCells = await tx.workSchedule.findMany({
        where: { weekStartDate },
        select: { id: true, dayOfWeek: true, timeSlot: true, employeeIds: true },
      });
      previousCellsSnapshot = existingCells;
      await this.replaceScheduleCells(tx, weekStartDate, parsed.data.cells, actor, existingCells, true);
    });

    if (this.auditLogService) {
      const formatAttendanceRange = (entry: {
        mode?: string;
        startTime?: string;
        endTime?: string;
        segments?: ScheduleTimeSegment[];
      }): string => {
        if (entry.mode === 'FULL_SHIFT') return 'Full ca';
        const sorted = sortScheduleTimeSegments(extractScheduleTimeSegments(entry));
        return formatScheduleSegmentsText(sorted, ', ', '-');
      };

      const parseEntries = (
        rawIds: unknown,
        attendances?: Array<{
          employeeId: number;
          mode?: string;
          startTime?: string;
          endTime?: string;
          segments?: ScheduleTimeSegment[];
        }>,
      ) => {
        const labelById = new Map<number, string>();
        for (const entry of attendances ?? []) {
          const text = formatAttendanceRange(entry);
          if (text) labelById.set(entry.employeeId, text);
        }
        const map = new Map<number, string>();
        if (Array.isArray(rawIds)) {
          for (const item of rawIds) {
            if (typeof item === 'number') {
              map.set(item, labelById.get(item) ?? '');
            } else if (item && typeof item === 'object' && typeof (item as { employeeId?: unknown }).employeeId === 'number') {
              const obj = item as {
                employeeId: number;
                mode?: string;
                startTime?: string;
                endTime?: string;
                segments?: ScheduleTimeSegment[];
              };
              const text = formatAttendanceRange(obj);
              map.set(obj.employeeId, text || labelById.get(obj.employeeId) || '');
            }
          }
        }
        return map;
      };

      const oldByCell = new Map<string, Map<number, string>>();
      const allIds = new Set<number>();
      for (const cell of previousCellsSnapshot) {
        const key = `${cell.dayOfWeek}::${cell.timeSlot}`;
        const entries = parseEntries(cell.employeeIds);
        for (const id of entries.keys()) allIds.add(id);
        oldByCell.set(key, entries);
      }

      const newByCell = new Map<string, Map<number, string>>();
      for (const cell of parsed.data.cells) {
        const key = `${cell.dayOfWeek}::${cell.timeSlot}`;
        const entries = parseEntries(cell.employeeIds, cell.attendances);
        for (const id of entries.keys()) allIds.add(id);
        newByCell.set(key, entries);
      }

      const empNames = new Map<number, string>();
      if (allIds.size > 0 && typeof this.prisma.employee?.findMany === 'function') {
        const emps = await this.prisma.employee.findMany({
          where: { id: { in: Array.from(allIds) } },
          select: { id: true, shortName: true, fullName: true },
        });
        if (Array.isArray(emps)) {
          for (const emp of emps) {
            empNames.set(emp.id, emp.shortName || emp.fullName || `NV#${emp.id}`);
          }
        }
      }

      const formatList = (entries?: Map<number, string>) => {
        if (!entries || entries.size === 0) return 'Chưa xếp';
        return Array.from(entries.entries())
          .sort(([a], [b]) => a - b)
          .map(([id, hrs]) => {
            const label = empNames.get(id) ?? `NV#${id}`;
            return hrs ? `${label} (${hrs})` : label;
          })
          .join(', ');
      };

      const dayLabels = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ Nhật'];
      const allKeys = Array.from(new Set([...oldByCell.keys(), ...newByCell.keys()])).sort();
      const changes: AuditChangeEntry[] = [];
      for (const key of allKeys) {
        const oldEntries = oldByCell.get(key) ?? new Map<number, string>();
        const newEntries = newByCell.get(key) ?? new Map<number, string>();
        const fromText = formatList(oldEntries);
        const toText = formatList(newEntries);
        if (fromText !== toText) {
          const [dayIdxStr, timeSlot] = key.split('::');
          const dayLabel = dayLabels[Number(dayIdxStr)] ?? `Ngày ${Number(dayIdxStr) + 1}`;
          addChange(changes, `${dayLabel} (${timeSlot})`, fromText, toText, {
            group: dayLabel,
            kind: 'list',
          });
        }
      }

      await this.auditLogService.record({
        module: 'SCHEDULES',
        action: 'Lưu lịch tuần',
        detail: `${parsed.data.weekStartDate} (${parsed.data.cells.length} ô ca)`,
        message: 'lưu phân công lịch làm việc tuần',
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'UPDATE',
          subject: `Tuần ${parsed.data.weekStartDate} (${parsed.data.cells.length} ô ca)`,
          changes,
          extra: {
            weekStartDate: parsed.data.weekStartDate,
            savedCells: parsed.data.cells.length,
          },
        }),
      });
    }

    this.posSocketGateway?.emitScheduleUpdated({ weekStartDate: parsed.data.weekStartDate });

    return { weekStartDate: parsed.data.weekStartDate, savedCells: parsed.data.cells.length };
  }

  async copyPreviousWeek(input: CopyPreviousWeekRequest, actor: ScheduleActor) {
    const parsed = CopyPreviousWeekRequestSchema.safeParse(input);
    if (!parsed.success) throw this.invalidScheduleData(parsed.error.flatten().fieldErrors);
    const sourceWeekStartDate = dateOnly(parsed.data.sourceWeekStartDate);
    const targetWeekStartDate = dateOnly(parsed.data.targetWeekStartDate);
    let copiedCells = 0;
    let copyAuditSnapshot: {
      previousTargetCells: Array<{ dayOfWeek: number; timeSlot: string; employeeIds: Prisma.JsonValue }>;
      nextCells: ScheduleCell[];
    } | null = null;

    await this.prisma.$transaction(async (tx) => {
      await this.lockScheduleWeek(tx, parsed.data.targetWeekStartDate);
      const sourceCells = await tx.workSchedule.findMany({
        where: { weekStartDate: sourceWeekStartDate },
        orderBy: [{ dayOfWeek: 'asc' }, { timeSlot: 'asc' }],
        select: { dayOfWeek: true, timeSlot: true, employeeIds: true },
      });
      const sourceEmployeeIds = [...new Set(sourceCells.flatMap((cell) => this.readEmployeeIds(cell.employeeIds)))];
      const activeEmployees = sourceEmployeeIds.length === 0
        ? []
        : await tx.employee.findMany({
          where: { id: { in: sourceEmployeeIds }, isDeleted: false },
          select: { id: true },
        });
      const activeEmployeeIds = new Set(activeEmployees.map((employee) => employee.id));
      const cells: ScheduleCell[] = sourceCells.map((cell) => {
        const filteredIds = this.readEmployeeIds(cell.employeeIds).filter((id) => activeEmployeeIds.has(id));
        const filteredAttendances = this.readAttendances(cell.employeeIds).filter((att) =>
          activeEmployeeIds.has(att.employeeId),
        );
        return {
          dayOfWeek: cell.dayOfWeek,
          timeSlot: cell.timeSlot,
          employeeIds: filteredIds,
          ...(filteredAttendances.length > 0 ? { attendances: filteredAttendances } : {}),
        };
      });
      const targetCells = await tx.workSchedule.findMany({
        where: { weekStartDate: targetWeekStartDate },
        select: { id: true, dayOfWeek: true, timeSlot: true, employeeIds: true },
      });
      await this.replaceScheduleCells(tx, targetWeekStartDate, cells, actor, targetCells);
      copiedCells = cells.length;
      copyAuditSnapshot = {
        previousTargetCells: targetCells,
        nextCells: cells,
      };
    });

    const copyChanges: AuditChangeEntry[] = [];
    if (this.auditLogService && copyAuditSnapshot) {
      const snap = copyAuditSnapshot as {
        previousTargetCells: Array<{ dayOfWeek: number; timeSlot: string; employeeIds: Prisma.JsonValue }>;
        nextCells: ScheduleCell[];
      };
      const allIds = new Set<number>();
      const prevMap = new Map<string, number[]>();
      for (const cell of snap.previousTargetCells) {
        const ids = this.readEmployeeIds(cell.employeeIds);
        for (const id of ids) allIds.add(id);
        prevMap.set(`${cell.dayOfWeek}::${cell.timeSlot}`, ids);
      }
      const nextMap = new Map<string, number[]>();
      for (const cell of snap.nextCells) {
        for (const id of cell.employeeIds) allIds.add(id);
        nextMap.set(`${cell.dayOfWeek}::${cell.timeSlot}`, cell.employeeIds);
      }
      const empNames = new Map<number, string>();
      if (allIds.size > 0 && typeof this.prisma.employee?.findMany === 'function') {
        const emps = await this.prisma.employee.findMany({
          where: { id: { in: Array.from(allIds) } },
          select: { id: true, shortName: true, fullName: true },
        });
        if (Array.isArray(emps)) {
          for (const emp of emps) {
            empNames.set(emp.id, emp.shortName || emp.fullName || `NV#${emp.id}`);
          }
        }
      }
      const dayLabels = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ Nhật'];
      const fmtIds = (ids: number[] | undefined) =>
        !ids || ids.length === 0 ? 'Chưa xếp' : ids.map((id) => empNames.get(id) ?? `NV#${id}`).join(', ');
      const allKeys = Array.from(new Set([...prevMap.keys(), ...nextMap.keys()])).sort();
      for (const key of allKeys) {
        const fromText = fmtIds(prevMap.get(key));
        const toText = fmtIds(nextMap.get(key));
        if (fromText !== toText) {
          const [dayIdxStr, timeSlot] = key.split('::');
          const dayLabel = dayLabels[Number(dayIdxStr)] ?? `Ngày ${Number(dayIdxStr) + 1}`;
          addChange(copyChanges, `${dayLabel} (${timeSlot})`, fromText, toText, {
            group: dayLabel,
            kind: 'list',
          });
        }
      }
    }

    await this.auditLogService?.record({
      module: 'SCHEDULES',
      action: 'Sao chép lịch tuần',
      detail: `${parsed.data.sourceWeekStartDate} -> ${parsed.data.targetWeekStartDate} (${copiedCells} ô ca)`,
      message: `sao chép lịch làm việc từ tuần ${parsed.data.sourceWeekStartDate} sang tuần ${parsed.data.targetWeekStartDate} (${copiedCells} ô ca)`,
      actor: actor.id,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: `${parsed.data.sourceWeekStartDate} → ${parsed.data.targetWeekStartDate}`,
        changes: copyChanges,
        extra: {
          sourceWeekStartDate: parsed.data.sourceWeekStartDate,
          targetWeekStartDate: parsed.data.targetWeekStartDate,
          copiedCells,
        },
      }),
    });

    this.posSocketGateway?.emitScheduleUpdated({ weekStartDate: parsed.data.targetWeekStartDate });

    return {
      sourceWeekStartDate: parsed.data.sourceWeekStartDate,
      targetWeekStartDate: parsed.data.targetWeekStartDate,
      copiedCells,
    };
  }

  private async validateScheduleEmployees(
    tx: Prisma.TransactionClient,
    before: ScheduleAssignments,
    after: ScheduleAssignments,
  ): Promise<void> {
    const requestedIds = [...new Set([...after.values()].map(({ employeeId }) => employeeId))];
    if (requestedIds.length === 0) return;
    const employees = await tx.employee.findMany({
      where: { id: { in: requestedIds } },
      select: { id: true, isDeleted: true, user: { select: { isSystemAccount: true } } },
    });
    const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
    const previouslyAssigned = new Set([...before.values()].map(({ employeeId }) => employeeId));
    const invalidIds = new Set<number>();
    for (const [key, entry] of after) {
      const employee = employeeById.get(entry.employeeId);
      const invalid = employee
        ? (employee.isDeleted || Boolean(employee.user?.isSystemAccount)) && !previouslyAssigned.has(entry.employeeId)
        : !isDeepStrictEqual(before.get(key), entry);
      if (invalid) {
        invalidIds.add(entry.employeeId);
      }
    }
    if (invalidIds.size > 0) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Không thể phân ca cho nhân viên không tồn tại hoặc đã nghỉ việc',
        details: { employeeIds: [...invalidIds] },
      });
    }
  }

  private async replaceScheduleCells(
    tx: Prisma.TransactionClient,
    weekStartDate: Date,
    cells: ScheduleCell[],
    actor: ScheduleActor,
    existingCells: ExistingScheduleCell[],
    validateEmployees = false,
  ): Promise<void> {
    const prepared = cells.map((cell) => {
      const hasRichAttendance =
        Array.isArray(cell.attendances) &&
        cell.attendances.some((att) =>
          Boolean(att.mode || att.startTime?.trim() || att.endTime?.trim() || att.segments?.length),
        );

      const employeeIds: Prisma.JsonArray = hasRichAttendance
        ? cell.employeeIds.map((empId) => {
            const matched = cell.attendances?.find((a) => a.employeeId === empId);
            if (matched?.mode === 'FULL_SHIFT') {
              return {
                employeeId: empId,
                mode: 'FULL_SHIFT',
              };
            }
            const sortedSegments = sortScheduleTimeSegments(extractScheduleTimeSegments(matched));
            if (sortedSegments.length > 1) {
              return {
                employeeId: empId,
                mode: 'CUSTOM_HOURS',
                startTime: sortedSegments[0]!.startTime,
                endTime: sortedSegments[0]!.endTime,
                segments: sortedSegments.map((seg) => ({
                  startTime: seg.startTime,
                  endTime: seg.endTime,
                })),
              };
            }
            if (sortedSegments.length === 1) {
              const single = sortedSegments[0]!;
              return {
                employeeId: empId,
                ...(matched?.mode ? { mode: matched.mode } : {}),
                ...(single.startTime ? { startTime: single.startTime } : {}),
                ...(single.endTime ? { endTime: single.endTime } : {}),
              };
            }
            return {
              employeeId: empId,
              ...(matched?.mode ? { mode: matched.mode } : {}),
            };
          })
        : cell.employeeIds;
      return { dayOfWeek: cell.dayOfWeek, timeSlot: cell.timeSlot, employeeIds };
    });

    const before = this.scheduleAssignments(existingCells);
    const after = this.scheduleAssignments(prepared);
    this.assertAssignmentPermissions(actor, before, after);
    if (validateEmployees) await this.validateScheduleEmployees(tx, before, after);

    const requestedKeys = new Set(prepared.map((cell) => `${cell.dayOfWeek}\u0000${cell.timeSlot}`));
    const staleIds = existingCells
      .filter((cell) => !requestedKeys.has(`${cell.dayOfWeek}\u0000${cell.timeSlot}`))
      .map((cell) => cell.id);
    if (staleIds.length > 0) await tx.workSchedule.deleteMany({ where: { id: { in: staleIds } } });

    for (const cell of prepared) {
      const uniqueKey = {
        weekStartDate,
        dayOfWeek: cell.dayOfWeek,
        timeSlot: cell.timeSlot,
      };
      await tx.workSchedule.upsert({
        where: { weekStartDate_dayOfWeek_timeSlot: uniqueKey },
        create: { ...uniqueKey, employeeIds: cell.employeeIds, createdBy: actor.id },
        update: { employeeIds: cell.employeeIds, updatedAt: new Date() },
      });
    }
  }

  private async lockScheduleWeek(tx: Prisma.TransactionClient, weekStartDate: string): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`fnb-schedules-week:${weekStartDate}`}))::text`;
  }

  private scheduleAssignments(cells: ScheduleAssignmentsCell[]): ScheduleAssignments {
    return new Map(cells.flatMap((cell) => {
      const isFullTime = isFullTimeScheduleSlot(cell.timeSlot);
      return this.readAttendances(cell.employeeIds).map((entry) => {
        const sortedSegments = sortScheduleTimeSegments(extractScheduleTimeSegments(entry));
        const isFullShift = entry.mode === 'FULL_SHIFT' ||
          (isFullTime && !entry.mode && sortedSegments.length === 0);
        const attendance: ScheduleAttendanceEntry = isFullShift
          ? { employeeId: entry.employeeId, mode: 'FULL_SHIFT' }
          : sortedSegments.length > 1
            ? {
                employeeId: entry.employeeId,
                mode: 'CUSTOM_HOURS',
                startTime: sortedSegments[0]!.startTime,
                endTime: sortedSegments[0]!.endTime,
                segments: sortedSegments,
              }
            : {
                employeeId: entry.employeeId,
                mode: entry.mode ?? (sortedSegments.length > 0 ? 'CUSTOM_HOURS' : undefined),
                startTime: sortedSegments[0]?.startTime || undefined,
                endTime: sortedSegments[0]?.endTime || undefined,
              };
        return [JSON.stringify([cell.dayOfWeek, cell.timeSlot, entry.employeeId]), attendance] as const;
      });
    }));
  }

  private assertAssignmentPermissions(actor: ScheduleActor, before: ScheduleAssignments, after: ScheduleAssignments): void {
    if (actor.isSuperAdmin) return;
    const permissions = actor.permissions.schedules;
    if (
      (!permissions.create && [...after.keys()].some((key) => !before.has(key))) ||
      (!permissions.delete && [...before.keys()].some((key) => !after.has(key))) ||
      (!permissions.update && [...after].some(([key, entry]) => before.has(key) && !isDeepStrictEqual(before.get(key), entry)))
    ) {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_PERMISSION_DENIED,
        message: 'Bạn không có đủ quyền để thực hiện các thay đổi phân ca này.',
      });
    }
  }

  private toScheduleEmployee(employee: {
    id: number;
    fullName: string;
    shortName: string;
    isDeleted: boolean;
    specialty?: { normalizedName: string } | null;
  }): ScheduleEmployee {
    return {
      id: employee.id,
      fullName: employee.fullName,
      shortName: employee.shortName,
      specialtyCode: employee.specialty?.normalizedName ?? null,
      isDeleted: employee.isDeleted,
    };
  }

  private missingScheduleEmployee(id: number): ScheduleEmployee {
    return { id, fullName: `Nhân viên #${id}`, shortName: `#${id}`, specialtyCode: null, isDeleted: true };
  }

  private readEmployeeIds(value: Prisma.JsonValue): number[] {
    if (!Array.isArray(value)) return [];
    const ids: number[] = [];
    for (const entry of value) {
      if (typeof entry === 'number' && Number.isSafeInteger(entry) && entry > 0) {
        ids.push(entry);
      } else if (
        typeof entry === 'object' &&
        entry !== null &&
        'employeeId' in entry &&
        typeof (entry as { employeeId: unknown }).employeeId === 'number'
      ) {
        const empId = (entry as { employeeId: number }).employeeId;
        if (Number.isSafeInteger(empId) && empId > 0) {
          ids.push(empId);
        }
      }
    }
    return [...new Set(ids)];
  }

  private readAttendances(value: Prisma.JsonValue): ScheduleAttendanceEntry[] {
    if (!Array.isArray(value)) return [];
    const result: ScheduleAttendanceEntry[] = [];
    const seen = new Set<number>();
    for (const entry of value) {
      if (typeof entry === 'number' && Number.isSafeInteger(entry) && entry > 0) {
        if (!seen.has(entry)) {
          seen.add(entry);
          result.push({ employeeId: entry });
        }
      } else if (
        typeof entry === 'object' &&
        entry !== null &&
        'employeeId' in entry &&
        typeof (entry as { employeeId: unknown }).employeeId === 'number'
      ) {
        const raw = entry as {
          employeeId: number;
          mode?: unknown;
          startTime?: unknown;
          endTime?: unknown;
          segments?: unknown;
        };
        if (Number.isSafeInteger(raw.employeeId) && raw.employeeId > 0 && !seen.has(raw.employeeId)) {
          seen.add(raw.employeeId);
          const mode = raw.mode === 'FULL_SHIFT' || raw.mode === 'CUSTOM_HOURS' ? raw.mode : undefined;
          const rawSegments: ScheduleTimeSegment[] = Array.isArray(raw.segments)
            ? raw.segments.flatMap((seg) => {
                if (!seg || typeof seg !== 'object') return [];
                const s = seg as { startTime?: unknown; endTime?: unknown };
                const startNorm = typeof s.startTime === 'string' ? normalizeTime24(s.startTime) : undefined;
                const endNorm = typeof s.endTime === 'string' ? normalizeTime24(s.endTime) : undefined;
                return startNorm && endNorm ? [{ startTime: startNorm, endTime: endNorm }] : [];
              })
            : [];
          const sortedSegments = sortScheduleTimeSegments(rawSegments);
          if (sortedSegments.length > 1) {
            result.push({
              employeeId: raw.employeeId,
              mode: mode ?? 'CUSTOM_HOURS',
              startTime: sortedSegments[0]!.startTime,
              endTime: sortedSegments[0]!.endTime,
              segments: sortedSegments,
            });
          } else if (sortedSegments.length === 1) {
            result.push({
              employeeId: raw.employeeId,
              ...(mode ? { mode } : {}),
              startTime: sortedSegments[0]!.startTime,
              endTime: sortedSegments[0]!.endTime,
            });
          } else {
            const startRaw = typeof raw.startTime === 'string' && raw.startTime.trim() ? raw.startTime.trim() : undefined;
            const endRaw = typeof raw.endTime === 'string' && raw.endTime.trim() ? raw.endTime.trim() : undefined;
            result.push({
              employeeId: raw.employeeId,
              ...(mode ? { mode } : {}),
              ...(startRaw ? { startTime: normalizeTime24(startRaw) ?? startRaw } : {}),
              ...(endRaw ? { endTime: normalizeTime24(endRaw) ?? endRaw } : {}),
            });
          }
        }
      }
    }
    return result;
  }

  private invalidScheduleData(details: unknown): UnprocessableEntityException {
    return new UnprocessableEntityException({
      code: ErrorCodes.VALIDATION_FAILED,
      message: 'Dữ liệu lịch làm việc không hợp lệ',
      details: { fieldErrors: details },
    });
  }
}
