import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { defaultUserPermissions, ErrorCodes, MdmCategory } from '@fnb/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MdmService } from '../../mdm/mdm.service';
import { EmployeesService } from '../employees.service';
import { SchedulesService } from '../schedules.service';

function createHarness() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    employee: {
      create: vi.fn(),
      count: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    user: {
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    masterData: { findUnique: vi.fn() },
    workSchedule: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      upsert: vi.fn(),
    },
  };
  const prisma = {
    ...tx,
    masterData: { findUnique: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  };
  const mdm = {
    findOrCreate: vi.fn(async (category: string, name: string) => ({
      id: category === MdmCategory.POSITION ? 1 : 2,
      category,
      name,
      normalizedName: name.toLowerCase(),
    })),
  };
  return { prisma, tx, mdm };
}

const createInput = {
  fullName: 'Nguyễn Văn Anh',
  positionId: 1,
  specialtyId: 2,
  attachmentUrls: [],
};
const employeeManager = { isSuperAdmin: false };
const superAdmin = { isSuperAdmin: true };
const scheduleAdmin = { id: 9, isSuperAdmin: true, permissions: defaultUserPermissions };

const activeEmployee = (id: number, overrides: Record<string, unknown> = {}) => ({
  id,
  fullName: 'Nguyễn Văn Anh',
  shortName: 'V.Anh',
  positionId: 1,
  specialtyId: 2,
  dob: null,
  phone: null,
  address: null,
  citizenId: null,
  citizenIdIssuedPlace: null,
  startDate: null,
  bankName: null,
  bankAccountNo: null,
  bankAccountName: null,
  avatarUrl: null,
  attachmentUrls: [],
  note: null,
  isDeleted: false,
  deletedAt: null,
  createdAt: new Date('2026-10-15T08:00:00Z'),
  position: { id: 1, name: 'Phục Vụ' },
  specialty: { id: 2, name: 'Bếp Nấu', normalizedName: 'bep nau' },
  user: null,
  ...overrides,
});

