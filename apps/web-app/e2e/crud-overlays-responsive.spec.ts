import { expect, test, type Page, type TestInfo } from '@playwright/test';

import { MOCK_QR_TOKEN, MOCK_SUPER_ADMIN, setupMockApi, type MockApiOptions } from './fixtures/api-mock';
import {
  auditPageLayout,
  DISPLAY_SCALE_LEVELS,
  RESPONSIVE_VIEWPORTS,
} from './utils/layout-assertions';
import { setUiTheme } from './utils/real-stack-helpers';

const BLOCKING_RULES = new Set([
  'HORIZONTAL_OVERFLOW',
  'ELEMENT_OUT_OF_BOUNDS',
  'TEXT_CLIPPED',
  'UNREADABLE_MOBILE_TRUNCATION',
  'DIALOG_OUT_OF_VIEWPORT',
  'INTERACTIVE_OCCLUDED',
  'SCROLL_CONTAINER_TRAPPED',
  'BROKEN_IMAGE_OR_SVG',
  'CONTRAST_OR_INVISIBLE_TEXT',
  'TOUCH_TARGET_TOO_SMALL',
]);

async function setupCrudMockOverrides(
  page: Page,
  options: MockApiOptions = {},
): Promise<void> {
  await setupMockApi(page, options);

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const method = route.request().method();

    const json = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': route.request().headers().origin ?? '*',
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'access-control-allow-headers':
            route.request().headers()['access-control-request-headers'] ??
            'content-type, authorization',
        },
        body: JSON.stringify(data),
      });

    if (method === 'GET' && pathname.endsWith('/mdm/lookup')) {
      const cat = url.searchParams.get('category') ?? 'MENU_CATEGORY';
      if (cat === 'KITCHEN_STATION') {
        return json([
          {
            id: 101,
            category: 'KITCHEN_STATION',
            name: 'Bếp nấu',
            normalizedName: 'bep nau',
            metadata: { code: 'BEP_NAU', desc: 'Mì cay, Bánh mì chảo, Lẩu...', sortOrder: 1, isSystem: true },
            isActive: true,
            createdAt: '2026-11-23T06:00:00.000Z',
          },
          {
            id: 102,
            category: 'KITCHEN_STATION',
            name: 'Bếp chiên',
            normalizedName: 'bep chien',
            metadata: { code: 'BEP_CHIEN', desc: 'Gà rán, Đồ ăn vặt, Pizza...', sortOrder: 2, isSystem: true },
            isActive: true,
            createdAt: '2026-11-23T06:00:00.000Z',
          },
          {
            id: 103,
            category: 'KITCHEN_STATION',
            name: 'Pha chế',
            normalizedName: 'pha che',
            metadata: { code: 'PHA_CHE', desc: 'Trà trái cây, Trà sữa...', sortOrder: 3, isSystem: true },
            isActive: true,
            createdAt: '2026-11-23T06:00:00.000Z',
          },
        ]);
      }
      if (cat === 'POSITION') {
        return json([
          { id: 201, category: 'POSITION', name: 'Thu ngân', normalizedName: 'thu ngan', metadata: {}, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
          { id: 202, category: 'POSITION', name: 'Đứng bếp', normalizedName: 'dung bep', metadata: {}, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
        ]);
      }
      if (cat === 'SPECIALTY') {
        return json([
          { id: 301, category: 'SPECIALTY', name: 'Bếp nấu mì cay', normalizedName: 'bep nau mi cay', metadata: {}, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
          { id: 302, category: 'SPECIALTY', name: 'Pha chế trà sữa', normalizedName: 'pha che tra sua', metadata: {}, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
        ]);
      }
      if (cat === 'INGREDIENT') {
        return json([
          { id: 401, category: 'INGREDIENT', name: 'Thịt bò Mỹ lát mỏng', normalizedName: 'thit bo my lat mong', metadata: { defaultUnit: 'Kg', lastUnitPrice: 245000 }, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
        ]);
      }
      if (cat === 'SUPPLIER') {
        return json([
          { id: 501, category: 'SUPPLIER', name: 'Công ty Thực phẩm Sạch Miền Nam', normalizedName: 'cong ty thuc pham sach mien nam', metadata: {}, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
        ]);
      }
      if (cat === 'UNIT') {
        return json([
          { id: 601, category: 'UNIT', name: 'Kg', normalizedName: 'kg', metadata: {}, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
        ]);
      }
      return json([
        { id: 1, category: 'MENU_CATEGORY', name: 'Mì Cay Kim Chi Hàn Quốc', normalizedName: 'mi cay kim chi han quoc', metadata: { defaultStation: 'BEP_NAU' }, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
        { id: 2, category: 'MENU_CATEGORY', name: 'Lẩu Hàn Quốc', normalizedName: 'lau han quoc', metadata: { defaultStation: 'BEP_NAU' }, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
        { id: 3, category: 'MENU_CATEGORY', name: 'Đồ Uống & Trà Trái Cây', normalizedName: 'do uong & tra trai cay', metadata: { defaultStation: 'PHA_CHE' }, isActive: true, createdAt: '2026-11-23T06:00:00.000Z' },
      ]);
    }

    if (method === 'GET' && pathname.endsWith('/mdm')) {
      const cat = url.searchParams.get('category') ?? 'POSITION';
      return json({
        page: 1,
        limit: 20,
        total: 1,
        items: [
          {
            id: 1,
            category: cat,
            name: 'Danh mục mẫu dài để kiểm tra tràn viền',
            normalizedName: 'danh muc mau dai de kiem tra tran vien',
            metadata: cat === 'MENU_CATEGORY' ? { defaultStation: 'BEP_NAU' } : {},
            isActive: true,
            createdAt: '2026-11-23T06:00:00.000Z',
          },
        ],
      });
    }

    if (method === 'GET' && pathname.endsWith('/discounts')) {
      return json({
        page: 1,
        limit: 20,
        total: 1,
        items: [
          {
            id: 1,
            code: 'MICAY20',
            name: 'Giảm 20% Khai Trương Toàn Quán',
            valueType: 'PERCENT',
            value: 20,
            maxDiscountAmount: 50000,
            scope: 'ORDER',
            targetCategoryIds: [],
            targetProductIds: [],
            targets: [],
            minOrderAmount: 100000,
            startsAt: null,
            endsAt: null,
            activeWeekdays: [1, 2, 3, 4, 5],
            timeWindowStart: '10:00',
            timeWindowEnd: '21:00',
            usageLimit: 100,
            usedCount: 5,
            remainingCount: 95,
            totalDiscountedAmount: 250000,
            isActive: true,
            isArchived: false,
            isLocked: false,
            createdBy: 1,
            createdAt: '2026-11-23T06:00:00.000Z',
            updatedAt: '2026-11-23T06:00:00.000Z',
          },
        ],
      });
    }

    if (method === 'GET' && pathname.endsWith('/employees')) {
      return json({
        page: 1,
        limit: 20,
        total: 2,
        items: [
          {
            id: 1,
            fullName: 'Nguyễn Văn An',
            shortName: 'N.V.An',
            birthYear: 1998,
            phone: '0901234567',
            note: 'Nhân viên ca sáng',
            isDeleted: false,
            deletedAt: null,
            createdAt: '2026-11-23T06:00:00.000Z',
            position: { id: 201, name: 'Thu ngân' },
            specialty: { id: 302, name: 'Pha chế trà sữa' },
            user: { username: 'thungan01', isSuperAdmin: false },
          },
          {
            id: 2,
            fullName: 'Trần Thị Bình',
            shortName: 'T.T.Bình',
            birthYear: 2000,
            phone: '0907654321',
            note: null,
            isDeleted: false,
            deletedAt: null,
            createdAt: '2026-11-23T06:00:00.000Z',
            position: { id: 202, name: 'Đứng bếp' },
            specialty: { id: 301, name: 'Bếp nấu mì cay' },
            user: null,
          },
        ],
      });
    }

    if (method === 'GET' && /\/employees\/\d+$/.test(pathname)) {
      return json({
        id: 1,
        fullName: 'Nguyễn Văn An',
        shortName: 'N.V.An',
        dob: '1998-05-12',
        phone: '0901234567',
        address: '123 Nguyễn Trãi, TP.HCM',
        citizenId: '079098001234',
        citizenIdIssuedPlace: 'Cục Cảnh sát QLHC',
        positionId: 201,
        specialtyId: 302,
        startDate: '2026-01-01',
        bankName: 'Vietcombank',
        bankAccountNo: '0123456789',
        bankAccountName: 'NGUYEN VAN AN',
        avatarUrl: null,
        attachmentUrls: [],
        note: 'Nhân viên ca sáng',
        isDeleted: false,
        deletedAt: null,
        createdAt: '2026-11-23T06:00:00.000Z',
        position: { id: 201, name: 'Thu ngân' },
        specialty: { id: 302, name: 'Pha chế trà sữa' },
        user: { id: 2, username: 'thungan01', isActive: true, isSuperAdmin: false, roleLabel: 'Thu ngân' },
      });
    }

    if (method === 'GET' && pathname.endsWith('/users')) {
      return json({
        page: 1,
        limit: 20,
        total: 2,
        items: [
          {
            ...MOCK_SUPER_ADMIN,
            isActive: true,
            roleLabel: 'Chủ quán',
            employee: {
              id: 1,
              fullName: 'Quản trị viên Hệ thống',
              shortName: 'Q.T.Viên',
              positionName: 'Chủ quán',
              specialtyName: 'Quản lý',
            },
          },
          {
            id: 2,
            employeeId: 1,
            username: 'thungan01',
            fullName: 'Nguyễn Văn An',
            avatarUrl: null,
            isSuperAdmin: false,
            isActive: true,
            roleLabel: 'Thu ngân',
            permissions: MOCK_SUPER_ADMIN.permissions,
            employee: {
              id: 1,
              fullName: 'Nguyễn Văn An',
              shortName: 'N.V.An',
              positionName: 'Thu ngân',
              specialtyName: 'Pha chế trà sữa',
            },
          },
        ],
      });
    }

    if (method === 'GET' && pathname.endsWith('/payment-qr')) {
      return json([
        {
          id: 1,
          label: 'TK Chính Quán Mì Cay',
          bankCode: 'VPB',
          bankName: 'VPBank',
          accountNo: '1234567890',
          accountName: 'NGUYEN VAN A',
          priority: 1,
          isActive: true,
          dailyLimit: 10000000,
          monthlyLimit: 100000000,
          yearlyLimit: 1000000000,
          usedDay: 1500000,
          usedMonth: 12000000,
          usedYear: 50000000,
          status: 'AVAILABLE',
          hasOrders: true,
          orderCount: 25,
          createdAt: '2026-11-23T06:00:00.000Z',
          updatedAt: '2026-11-23T06:00:00.000Z',
        },
      ]);
    }

    if (method === 'GET' && /\/payment-qr\/\d+\/orders$/.test(pathname)) {
      return json({
        page: 1,
        limit: 20,
        total: 25,
        totalTransferAmount: 3500000,
        items: [
          {
            orderId: 101,
            orderCode: 'HD-20261123-0001',
            orderType: 'DINE_IN',
            tableLabel: 'Bàn 01',
            paymentMethod: 'TRANSFER',
            totalAmount: 299000,
            transferAmount: 299000,
            paidAt: '2026-11-23T08:00:00.000Z',
            cashierName: 'Nguyễn Văn An',
          },
        ],
      });
    }

    if (method === 'GET' && pathname.endsWith('/inventory-imports')) {
      return json({
        page: 1,
        limit: 20,
        total: 1,
        items: [
          {
            id: 101,
            ingredientMdmId: 401,
            supplierMdmId: 501,
            supplierNameSnapshot: 'Công ty Thực phẩm Sạch Miền Nam',
            itemNameSnapshot: 'Thịt bò Mỹ lát mỏng',
            unitName: 'Kg',
            unitPrice: 245000,
            quantity: 5,
            totalCost: 1225000,
            paymentSource: 'CASH_DRAWER',
            importDate: '2026-11-23',
            note: 'Nhập hàng buổi sáng',
            createdBy: 1,
            isDeleted: false,
            createdAt: '2026-11-23T06:00:00.000Z',
          },
        ],
        summary: {
          totalImportCost: 1225000,
          totalCashDrawerCost: 1225000,
          totalExternalCost: 0,
        },
      });
    }

    if (method === 'GET' && pathname.endsWith('/payroll')) {
      return json({
        fromDate: '2026-11-01',
        toDate: '2026-11-30',
        config: {
          defaultBaseSalary: 6000000,
          defaultPartTimeHourlyRate: 25000,
          standardFullTimeDays: 26,
          standardHoursPerDay: 8,
        },
        items: [
          {
            employeeId: 1,
            fullName: 'Nguyễn Văn An',
            shortName: 'N.V.An',
            isDeleted: false,
            positionName: 'Thu ngân',
            specialtyName: 'Pha chế trà sữa',
            shiftType: 'FULL_TIME',
            scheduleFullShiftDays: 24,
            scheduleCustomHours: 4,
            fullShiftDays: 24,
            customHours: 4,
            hasManualOverride: false,
            useCustomRate: false,
            appliedBaseSalary: 6000000,
            appliedHourlyRate: 28846,
            bonusOrAdjustment: 0,
            note: 'Thưởng chuyên cần tháng 11',
            totalSalary: 5653846,
            totalAdvances: 500000,
            advanceCount: 1,
            netSalary: 5153846,
          },
        ],
        summary: {
          totalEmployees: 1,
          totalFullShiftDays: 24,
          totalCustomHours: 4,
          totalSalary: 5653846,
          totalAdvances: 500000,
          totalNetSalary: 5153846,
        },
      });
    }

    if (method === 'GET' && pathname.endsWith('/invoices')) {
      return json({
        page: 1,
        limit: 20,
        total: 1,
        summary: {
          totalPaidAmount: 299000,
          totalCashAmount: 299000,
          totalTransferAmount: 0,
          totalDiscountAmount: 0,
          paidCount: 1,
        },
        items: [
          {
            orderId: 101,
            orderCode: 'HD-20261123-0001',
            orderType: 'DINE_IN',
            tableId: 1,
            tableLabel: 'Bàn 01',
            takeawayNumber: null,
            status: 'PAID',
            paymentMethod: 'CASH',
            cashAmount: 299000,
            transferAmount: 0,
            subtotalAmount: 299000,
            discountAmount: 0,
            totalAmount: 299000,
            createdAt: '2026-11-23T06:30:00.000Z',
            paidAt: '2026-11-23T07:15:00.000Z',
            note: null,
            pendingPaymentEdit: null,
          },
        ],
      });
    }

    if (method === 'GET' && /\/invoices\/\d+$/.test(pathname)) {
      return json({
        orderId: 101,
        orderCode: 'HD-20261123-0001',
        orderType: 'DINE_IN',
        orderSource: 'POS_COUNTER',
        tableId: 1,
        tableLabel: 'Bàn 01',
        takeawayNumber: null,
        status: 'PAID',
        paymentMethod: 'CASH',
        cashAmount: 299000,
        transferAmount: 0,
        subtotalAmount: 299000,
        discountAmount: 0,
        totalAmount: 299000,
        note: null,
        createdAt: '2026-11-23T06:30:00.000Z',
        paidAt: '2026-11-23T07:15:00.000Z',
        pendingPaymentEdit: null,
        tableTransferLogs: [],
        items: [
          {
            id: 1001,
            productId: 1,
            categoryId: 1,
            name: 'Mì Cay Hải Sản Thập Cẩm',
            quantity: 2,
            unitPrice: 69000,
            lineTotal: 138000,
            modifiers: ['Cấp độ 2', 'Nấm kim châm (10k)'],
            pricedModifiers: ['Nấm kim châm (10k)'],
            itemNote: 'Ít cay',
            batchNo: 1,
            kitchenStatus: 'PRINTED',
          },
        ],
      });
    }

    if (method === 'GET' && pathname.endsWith('/pos/qr-security')) {
      return json({
        wifiProtectionEnabled: true,
        autoSyncPosIp: true,
        allowedWifiIps: ['192.168.1.1'],
        wifiSsid: 'MI_CAY_WIFI',
        wifiPassword: '',
        geoProtectionEnabled: false,
        shopLatitude: null,
        shopLongitude: null,
        geoRadiusMeters: 200,
        applySecurityToTakeaway: false,
        detectedClientIp: '192.168.1.50',
        syncedPosIp: '192.168.1.1',
        updatedAt: '2026-11-23T06:00:00.000Z',
      });
    }

    if (method === 'GET' && pathname.includes('/audit-logs/')) {
      const mod = pathname.split('/').at(-1) ?? 'MENU';
      return json({
        items: [
          {
            id: 1,
            module: mod,
            action: 'Cập nhật cấu hình',
            actorId: 1,
            actorFullName: 'Quản trị viên Hệ thống',
            actorUsername: 'admin',
            summary: 'Kiểm tra lịch sử thao tác và bố cục drawer flush',
            ipAddress: '10.0.0.5',
            deviceLabel: 'POS Quầy 1',
            createdAt: '2026-11-23T07:00:00.000Z',
            metadata: {},
          },
        ],
        total: 25,
        page: 1,
        limit: 20,
      });
    }

    return route.fallback();
  });
}

interface OverlayCheckConfig {
  testId: string;
  kind: 'drawer' | 'dialog' | 'bottom-sheet' | 'left-drawer';
  expectHeader?: boolean;
  expectFooter?: boolean;
  isTouch?: boolean;
}

async function assertFlushOverlayIntegrity(
  page: Page,
  config: OverlayCheckConfig,
): Promise<void> {
  const {
    testId,
    kind,
    expectHeader = true,
    expectFooter = false,
    isTouch = false,
  } = config;

  const dialog = page.getByTestId(testId);
  await expect(dialog).toBeVisible();
  if (kind === 'bottom-sheet') {
    await page.waitForTimeout(320);
  }

  const metrics = await page.evaluate(
    ({ tid, overlayKind, hasHeader, hasFooter }) => {
      const content = document.querySelector(`[data-testid="${tid}"]`) as HTMLElement | null;
      if (!content) return { error: `Missing [data-testid="${tid}"]` };

      const contentRect = content.getBoundingClientRect();
      const contentStyle = window.getComputedStyle(content);
      const compactScroll = content.dataset.compactOverlay === 'true' && contentStyle.overflowY === 'auto';
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const padTop = Number.parseFloat(contentStyle.paddingTop);
      const padRight = Number.parseFloat(contentStyle.paddingRight);
      const padBottom = Number.parseFloat(contentStyle.paddingBottom);
      const padLeft = Number.parseFloat(contentStyle.paddingLeft);

      const issues: string[] = [];
      if (padTop > 0.5 || padRight > 0.5 || padBottom > 0.5 || padLeft > 0.5) {
        issues.push(`Outer padding leaked: top=${padTop}, right=${padRight}, bottom=${padBottom}, left=${padLeft}`);
      }

      if (contentRect.left < -2 || contentRect.right > vw + 2 || contentRect.top < -2 || contentRect.bottom > vh + 2) {
        issues.push(`Overlay outside viewport: ${JSON.stringify(contentRect)} vs ${vw}x${vh}`);
      }

      const borderTopWidth = Number.parseFloat(contentStyle.borderTopWidth) || 0;
      const borderRightWidth = Number.parseFloat(contentStyle.borderRightWidth) || 0;
      const borderBottomWidth = Number.parseFloat(contentStyle.borderBottomWidth) || 0;
      const borderLeftWidth = Number.parseFloat(contentStyle.borderLeftWidth) || 0;

      if (overlayKind === 'drawer' && vw >= 640) {
        const rTL = Number.parseFloat(contentStyle.borderTopLeftRadius);
        const rBL = Number.parseFloat(contentStyle.borderBottomLeftRadius);
        if (rTL < 12 || rBL < 12) {
          issues.push(`Drawer missing left rounding on sm+: TL=${rTL}, BL=${rBL}`);
        }
      }

      const children = Array.from(content.children) as HTMLElement[];
      const formEl = children.find((el) => el.tagName === 'FORM') ?? null;
      const scopeChildren = formEl ? (Array.from(formEl.children) as HTMLElement[]) : children;
      const hasBorderB = (el: HTMLElement) =>
        typeof el.className === 'string' && /(?:^|\s)border-b(?:\s|$)/.test(el.className);
      const hasBorderT = (el: HTMLElement) =>
        typeof el.className === 'string' && /(?:^|\s)border-t(?:\s|$)/.test(el.className);
      const headerEl = children.find(hasBorderB) ?? scopeChildren.find(hasBorderB) ?? null;

      if (hasHeader && !headerEl) {
        issues.push('Expected flush Header with border-b, none found');
      }

      if (headerEl) {
        const hr = headerEl.getBoundingClientRect();
        const hs = window.getComputedStyle(headerEl);
        if (overlayKind !== 'bottom-sheet' && Math.abs(hr.top - (contentRect.top + borderTopWidth)) > 2) {
          issues.push(`Header not flush to top: header.top=${hr.top} vs content.top+border=${contentRect.top + borderTopWidth}`);
        }
        if (Math.abs(hr.left - (contentRect.left + borderLeftWidth)) > 2) {
          issues.push(`Header not flush to left: header.left=${hr.left} vs content.left+border=${contentRect.left + borderLeftWidth}`);
        }
        if (Math.abs(contentRect.right - borderRightWidth - hr.right) > 2) {
          issues.push(`Header not flush to right: header.right=${hr.right} vs content.right-border=${contentRect.right - borderRightWidth}`);
        }
        if (overlayKind === 'drawer') {
          const rBL = Number.parseFloat(hs.borderBottomLeftRadius);
          const rBR = Number.parseFloat(hs.borderBottomRightRadius);
          if (rBL < 12 || rBR < 12) {
            issues.push(`Drawer Header missing soft bottom rounding: BL=${rBL}, BR=${rBR}`);
          }
        }
      }

      const footerSearchScope = scopeChildren;
      const footerEl = [...footerSearchScope].reverse().find(hasBorderT) ?? [...children].reverse().find(hasBorderT) ?? null;

      if (hasFooter && !footerEl) {
        issues.push('Expected flush Footer with border-t, none found');
      }

      if (footerEl) {
        const fr = footerEl.getBoundingClientRect();
        const fs = window.getComputedStyle(footerEl);
        if (compactScroll) {
          const beforeScroll = content.scrollTop;
          content.scrollTop = content.scrollHeight;
          const afterScroll = footerEl.getBoundingClientRect();
          content.scrollTop = beforeScroll;
          if (afterScroll.bottom > contentRect.bottom + 2 || afterScroll.bottom > vh + 2) {
            issues.push(`Footer cannot be reached by scrolling: bottom=${afterScroll.bottom}`);
          }
        } else if (Math.abs(contentRect.bottom - borderBottomWidth - fr.bottom) > 2) {
          issues.push(`Footer not flush to bottom: footer.bottom=${fr.bottom} vs content.bottom-border=${contentRect.bottom - borderBottomWidth}`);
        }
        if (Math.abs(fr.left - (contentRect.left + borderLeftWidth)) > 2) {
          issues.push(`Footer not flush to left: footer.left=${fr.left} vs content.left+border=${contentRect.left + borderLeftWidth}`);
        }
        if (Math.abs(contentRect.right - borderRightWidth - fr.right) > 2) {
          issues.push(`Footer not flush to right: footer.right=${fr.right} vs content.right-border=${contentRect.right - borderRightWidth}`);
        }
        if (overlayKind === 'drawer') {
          const rTL = Number.parseFloat(fs.borderTopLeftRadius);
          const rTR = Number.parseFloat(fs.borderTopRightRadius);
          if (rTL < 12 || rTR < 12) {
            issues.push(`Drawer Footer missing soft top rounding: TL=${rTL}, TR=${rTR}`);
          }
        }
      }

      // Close button inside header (or top corner for bottom-sheet with drag handle) & no overlap with header text/buttons
      const closeBtn = content.querySelector(
        'button[aria-label="Đóng ngăn kéo"], button[aria-label="Đóng hộp thoại"], button[aria-label="Đóng"]',
      ) as HTMLElement | null;
      if (closeBtn && headerEl) {
        const cr = closeBtn.getBoundingClientRect();
        const hr = headerEl.getBoundingClientRect();
        if (
          overlayKind !== 'bottom-sheet' &&
          (cr.top < hr.top - 2 || cr.bottom > hr.bottom + 2 || cr.right > hr.right + 2)
        ) {
          issues.push(`Close button outside Header bounds: close=${JSON.stringify(cr)} vs header=${JSON.stringify(hr)}`);
        } else if (
          overlayKind === 'bottom-sheet' &&
          (cr.top < contentRect.top - 2 || cr.right > contentRect.right + 2)
        ) {
          issues.push(`Bottom-sheet close button outside sheet bounds: close=${JSON.stringify(cr)} vs content=${JSON.stringify(contentRect)}`);
        }
        const headerTexts = Array.from(headerEl.querySelectorAll('h2, p, button, [role="heading"]')) as HTMLElement[];
        for (const ht of headerTexts) {
          if (ht === closeBtn || closeBtn.contains(ht) || ht.contains(closeBtn)) continue;
          const tr = ht.getBoundingClientRect();
          if (tr.width < 1 || tr.height < 1) continue;
          const overlapX = Math.max(0, Math.min(cr.right, tr.right) - Math.max(cr.left, tr.left));
          const overlapY = Math.max(0, Math.min(cr.bottom, tr.bottom) - Math.max(cr.top, tr.top));
          if (overlapX > 1 && overlapY > 1) {
            issues.push(`Close button overlaps Header element "${(ht.textContent ?? '').trim().slice(0, 30)}" (${Math.round(overlapX)}x${Math.round(overlapY)}px)`);
          }
        }
      }

      // Check every visible button, label, input, select inside overlay is within horizontal content bounds
      const controls = Array.from(content.querySelectorAll('button, label, input:not([type="hidden"]), select, textarea, [role="tab"]')) as HTMLElement[];
      for (const ctrl of controls) {
        const s = window.getComputedStyle(ctrl);
        if (s.display === 'none' || s.visibility === 'hidden') continue;
        if (ctrl.closest('[data-scroll-intended]')) continue;
        const r = ctrl.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        if (r.left < contentRect.left - 2 || r.right > contentRect.right + 2) {
          const labelText = (ctrl.textContent ?? ctrl.getAttribute('aria-label') ?? ctrl.tagName).trim().slice(0, 32);
          issues.push(`Control "${labelText}" overflows overlay horizontally: [${Math.round(r.left)}..${Math.round(r.right)}] vs [${Math.round(contentRect.left)}..${Math.round(contentRect.right)}]`);
        }
      }

      // Check scrollable body horizontal overflow
      const scrollables = Array.from(content.querySelectorAll('[class*="overflow-y-auto"]')) as HTMLElement[];
      for (const sc of scrollables) {
        if (sc.closest('[data-scroll-intended]')) continue;
        if (sc.scrollWidth > sc.clientWidth + 3) {
          issues.push(`Scrollable body horizontal overflow: scrollWidth=${sc.scrollWidth} > clientWidth=${sc.clientWidth}`);
        }
      }

      return { issues };
    },
    { tid: testId, overlayKind: kind, hasHeader: expectHeader, hasFooter: expectFooter },
  );

  expect(metrics.error).toBeUndefined();
  expect(metrics.issues, `Flush overlay issues on ${testId}`).toEqual([]);

  const violations = (
    await auditPageLayout(page, {
      checkTouchTargets: isTouch,
      checkScrollReachability: true,
      includeExtendedRules: true,
      allowRawKeyLeak: true,
    })
  ).filter((item) => BLOCKING_RULES.has(item.rule));
  expect(violations, `Layout violations on ${testId}`).toEqual([]);
}

async function closeOverlayByEscape(page: Page, testId: string): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(testId)).toHaveCount(0);
}

async function maybeCaptureShot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.screenshot({ path: testInfo.outputPath(name) });
}

test.describe('CRUD Drawers & Dialogs — Full Smoke Test, Buttons/Labels & Responsive Matrix', () => {
  test('Full 24-view E2E Smoke Test on Desktop (1366x768) Light & Dark', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await setupCrudMockOverrides(page);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Menu: ProductFormDrawer (Light & Dark visual capture)
    await page.goto('/menu');
    await page.getByRole('button', { name: 'Thêm món vào Thực đơn' }).click();
    await assertFlushOverlayIntegrity(page, { testId: 'product-form-drawer', kind: 'drawer', expectFooter: true });
    await maybeCaptureShot(page, testInfo, 'product-form-drawer-desktop-light.png');
    await setUiTheme(page, 'dark');
    await page.waitForTimeout(150);
    await assertFlushOverlayIntegrity(page, { testId: 'product-form-drawer', kind: 'drawer', expectFooter: true });
    await maybeCaptureShot(page, testInfo, 'product-form-drawer-desktop-dark.png');
    await setUiTheme(page, 'light');
    await closeOverlayByEscape(page, 'product-form-drawer');

    // 2. Menu: StationManageDialog & CategoryManageDialog
    await page.getByTestId('open-station-manager-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'station-manage-dialog', kind: 'dialog', expectFooter: false });
    await closeOverlayByEscape(page, 'station-manage-dialog');

    await page.getByTestId('open-category-manager-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'category-manage-dialog', kind: 'dialog', expectFooter: false });
    await closeOverlayByEscape(page, 'category-manage-dialog');

    // 3. Menu: AuditHistoryDrawer
    await page.getByRole('button', { name: 'Lịch sử thao tác' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const auditViolations = (await auditPageLayout(page, { checkScrollReachability: true, includeExtendedRules: true })).filter((v) => BLOCKING_RULES.has(v.rule));
    expect(auditViolations).toEqual([]);
    await page.keyboard.press('Escape');

    // 4. Discounts: DiscountFormDrawer
    await page.goto('/discounts');
    await page.getByRole('button', { name: 'Tạo mã giảm giá' }).click();
    await assertFlushOverlayIntegrity(page, { testId: 'discount-form-drawer', kind: 'drawer', expectFooter: true });
    await closeOverlayByEscape(page, 'discount-form-drawer');

    // 5. Employees: EmployeeFormDrawer (Create)
    await page.goto('/employees');
    await page.getByRole('button', { name: 'Thêm nhân viên' }).click();
    await assertFlushOverlayIntegrity(page, { testId: 'employee-form-drawer', kind: 'drawer', expectFooter: true });
    await closeOverlayByEscape(page, 'employee-form-drawer');

    // 6. Inventory: InventoryImportDrawer & EditInventoryImportDialog
    await page.goto('/inventory');
    await page.getByTestId('open-import-drawer-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'inventory-import-drawer', kind: 'drawer', expectFooter: true });
    await closeOverlayByEscape(page, 'inventory-import-drawer');

    await page.getByTestId('edit-import-btn-101').click();
    await assertFlushOverlayIntegrity(page, { testId: 'edit-import-dialog', kind: 'dialog', expectFooter: true });
    await closeOverlayByEscape(page, 'edit-import-dialog');

    // 7. Payment QR: PaymentQrFormDrawer & PaymentQrOrdersDrawer
    await page.goto('/payment-qr');
    await page.getByTestId('btn-create-payment-qr').click();
    await assertFlushOverlayIntegrity(page, { testId: 'payment-qr-form-drawer', kind: 'drawer', expectFooter: true });
    await closeOverlayByEscape(page, 'payment-qr-form-drawer');

    await page.getByTestId('qr-view-orders-1').click();
    await assertFlushOverlayIntegrity(page, { testId: 'payment-qr-orders-drawer', kind: 'drawer', expectFooter: true });
    await closeOverlayByEscape(page, 'payment-qr-orders-drawer');

    // 8. RBAC: CreateUserDrawer, AccountDetailsDrawer, PermissionsDrawer
    await page.goto('/rbac');
    await page.getByRole('button', { name: 'Thêm mới tài khoản' }).click();
    await assertFlushOverlayIntegrity(page, { testId: 'create-user-drawer', kind: 'drawer', expectFooter: true });
    await closeOverlayByEscape(page, 'create-user-drawer');

    await page.getByTestId('open-account-details-btn-2').click();
    await assertFlushOverlayIntegrity(page, { testId: 'account-details-drawer', kind: 'drawer', expectFooter: true });
    await closeOverlayByEscape(page, 'account-details-drawer');

    await page.getByTestId('open-permissions-btn-2').click();
    await assertFlushOverlayIntegrity(page, { testId: 'permissions-drawer', kind: 'drawer', expectFooter: true });
    await closeOverlayByEscape(page, 'permissions-drawer');

    // 9. Master Data: MdmUpsertDialog
    await page.goto('/master-data');
    await page.getByTestId('create-mdm-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'mdm-upsert-dialog', kind: 'dialog', expectFooter: true });
    await closeOverlayByEscape(page, 'mdm-upsert-dialog');

    // 10. Payroll: PayrollConfigDialog & EditEmployeePayrollDialog
    await page.goto('/payroll');
    await page.getByTestId('open-payroll-config-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'payroll-config-dialog', kind: 'dialog', expectFooter: true });
    await closeOverlayByEscape(page, 'payroll-config-dialog');

    await page.getByTestId('edit-payroll-btn-1').click();
    await assertFlushOverlayIntegrity(page, { testId: 'edit-employee-payroll-dialog', kind: 'dialog', expectFooter: true });
    await closeOverlayByEscape(page, 'edit-employee-payroll-dialog');

    // 11. Invoices: InvoiceDetailModal
    await page.goto('/invoices');
    await page.getByRole('button', { name: 'HD-20261123-0001' }).click();
    await assertFlushOverlayIntegrity(page, { testId: 'invoice-detail-modal', kind: 'dialog', expectFooter: true });
    await closeOverlayByEscape(page, 'invoice-detail-modal');

    // 12. POS: TableManageDialog, QrCardQuickDialog, QrSecurityConfigDialog, ZoomInvoiceDialog, ProductOptionsDialog, AiAssistantDrawer
    await page.goto('/pos');
    await page.getByTestId('open-table-manager-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'table-manage-dialog', kind: 'dialog', expectFooter: false });
    await page.getByTestId('open-qr-template-customizer-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'qr-card-quick-dialog', kind: 'dialog', expectFooter: true });
    await closeOverlayByEscape(page, 'qr-card-quick-dialog');
    await closeOverlayByEscape(page, 'table-manage-dialog');

    await page.getByTestId('open-qr-security-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'qr-security-config-dialog', kind: 'dialog', expectFooter: true });
    await closeOverlayByEscape(page, 'qr-security-config-dialog');

    await page.getByTestId('table-card-1').click();
    await page.getByTestId('zoom-invoice-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'zoom-invoice-dialog', kind: 'dialog', expectFooter: true });
    await closeOverlayByEscape(page, 'zoom-invoice-dialog');

    await page.getByText('Lẩu Kim Chi Bò Mỹ Nấm Tươi Hàn Quốc Nồi Lớn').first().click();
    await assertFlushOverlayIntegrity(page, { testId: 'pos-modifier-modal', kind: 'dialog', expectFooter: true });
    await closeOverlayByEscape(page, 'pos-modifier-modal');

    await page.getByTestId('navbar-ai-assistant-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'ai-assistant-drawer', kind: 'drawer', expectFooter: true });
    await closeOverlayByEscape(page, 'ai-assistant-drawer');

    // 13. Settings: ErrorGalleryDialog + Command Palette
    await page.goto('/settings');
    await page.getByRole('tab', { name: 'Thông báo' }).click();
    await page.getByTestId('open-error-gallery-btn').click();
    await assertFlushOverlayIntegrity(page, { testId: 'error-gallery-dialog', kind: 'dialog', expectFooter: false });
    await closeOverlayByEscape(page, 'error-gallery-dialog');

    await page.keyboard.press('Control+k');
    await expect(page.getByPlaceholder(/Tìm nhanh/i)).toBeVisible();
    await page.keyboard.press('Escape');

    // 14. Guest QR: ModifierSelectorSheet
    await page.goto(`/q/${MOCK_QR_TOKEN}`);
    await page.getByText('Mì Cay Hải Sản Thập Cẩm').first().click();
    await assertFlushOverlayIntegrity(page, { testId: 'modifier-selector-sheet', kind: 'bottom-sheet', expectFooter: true });
    await closeOverlayByEscape(page, 'modifier-selector-sheet');

    expect(pageErrors).toEqual([]);
  });

  test('Full 17-viewport Responsive Matrix (320px..2560px) across Light & Dark themes', async ({ page }) => {
    test.setTimeout(300_000);
    await setupCrudMockOverrides(page);

    const viewports = RESPONSIVE_VIEWPORTS.filter(
      (vp) => !process.env.E2E_VIEWPORT_WIDTH || vp.width === Number(process.env.E2E_VIEWPORT_WIDTH),
    );

    const targets: Array<{
      path: string;
      open: () => Promise<void>;
      check: OverlayCheckConfig;
    }> = [
      {
        path: '/menu',
        open: () => page.getByRole('button', { name: 'Thêm món vào Thực đơn' }).click(),
        check: { testId: 'product-form-drawer', kind: 'drawer', expectFooter: true },
      },
      {
        path: '/discounts',
        open: () => page.getByRole('button', { name: 'Tạo mã giảm giá' }).click(),
        check: { testId: 'discount-form-drawer', kind: 'drawer', expectFooter: true },
      },
      {
        path: '/inventory',
        open: () => page.getByTestId('open-import-drawer-btn').click(),
        check: { testId: 'inventory-import-drawer', kind: 'drawer', expectFooter: true },
      },
      {
        path: '/rbac',
        open: () => page.getByTestId('open-permissions-btn-2').click(),
        check: { testId: 'permissions-drawer', kind: 'drawer', expectFooter: true },
      },
      {
        path: '/master-data',
        open: () => page.getByTestId('create-mdm-btn').click(),
        check: { testId: 'mdm-upsert-dialog', kind: 'dialog', expectFooter: true },
      },
      {
        path: '/invoices',
        open: () => page.getByRole('button', { name: 'HD-20261123-0001' }).click(),
        check: { testId: 'invoice-detail-modal', kind: 'dialog', expectFooter: true },
      },
    ];

    for (const theme of ['light', 'dark'] as const) {
      await setupCrudMockOverrides(page, {
        storeSettingsOverride: { defaultTheme: theme },
      });
      for (const target of targets) {
        await page.setViewportSize({ width: 1366, height: 768 });
        await page.goto(target.path, { waitUntil: 'domcontentloaded' });
        await setUiTheme(page, theme);
        for (const vp of viewports) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await target.open();
          await assertFlushOverlayIntegrity(page, {
            ...target.check,
            isTouch: vp.isTouch,
          });
          await closeOverlayByEscape(page, target.check.testId);
        }
      }
    }

    // Mobile Sidebar Drawer on mobile/phablet (< md 768px)
    for (const vp of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 639, height: 900 },
      { width: 767, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/menu');
      await page.getByTestId('navbar-mobile-menu-trigger').click();
      const sidebar = page.getByRole('dialog');
      await expect(sidebar).toBeVisible();
      const padLeft = await sidebar.evaluate((el) => Number.parseFloat(window.getComputedStyle(el).paddingLeft));
      expect(padLeft).toBe(0);
      await page.keyboard.press('Escape');
    }
  });

  test('Display Scale Matrix (80%, 100%, 125%, 150%) & Touch Shell (/pos/touch/*)', async ({ page }) => {
    test.setTimeout(240_000);
    const viewports = [
      { width: 320, height: 568, isTouch: true },
      { width: 390, height: 844, isTouch: true },
      { width: 768, height: 1024, isTouch: true },
      { width: 1024, height: 600, isTouch: true },
      { width: 1366, height: 768, isTouch: false },
    ];

    for (const scale of DISPLAY_SCALE_LEVELS) {
      await setupCrudMockOverrides(page, {
        storeSettingsOverride: {
          defaultTheme: 'light',
          displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: scale },
        },
      });
      await page.goto('/menu');
      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.getByRole('button', { name: 'Thêm món vào Thực đơn' }).click();
        await assertFlushOverlayIntegrity(page, {
          testId: 'product-form-drawer',
          kind: 'drawer',
          expectFooter: true,
          isTouch: vp.isTouch,
        });
        await closeOverlayByEscape(page, 'product-form-drawer');
      }
    }

    // Touch Shell routes (/pos/touch/menu, /pos/touch/discounts)
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await setupCrudMockOverrides(page);
    await page.setViewportSize({ width: 1024, height: 600 });
    await page.goto('/pos/touch/menu');
    await page.getByRole('button', { name: 'Thêm món vào Thực đơn' }).click();
    await assertFlushOverlayIntegrity(page, {
      testId: 'product-form-drawer',
      kind: 'drawer',
      expectFooter: true,
      isTouch: true,
    });
    await page.getByTestId('product-form-drawer').getByRole('button', { name: 'Đóng ngăn kéo' }).click();
    await expect(page.getByTestId('product-form-drawer')).toHaveCount(0);

    await page.goto('/pos/touch/discounts');
    await page.getByRole('button', { name: 'Tạo mã giảm giá' }).click();
    await assertFlushOverlayIntegrity(page, {
      testId: 'discount-form-drawer',
      kind: 'drawer',
      expectFooter: true,
      isTouch: true,
    });
    await page.getByTestId('discount-form-drawer').getByRole('button', { name: 'Đóng ngăn kéo' }).click();
    await expect(page.getByTestId('discount-form-drawer')).toHaveCount(0);
  });
});
