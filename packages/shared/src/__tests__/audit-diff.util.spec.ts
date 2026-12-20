import { describe, expect, it } from 'vitest';
import {
  AUDIT_MODULE_CONFIG,
  AuditChangeEntrySchema,
  AuditContextEntrySchema,
  AuditOperationTypeSchema,
  DEFAULT_STORE_SETTINGS,
  cloneDefaultPrintTemplates,
  diffStoreSettings,
  formatAuditBool,
  formatAuditMoney,
  formatAuditOrderLine,
  type StoreSettings,
} from '../index';

function cloneSettings(): StoreSettings {
  return structuredClone(DEFAULT_STORE_SETTINGS);
}

describe('audit-log schema extensions & action config', () => {
  it('validates AuditOperationType, AuditChangeEntry, and AuditContextEntry schemas', () => {
    expect(AuditOperationTypeSchema.safeParse('STATE_CHANGE').success).toBe(true);
    expect(AuditOperationTypeSchema.safeParse('UNKNOWN').success).toBe(false);

    expect(
      AuditChangeEntrySchema.safeParse({
        field: 'Trạng thái đơn',
        from: 'Đang phục vụ',
        to: 'Đã huỷ',
        group: 'Trạng thái',
        kind: 'status',
        collapsible: false,
      }).success,
    ).toBe(true);

    expect(
      AuditContextEntrySchema.safeParse({
        label: 'Mã hoá đơn',
        value: 'HD-20261206-0001',
        group: 'Ngữ cảnh',
        kind: 'text',
      }).success,
    ).toBe(true);
  });

  it('keeps every module action filter non-empty and within 32 chars per comma-separated token', () => {
    for (const cfg of Object.values(AUDIT_MODULE_CONFIG)) {
      expect(cfg.actions.length).toBeGreaterThan(0);
      for (const opt of cfg.actions) {
        expect(opt.label.trim().length).toBeGreaterThan(0);
        for (const token of opt.value.split(',')) {
          expect(token.trim().length).toBeGreaterThan(0);
          expect(token.trim().length).toBeLessThanOrEqual(32);
        }
      }
    }
    expect(AUDIT_MODULE_CONFIG.SETTINGS.actions.map((a) => a.value)).toEqual([
      'Cập nhật cấu hình,Cập nhật cài đặt',
      'Cập nhật ảnh cửa hàng,Tải lên tài nguyên ảnh',
      'Xoá ảnh cửa hàng,Xoá tài nguyên ảnh',
    ]);
  });
});

describe('audit-diff.util formatters', () => {
  it('formats money, booleans, and order lines consistently', () => {
    expect(formatAuditMoney(null)).toBe('0đ');
    expect(formatAuditMoney('')).toBe('0đ');
    expect(formatAuditMoney('not-a-number')).toBe('not-a-number');
    expect(formatAuditMoney(145000)).toBe(`${(145000).toLocaleString('vi-VN')}đ`);
    expect(formatAuditMoney('50000')).toBe(`${(50000).toLocaleString('vi-VN')}đ`);

    expect(formatAuditBool(true)).toBe('Bật');
    expect(formatAuditBool(false)).toBe('Tắt');
    expect(formatAuditBool(true, 'Có', 'Không')).toBe('Có');

    expect(formatAuditOrderLine({ name: 'Mì Cay Bò', quantity: 2 })).toBe('2× Mì Cay Bò');
    expect(
      formatAuditOrderLine({
        name: 'Mì Cay Hải Sản',
        quantity: 1,
        unitPrice: 69000,
        modifiers: ['Cấp 2', '+Trứng'],
        isTakeaway: true,
        note: 'Không hành',
        kitchenStatus: 'PRINTED',
      }),
    ).toBe(
      `1× Mì Cay Hải Sản (Cấp 2, +Trứng) [Mang về] [Ghi chú: Không hành] [Đã báo bếp] — ${(69000).toLocaleString('vi-VN')}đ`,
    );
    expect(
      formatAuditOrderLine({
        name: 'Khoai tây chiên',
        quantity: 1,
        kitchenStatus: 'CUSTOM_STATUS',
      }),
    ).toBe('1× Khoai tây chiên [CUSTOM_STATUS]');
  });
});