describe('EmployeesService and SchedulesService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('should create an employee and optional linked account in one transaction using normalized MDM records', async () => {
    const harness = createHarness();
    harness.tx.masterData.findUnique
      .mockResolvedValueOnce({ id: 1, category: MdmCategory.POSITION, name: 'Phục Vụ', isActive: true })
      .mockResolvedValueOnce({ id: 2, category: MdmCategory.SPECIALTY, name: 'Bếp Nấu', isActive: true });
    harness.tx.employee.create.mockResolvedValue({ ...activeEmployee(12), shortName: 'Tạm' });
    harness.tx.employee.findMany.mockResolvedValue([]);
    harness.tx.employee.update.mockResolvedValue(activeEmployee(12));
    harness.tx.user.create.mockResolvedValue({ id: 4, employeeId: 12, username: 'anh', isActive: true });
    harness.prisma.employee.findUnique.mockResolvedValue(activeEmployee(12, {
      user: { id: 4, username: 'anh', isActive: true },
    }));
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await service.createEmployee({
      ...createInput,
      account: { username: 'anh', password: 'lantern maple studio' },
    }, superAdmin);

    expect(harness.prisma.$transaction).toHaveBeenCalledOnce();
    expect(harness.mdm.findOrCreate).toHaveBeenNthCalledWith(1, MdmCategory.POSITION, 'Phục Vụ', {}, harness.tx);
    expect(harness.mdm.findOrCreate).toHaveBeenNthCalledWith(2, MdmCategory.SPECIALTY, 'Bếp Nấu', {}, harness.tx);
    expect(harness.tx.employee.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ fullName: 'Nguyễn Văn Anh' }) }));
    expect(harness.tx.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ employeeId: 12, username: 'anh', passwordHash: expect.stringMatching(/^\$scrypt\$v1\$/) }),
    }));
  });

  it('should reject a duplicate citizen id with the HR conflict code', async () => {
    const harness = createHarness();
    const duplicate = new Prisma.PrismaClientKnownRequestError('duplicate', {
      code: 'P2002', clientVersion: 'unit-test', meta: { target: ['citizen_id'] },
    });
    harness.tx.masterData.findUnique
      .mockResolvedValueOnce({ id: 1, category: MdmCategory.POSITION, name: 'Phục Vụ', isActive: true })
      .mockResolvedValueOnce({ id: 2, category: MdmCategory.SPECIALTY, name: 'Bếp Nấu', isActive: true });
    harness.tx.employee.create.mockRejectedValue(duplicate);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.createEmployee({ ...createInput, citizenId: '012345678901' }, employeeManager)).rejects.toMatchObject({
      response: { code: ErrorCodes.HR_CITIZEN_ID_DUPLICATE },
    });
  });

  it('should reject invalid employee inputs with structured validation details', async () => {
    const harness = createHarness();
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.createEmployee({ fullName: ' ', positionId: 1, specialtyId: 2 } as never, employeeManager))
      .rejects.toMatchObject({ response: { code: ErrorCodes.VALIDATION_FAILED, details: { fieldErrors: expect.any(Object) } } });
    await expect(service.updateEmployee(12, {} as never)).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(service.listEmployees({ page: 0, limit: 10 } as never)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('should create a profile without an account when no login details are requested', async () => {
    const harness = createHarness();
    harness.tx.masterData.findUnique
      .mockResolvedValueOnce({ id: 1, category: MdmCategory.POSITION, name: 'Phục Vụ', isActive: true })
      .mockResolvedValueOnce({ id: 2, category: MdmCategory.SPECIALTY, name: 'Bếp Nấu', isActive: true });
    harness.tx.employee.create.mockResolvedValue({ id: 12 });
    harness.tx.employee.findMany.mockResolvedValue([]);
    harness.tx.employee.update.mockResolvedValue(activeEmployee(12));
    harness.prisma.employee.findUnique.mockResolvedValue(activeEmployee(12));
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await service.createEmployee(createInput, employeeManager);

    expect(harness.tx.user.create).not.toHaveBeenCalled();
    expect(harness.tx.employee.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ dob: null, startDate: null, attachmentUrls: [] }),
    }));
  });

  it('should persist optional employee dates and contact fields when creating a profile', async () => {
    const harness = createHarness();
    harness.tx.masterData.findUnique
      .mockResolvedValueOnce({ id: 1, category: MdmCategory.POSITION, name: 'Phục Vụ', isActive: true })
      .mockResolvedValueOnce({ id: 2, category: MdmCategory.SPECIALTY, name: 'Bếp Nấu', isActive: true });
    harness.tx.employee.create.mockResolvedValue({ id: 12 });
    harness.tx.employee.findMany.mockResolvedValue([]);
    harness.tx.employee.update.mockResolvedValue(activeEmployee(12));
    harness.prisma.employee.findUnique.mockResolvedValue(activeEmployee(12));
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await service.createEmployee({
      ...createInput,
      dob: '2000-01-02',
      phone: '0900000000',
      address: 'Quận 1',
      citizenId: null,
      citizenIdIssuedPlace: null,
      startDate: '2026-01-02',
      bankName: null,
      bankAccountNo: null,
      bankAccountName: null,
      avatarUrl: null,
      note: 'Ghi chú',
    }, employeeManager);

    expect(harness.tx.employee.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        dob: new Date('2000-01-02T00:00:00.000Z'),
        startDate: new Date('2026-01-02T00:00:00.000Z'),
        phone: '0900000000',
        address: 'Quận 1',
        note: 'Ghi chú',
      }),
    }));
  });

  it('should forbid a non-super-admin from creating an account with an employee profile', async () => {
    const harness = createHarness();
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.createEmployee({
      ...createInput,
      account: { username: 'anh', password: 'lantern maple studio' },
    }, employeeManager)).rejects.toMatchObject({
      status: 403,
      response: { code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED },
    });
    expect(harness.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('should reject inactive or wrongly categorized MDM references', async () => {
    const harness = createHarness();
    harness.tx.masterData.findUnique.mockResolvedValue({
      id: 1,
      category: MdmCategory.SPECIALTY,
      name: 'Bếp Nấu',
      isActive: true,
    });
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.createEmployee(createInput, employeeManager)).rejects.toBeInstanceOf(NotFoundException);
    expect(harness.tx.employee.create).not.toHaveBeenCalled();
  });

  it('should update an employee short name when their full name changes', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue(activeEmployee(12));
    harness.tx.employee.findMany.mockResolvedValue([]);
    harness.tx.employee.update.mockResolvedValue(activeEmployee(12, { fullName: 'Trần Minh Bình', shortName: 'M.Bình' }));
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await service.updateEmployee(12, { fullName: 'Trần Minh Bình' });

    expect(harness.tx.employee.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 12 },
      data: expect.objectContaining({ fullName: 'Trần Minh Bình', shortName: 'M.Bình' }),
    }));
  });

  it('should update every employee profile field and normalize changed MDM selections', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue(activeEmployee(12));
    harness.tx.masterData.findUnique
      .mockResolvedValueOnce({ id: 1, category: MdmCategory.POSITION, name: 'Phục Vụ', isActive: true })
      .mockResolvedValueOnce({ id: 2, category: MdmCategory.SPECIALTY, name: 'Bếp Nấu', isActive: true });
    harness.tx.employee.findMany.mockResolvedValue([]);
    harness.tx.employee.update.mockResolvedValue(activeEmployee(12, { fullName: 'Nguyễn Văn Bình' }));
    harness.prisma.employee.findUnique.mockResolvedValue(activeEmployee(12, { fullName: 'Nguyễn Văn Bình' }));
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await service.updateEmployee(12, {
      fullName: 'Nguyễn Văn Bình',
      dob: '2000-01-02',
      phone: '0900000000',
      address: 'Quận 1',
      citizenId: '012345678901',
      citizenIdIssuedPlace: 'Cục CSQLHC',
      positionId: 1,
      specialtyId: 2,
      startDate: null,
      bankName: 'Vietcombank',
      bankAccountNo: '123456789',
      bankAccountName: 'NGUYEN VAN BINH',
      avatarUrl: 'https://example.com/avatar.png',
      attachmentUrls: ['https://example.com/id.png'],
      note: 'Nhân viên chính thức',
    });

    expect(harness.tx.employee.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 12 },
      data: expect.objectContaining({
        fullName: 'Nguyễn Văn Bình',
        shortName: 'V.Bình',
        dob: new Date('2000-01-02T00:00:00.000Z'),
        phone: '0900000000',
        address: 'Quận 1',
        citizenId: '012345678901',
        citizenIdIssuedPlace: 'Cục CSQLHC',
        positionId: 1,
        specialtyId: 2,
        startDate: null,
        bankName: 'Vietcombank',
        bankAccountNo: '123456789',
        bankAccountName: 'NGUYEN VAN BINH',
        avatarUrl: 'https://example.com/avatar.png',
        attachmentUrls: ['https://example.com/id.png'],
        note: 'Nhân viên chính thức',
      }),
    }));
    expect(harness.mdm.findOrCreate).toHaveBeenCalledTimes(2);
  });

  it('should reject updates to an employee who is already deleted', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue(activeEmployee(12, { isDeleted: true }));
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.updateEmployee(12, { phone: '0900000000' })).rejects.toMatchObject({
      status: 404,
      response: { code: ErrorCodes.HR_EMPLOYEE_DELETED },
    });
  });

  it('should reject an update when the employee id does not exist', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue(null);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.updateEmployee(500, { phone: '0900000000' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should accept explicit null dates when clearing a profile date field', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue(activeEmployee(12));
    harness.tx.employee.update.mockResolvedValue(activeEmployee(12));
    harness.prisma.employee.findUnique.mockResolvedValue(activeEmployee(12));
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await service.updateEmployee(12, { dob: null, startDate: '2026-01-02' });

    expect(harness.tx.employee.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { dob: null, startDate: new Date('2026-01-02T00:00:00.000Z') },
    }));
  });

  it('should return the original database error for an unrelated unique constraint', async () => {
    const harness = createHarness();
    const duplicate = new Prisma.PrismaClientKnownRequestError('duplicate', {
      code: 'P2002', clientVersion: 'unit-test', meta: { target: ['other_unique_key'] },
    });
    harness.tx.masterData.findUnique
      .mockResolvedValueOnce({ id: 1, category: MdmCategory.POSITION, name: 'Phục Vụ', isActive: true })
      .mockResolvedValueOnce({ id: 2, category: MdmCategory.SPECIALTY, name: 'Bếp Nấu', isActive: true });
    harness.tx.employee.create.mockRejectedValue(duplicate);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.createEmployee(createInput, employeeManager)).rejects.toBe(duplicate);
  });

  it('should return an unknown transaction error unchanged', async () => {
    const harness = createHarness();
    const failure = new Error('database unavailable');
    harness.tx.masterData.findUnique.mockRejectedValue(failure);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.createEmployee(createInput, employeeManager)).rejects.toBe(failure);
  });

  it('should map a duplicate account username to the HR username conflict code', async () => {
    const harness = createHarness();
    const duplicate = new Prisma.PrismaClientKnownRequestError('duplicate username', {
      code: 'P2002', clientVersion: 'unit-test', meta: { target: ['username'] },
    });
    harness.tx.masterData.findUnique
      .mockResolvedValueOnce({ id: 1, category: MdmCategory.POSITION, name: 'Phục Vụ', isActive: true })
      .mockResolvedValueOnce({ id: 2, category: MdmCategory.SPECIALTY, name: 'Bếp Nấu', isActive: true });
    harness.tx.employee.create.mockResolvedValue({ id: 12 });
    harness.tx.employee.findMany.mockResolvedValue([]);
    harness.tx.user.create.mockRejectedValue(duplicate);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.createEmployee({ ...createInput, account: { username: 'anh', password: 'lantern maple studio' } }, superAdmin))
      .rejects.toMatchObject({ response: { code: ErrorCodes.HR_USERNAME_TAKEN } });
  });

  it('should map a duplicate employee account link to the one-to-one conflict code', async () => {
    const harness = createHarness();
    const duplicate = new Prisma.PrismaClientKnownRequestError('duplicate employee link', {
      code: 'P2002', clientVersion: 'unit-test', meta: { target: ['employee_id'] },
    });
    harness.tx.masterData.findUnique
      .mockResolvedValueOnce({ id: 1, category: MdmCategory.POSITION, name: 'Phục Vụ', isActive: true })
      .mockResolvedValueOnce({ id: 2, category: MdmCategory.SPECIALTY, name: 'Bếp Nấu', isActive: true });
    harness.tx.employee.create.mockResolvedValue({ id: 12 });
    harness.tx.employee.findMany.mockResolvedValue([]);
    harness.tx.user.create.mockRejectedValue(duplicate);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.createEmployee({ ...createInput, account: { username: 'anh', password: 'lantern maple studio' } }, superAdmin))
      .rejects.toMatchObject({ response: { code: ErrorCodes.HR_EMPLOYEE_ACCOUNT_EXISTS } });
  });

  it.each(['soft-delete', 'suspend'] as const)('should %s an employee, revoke the linked session in the transaction, and notify it after commit', async (action) => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue(activeEmployee(12));
    harness.tx.employee.update.mockResolvedValue(activeEmployee(12, { isDeleted: true }));
    harness.tx.$queryRaw.mockResolvedValueOnce([{ id: 12 }]).mockResolvedValueOnce([
      { id: 27, isActive: true, isSuperAdmin: false, activeSessionId: 'staff-session' },
    ]);
    const gateway = { emitSessionRevoked: vi.fn(), emitScheduleUpdated: vi.fn() };
    const committed = vi.fn();
    harness.prisma.$transaction.mockImplementationOnce(async (callback) => {
      const result = await callback(harness.tx);
      expect(gateway.emitSessionRevoked).not.toHaveBeenCalled();
      committed();
      return result;
    });
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService, undefined, gateway as never);

    if (action === 'soft-delete') await service.softDeleteEmployee(12);
    else await service.setEmployeeActiveStatus(12, false);

    expect(harness.prisma.$transaction).toHaveBeenCalledOnce();
    expect(harness.tx.employee.update).toHaveBeenCalledWith({
      where: { id: 12 },
      data: { isDeleted: true, deletedAt: expect.any(Date) },
    });
    const notice = { reason: 'ACCOUNT_DISABLED', at: expect.any(String) };
    expect(harness.tx.user.update).toHaveBeenCalledWith({
      where: { id: 27 },
      data: expect.objectContaining({ isActive: false, activeSessionId: null, activeSessionMfaVerified: false, lastRevokedNotice: notice }),
    });
    expect(committed).toHaveBeenCalledOnce();
    expect(gateway.emitSessionRevoked).toHaveBeenCalledExactlyOnceWith('staff-session', notice);
  });

  it('should reactivate an employee and their linked login in one transaction', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue({ id: 12, isDeleted: true });
    harness.tx.employee.update.mockResolvedValue(activeEmployee(12));
    harness.tx.$queryRaw.mockResolvedValueOnce([{ id: 12 }]).mockResolvedValueOnce([
      { id: 27, isActive: false, isSuperAdmin: false, activeSessionId: 'legacy-session' },
    ]);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.setEmployeeActiveStatus(12, true)).resolves.toEqual({
      id: 12,
      isDeleted: false,
      isActive: true,
    });

    expect(harness.prisma.$transaction).toHaveBeenCalledOnce();
    expect(harness.tx.employee.update).toHaveBeenCalledWith({
      where: { id: 12 },
      data: { isDeleted: false, deletedAt: null },
    });
    expect(harness.tx.user.update).toHaveBeenCalledWith({
      where: { id: 27 },
      data: expect.objectContaining({ isActive: true, activeSessionId: null, activeSessionMfaVerified: false }),
    });
  });

  it('should preserve the current session when an already active employee is kept active', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue(activeEmployee(12));
    harness.tx.$queryRaw.mockResolvedValueOnce([{ id: 12 }]).mockResolvedValueOnce([
      { id: 27, isActive: true, isSuperAdmin: false, activeSessionId: 'current-session' },
    ]);
    const gateway = { emitSessionRevoked: vi.fn(), emitScheduleUpdated: vi.fn() };
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService, undefined, gateway as never);

    await expect(service.setEmployeeActiveStatus(12, true)).resolves.toEqual({ id: 12, isDeleted: false, isActive: true });
    expect(harness.tx.employee.update).not.toHaveBeenCalled();
    expect(harness.tx.user.update).not.toHaveBeenCalled();
    expect(gateway.emitSessionRevoked).not.toHaveBeenCalled();
  });

  it('should forbid deactivating, soft-deleting, or permanently deleting a Super Admin employee', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue({
      id: 1,
      fullName: 'Chủ Quán Sơn Bảo',
      shortName: 'S.Bảo',
      isDeleted: false,
      deletedAt: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      user: { isSuperAdmin: true },
    });
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);
    harness.tx.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => strings.join('').includes('FROM users')
      ? [{ id: 1, isSuperAdmin: true }]
      : [{ id: 1 }]);

    await expect(service.setEmployeeActiveStatus(1, false)).rejects.toMatchObject({
      status: 403,
      response: { code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED },
    });
    await expect(service.softDeleteEmployee(1)).rejects.toMatchObject({
      status: 403,
      response: { code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED },
    });
    await expect(service.permanentDeleteEmployee(1)).rejects.toMatchObject({
      status: 403,
      response: { code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED },
    });
    expect(harness.tx.employee.update).not.toHaveBeenCalled();
    expect(harness.tx.user.update).not.toHaveBeenCalled();
  });

  it('should sort by hierarchy, paginate active employees, and include safe linked-account details', async () => {
    const harness = createHarness();
    const employeesPool = Array.from({ length: 11 }, (_, idx) =>
      activeEmployee(idx + 1, {
        fullName: `Nhân viên Anh ${idx + 1}`,
        position: {
          id: idx === 10 ? 8 : 2,
          name: idx === 10 ? 'Nhân Viên Phục Vụ' : 'Quản Lý Cửa Hàng',
          metadata: { sortOrder: idx === 10 ? 8 : 2 },
        },
        user: idx === 10 ? { id: 4, username: 'anh', isActive: true, isSuperAdmin: false } : null,
      }),
    );
    harness.prisma.employee.findMany.mockResolvedValue(employeesPool);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    const result = await service.listEmployees({ page: 2, limit: 10, keyword: 'anh', includeDeleted: false });

    expect(harness.prisma.employee.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ isDeleted: false }),
    }));
    expect(result).toMatchObject({ page: 2, limit: 10, total: 11, items: [{ id: 11, user: { username: 'anh', isSuperAdmin: false } }] });
  });

  it('should match Vietnamese employee names using non-diacritic keyword search', async () => {
    const harness = createHarness();
    const employeesPool = [
      activeEmployee(1, { fullName: 'Nguyễn Văn Anh', shortName: 'V.Anh', phone: '0909888777' }),
      activeEmployee(2, { fullName: 'Trần Thị Lan', shortName: 'T.Lan', phone: '0901000003', user: { id: 3, username: 'thungan', isActive: true, isSuperAdmin: false } }),
    ];
    harness.prisma.employee.findMany.mockResolvedValue(employeesPool);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    const byName = await service.listEmployees({ page: 1, limit: 20, keyword: 'van anh', includeDeleted: false });
    const byPhone = await service.listEmployees({ page: 1, limit: 20, keyword: '090100', includeDeleted: false });
    const byUser = await service.listEmployees({ page: 1, limit: 20, keyword: 'thungan', includeDeleted: false });

    expect(byName.items.map((item) => item.id)).toEqual([1]);
    expect(byPhone.items.map((item) => item.id)).toEqual([2]);
    expect(byUser.items.map((item) => item.id)).toEqual([2]);
  });

  it('projects only the fields needed by the employee table and export', async () => {
    const harness = createHarness();
    const record = activeEmployee(1, {
      dob: new Date('1996-01-01T00:00:00Z'), citizenId: 'fixture-id', bankAccountNo: 'fixture-account',
      attachmentUrls: ['https://fixture.invalid/document'],
      position: { id: 2, name: 'Thu ngân', normalizedName: 'thu ngan', metadata: { sortOrder: 3 } },
      user: { id: 8, username: 'fixture-user', isSuperAdmin: false, isActive: true },
    });
    harness.prisma.employee.findMany.mockResolvedValue([record]);
    harness.prisma.employee.findUnique.mockResolvedValue(record);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    const list = await service.listEmployees({ page: 1, limit: 20, includeDeleted: false });
    expect(list.items).toEqual([{
      id: 1, fullName: 'Nguyễn Văn Anh', shortName: 'V.Anh', birthYear: 1996, phone: null, note: null,
      isDeleted: false, deletedAt: null, createdAt: '2026-10-15T08:00:00.000Z',
      position: { id: 2, name: 'Thu ngân' }, specialty: { id: 2, name: 'Bếp Nấu' },
      user: { username: 'fixture-user', isSuperAdmin: false },
    }]);
    expect(await service.getEmployeeSummary(1)).toEqual(list.items[0]);
    const exported = await service.exportEmployees({ page: 1, limit: 20, includeDeleted: false });
    expect(exported.items).toEqual([{
      fullName: 'Nguyễn Văn Anh', shortName: 'V.Anh', birthYear: 1996, phone: null, note: null,
      isDeleted: false, positionName: 'Thu ngân', specialtyName: 'Bếp Nấu', username: 'fixture-user',
    }]);
    const select = harness.prisma.employee.findMany.mock.calls[0]?.[0].select;
    expect(select).not.toHaveProperty('citizenId');
    expect(select).not.toHaveProperty('bankAccountNo');
    expect(select).not.toHaveProperty('attachmentUrls');
  });

  it('should support deleted employee, position and specialty filters without a keyword', async () => {
    const harness = createHarness();
    harness.prisma.employee.findMany.mockResolvedValue([]);
    harness.prisma.employee.count.mockResolvedValue(0);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await service.listEmployees({ page: 1, limit: 20, includeDeleted: true, positionId: 1, specialtyId: 2 });

    expect(harness.prisma.employee.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ positionId: 1, specialtyId: 2 }),
    }));
  });

  it('should list only inactive employees when the inactive status filter is selected', async () => {
    const harness = createHarness();
    harness.prisma.employee.findMany.mockResolvedValue([]);
    harness.prisma.employee.count.mockResolvedValue(0);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await service.listEmployees({ page: 1, limit: 20, includeDeleted: true, inactiveOnly: true });

    expect(harness.prisma.employee.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ isDeleted: true }),
    }));
  });

  it('should return deleted employees already assigned to the schedule and only active choices', async () => {
    const harness = createHarness();
    harness.prisma.workSchedule.findMany.mockResolvedValue([{
      id: 3,
      weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
      dayOfWeek: 2,
      timeSlot: 'Ca Sáng',
      employeeIds: [12],
    }]);
    harness.prisma.employee.findMany
      .mockResolvedValueOnce([activeEmployee(12, { isDeleted: true })])
      .mockResolvedValueOnce([activeEmployee(15)]);
    const service = new SchedulesService(harness.prisma as never);

    const result = await service.getScheduleWeek('2026-11-02');

    expect(result.cells[0]?.employees[0]).toMatchObject({ id: 12, fullName: 'Nguyễn Văn Anh', isDeleted: true });
    expect(result.cells[0]?.employees[0]?.specialtyCode).toBe('bep nau');
    expect(result.availableEmployees.map(({ id }) => id)).toEqual([15]);
  });

  it('projects only the linked employee’s shifts and supports numeric legacy assignments', async () => {
    const { prisma } = createHarness();
    prisma.employee.findUnique.mockResolvedValue({ id: 15 });
    prisma.workSchedule.findMany.mockResolvedValue([
      { id: 1, dayOfWeek: 1, timeSlot: 'Ca 1', employeeIds: [12, 15] },
      { id: 2, dayOfWeek: 2, timeSlot: 'Ca 2', employeeIds: [12] },
      { id: 3, dayOfWeek: 2, timeSlot: 'Ca 3', employeeIds: null },
    ]);
    const service = new SchedulesService(prisma as never);

    const cells = await service.getOwnScheduleWeek('2026-11-02', { id: 4, employeeId: 15 });

    expect(prisma.employee.findUnique).toHaveBeenCalledWith({
      where: { id: 15, isDeleted: false, user: { id: 4, isActive: true } },
      select: { id: true },
    });
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
    expect(JSON.parse(JSON.stringify(cells))).toEqual([{ dayOfWeek: 1, timeSlot: 'Ca 1' }]);
  });

  it('should replace a seven-day matrix with transactional idempotent upserts', async () => {
    const harness = createHarness();
    harness.tx.workSchedule.findMany.mockResolvedValue([]);
    harness.tx.employee.findMany.mockResolvedValue([]);
    harness.tx.workSchedule.deleteMany.mockResolvedValue({ count: 0 });
    harness.tx.workSchedule.upsert.mockImplementation(async ({ create }: { create: unknown }) => create);
    const service = new SchedulesService(harness.prisma as never);
    const request = {
      weekStartDate: '2026-11-02',
      cells: Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, timeSlot: 'Ca Sáng', employeeIds: [] })),
    };

    await service.bulkSaveSchedule(request, scheduleAdmin);
    await service.bulkSaveSchedule(request, scheduleAdmin);

    expect(harness.prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(harness.tx.workSchedule.upsert).toHaveBeenCalledTimes(14);
    expect(harness.tx.workSchedule.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { weekStartDate_dayOfWeek_timeSlot: { weekStartDate: new Date('2026-11-02T00:00:00.000Z'), dayOfWeek: 0, timeSlot: 'Ca Sáng' } },
    }));
  });

  it('should reject assignments to employees who are deleted and not already scheduled that week', async () => {
    const harness = createHarness();
    harness.tx.workSchedule.findMany.mockResolvedValue([]);
    harness.tx.employee.findMany.mockResolvedValue([]);
    const service = new SchedulesService(harness.prisma as never);
    const request = {
      weekStartDate: '2026-11-02',
      cells: Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, timeSlot: 'Ca Sáng', employeeIds: dayOfWeek === 0 ? [12] : [] })),
    };

    await expect(service.bulkSaveSchedule(request, scheduleAdmin)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('should retain a deleted employee already assigned in the current week during bulk save', async () => {
    const harness = createHarness();
    harness.tx.workSchedule.findMany.mockResolvedValue([{
      id: 7,
      dayOfWeek: 2,
      timeSlot: 'Ca Sáng',
      employeeIds: [12],
    }]);
    harness.tx.employee.findMany.mockResolvedValue([{ id: 12, isDeleted: true }]);
    harness.tx.workSchedule.upsert.mockImplementation(async ({ create }: { create: unknown }) => create);
    const service = new SchedulesService(harness.prisma as never);
    const request = {
      weekStartDate: '2026-11-02',
      cells: Array.from({ length: 7 }, (_, dayOfWeek) => ({
        dayOfWeek,
        timeSlot: 'Ca Sáng',
        employeeIds: dayOfWeek === 2 ? [12] : [],
      })),
    };

    await expect(service.bulkSaveSchedule(request, scheduleAdmin)).resolves.toMatchObject({ savedCells: 7 });
    expect(harness.tx.workSchedule.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ weekStartDate_dayOfWeek_timeSlot: expect.objectContaining({ dayOfWeek: 2 }) }),
      create: expect.objectContaining({ employeeIds: [12] }),
    }));
  });

  it('should copy only active employees from the previous week and replace target cells', async () => {
    const harness = createHarness();
    harness.tx.workSchedule.findMany.mockResolvedValueOnce([
      { id: 1, dayOfWeek: 0, timeSlot: 'Ca Sáng', employeeIds: [12, 15] },
    ]).mockResolvedValueOnce([]);
    harness.tx.employee.findMany.mockResolvedValue([activeEmployee(15)]);
    harness.tx.workSchedule.deleteMany.mockResolvedValue({ count: 0 });
    harness.tx.workSchedule.upsert.mockImplementation(async ({ create }: { create: unknown }) => create);
    const service = new SchedulesService(harness.prisma as never);

    const result = await service.copyPreviousWeek({ sourceWeekStartDate: '2026-10-26', targetWeekStartDate: '2026-11-02' }, scheduleAdmin);

    expect(result).toMatchObject({ sourceWeekStartDate: '2026-10-26', targetWeekStartDate: '2026-11-02', copiedCells: 1 });
    expect(harness.tx.workSchedule.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ employeeIds: [15], createdBy: 9 }),
    }));
    expect(harness.prisma.$transaction).toHaveBeenCalledOnce();
  });

  it('should return not found when an employee record does not exist', async () => {
    const harness = createHarness();
    harness.prisma.employee.findUnique.mockResolvedValue(null);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.getEmployee(500)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should reject a schedule query that does not start on Monday', async () => {
    const harness = createHarness();
    const service = new SchedulesService(harness.prisma as never);

    await expect(service.getScheduleWeek('2026-11-03')).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(harness.prisma.workSchedule.findMany).not.toHaveBeenCalled();
  });

  it('should return an empty schedule without querying assigned employees when stored ids are invalid JSON', async () => {
    const harness = createHarness();
    harness.prisma.workSchedule.findMany.mockResolvedValue([{
      id: 5,
      weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
      dayOfWeek: 0,
      timeSlot: 'Ca Trống',
      employeeIds: 'invalid',
    }]);
    harness.prisma.employee.findMany.mockResolvedValue([]);
    const service = new SchedulesService(harness.prisma as never);

    const result = await service.getScheduleWeek('2026-11-02');

    expect(result.cells[0]).toMatchObject({ employeeIds: [], employees: [] });
    expect(harness.prisma.employee.findMany).toHaveBeenCalledOnce();
  });

  it('should retain a missing employee reference as a safe placeholder in schedule history', async () => {
    const harness = createHarness();
    harness.prisma.workSchedule.findMany.mockResolvedValue([{
      id: 4,
      weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
      dayOfWeek: 1,
      timeSlot: 'Ca Tối',
      employeeIds: [12, 12, -1, 'bad'],
    }]);
    harness.prisma.employee.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([activeEmployee(15, { specialty: null })]);
    const service = new SchedulesService(harness.prisma as never);

    const result = await service.getScheduleWeek('2026-11-02');

    expect(result.cells[0]?.employees).toEqual([{
      id: 12,
      fullName: 'Nhân viên #12',
      shortName: '#12',
      specialtyCode: null,
      isDeleted: true,
    }]);
    expect(result.availableEmployees[0]?.specialtyCode).toBeNull();
  });

  it.each(['create', 'update', 'delete'] as const)(
    'requires schedules.%s for the corresponding assignment change before writing',
    async (action) => {
      const { prisma, tx } = createHarness();
      const audit = { record: vi.fn() };
      const gateway = { emitScheduleUpdated: vi.fn() };
      const schedules = { ...defaultUserPermissions.schedules, create: true, update: true, delete: true };
      const actor = { id: 9, isSuperAdmin: false, permissions: { ...defaultUserPermissions, schedules } };
      const service = new SchedulesService(prisma as never, audit as never, gateway as never);
      const previous = action === 'create' ? [] : [12];
      const next = action === 'delete' ? [] : [12];
      tx.workSchedule.findMany.mockResolvedValue([{ id: 8, dayOfWeek: 0, timeSlot: 'Ca Sáng', employeeIds: previous }]);
      tx.employee.findMany.mockResolvedValue([{ id: 12, isDeleted: false }]);
      const cells = Array.from({ length: 7 }, (_, dayOfWeek) => ({
        dayOfWeek, timeSlot: 'Ca Sáng', employeeIds: dayOfWeek === 0 ? next : [],
        ...(dayOfWeek === 0 && action === 'update' ? { attendances: [{ employeeId: 12, mode: 'FULL_SHIFT' as const }] } : {}),
      }));

      schedules[action] = false;
      await expect(service.bulkSaveSchedule({ weekStartDate: '2026-11-02', cells }, actor))
        .rejects.toMatchObject({ response: { code: ErrorCodes.RBAC_PERMISSION_DENIED } });
      expect(tx.workSchedule.deleteMany).not.toHaveBeenCalled();
      expect(tx.workSchedule.upsert).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
      expect(gateway.emitScheduleUpdated).not.toHaveBeenCalled();

      schedules.create = action === 'create';
      schedules.update = action === 'update';
      schedules.delete = action === 'delete';
      await expect(service.bulkSaveSchedule({ weekStartDate: '2026-11-02', cells }, actor))
        .resolves.toMatchObject({ savedCells: 7 });
      expect(tx.workSchedule.upsert).toHaveBeenCalled();
      expect(tx.$queryRaw).toHaveBeenCalledWith(expect.anything(), 'fnb-schedules-week:2026-11-02');
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.workSchedule.findMany.mock.invocationCallOrder[0]);
    },
  );

  it.each([
    { timeSlot: 'Full-time', previous: [12], attendance: { employeeId: 12, mode: 'FULL_SHIFT' as const } },
    {
      timeSlot: 'Ca Sáng',
      previous: [{ employeeId: 12, startTime: '8:00', endTime: '12:00' }],
      attendance: { employeeId: 12, mode: 'CUSTOM_HOURS' as const, startTime: '08:00', endTime: '12:00' },
    },
  ])('lets a create-only user keep the equivalent legacy $timeSlot assignment', async ({ timeSlot, previous, attendance }) => {
    const { prisma, tx } = createHarness();
    const service = new SchedulesService(prisma as never);
    tx.workSchedule.findMany.mockResolvedValue([{ id: 8, dayOfWeek: 0, timeSlot, employeeIds: previous }]);
    tx.employee.findMany.mockResolvedValue([{ id: 12, isDeleted: false }, { id: 15, isDeleted: false }]);
    const cells = Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek, timeSlot, employeeIds: dayOfWeek === 0 ? [12, 15] : [],
      ...(dayOfWeek === 0 ? { attendances: [attendance] } : {}),
    }));
    const actor = {
      id: 9,
      isSuperAdmin: false,
      permissions: {
        ...defaultUserPermissions,
        schedules: { ...defaultUserPermissions.schedules, create: true },
      },
    };
    await expect(service.bulkSaveSchedule({ weekStartDate: '2026-11-02', cells }, actor))
      .resolves.toMatchObject({ savedCells: 7 });
  });

  it('preserves an unchanged missing employee reference without allowing it in another shift', async () => {
    const { prisma, tx } = createHarness();
    const service = new SchedulesService(prisma as never);
    tx.workSchedule.findMany.mockResolvedValue([{ id: 8, dayOfWeek: 0, timeSlot: 'Ca Cũ', employeeIds: [12] }]);
    tx.employee.findMany.mockResolvedValue([]);
    const cells = Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek, timeSlot: 'Ca Cũ', employeeIds: dayOfWeek === 0 ? [12] : [],
    }));
    const request = { weekStartDate: '2026-11-02', cells };
    await expect(service.bulkSaveSchedule(request, scheduleAdmin)).resolves.toMatchObject({ savedCells: 7 });
    tx.workSchedule.upsert.mockClear();
    cells[1]!.employeeIds = [12];
    await expect(service.bulkSaveSchedule(request, scheduleAdmin)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.workSchedule.upsert).not.toHaveBeenCalled();
  });

  it('requires removal permission when copying replaces assigned staff in the destination week', async () => {
    const { prisma, tx } = createHarness();
    const service = new SchedulesService(prisma as never);
    tx.workSchedule.findMany
      .mockResolvedValueOnce([{ id: 1, dayOfWeek: 0, timeSlot: 'Ca Sáng', employeeIds: [12] }])
      .mockResolvedValueOnce([{ id: 2, dayOfWeek: 0, timeSlot: 'Ca Sáng', employeeIds: [15] }]);
    tx.employee.findMany.mockResolvedValue([{ id: 12 }]);
    const actor = {
      id: 9,
      isSuperAdmin: false,
      permissions: {
        ...defaultUserPermissions,
        schedules: { ...defaultUserPermissions.schedules, create: true, update: true },
      },
    };
    await expect(service.copyPreviousWeek({ sourceWeekStartDate: '2026-10-26', targetWeekStartDate: '2026-11-02' }, actor))
      .rejects.toMatchObject({ response: { code: ErrorCodes.RBAC_PERMISSION_DENIED } });
    expect(tx.workSchedule.upsert).not.toHaveBeenCalled();
    expect(tx.workSchedule.deleteMany).not.toHaveBeenCalled();
  });

  it('should replace target cells and remove schedule cells omitted from a bulk save', async () => {
    const harness = createHarness();
    harness.tx.workSchedule.findMany.mockResolvedValue([{
      id: 8,
      dayOfWeek: 6,
      timeSlot: 'Ca Cũ',
      employeeIds: [],
    }]);
    harness.tx.employee.findMany.mockResolvedValue([]);
    harness.tx.workSchedule.deleteMany.mockResolvedValue({ count: 1 });
    harness.tx.workSchedule.upsert.mockResolvedValue({});
    const service = new SchedulesService(harness.prisma as never);
    const request = {
      weekStartDate: '2026-11-02',
      cells: Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, timeSlot: 'Ca Mới', employeeIds: [] })),
    };

    await service.bulkSaveSchedule(request, scheduleAdmin);

    expect(harness.tx.workSchedule.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [8] } } });
  });

  it('should reject malformed bulk save and copy requests before starting transactions', async () => {
    const harness = createHarness();
    const service = new SchedulesService(harness.prisma as never);

    await expect(service.bulkSaveSchedule({ weekStartDate: '2026-11-03', cells: [] } as never, scheduleAdmin))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(service.copyPreviousWeek({
      sourceWeekStartDate: '2026-10-26',
      targetWeekStartDate: '2026-11-03',
    } as never, scheduleAdmin)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(harness.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('should copy empty schedule cells and clear stale target cells transactionally', async () => {
    const harness = createHarness();
    harness.tx.workSchedule.findMany.mockResolvedValueOnce([
      { id: 1, dayOfWeek: 0, timeSlot: 'Ca Trống', employeeIds: [] },
    ]).mockResolvedValueOnce([
      { id: 2, dayOfWeek: 0, timeSlot: 'Ca Cũ', employeeIds: [] },
    ]);
    harness.tx.workSchedule.deleteMany.mockResolvedValue({ count: 1 });
    harness.tx.workSchedule.upsert.mockResolvedValue({});
    const service = new SchedulesService(harness.prisma as never);

    const result = await service.copyPreviousWeek({
      sourceWeekStartDate: '2026-10-26',
      targetWeekStartDate: '2026-11-02',
    }, scheduleAdmin);

    expect(result.copiedCells).toBe(1);
    expect(harness.tx.employee.findMany).not.toHaveBeenCalled();
    expect(harness.tx.workSchedule.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [2] } } });
  });

  it('should report not found when trying to delete an employee who is already deleted', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue(activeEmployee(12, { isDeleted: true }));
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.softDeleteEmployee(12)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should report not found when trying to delete an employee id that does not exist', async () => {
    const harness = createHarness();
    harness.tx.employee.findUnique.mockResolvedValue(null);
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    await expect(service.softDeleteEmployee(500)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should enforce >= 30 days cooldown before allowing permanent employee deletion', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T00:00:00.000Z'));
    const harness = createHarness();
    const txWithDelete = {
      ...harness.tx,
      employee: {
        ...harness.tx.employee,
        delete: vi.fn().mockResolvedValue({ id: 12 }),
      },
      user: {
        ...harness.tx.user,
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    harness.prisma.$transaction.mockImplementation(async (callback: (client: typeof txWithDelete) => Promise<unknown>) =>
      callback(txWithDelete),
    );
    const service = new EmployeesService(harness.prisma as never, harness.mdm as unknown as MdmService);

    txWithDelete.employee.findUnique.mockResolvedValueOnce({
      id: 12,
      fullName: 'Nguyễn Văn Anh',
      isDeleted: false,
      deletedAt: null,
      createdAt: new Date('2026-09-01T00:00:00.000Z'),
    });
    await expect(service.permanentDeleteEmployee(12)).rejects.toBeInstanceOf(ConflictException);

    txWithDelete.employee.findUnique.mockResolvedValueOnce({
      id: 12,
      fullName: 'Nguyễn Văn Anh',
      isDeleted: true,
      deletedAt: new Date('2026-11-01T00:00:00.000Z'),
      createdAt: new Date('2026-09-01T00:00:00.000Z'),
    });
    await expect(service.permanentDeleteEmployee(12)).rejects.toBeInstanceOf(ConflictException);

    txWithDelete.employee.findUnique.mockResolvedValueOnce({
      id: 12,
      fullName: 'Nguyễn Văn Anh',
      isDeleted: true,
      deletedAt: new Date('2026-10-10T00:00:00.000Z'),
      createdAt: new Date('2026-09-01T00:00:00.000Z'),
    });
    await expect(service.permanentDeleteEmployee(12)).resolves.toEqual({ id: 12, deleted: true });
    expect(txWithDelete.user.deleteMany).toHaveBeenCalledWith({ where: { employeeId: 12 } });
    expect(txWithDelete.employee.delete).toHaveBeenCalledWith({ where: { id: 12 } });
    vi.useRealTimers();
  });

  it('exercises SchedulesService bulkSaveSchedule audit diff, stale deletion, rich attendances, copyPreviousWeek & validation', async () => {
    const harness = createHarness();
    const auditLogService = { record: vi.fn() };
    const posSocketGateway = { emitScheduleUpdated: vi.fn() };
    const scheduleSvc = new SchedulesService(
      harness.prisma as never,
      auditLogService as never,
      posSocketGateway as never,
    );

    // Existing cells: day 0 Full-time had emp #1, day 1 Part-time is stale and should be removed
    harness.tx.workSchedule.findMany.mockResolvedValueOnce([
      { id: 10, dayOfWeek: 0, timeSlot: 'Full-time', employeeIds: [1] },
      { id: 11, dayOfWeek: 1, timeSlot: 'Part-time', employeeIds: [{ employeeId: 2, mode: 'CUSTOM_HOURS', startTime: '08:00', endTime: '12:00' }] },
    ]);
    harness.tx.employee.findMany
      .mockResolvedValueOnce([
        { id: 1, isDeleted: false },
        { id: 2, isDeleted: true }, // previously assigned in day 1 -> valid
      ])
      .mockResolvedValueOnce([
        { id: 1, shortName: 'M.Quân', fullName: 'Nguyễn Minh Quân' },
        { id: 2, shortName: 'T.An', fullName: 'Trần An' },
      ]);
    harness.tx.workSchedule.deleteMany.mockResolvedValue({ count: 1 });
    harness.tx.workSchedule.upsert.mockResolvedValue({});

    const fullWeekCells = (firstDayEmployees: number[], attendances?: Array<{ employeeId: number; mode?: 'FULL_SHIFT' | 'CUSTOM_HOURS'; startTime?: string; endTime?: string }>) =>
      Array.from({ length: 7 }, (_, dayOfWeek) => ({
        dayOfWeek,
        timeSlot: 'Full-time',
        employeeIds: dayOfWeek === 0 ? firstDayEmployees : [],
        ...(dayOfWeek === 0 && attendances ? { attendances } : {}),
      }));

    const saveRes = await scheduleSvc.bulkSaveSchedule(
      {
        weekStartDate: '2026-11-16',
        cells: fullWeekCells([1, 2], [
          { employeeId: 1, mode: 'FULL_SHIFT' },
          { employeeId: 2, mode: 'CUSTOM_HOURS', startTime: '09:00', endTime: '13:00' },
        ]),
      },
      { ...scheduleAdmin, id: 1 },
    );
    expect(saveRes).toEqual({ weekStartDate: '2026-11-16', savedCells: 7 });
    expect(harness.tx.workSchedule.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [11] } } });
    expect(auditLogService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'SCHEDULES',
        action: 'Lưu lịch tuần',
        metadata: expect.objectContaining({
          changes: expect.arrayContaining([
            expect.objectContaining({ field: 'Thứ 2 (Full-time)' }),
            expect.objectContaining({ field: 'Thứ 3 (Part-time)', to: 'Chưa xếp' }),
          ]),
        }),
      }),
    );
    expect(posSocketGateway.emitScheduleUpdated).toHaveBeenCalledWith({ weekStartDate: '2026-11-16' });

    // Reject unassigned deleted employee inside transaction validation
    harness.tx.workSchedule.findMany.mockResolvedValueOnce([]);
    harness.tx.employee.findMany.mockResolvedValueOnce([{ id: 99, isDeleted: true }]);
    await expect(
      scheduleSvc.bulkSaveSchedule(
        { weekStartDate: '2026-11-16', cells: fullWeekCells([99]) },
        { ...scheduleAdmin, id: 1 },
      ),
    ).rejects.toMatchObject({
      response: {
        message: 'Không thể phân ca cho nhân viên không tồn tại hoặc đã nghỉ việc',
      },
    });

    // Reject invalid week start / incomplete week cells via Zod schema
    await expect(
      scheduleSvc.bulkSaveSchedule(
        { weekStartDate: '2026-11-16', cells: [{ dayOfWeek: 0, timeSlot: 'Full-time', employeeIds: [1] }] },
        { ...scheduleAdmin, id: 1 },
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    // copyPreviousWeek keeps only active employees & preserves attendance entries
    harness.tx.workSchedule.findMany
      .mockResolvedValueOnce([
        {
          dayOfWeek: 0,
          timeSlot: 'Full-time',
          employeeIds: [
            { employeeId: 1, mode: 'FULL_SHIFT' },
            { employeeId: 2, mode: 'CUSTOM_HOURS', startTime: '08:00', endTime: '12:00' },
          ],
        },
      ])
      .mockResolvedValueOnce([{ id: 99, dayOfWeek: 0, timeSlot: 'Full-time', employeeIds: [2] }]);
    harness.tx.employee.findMany.mockResolvedValueOnce([{ id: 1 }]); // only #1 active

    const copyRes = await scheduleSvc.copyPreviousWeek(
      { sourceWeekStartDate: '2026-11-16', targetWeekStartDate: '2026-11-23' },
      { ...scheduleAdmin, id: 1 },
    );
    expect(copyRes.copiedCells).toBe(1);
    expect(harness.tx.workSchedule.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          employeeIds: [{ employeeId: 1, mode: 'FULL_SHIFT' }],
        }),
      }),
    );
  });

  it('records detailed masked Vietnamese audit diffs across all employee fields on updateEmployee', async () => {
    const auditLog = { record: vi.fn().mockResolvedValue(undefined) };
    const beforeEmp = {
      id: 12,
      fullName: 'Nguyễn Văn Anh',
      shortName: 'V.Anh',
      dob: new Date('1998-01-10T00:00:00.000Z'),
      phone: '0901112222',
      address: '12 Lê Lợi',
      citizenId: '079098001234',
      citizenIdIssuedPlace: 'CA TP.HCM',
      startDate: '2025-05-01T00:00:00.000Z',
      positionId: 1,
      specialtyId: 2,
      position: { id: 1, name: 'Thu Ngân' },
      specialty: { id: 2, name: 'Pha Chế' },
      bankName: 'VPBank',
      bankAccountNo: '1234567890',
      bankAccountName: 'NGUYEN VAN ANH',
      note: 'Ghi chú cũ',
      attachmentUrls: [],
      isDeleted: false,
    };
    const afterEmp = {
      ...beforeEmp,
      fullName: 'Nguyễn Văn Bảo',
      shortName: 'V.Bảo',
      dob: '1998-02-15',
      phone: '0909998888',
      address: '99 Nguyễn Huệ',
      citizenId: '079098009999',
      citizenIdIssuedPlace: 'Cục CSQLHC',
      startDate: new Date('2026-01-15T00:00:00.000Z'),
      positionId: 3,
      specialtyId: 4,
      position: { id: 3, name: 'Quản Lý' },
      specialty: { id: 4, name: 'Bếp Nấu' },
      bankName: 'Vietcombank',
      bankAccountNo: '9988776655',
      bankAccountName: 'NGUYEN VAN BAO',
      note: 'Ghi chú mới',
      isActive: true,
    };

    const tx = {
      employee: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(beforeEmp)
          .mockResolvedValueOnce(afterEmp),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue(afterEmp),
      },
      masterData: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ id: 3, category: MdmCategory.POSITION, name: 'Quản Lý', isActive: true })
          .mockResolvedValueOnce({ id: 4, category: MdmCategory.SPECIALTY, name: 'Bếp Nấu', isActive: true }),
      },
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };

    const service = new EmployeesService(
      prisma as never,
      { findOrCreate: vi.fn(async (_c: string, name: string) => ({ id: name === 'Quản Lý' ? 3 : 4 })) } as never,
      auditLog as never,
    );
    await service.updateEmployee(
      12,
      {
        fullName: 'Nguyễn Văn Bảo',
        positionId: 3,
        specialtyId: 4,
        phone: '0909998888',
        address: '99 Nguyễn Huệ',
        citizenId: '079098009999',
        citizenIdIssuedPlace: 'Cục CSQLHC',
        dob: '1998-02-15',
        startDate: '2026-01-15',
        bankName: 'Vietcombank',
        bankAccountNo: '9988776655',
        bankAccountName: 'NGUYEN VAN BAO',
        note: 'Ghi chú mới',
      },
      { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true } as never,
    );

    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'EMPLOYEES',
        action: 'Cập nhật hồ sơ',
        metadata: expect.objectContaining({
          schemaVersion: 2,
          operationType: 'UPDATE',
          changes: expect.arrayContaining([
            expect.objectContaining({ field: 'Họ và tên', from: 'Nguyễn Văn Anh', to: 'Nguyễn Văn Bảo', group: 'Thông tin cá nhân' }),
            expect.objectContaining({ field: 'Chức vụ', from: 'Thu Ngân', to: 'Quản Lý', group: 'Công việc' }),
            expect.objectContaining({ field: 'Chuyên môn', from: 'Pha Chế', to: 'Bếp Nấu', group: 'Công việc' }),
            expect.objectContaining({ field: 'Ngân hàng', from: 'VPBank', to: 'Vietcombank', group: 'Tài khoản ngân hàng' }),
          ]),
        }),
      }),
    );

    // Also cover softDeleteEmployee, setEmployeeActiveStatus, permanentDeleteEmployee v2 audits
    const txWithStatus = {
      ...tx,
      $queryRaw: vi.fn().mockResolvedValue([]),
      employee: {
        ...tx.employee,
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ ...afterEmp, isDeleted: false, user: null })
          .mockResolvedValueOnce({ ...afterEmp, isDeleted: false, user: null })
          .mockResolvedValueOnce({
            ...afterEmp,
            isDeleted: true,
            deletedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
            createdAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000),
            user: null,
          }),
        update: vi.fn().mockResolvedValue({ ...afterEmp, isDeleted: true }),
        delete: vi.fn().mockResolvedValue({ id: 12 }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };

    const empSvc = new EmployeesService(
      { $transaction: vi.fn(async (op: (client: unknown) => Promise<unknown>) => op(txWithStatus)) } as never,
      undefined as never,
      auditLog as never,
    );
    await empSvc.setEmployeeActiveStatus(12, false, { id: 1 } as never);
    await empSvc.softDeleteEmployee(12, { id: 1 } as never);
    await empSvc.permanentDeleteEmployee(12, { id: 1 } as never);
    expect(auditLog.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: 'EMPLOYEES',
        action: 'Xoá vĩnh viễn nhân sự',
        metadata: expect.objectContaining({ schemaVersion: 2, operationType: 'DELETE' }),
      }),
    );
  });

  it('persists sorted multi-segment Part-time attendances, logs diff, copies to next week, returns in own schedule, and enforces RBAC + validation', async () => {
    const { prisma, tx } = createHarness();
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const gateway = { emitScheduleUpdated: vi.fn() };
    const service = new SchedulesService(prisma as never, audit as never, gateway as never);

    tx.workSchedule.findMany.mockResolvedValue([]);
    tx.employee.findMany.mockResolvedValue([{ id: 7, isDeleted: false, shortName: 'An', fullName: 'Nguyễn An' }]);

    const cells = Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      timeSlot: 'Part-time',
      employeeIds: dayOfWeek === 0 ? [7] : [],
      ...(dayOfWeek === 0
        ? {
            attendances: [
              {
                employeeId: 7,
                mode: 'CUSTOM_HOURS' as const,
                startTime: '15:00',
                endTime: '18:00',
                segments: [
                  { startTime: '15:00', endTime: '18:00' },
                  { startTime: '09:00', endTime: '12:00' },
                ],
              },
            ],
          }
        : {}),
    }));

    await expect(service.bulkSaveSchedule({ weekStartDate: '2026-11-02', cells }, scheduleAdmin)).resolves.toMatchObject({
      savedCells: 7,
    });

    // Persisted sorted ascending with canonical startTime/endTime from first segment
    expect(tx.workSchedule.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          weekStartDate_dayOfWeek_timeSlot: {
            weekStartDate: new Date('2026-11-02T00:00:00.000Z'),
            dayOfWeek: 0,
            timeSlot: 'Part-time',
          },
        },
        create: expect.objectContaining({
          employeeIds: [
            {
              employeeId: 7,
              mode: 'CUSTOM_HOURS',
              startTime: '09:00',
              endTime: '12:00',
              segments: [
                { startTime: '09:00', endTime: '12:00' },
                { startTime: '15:00', endTime: '18:00' },
              ],
            },
          ],
        }),
      }),
    );

    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'SCHEDULES',
        action: 'Lưu lịch tuần',
        metadata: expect.objectContaining({
          changes: expect.arrayContaining([
            expect.objectContaining({
              field: 'Thứ 2 (Part-time)',
              to: expect.stringContaining('(09:00-12:00, 15:00-18:00)'),
            }),
          ]),
        }),
      }),
    );

    // Rejects modifying segments without schedules.update permission
    tx.workSchedule.findMany.mockResolvedValue([
      {
        id: 1,
        dayOfWeek: 0,
        timeSlot: 'Part-time',
        employeeIds: [
          {
            employeeId: 7,
            mode: 'CUSTOM_HOURS',
            startTime: '09:00',
            endTime: '12:00',
          },
        ],
      },
    ]);
    const createOnlyActor = {
      id: 9,
      isSuperAdmin: false,
      permissions: { ...defaultUserPermissions, schedules: { ...defaultUserPermissions.schedules, create: true } },
    };
    await expect(service.bulkSaveSchedule({ weekStartDate: '2026-11-02', cells }, createOnlyActor))
      .rejects.toMatchObject({ response: { code: ErrorCodes.RBAC_PERMISSION_DENIED } });

    // copyPreviousWeek preserves segments
    tx.workSchedule.upsert.mockClear();
    tx.workSchedule.findMany
      .mockResolvedValueOnce([
        {
          dayOfWeek: 0,
          timeSlot: 'Part-time',
          employeeIds: [
            {
              employeeId: 7,
              mode: 'CUSTOM_HOURS',
              startTime: '09:00',
              endTime: '12:00',
              segments: [
                { startTime: '09:00', endTime: '12:00' },
                { startTime: '15:00', endTime: '18:00' },
              ],
            },
          ],
        },
      ])
      .mockResolvedValueOnce([]);
    tx.employee.findMany.mockResolvedValue([{ id: 7 }]);
    await service.copyPreviousWeek(
      { sourceWeekStartDate: '2026-11-02', targetWeekStartDate: '2026-11-09' },
      scheduleAdmin,
    );
    expect(tx.workSchedule.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          employeeIds: [
            expect.objectContaining({
              employeeId: 7,
              segments: [
                { startTime: '09:00', endTime: '12:00' },
                { startTime: '15:00', endTime: '18:00' },
              ],
            }),
          ],
        }),
      }),
    );

    // getOwnScheduleWeek includes segments
    prisma.employee.findUnique.mockResolvedValue({ id: 7 });
    prisma.workSchedule.findMany.mockResolvedValue([
      {
        id: 1,
        dayOfWeek: 0,
        timeSlot: 'Part-time',
        employeeIds: [
          {
            employeeId: 7,
            mode: 'CUSTOM_HOURS',
            startTime: '09:00',
            endTime: '12:00',
            segments: [
              { startTime: '09:00', endTime: '12:00' },
              { startTime: '15:00', endTime: '18:00' },
            ],
          },
        ],
      },
    ]);
    await expect(service.getOwnScheduleWeek('2026-11-02', { id: 100, employeeId: 7 })).resolves.toEqual([
      {
        dayOfWeek: 0,
        timeSlot: 'Part-time',
        mode: 'CUSTOM_HOURS',
        startTime: '09:00',
        endTime: '12:00',
        segments: [
          { startTime: '09:00', endTime: '12:00' },
          { startTime: '15:00', endTime: '18:00' },
        ],
      },
    ]);

    // Rejects invalid Full-time multi-segment and overlapping Part-time segments with 422
    const ftMultiCells = Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      timeSlot: 'Full-time',
      employeeIds: dayOfWeek === 0 ? [7] : [],
      ...(dayOfWeek === 0
        ? {
            attendances: [
              {
                employeeId: 7,
                mode: 'CUSTOM_HOURS' as const,
                segments: [
                  { startTime: '09:00', endTime: '12:00' },
                  { startTime: '15:00', endTime: '18:00' },
                ],
              },
            ],
          }
        : {}),
    }));
    await expect(service.bulkSaveSchedule({ weekStartDate: '2026-11-02', cells: ftMultiCells }, scheduleAdmin))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});

