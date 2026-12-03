import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserPermissionsSchema, type AuthPrincipal } from '@fnb/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RbacGuard } from '../../../common/guards/rbac.guard';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { EmployeesController } from '../employees.controller';
import { EmployeesService } from '../employees.service';
import { SchedulesController } from '../schedules.controller';
import { SchedulesService } from '../schedules.service';

describe('HR and schedule HTTP endpoints', () => {
  const permissions = UserPermissionsSchema.parse({
    employees: { view: true, create: true, update: true, delete: true },
    schedules: { view: true, create: false, update: true, delete: false },
  });
  const limitedPermissions = UserPermissionsSchema.parse({});
  const employeeReadPermissions = UserPermissionsSchema.parse({ employees: { view: true } });
  const employeeExportPermissions = UserPermissionsSchema.parse({ employees: { view: true, export: true } });
  const exportOnlyPermissions = UserPermissionsSchema.parse({ employees: { export: true } });
  const testUsers: Record<string, number> = { superadmin: 1, manager: 4, limited: 5, viewer: 6, exporter: 7, 'export-only': 8 };
  const verifyAsync = vi.fn(async (token: string) => {
    if (token === 'invalid') throw new Error('invalid signature');
    return { sub: testUsers[token] ?? 4, tokenType: 'access' };
  });
  const prisma = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: number } }) => ({
        id: where.id,
        employeeId: where.id + 10,
        username: where.id === 1 ? 'superadmin' : where.id === 5 ? 'limited' : 'manager',
        isSuperAdmin: where.id === 1,
        permissions: ({ 5: limitedPermissions, 6: employeeReadPermissions, 7: employeeExportPermissions, 8: exportOnlyPermissions } as Record<number, typeof permissions>)[where.id] ?? permissions,
        isActive: true,
      })),
    },
  };
  const hrScheduleService = {
    listEmployees: vi.fn(async (query: unknown) => ({ page: 1, limit: 20, total: 0, items: [], query })),
    getEmployee: vi.fn(async (id: number) => ({ id, fullName: 'Nguyễn Văn Anh', citizenId: 'fixture-id' })),
    getEmployeeSummary: vi.fn(async (id: number) => ({ id, fullName: 'Nguyễn Văn Anh', birthYear: 1991 })),
    exportEmployees: vi.fn(async (query: unknown) => ({ page: 1, limit: 20, total: 0, items: [], query })),
    createEmployee: vi.fn(async (body: unknown, actor: unknown) => ({ body, actor })),
    updateEmployee: vi.fn(async (id: number, body: unknown) => ({ id, body })),
    softDeleteEmployee: vi.fn(async (id: number) => ({ id, isDeleted: true })),
    permanentDeleteEmployee: vi.fn(async (id: number) => ({ id, deleted: true })),
    setEmployeeActiveStatus: vi.fn(async (id: number, isActive: boolean) => ({ id, isDeleted: !isActive, isActive })),
    getScheduleWeek: vi.fn(async (weekStartDate: string) => ({ weekStartDate, cells: [], availableEmployees: [] })),
    bulkSaveSchedule: vi.fn(async (body: unknown, actor: AuthPrincipal) => ({ body, userId: actor.id })),
    copyPreviousWeek: vi.fn(async (body: unknown, actor: AuthPrincipal) => ({ body, userId: actor.id })),
  };

  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    class HrScheduleIntegrationModule {}
    Module({
      controllers: [EmployeesController, SchedulesController],
      providers: [
        { provide: JwtService, useValue: { verifyAsync } },
        { provide: PrismaService, useValue: prisma },
        { provide: EmployeesService, useValue: hrScheduleService },
        { provide: SchedulesService, useValue: hrScheduleService },
        { provide: JwtAuthGuard, useFactory: (jwt: JwtService, db: PrismaService) => new JwtAuthGuard(jwt, db), inject: [JwtService, PrismaService] },
        { provide: RbacGuard, useFactory: () => new RbacGuard(new Reflector()) },
      ],
    })(HrScheduleIntegrationModule);

    app = await NestFactory.create(HrScheduleIntegrationModule, { logger: false });
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns 401 without authentication and 403 when an authenticated user lacks employee permission', async () => {
    const unauthenticated = await fetch(`${baseUrl}/api/v1/employees`);
    const forbidden = await fetch(`${baseUrl}/api/v1/employees`, { headers: { authorization: 'Bearer limited' } });

    expect(unauthenticated.status).toBe(401);
    expect(forbidden.status).toBe(403);
  });

  it('checks view and export independently and limits read-only profiles to the summary', async () => {
    const get = (path: string, token: string) => fetch(`${baseUrl}/api/v1/employees${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const viewer = await get('/12', 'viewer');
    expect(viewer.status).toBe(200);
    expect(await viewer.json()).toEqual({ id: 12, fullName: 'Nguyễn Văn Anh', birthYear: 1991 });
    expect(hrScheduleService.getEmployeeSummary).toHaveBeenCalledWith(12);
    expect((await get('/export', 'viewer')).status).toBe(403);
    expect((await get('/export', 'export-only')).status).toBe(403);

    const exported = await get('/export?includeDeleted=false&page=2', 'exporter');
    expect(exported.status).toBe(200);
    expect(hrScheduleService.exportEmployees).toHaveBeenCalledWith(expect.objectContaining({ page: 2, includeDeleted: false }));
    const full = await get('/12', 'manager');
    expect((await full.json()).citizenId).toBe('fixture-id');
  });

  it('serves employee reads and forwards validated filters', async () => {
    const headers = { authorization: 'Bearer manager' };
    const list = await fetch(`${baseUrl}/api/v1/employees?page=2&limit=10&keyword=Anh&positionId=1`, { headers });
    const detail = await fetch(`${baseUrl}/api/v1/employees/12`, { headers });

    expect(list.status).toBe(200);
    expect(hrScheduleService.listEmployees).toHaveBeenCalledWith(expect.objectContaining({
      page: 2,
      limit: 10,
      keyword: 'Anh',
      positionId: 1,
    }));
    expect(detail.status).toBe(200);
    expect(hrScheduleService.getEmployee).toHaveBeenCalledWith(12);
  });

  it('serves employee create, update and soft-delete routes to permitted managers', async () => {
    const headers = { authorization: 'Bearer manager', 'content-type': 'application/json' };
    const create = await fetch(`${baseUrl}/api/v1/employees`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fullName: 'Nguyễn Văn Anh', positionId: 1, specialtyId: 2 }),
    });
    const update = await fetch(`${baseUrl}/api/v1/employees/12`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ phone: '0900000000' }),
    });
    const remove = await fetch(`${baseUrl}/api/v1/employees/12`, { method: 'DELETE', headers });
    const permRemove = await fetch(`${baseUrl}/api/v1/employees/12/permanent`, { method: 'DELETE', headers });

    expect(create.status).toBe(201);
    expect(hrScheduleService.createEmployee).toHaveBeenCalledWith(
      expect.objectContaining({ fullName: 'Nguyễn Văn Anh' }),
      expect.objectContaining({ id: 4 }),
    );
    expect(update.status).toBe(200);
    expect(hrScheduleService.updateEmployee).toHaveBeenCalledWith(
      12,
      { phone: '0900000000' },
      expect.objectContaining({ id: 4 }),
    );
    expect(remove.status).toBe(200);
    expect(hrScheduleService.softDeleteEmployee).toHaveBeenCalledWith(12, expect.objectContaining({ id: 4 }));
    expect(permRemove.status).toBe(200);
    expect(hrScheduleService.permanentDeleteEmployee).toHaveBeenCalledWith(12, expect.objectContaining({ id: 4 }));
  });

  it('serves employee activation status updates to permitted managers', async () => {
    const response = await fetch(`${baseUrl}/api/v1/employees/12/status`, {
      method: 'PATCH',
      headers: { authorization: 'Bearer manager', 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: true }),
    });
    const responseBody = await response.text();

    expect(response.status, responseBody).toBe(200);
    expect(hrScheduleService.setEmployeeActiveStatus).toHaveBeenCalledWith(
      12,
      true,
      expect.objectContaining({ id: 4 }),
    );

    const forbidden = await fetch(`${baseUrl}/api/v1/employees/12/status`, {
      method: 'PATCH',
      headers: { authorization: 'Bearer limited', 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: true }),
    });
    expect(forbidden.status).toBe(403);
  });

  it('serves schedule reads, weekly bulk-save and copy-previous-week routes', async () => {
    const headers = { authorization: 'Bearer manager', 'content-type': 'application/json' };
    const cells = Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, timeSlot: 'Ca Sáng', employeeIds: [] }));
    const read = await fetch(`${baseUrl}/api/v1/schedules?weekStartDate=2026-11-02`, { headers });
    const save = await fetch(`${baseUrl}/api/v1/schedules/bulk-save`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ weekStartDate: '2026-11-02', cells }),
    });
    const copy = await fetch(`${baseUrl}/api/v1/schedules/copy-previous-week`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sourceWeekStartDate: '2026-10-26', targetWeekStartDate: '2026-11-02' }),
    });

    expect(read.status).toBe(200);
    expect(hrScheduleService.getScheduleWeek).toHaveBeenCalledWith('2026-11-02');
    expect(save.status).toBe(200);
    expect(hrScheduleService.bulkSaveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ weekStartDate: '2026-11-02', cells }),
      expect.objectContaining({ id: 4, permissions }),
    );
    expect(copy.status).toBe(201);
    expect(hrScheduleService.copyPreviousWeek).toHaveBeenCalledWith(
      { sourceWeekStartDate: '2026-10-26', targetWeekStartDate: '2026-11-02' },
      expect.objectContaining({ id: 4, permissions }),
    );
  });

  it('returns 403 from the schedule service when an update-only manager removes an assignment', async () => {
    const tx = {
      $queryRaw: vi.fn(),
      workSchedule: {
        findMany: vi.fn().mockResolvedValue([{ id: 5, dayOfWeek: 0, timeSlot: 'Full-time', employeeIds: [12] }]),
        upsert: vi.fn(),
        deleteMany: vi.fn(),
      },
    };
    const service = new SchedulesService({ $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as never);
    hrScheduleService.bulkSaveSchedule.mockImplementationOnce(async (body, actor) => {
      const result = await service.bulkSaveSchedule(body as Parameters<SchedulesService['bulkSaveSchedule']>[0], actor);
      return { body: result, userId: actor.id };
    });
    const response = await fetch(`${baseUrl}/api/v1/schedules/bulk-save`, {
      method: 'PUT',
      headers: { authorization: 'Bearer manager', 'content-type': 'application/json' },
      body: JSON.stringify({
        weekStartDate: '2026-11-02',
        cells: Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, timeSlot: 'Full-time', employeeIds: [] })),
      }),
    });
    expect(response.status).toBe(403);
    expect(tx.workSchedule.upsert).not.toHaveBeenCalled();
    expect(tx.workSchedule.deleteMany).not.toHaveBeenCalled();
  });
});
