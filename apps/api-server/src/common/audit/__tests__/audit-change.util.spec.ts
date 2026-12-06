import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { UserPermissionsSchema } from '@fnb/shared';
import {
  addChange,
  addContext,
  addCreateField,
  addDeleteField,
  buildAuditMetadata,
  canViewAuditModule,
  diffField,
  formatMoneyForAudit,
  formatOrderItemsForAudit,
  formatOrderStatusVi,
  formatStationVi,
  formatTableStatusVi,
  shouldHideAuditMetadata,
  toMoneyNumber,
} from '../audit-change.util';

describe('audit-change.util', () => {
  it('evaluates module audit visibility and EMPLOYEES metadata redaction accurately', () => {
    const emptyPerms = UserPermissionsSchema.parse({});
    const menuViewer = UserPermissionsSchema.parse({ menu: { view: true } });
    const posViewer = UserPermissionsSchema.parse({ pos: { view: true } });
    const empViewer = UserPermissionsSchema.parse({ employees: { view: true } });
    const empEditor = UserPermissionsSchema.parse({ employees: { view: true, update: true } });

    expect(canViewAuditModule('MENU', { isSuperAdmin: false, permissions: emptyPerms })).toBe(false);
    expect(canViewAuditModule('MENU', { isSuperAdmin: false, permissions: menuViewer })).toBe(true);
    expect(canViewAuditModule('MENU', { isSuperAdmin: false, permissions: posViewer })).toBe(true);
    expect(canViewAuditModule('RBAC', { isSuperAdmin: false, permissions: posViewer })).toBe(false);
    expect(canViewAuditModule('RBAC', { isSuperAdmin: true, permissions: emptyPerms })).toBe(true);
    expect(canViewAuditModule('POS', { isSuperAdmin: false, permissions: posViewer })).toBe(true);
    expect(canViewAuditModule('SETTINGS', { isSuperAdmin: false, permissions: emptyPerms })).toBe(false);
    expect(canViewAuditModule('CASHFLOW', { isSuperAdmin: false, permissions: emptyPerms })).toBe(false);
    expect(canViewAuditModule('PAYROLL', { isSuperAdmin: false, permissions: emptyPerms })).toBe(false);

    expect(shouldHideAuditMetadata('EMPLOYEES', { isSuperAdmin: false, permissions: empViewer })).toBe(true);
    expect(shouldHideAuditMetadata('EMPLOYEES', { isSuperAdmin: false, permissions: empEditor })).toBe(false);
    expect(shouldHideAuditMetadata('EMPLOYEES', { isSuperAdmin: true, permissions: empViewer })).toBe(false);
    expect(shouldHideAuditMetadata('POS', { isSuperAdmin: false, permissions: emptyPerms })).toBe(false);
  });

  it('formats Vietnamese domain labels and money helpers safely', () => {
    expect(formatOrderStatusVi('SERVING')).toBe('Đang phục vụ');
    expect(formatOrderStatusVi('PAID')).toBe('Đã thanh toán');
    expect(formatOrderStatusVi('CUSTOM')).toBe('CUSTOM');
    expect(formatOrderStatusVi(null)).toBe('Không rõ');

    expect(formatTableStatusVi('OCCUPIED')).toBe('Có khách');
    expect(formatTableStatusVi('AVAILABLE')).toBe('Bàn trống');

    expect(formatStationVi('BEP_NAU')).toBe('Bếp Nấu');
    expect(formatStationVi('COMBO')).toBe('Combo nhiều trạm');
    expect(formatStationVi(undefined)).toBe('Chưa phân trạm');

    expect(toMoneyNumber(new Prisma.Decimal('45000.50'))).toBe(45000.5);
    expect(toMoneyNumber('15000')).toBe(15000);
    expect(toMoneyNumber('bad')).toBe(0);
    expect(toMoneyNumber(undefined)).toBe(0);
    expect(formatMoneyForAudit(125000)).toBe('125.000đ');
    expect(formatTableStatusVi(null)).toBe('Không rõ');
    expect(formatTableStatusVi('CUSTOM')).toBe('CUSTOM');
    expect(formatOrderItemsForAudit([])).toBe('Không có món');
  });

  it('builds structured v2 changes and context entries without duplicating identical fields', () => {
    const changes: NonNullable<ReturnType<typeof buildAuditMetadata>['changes']> = [];
    const context: NonNullable<ReturnType<typeof buildAuditMetadata>['context']> = [];

    addChange(changes as never, 'Trạng thái', 'Đang phục vụ', 'Đã huỷ', {
      group: 'Trạng thái',
      kind: 'status',
      collapsible: true,
    });
    diffField(changes as never, 'Không đổi', 'Giống nhau', 'Giống nhau');
    diffField(changes as never, 'Giá bán', '45.000đ', '50.000đ', { kind: 'money' });
    addCreateField(changes as never, 'Tên món', 'Mì Cay Cấp 1', { group: 'Cơ bản' });
    addDeleteField(changes as never, 'Mã bàn', 'Bàn 05', { group: 'Vị trí' });
    addContext(context as never, 'Số lượng in', '3 phiếu', { group: 'Thao tác', kind: 'text' });

    const meta = buildAuditMetadata({
      operationType: 'UPDATE',
      subject: '  Đơn HD-001  ',
      reason: '  Khách đổi món  ',
      changes: changes as never,
      context: context as never,
      extra: { orderId: 10 },
    });

    expect(meta).toEqual({
      schemaVersion: 2,
      operationType: 'UPDATE',
      subject: 'Đơn HD-001',
      reason: 'Khách đổi món',
      orderId: 10,
      changes: [
        { field: 'Trạng thái', from: 'Đang phục vụ', to: 'Đã huỷ', group: 'Trạng thái', kind: 'status', collapsible: true },
        { field: 'Giá bán', from: '45.000đ', to: '50.000đ', kind: 'money' },
        { field: 'Tên món', from: 'Chưa có', to: 'Mì Cay Cấp 1', group: 'Cơ bản' },
        { field: 'Mã bàn', from: 'Bàn 05', to: 'Đã xoá', group: 'Vị trí' },
      ],
      context: [{ label: 'Số lượng in', value: '3 phiếu', group: 'Thao tác', kind: 'text' }],
    });
  });

  it('formats order items with modifiers, unitPrice, notes, and kitchen status', () => {
    const formatted = formatOrderItemsForAudit(
      [
        {
          name: 'Mì Bò Mỹ',
          quantity: 2,
          unitPrice: new Prisma.Decimal('69000'),
          modifiersSnapshot: [{ name: 'Cấp 3' }, { name: 'Xúc xích', quantity: 2 }],
          itemNote: 'Ít hành',
          kitchenStatus: 'PRINTED',
        },
      ],
      { includeStatus: true },
    );

    expect(formatted).toBe(
      '2× Mì Bò Mỹ (Cấp 3, Xúc xích x2) [Ghi chú: Ít hành] [Đã báo bếp] — 138.000đ',
    );
  });
});
