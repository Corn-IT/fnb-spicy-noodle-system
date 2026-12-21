import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserPermissionsSchema } from '@fnb/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RbacGuard } from '../../../common/guards/rbac.guard';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { PayrollController } from '../payroll.controller';
import { PayrollService } from '../payroll.service';

describe('PayrollController HTTP routes & RBAC (Invariant 8)', () => {
  const payrollService = {
    getPayrollSummary: vi.fn(async () => ({
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      config: {
        defaultBaseSalary: 7000000,
        standardFullTimeDays: 28,
        standardHoursPerDay: 12,
        defaultPartTimeHourlyRate: 25000,
      },
      items: [],
      summary: { totalEmployees: 0, totalFullShiftDays: 0, totalCustomHours: 0, totalSalary: 0, totalAdvances: 0, totalNetSalary: 0 },
    })),
    updatePayrollConfig: vi.fn(async () => ({
      defaultBaseSalary: 8000000,
      standardFullTimeDays: 28,
      standardHoursPerDay: 12,
      defaultPartTimeHourlyRate: 28000,
    })),
    updateEmployeePayroll: vi.fn(async () => ({ employeeId: 5, totalSalary: 5000000, totalAdvances: 0, advanceCount: 0, netSalary: 5000000 })),
    listEmployeeAdvances: vi.fn(async () => ({
      employeeId: 5,
      fullName: 'Lê Minh',
      shortName: 'L.Minh',
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      totalAdvances: 0,
      items: [],
    })),
    createEmployeeAdvance: vi.fn(async () => ({ id: 10, employeeId: 5, amount: 500000 })),
    updateSalaryAdvance: vi.fn(async () => ({ id: 10, employeeId: 5, amount: 600000 })),
    deleteSalaryAdvance: vi.fn(async () => ({ id: 10, deleted: true })),
  };

  const superAdmin = {
    id: 1,
    employeeId: 1,
    username: 'superadmin',
    isSuperAdmin: true,
    isActive: true,
    permissions: UserPermissionsSchema.parse({}),
  };

  const viewOnlyPayroll = {
    id: 2,
    employeeId: 2,
    username: 'viewer',
    isSuperAdmin: false,
    isActive: true,
    permissions: UserPermissionsSchema.parse({
      payroll: { view: true, update: false, config: false, export: false },
    }),
  };

  const cashierNoPayroll = {
    id: 3,
    employeeId: 3,
    username: 'cashier01',
    isSuperAdmin: false,
    isActive: true,
    permissions: UserPermissionsSchema.parse({ pos: { view: true } }),
  };

  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    class PayrollHttpTestModule {}
    Module({
      controllers: [PayrollController],
      providers: [
        { provide: PayrollService, useValue: payrollService },
        {
          provide: JwtService,
          useValue: {
            verifyAsync: async (token: string) => ({
              sub: token === 'viewer' ? 2 : token === 'cashier' ? 3 : 1,
              tokenType: 'access',
            }),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: async (args: { where: { id: number } }) => {
                if (args.where.id === 2) return viewOnlyPayroll;
                if (args.where.id === 3) return cashierNoPayroll;
                return superAdmin;
              },
            },
          },
        },
        {
          provide: JwtAuthGuard,
          useFactory: (jwt: JwtService, prisma: PrismaService) => new JwtAuthGuard(jwt, prisma),
          inject: [JwtService, PrismaService],
        },
        { provide: RbacGuard, useFactory: () => new RbacGuard(new Reflector()) },
      ],
    })(PayrollHttpTestModule);

    app = await NestFactory.create(PayrollHttpTestModule, { logger: ['error'], abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => app?.close());

  it('enforces 401 unauthenticated and 403 RBAC across view, config, and update routes', async () => {
    expect((await fetch(`${baseUrl}/api/v1/payroll?fromDate=2026-11-01&toDate=2026-11-30`)).status).toBe(401);

    expect(
      (
        await fetch(`${baseUrl}/api/v1/payroll?fromDate=2026-11-01&toDate=2026-11-30`, {
          headers: { authorization: 'Bearer cashier' },
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await fetch(`${baseUrl}/api/v1/payroll/config`, {
          method: 'PUT',
          headers: { authorization: 'Bearer viewer', 'content-type': 'application/json' },
          body: JSON.stringify({
            defaultBaseSalary: 8000000,
            standardFullTimeDays: 28,
            standardHoursPerDay: 12,
            defaultPartTimeHourlyRate: 28000,
          }),
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await fetch(`${baseUrl}/api/v1/payroll/employees/5`, {
          method: 'PUT',
          headers: { authorization: 'Bearer viewer', 'content-type': 'application/json' },
          body: JSON.stringify({
            fromDate: '2026-11-01',
            toDate: '2026-11-30',
            shiftType: 'FULL_TIME',
            useCustomRate: false,
            bonusOrAdjustment: 0,
          }),
        })
      ).status,
    ).toBe(403);
  });

  it('validates payloads and delegates getPayrollSummary, updatePayrollConfig, and updateEmployeePayroll', async () => {
    const adminHeaders = { authorization: 'Bearer admin', 'content-type': 'application/json' };

    const getRes = await fetch(`${baseUrl}/api/v1/payroll?fromDate=2026-11-01&toDate=2026-11-30`, {
      headers: { authorization: 'Bearer viewer' },
    });
    expect(getRes.status).toBe(200);
    expect(payrollService.getPayrollSummary).toHaveBeenCalledWith({
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
    });

    const invalidConfig = await fetch(`${baseUrl}/api/v1/payroll/config`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ defaultBaseSalary: -100, standardFullTimeDays: 0 }),
    });
    expect(invalidConfig.status).toBe(422);

    const cfgRes = await fetch(`${baseUrl}/api/v1/payroll/config`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        defaultBaseSalary: 8000000,
        standardFullTimeDays: 28,
        standardHoursPerDay: 12,
        defaultPartTimeHourlyRate: 28000,
      }),
    });
    expect(cfgRes.status).toBe(200);
    expect(payrollService.updatePayrollConfig).toHaveBeenCalledWith(
      expect.objectContaining({ defaultBaseSalary: 8000000 }),
      expect.objectContaining({ id: 1 }),
    );

    const empRes = await fetch(`${baseUrl}/api/v1/payroll/employees/5`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        fromDate: '2026-11-01',
        toDate: '2026-11-30',
        shiftType: 'PART_TIME',
        useCustomRate: true,
        customHourlyRate: 35000,
        bonusOrAdjustment: 100000,
        note: 'Thưởng Tết',
      }),
    });
    expect(empRes.status).toBe(200);
    expect(payrollService.updateEmployeePayroll).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ shiftType: 'PART_TIME', customHourlyRate: 35000 }),
      expect.objectContaining({ id: 1 }),
    );
  });

  it('enforces 401/403/200 RBAC and 422 validation across salary advance endpoints', async () => {
    const adminHeaders = { authorization: 'Bearer admin', 'content-type': 'application/json' };
    const viewerHeaders = { authorization: 'Bearer viewer', 'content-type': 'application/json' };
    const cashierHeaders = { authorization: 'Bearer cashier', 'content-type': 'application/json' };

    // 401 unauthenticated
    expect((await fetch(`${baseUrl}/api/v1/payroll/employees/5/advances?fromDate=2026-12-01&toDate=2026-12-31`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/v1/payroll/employees/5/advances`, { method: 'POST' })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/v1/payroll/advances/10`, { method: 'PUT' })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/v1/payroll/advances/10`, { method: 'DELETE' })).status).toBe(401);

    // 403 RBAC
    expect((await fetch(`${baseUrl}/api/v1/payroll/employees/5/advances?fromDate=2026-12-01&toDate=2026-12-31`, { headers: cashierHeaders })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/v1/payroll/employees/5/advances?fromDate=2026-12-01&toDate=2026-12-31`, { headers: viewerHeaders })).status).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/payroll/employees/5/advances`, {
          method: 'POST',
          headers: viewerHeaders,
          body: JSON.stringify({ advanceDate: '2026-12-10', amount: 500000 }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/payroll/advances/10`, {
          method: 'PUT',
          headers: viewerHeaders,
          body: JSON.stringify({ advanceDate: '2026-12-10', amount: 500000 }),
        })
      ).status,
    ).toBe(403);
    expect((await fetch(`${baseUrl}/api/v1/payroll/advances/10`, { method: 'DELETE', headers: viewerHeaders })).status).toBe(403);

    // 422 invalid payload
    expect(
      (
        await fetch(`${baseUrl}/api/v1/payroll/employees/5/advances`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ advanceDate: '2026-12-10', amount: -100 }),
        })
      ).status,
    ).toBe(422);

    // 200/201 valid admin calls
    const createRes = await fetch(`${baseUrl}/api/v1/payroll/employees/5/advances`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ advanceDate: '2026-12-10', amount: 500000, paymentMethod: 'CASH', note: 'Ứng giữa tháng' }),
    });
    expect(createRes.status).toBe(201);
    expect(payrollService.createEmployeeAdvance).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ amount: 500000, paymentMethod: 'CASH' }),
      expect.objectContaining({ id: 1 }),
    );

    const updateRes = await fetch(`${baseUrl}/api/v1/payroll/advances/10`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ advanceDate: '2026-12-12', amount: 600000, paymentMethod: 'TRANSFER', note: null }),
    });
    expect(updateRes.status).toBe(200);
    expect(payrollService.updateSalaryAdvance).toHaveBeenCalledWith(
      10,
      expect.objectContaining({ amount: 600000, paymentMethod: 'TRANSFER' }),
      expect.objectContaining({ id: 1 }),
    );

    const deleteRes = await fetch(`${baseUrl}/api/v1/payroll/advances/10`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(deleteRes.status).toBe(200);
    expect(payrollService.deleteSalaryAdvance).toHaveBeenCalledWith(10, expect.objectContaining({ id: 1 }));
  });
});
