import { DEFAULT_STORE_SETTINGS, type AuditLogItem } from '@fnb/shared';
import { describe, expect, it } from 'vitest';
import { parseAuditDetail } from '../audit-history-parser';

function makeLog(overrides: Partial<AuditLogItem> = {}): AuditLogItem {
  return {
    id: 100,
    module: 'POS',
    action: 'Huỷ đơn',
    actorId: 1,
    actorFullName: 'Thân Thị Loan',
    actorUsername: 'admin',
    summary: 'Nhân viên Thân Thị Loan đã huỷ đơn',
    ipAddress: null,
    deviceLabel: null,
    metadata: {},
    createdAt: '2026-12-06T02:14:19.000Z',
    ...overrides,
  };
}

describe('parseAuditDetail', () => {
  it('parses schemaVersion 2 Before/After grouped changes, subject, and reason accurately', () => {
    const parsed = parseAuditDetail(
      makeLog({
        module: 'POS',
        action: 'Huỷ đơn',
        metadata: {
          schemaVersion: 2,
          operationType: 'STATE_CHANGE',
          subject: 'HD-20261205-0008 · Bàn 07',
          reason: 'Khách đổi ý không dùng nữa',
          changes: [
            { field: 'Trạng thái đơn', from: 'Đang phục vụ', to: 'Đã huỷ', group: 'Trạng thái', kind: 'status' },
            {
              field: 'Danh sách món (2 dòng)',
              from: '1× Mì Kim Chi Bò Mỹ\n2× Trà Đào',
              to: 'Đã huỷ toàn bộ',
              group: 'Danh sách món',
              kind: 'list',
              collapsible: true,
            },
          ],
        },
      }),
    );

    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.operationType).toBe('STATE_CHANGE');
    expect(parsed.operationLabel).toBe('Chuyển trạng thái');
    expect(parsed.subject).toBe('HD-20261205-0008 · Bàn 07');
    expect(parsed.reason).toBe('Khách đổi ý không dùng nữa');
    expect(parsed.hasChanges).toBe(true);
    expect(parsed.isLegacyPartial).toBe(false);
    expect(parsed.privacyRestricted).toBe(false);
    expect(parsed.groupedChanges).toEqual([
      {
        group: 'Trạng thái',
        entries: [{ field: 'Trạng thái đơn', from: 'Đang phục vụ', to: 'Đã huỷ', group: 'Trạng thái', kind: 'status' }],
      },
      {
        group: 'Danh sách món',
        entries: [
          {
            field: 'Danh sách món (2 dòng)',
            from: '1× Mì Kim Chi Bò Mỹ\n2× Trà Đào',
            to: 'Đã huỷ toàn bộ',
            group: 'Danh sách món',
            kind: 'list',
            collapsible: true,
          },
        ],
      },
    ]);
  });

  it('diffs legacy SETTINGS before/after JSON snapshots and legacy image asset uploads', () => {
    const legacySettings = parseAuditDetail(
      makeLog({
        module: 'SETTINGS',
        action: 'Cập nhật cấu hình',
        metadata: {
          before: { ...DEFAULT_STORE_SETTINGS, storeName: 'Mì Cay Cũ', brandColor: '#111111' },
          after: { ...DEFAULT_STORE_SETTINGS, storeName: 'Mì Cay Seoul CN1', brandColor: '#F97316' },
        },
      }),
    );

    expect(legacySettings.schemaVersion).toBe(1);
    expect(legacySettings.hasChanges).toBe(true);
    expect(legacySettings.isLegacyPartial).toBe(false);
    expect(legacySettings.subject).toBe('Mì Cay Seoul CN1');
    expect(legacySettings.groupedChanges.flatMap((g) => g.entries)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'Tên cửa hàng', from: 'Mì Cay Cũ', to: 'Mì Cay Seoul CN1' }),
        expect.objectContaining({ field: 'Màu thương hiệu', from: '#111111', to: '#F97316' }),
      ]),
    );

    const legacyAssetDelete = parseAuditDetail(
      makeLog({
        module: 'SETTINGS',
        action: 'Xoá ảnh cửa hàng',
        metadata: { kind: 'LOGO' },
      }),
    );
    expect(legacyAssetDelete.hasChanges).toBe(true);
    expect(legacyAssetDelete.groupedChanges[0]?.entries[0]).toMatchObject({
      field: 'Logo chính',
      to: 'Đã xoá (dùng mặc định)',
    });
  });

  it('extracts legacy POS/CASHFLOW context rows and flags missing Before/After snapshot via isLegacyPartial', () => {
    const legacyVoid = parseAuditDetail(
      makeLog({
        module: 'POS',
        action: 'Huỷ đơn',
        metadata: {
          orderCode: 'HD-20261205-0008',
          tableLabel: 'Bàn 07',
          voidReason: 'Khách đổi ý không dùng nữa',
        },
      }),
    );

    expect(legacyVoid.operationType).toBe('DELETE');
    expect(legacyVoid.subject).toBe('HD-20261205-0008 · Bàn 07');
    expect(legacyVoid.reason).toBe('Khách đổi ý không dùng nữa');
    expect(legacyVoid.hasContext).toBe(true);
    expect(legacyVoid.isLegacyPartial).toBe(true);

    const v2Event = parseAuditDetail(
      makeLog({
        module: 'INVOICES',
        action: 'In lại hoá đơn',
        metadata: {
          schemaVersion: 2,
          operationType: 'EVENT',
          subject: 'HD-970 · Bàn 03',
          context: [
            { label: 'Mã hoá đơn', value: 'HD-970', group: 'Thông tin hoá đơn' },
            { label: 'Tổng thanh toán', value: '100.000đ', group: 'Thông tin hoá đơn', kind: 'money' },
          ],
        },
      }),
    );
    expect(v2Event.operationType).toBe('EVENT');
    expect(v2Event.isLegacyPartial).toBe(false);
    expect(v2Event.contextGroups[0]?.entries).toHaveLength(2);
  });

  it('flags privacyRestricted when EMPLOYEES metadata was redacted for unauthorized viewer', () => {
    const restricted = parseAuditDetail(
      makeLog({
        module: 'EMPLOYEES',
        action: 'Cập nhật hồ sơ',
        metadata: {},
      }),
      { canViewEmployeeDetail: false },
    );

    expect(restricted.privacyRestricted).toBe(true);
    expect(restricted.isLegacyPartial).toBe(false);
    expect(restricted.hasChanges).toBe(false);
  });

  it('infers operation types, normalizes mixed raw metadata, resolves subjects, and formats all legacy scalar types', () => {
    expect(parseAuditDetail(makeLog({ action: 'Tạo đơn mới', metadata: {} })).operationType).toBe('CREATE');
    expect(parseAuditDetail(makeLog({ action: 'Thanh toán đơn', metadata: {} })).operationType).toBe('STATE_CHANGE');
    expect(parseAuditDetail(makeLog({ action: 'In lại phiếu bếp', metadata: {} })).operationType).toBe('EVENT');
    expect(parseAuditDetail(makeLog({ action: 'Cập nhật giá', metadata: null as unknown as Record<string, unknown> })).operationType).toBe('UPDATE');

    const normalized = parseAuditDetail(
      makeLog({
        module: 'POS',
        action: 'Chốt ca',
        metadata: {
          schemaVersion: 2,
          operationType: 'CREATE',
          changes: [
            null,
            { field: '   ', from: 'a', to: 'b' },
            { field: 'Số tiền', from: 1000, to: 2500, kind: 'money' },
            { field: 'Kích hoạt', from: false, to: true, group: 'Cơ bản', kind: 'invalid' },
            { field: 'Ghi chú rỗng', from: undefined, to: null, group: 'Cơ bản' },
          ],
          context: [
            null,
            { label: ' ', value: 'x' },
            { label: 'Tổng cộng', value: 50000, kind: 'money', group: 'Tổng kết' },
            { label: 'Hợp lệ', value: true, kind: 'invalid', group: 'Tổng kết' },
          ],
        },
      }),
    );
    expect(normalized.groupedChanges).toHaveLength(2);
    expect(normalized.groupedChanges[0]?.group).toBe('Chi tiết thay đổi');
    expect(normalized.groupedChanges[0]?.entries[0]).toMatchObject({ field: 'Số tiền', from: '1000', to: '2500', kind: 'money' });
    expect(normalized.contextGroups[0]?.entries).toHaveLength(2);

    // Subject fallbacks
    expect(parseAuditDetail(makeLog({ metadata: { orderCode: 'HD-1' } })).subject).toBe('HD-1');
    expect(parseAuditDetail(makeLog({ metadata: { productName: 'Mì Kim Chi' } })).subject).toBe('Mì Kim Chi');
    expect(parseAuditDetail(makeLog({ metadata: { code: 'KM10', name: 'Giảm 10%' } })).subject).toBe('KM10 · Giảm 10%');
    expect(parseAuditDetail(makeLog({ metadata: { code: 'KM20' } })).subject).toBe('KM20');
    expect(parseAuditDetail(makeLog({ metadata: { settlementDate: '2026-12-06' } })).subject).toBe('Kết ca 2026-12-06');
    expect(parseAuditDetail(makeLog({ metadata: { weekStartDate: '2026-12-07' } })).subject).toBe('Tuần 2026-12-07');
    expect(
      parseAuditDetail(makeLog({ module: 'SETTINGS', metadata: { after: { storeName: 'Mì Cay Q1' } } })).subject,
    ).toBe('Mì Cay Q1');
    expect(parseAuditDetail(makeLog({ metadata: {} })).subject).toBeNull();

    // Legacy asset upload with & without byteSize + legacy payment method + scalar keys + arrays
    const legacyUpload = parseAuditDetail(
      makeLog({
        module: 'SETTINGS',
        action: 'Tải lên logo',
        metadata: { kind: 'QR_LOGO', mime: 'image/png', byteSize: 4096 },
      }),
    );
    expect(legacyUpload.groupedChanges[0]?.entries[0]).toMatchObject({
      field: 'Logo thẻ QR',
      to: 'image/png · 4 KB',
    });

    const legacyUploadNoSize = parseAuditDetail(
      makeLog({
        module: 'SETTINGS',
        action: 'Tải lên icon',
        metadata: { kind: 'CUSTOM_ICON', mime: 'image/webp' },
      }),
    );
    expect(legacyUploadNoSize.groupedChanges[0]?.entries[0]).toMatchObject({
      field: 'CUSTOM_ICON',
      to: 'image/webp',
    });

    const legacyPttt = parseAuditDetail(
      makeLog({
        module: 'INVOICES',
        action: 'Đổi phương thức thanh toán',
        metadata: { fromPaymentMethodLabel: 'Tiền mặt', toPaymentMethodLabel: 'Chuyển khoản QR', note: 'Khách quét QR' },
      }),
    );
    expect(legacyPttt.reason).toBe('Khách quét QR');
    expect(legacyPttt.groupedChanges[0]?.entries[0]).toMatchObject({
      field: 'Phương thức thanh toán',
      from: 'Tiền mặt',
      to: 'Chuyển khoản QR',
    });

    const legacyScalars = parseAuditDetail(
      makeLog({
        module: 'POS',
        action: 'Chốt ca',
        metadata: {
          takeawayNumber: 12,
          previousPaymentMethod: 'CASH',
          requestedPaymentMethod: 'UNKNOWN_PTTT',
          totalAmount: '125000',
          actualCountedCash: 100000,
          openingBudget: Number.NaN,
          shiftType: 'CA_TOI',
          kind: 'FAVICON',
          byteSize: 2048,
          createdCount: 5,
          savedCells: 14,
          previousStatus: 'SERVING',
          loginFactor: 'RECOVERY_CODE',
          unavailableToppings: ['Bò Mỹ', 'Xúc xích'],
          changedMessageKeys: ['pos.welcome', 'qr.note'],
        },
      }),
    );
    const allCtx = legacyScalars.contextGroups.flatMap((g) => g.entries);
    expect(allCtx).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Số Mang về', value: 'Mang về #12' }),
        expect.objectContaining({ label: 'PTTT trước đó', value: 'Tiền mặt' }),
        expect.objectContaining({ label: 'PTTT yêu cầu đổi', value: 'UNKNOWN_PTTT' }),
        expect.objectContaining({ label: 'Tổng tiền thanh toán', value: '125.000đ' }),
        expect.objectContaining({ label: 'Hình thức ca', value: 'Ca tối' }),
        expect.objectContaining({ label: 'Loại tài nguyên', value: 'Favicon trình duyệt' }),
        expect.objectContaining({ label: 'Kích thước tệp', value: '2 KB' }),
        expect.objectContaining({ label: 'Món thêm mới', value: '5 món' }),
        expect.objectContaining({ label: 'Số ô ca đã lưu', value: '14 ô ca' }),
        expect.objectContaining({ label: 'Trạng thái trước', value: 'Đang phục vụ' }),
        expect.objectContaining({ label: 'Phương thức xác thực', value: 'Mã khôi phục 2FA' }),
        expect.objectContaining({ label: 'Topping tạm hết', value: 'Bò Mỹ, Xúc xích' }),
        expect.objectContaining({ label: 'Thông báo tuỳ chỉnh đã đổi', value: '2 khoá nội dung' }),
      ]),
    );

    // Invalid & unknown scalar fallback values
    const invalidScalars = parseAuditDetail(
      makeLog({
        metadata: {
          takeawayNumber: {},
          paymentMethod: 99,
          totalAmount: 'not-a-number',
          shiftType: 12,
          kind: 42,
          byteSize: 'big',
          createdCount: 'many',
          previousStatus: 7,
          loginFactor: 'UNKNOWN',
        },
      }),
    );
    expect(invalidScalars.hasContext).toBe(false);

    const unknownFallbackScalars = parseAuditDetail(
      makeLog({
        metadata: {
          takeawayNumber: '15',
          shiftType: 'CUSTOM_SHIFT',
          previousStatus: 'CUSTOM_STATUS',
          kind: 'CUSTOM_ASSET',
        },
      }),
    );
    expect(unknownFallbackScalars.contextGroups.flatMap((g) => g.entries)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Số Mang về', value: 'Mang về #15' }),
        expect.objectContaining({ label: 'Hình thức ca', value: 'CUSTOM_SHIFT' }),
        expect.objectContaining({ label: 'Trạng thái trước', value: 'CUSTOM_STATUS' }),
        expect.objectContaining({ label: 'Loại tài nguyên', value: 'CUSTOM_ASSET' }),
      ]),
    );

    const sessionEventWithCode = parseAuditDetail(
      makeLog({
        module: 'RBAC',
        action: 'Làm mới phiên',
        metadata: {
          schemaVersion: 2,
          operationType: 'EVENT',
          reason: 'SESSION_RENEWED',
          context: [
            { label: 'Kết quả', value: 'Thành công', group: 'Sự kiện bảo mật', kind: 'status' },
            { label: 'Lý do / Chi tiết', value: 'Làm mới phiên thành công', group: 'Sự kiện bảo mật' },
          ],
        },
      }),
    );
    expect(sessionEventWithCode.reason).toBeNull();
  });
});