describe('diffStoreSettings', () => {
  it('returns empty array when inputs are missing or identical', () => {
    expect(diffStoreSettings(null, {})).toEqual([]);
    expect(diffStoreSettings([], {})).toEqual([]);
    expect(diffStoreSettings({}, null)).toEqual([]);
    expect(diffStoreSettings(DEFAULT_STORE_SETTINGS, DEFAULT_STORE_SETTINGS)).toEqual([]);
  });

  it('diffs all 10 StoreSettings groups with Vietnamese labels and skips unchanged defaulted branches', () => {
    const before = cloneSettings();
    const after = cloneSettings();

    after.storeName = 'Mì Cay Lona';
    after.subtitle = 'Chi nhánh 2';
    after.description = 'Mô tả mới';
    after.takeawayLabelFormat = 'LETTER';
    after.brandColor = '#112233';
    after.defaultTheme = 'dark';
    after.primaryTextColor = { light: '#111111', dark: '#EEEEEE' };
    after.accentTextColor = { light: '#222222', dark: null };
    after.priceColor = { light: null, dark: '#FF9900' };

    after.displayScale = {
      globalPercent: 115,
      qrOrderPercent: 120,
      perPath: { '/pos': 110, '/custom-path': 105 },
    };

    after.navLabels = { '/pos': 'Quầy POS', '/unknown': 'Khác' };
    after.navGroupLabels = { sales: 'Quầy bán', customGroup: 'Nhóm mới' };
    after.navGroupOrder = ['finance', 'sales'];
    after.navOrder = ['/pos', '/menu'];
    after.touchBottomNav = {
      extraPaths: ['/pos/touch/stock-status', '/pos/touch/hub'],
      labels: { '/pos/touch/stock-status': 'Hết món' },
    };
    after.pageHeaders = {
      '/pos': { title: 'Tiêu đề POS', subtitle: 'Phụ đề POS' },
      '/menu': { title: '', subtitle: '' },
    };
    before.pageHeaders = {
      '/menu': { title: 'Chỉ tiêu đề', subtitle: '' },
      '/invoices': { title: '', subtitle: 'Chỉ phụ đề' },
    };

    after.qr.storeName = 'QR Quán Mới';
    after.qr.subtitle = 'Phụ đề QR';
    after.qr.welcomeMessage = 'Xin chào quý khách';
    after.qr.theme = 'light';
    after.qr.backgroundPatternEnabled = false;
    after.qr.menuLayout = 'sidebar';
    after.qr.noteGuard.enabled = false;
    after.qr.noteGuard.quickNoteChips = ['Ít cay', 'Không hành'];
    after.qr.noteGuard.quickNoteChipsByStation = {
      ...before.qr.noteGuard.quickNoteChipsByStation,
      BEP_NAU: ['1', '2', '3', '4', '5'],
      BEP_NUONG: ['Không cháy'],
    };
    after.qr.noteGuard.customSynonyms = [
      { canonical: 'Trứng', aliases: ['trung', 'op la'] },
      { canonical: 'Kim chi', aliases: ['kc'] },
      { canonical: 'Bò', aliases: ['bo'] },
      { canonical: 'Mực', aliases: ['muc'] },
    ];
    before.qr.noteGuard.customSynonyms = [
      { canonical: '', aliases: ['ignored'] } as never,
    ];

    after.qrCard = {
      tableHeadline: 'QUÉT QR BÀN',
      tableSubtitle: 'Gọi món nhanh',
      takeawayTitle: 'Mang đi',
      takeawayHeadline: 'QUÉT MANG VỀ',
      takeawaySubtitle: 'Đặt mang về nhanh',
      footerText: 'Cảm ơn',
      accentColor: '#ABCDEF',
      showLogo: true,
      showLinkText: false,
    };

    after.receipt = {
      printName: 'MÌ CAY LONA',
      address: '123 Lê Lợi',
      phone: '0900000000',
      footerNote: 'Hẹn gặp lại',
      showLogo: true,
    };

    after.printTemplates = cloneDefaultPrintTemplates();
    after.printTemplates.provisional.title = 'TẠM TÍNH MỚI';
    after.printTemplates.provisional.footerNote = 'Kiểm tra kỹ';
    after.printTemplates.provisional.fontSizePt = 10;
    after.printTemplates.provisional.fontFamily = 'monospace';
    after.printTemplates.provisional.blocks.logo = false;
    after.printTemplates.kitchen.priceCategoryIds = [1, 2];

    after.aiAssistant = {
      enabled: false,
      localEnabled: false,
      geminiEnabled: false,
      syncToTelegramBot: true,
      petEnabled: false,
    };

    const changes = diffStoreSettings(
      before,
      after,
      { 'error.QR_WIFI_REQUIRED': { title: 'Cần Wi-Fi' } },
      {
        'error.QR_WIFI_REQUIRED': { title: 'Kết nối Wi-Fi quán', description: 'Mô tả mới' },
        custom_unknown_msg: { title: 'Thông báo mới' },
      },
    );

    const groups = new Set(changes.map((c) => c.group));
    expect(groups).toEqual(
      new Set([
        'Thương hiệu & Thông tin chung',
        'Giao diện & Màu sắc',
        'Tỉ lệ hiển thị',
        'Điều hướng & Tiêu đề trang',
        'Đặt món QR',
        'Thẻ QR in sẵn',
        'Thông tin hoá đơn',
        'Mẫu phiếu in 80mm',
        'Trợ lý AI Lona',
        'Danh mục thông báo',
      ]),
    );

    expect(changes.find((c) => c.field === 'Tên cửa hàng')).toMatchObject({
      from: 'Ăn Vặt Tran',
      to: 'Mì Cay Lona',
    });
    expect(changes.find((c) => c.field === 'Định dạng nhãn Mang về')).toMatchObject({
      from: 'Số (#01)',
      to: 'Chữ cái (A, B...)',
    });
    expect(changes.find((c) => c.field === 'Tỉ lệ màn hình (Bán hàng POS)')).toMatchObject({
      from: 'Theo tỉ lệ chung',
      to: '110%',
    });
    expect(changes.find((c) => c.field === 'Từ đồng nghĩa kiểm soát ghi chú')).toMatchObject({
      from: 'Không có',
      collapsible: true,
      kind: 'list',
    });
    expect(changes.find((c) => c.field === 'Gợi ý ghi chú (Bếp Nấu)')).toMatchObject({
      collapsible: true,
    });
    expect(changes.find((c) => c.field === 'Phiếu tách bếp · Danh mục hiện giá')).toMatchObject({
      from: 'Không hiển thị giá',
      to: '#1, #2',
    });
    expect(changes.find((c) => c.field === 'custom_unknown_msg')).toMatchObject({
      from: 'Mặc định hệ thống',
      to: 'Tiêu đề: Thông báo mới',
    });
  });

  it('handles sparse/legacy settings payloads without false diffs', () => {
    const legacyBefore = { storeName: 'Quán cũ', qr: 'invalid-non-object' };
    const legacyAfter = { storeName: 'Quán mới', defaultTheme: 'unknown-theme', qr: { menuLayout: 'unknown-layout' } };
    const changes = diffStoreSettings(legacyBefore, legacyAfter);
    expect(changes.some((c) => c.field === 'Tên cửa hàng' && c.from === 'Quán cũ' && c.to === 'Quán mới')).toBe(true);
    expect(changes.some((c) => c.field === 'Bật Trợ lý AI Lona')).toBe(false);
    expect(changes.some((c) => c.field === 'Kiểu hiển thị thực đơn QR' && c.to === 'unknown-layout')).toBe(true);

    const windowChanges = diffStoreSettings(
      { ...DEFAULT_STORE_SETTINGS, qr: { ...DEFAULT_STORE_SETTINGS.qr, groupJoinWindowMinutes: 15 } },
      { ...DEFAULT_STORE_SETTINGS, qr: { ...DEFAULT_STORE_SETTINGS.qr, groupJoinWindowMinutes: 0 } },
    );
    expect(windowChanges).toContainEqual(
      expect.objectContaining({
        group: 'Đặt món QR',
        field: 'Khung thời gian tự gộp nhóm QR (phút)',
        from: '15 phút',
        to: 'Tắt (0 phút)',
      }),
    );

    const legacyWindowChanges = diffStoreSettings(
      { ...DEFAULT_STORE_SETTINGS, qr: { ...DEFAULT_STORE_SETTINGS.qr, groupJoinWindowMinutes: undefined } },
      { ...DEFAULT_STORE_SETTINGS, qr: { ...DEFAULT_STORE_SETTINGS.qr, groupJoinWindowMinutes: 20 } },
    );
    expect(legacyWindowChanges).toContainEqual(
      expect.objectContaining({
        from: '15 phút',
        to: '20 phút',
      }),
    );

    const pmChanges = diffStoreSettings(
      DEFAULT_STORE_SETTINGS,
      {
        ...DEFAULT_STORE_SETTINGS,
        printTemplates: {
          ...DEFAULT_STORE_SETTINGS.printTemplates,
          official: {
            ...DEFAULT_STORE_SETTINGS.printTemplates.official,
            blocks: {
              ...DEFAULT_STORE_SETTINGS.printTemplates.official.blocks,
              paymentMethod: false,
            },
          },
        },
      },
    );
    expect(pmChanges).toContainEqual(
      expect.objectContaining({
        group: 'Mẫu phiếu in 80mm',
        field: 'Hoá đơn thanh toán · Hiện phương thức thanh toán',
        from: 'Bật',
        to: 'Tắt',
      }),
    );
  });
});
