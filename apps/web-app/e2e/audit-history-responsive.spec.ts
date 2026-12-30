import { AUDIT_MODULE_CONFIG, defaultUserPermissions, type AuditModule } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';
import { MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';

const routes: Record<AuditModule, string> = {
  POS: '/pos',
  MENU: '/menu',
  DISCOUNTS: '/discounts',
  INVOICES: '/invoices',
  INVENTORY: '/inventory',
  CASHFLOW: '/cashflow',
  EMPLOYEES: '/employees',
  SCHEDULES: '/schedules',
  PAYROLL: '/payroll',
  MDM: '/master-data',
  RBAC: '/rbac',
  PAYMENT_QR: '/payment-qr',
  SETTINGS: '/settings',
};

const original =
  '<script>window.auditXss=true</script> ' + 'Nội dung lịch sử đầy đủ — tiếng Việt 🍜 '.repeat(12);

function buildModulePayload(module: AuditModule, pageNumber: number) {
  const longItems = [
    '1× Mì Kim Chi Bò Mỹ (Cấp 2) — 55.000đ',
    '2× Trà Đào Cam Sả — 50.000đ',
    '1× Tokbokki Phô Mai — 49.000đ',
    '1× Kimbap Chiên Giòn — 39.000đ',
    '1× Nước Ngọt Sprite — 18.000đ',
    '1× Thêm Trứng Lòng Đào — 10.000đ',
  ].join('\n');

  if (module === 'INVOICES') {
    return {
      id: pageNumber,
      module,
      action: 'In lại hoá đơn',
      actorId: 1,
      actorFullName: 'Quản lý',
      actorUsername: 'admin',
      summary: original,
      ipAddress: '10.0.0.9',
      deviceLabel: 'Private device',
      createdAt: '2026-12-06T01:02:03Z',
      metadata: {
        schemaVersion: 2,
        operationType: 'EVENT',
        subject: 'HD-20261206-0099 · Bàn 03',
        context: [
          { label: 'Mã hoá đơn', value: 'HD-20261206-0099', group: 'Thông tin hoá đơn' },
          { label: 'Hình thức', value: 'Tại bàn (Bàn 03)', group: 'Thông tin hoá đơn' },
          { label: 'Tổng thanh toán', value: '221.000đ', group: 'Thông tin hoá đơn', kind: 'money' },
        ],
      },
    };
  }

  return {
    id: pageNumber,
    module,
    action: module === 'POS' ? 'Huỷ đơn' : module === 'SETTINGS' ? 'Cập nhật cấu hình' : 'Cập nhật món ăn',
    actorId: 1,
    actorFullName: 'Quản lý',
    actorUsername: 'admin',
    summary: original,
    ipAddress: '10.0.0.9',
    deviceLabel: 'Private device',
    createdAt: '2026-12-06T01:02:03Z',
    metadata: {
      schemaVersion: 2,
      operationType: module === 'POS' ? 'STATE_CHANGE' : 'UPDATE',
      subject: module === 'POS' ? 'HD-20261205-0008 · Bàn 07' : `Đối tượng ${AUDIT_MODULE_CONFIG[module].moduleLabel}`,
      ...(module === 'POS' ? { reason: 'Khách đổi ý không dùng nữa' } : {}),
      changes: [
        {
          field: 'Tên hiển thị',
          from: 'Giá trị Trước khi sửa — Bàn 07',
          to: 'Giá trị Sau khi sửa — Bàn 07 (Đã cập nhật)',
          group: 'Thông tin chính',
        },
        {
          field: 'Trạng thái kích hoạt',
          from: 0,
          to: false,
          group: 'Thông tin chính',
        },
        {
          field: 'Danh sách món chi tiết (6 dòng)',
          from: longItems,
          to: module === 'POS' ? 'Đã huỷ toàn bộ' : `${longItems}\n1× Bổ sung món mới — 25.000đ`,
          group: 'Chi tiết danh sách',
          kind: 'list',
          collapsible: true,
        },
      ],
    },
  };
}

async function mockAudit(page: Page) {
  const requests: string[] = [];
  await page.route('**/api/v1/audit-logs/**', (route) => {
    const url = new URL(route.request().url());
    requests.push(url.pathname + url.search);
    const module = url.pathname.split('/').at(-1) as AuditModule;
    const pageNumber = Number(url.searchParams.get('page') || 1);
    return route.fulfill({
      json: {
        items: [buildModulePayload(module, pageNumber)],
        total: 21,
        page: pageNumber,
        limit: 20,
      },
    });
  });
  return requests;
}

async function openHistory(page: Page, targetPath: string, skipGoto = false) {
  if (!skipGoto) await page.goto(targetPath);
  await page.getByRole('button', { name: /^Lịch sử(?: thao tác| giảm giá| xoay vòng QR)?$/ }).click();
  await expect(page.getByRole('button', { name: 'Xem chi tiết' })).toBeVisible();
}

for (const theme of ['light', 'dark']) {
  for (const scale of [80, 100, 125, 150]) {
    test(`13 modules, ${theme}, ${scale}% — Before/After details, EVENT context, and keyboard`, async ({ page }) => {
      test.setTimeout(180_000);
      await setupMockApi(page, {
        storeSettingsOverride: {
          defaultTheme: theme,
          displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: 100 },
        },
      });
      const requests = await mockAudit(page);

      for (const module of Object.keys(routes) as AuditModule[]) {
        await openHistory(page, routes[module]);
        const drawer = page.getByRole('dialog');
        await expect(drawer).not.toContainText(original);
        if (page.viewportSize()!.width < 640) {
          expect(
            await page.getByTestId('audit-record-list').evaluate((el) => el.scrollWidth <= el.clientWidth + 2),
          ).toBe(true);
        }

        const button = page.getByRole('button', { name: 'Xem chi tiết' });
        const count = requests.length;
        await button.focus();
        await page.keyboard.press('Enter');

        const detail = page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
        await expect(detail).toContainText(AUDIT_MODULE_CONFIG[module].moduleLabel);
        if (module === 'INVOICES') {
          await expect(detail).toContainText('221.000đ');
          await expect(detail).toContainText('HD-20261206-0099');
        } else {
          await expect(detail).toContainText('Giá trị Trước khi sửa');
          await expect(detail).toContainText('Giá trị Sau khi sửa');
          await expect(detail).toContainText('false');
          if (module === 'POS') {
            await expect(detail).toContainText('Khách đổi ý không dùng nữa');
          }
          const expandBtn = detail.getByRole('button', { name: /Xem đầy đủ/ }).first();
          await expandBtn.click();
          await expect(detail).toContainText('Thêm Trứng Lòng Đào');
          await detail.getByRole('button', { name: /Thu gọn/ }).first().click();
        }

        // Verify original summary is preserved inside collapsed <details> without raw script execution
        await detail.locator('details > summary').click();
        await expect(detail).toContainText(original);

        expect(requests).toHaveLength(count);
        expect(
          await detail.evaluate((el) => ({
            overflow: el.scrollWidth > el.clientWidth + 2,
            inViewport:
              el.getBoundingClientRect().right <= innerWidth + 2 && el.getBoundingClientRect().left >= -2,
          })),
        ).toEqual({ overflow: false, inViewport: true });
        expect(await page.evaluate(() => (window as Window & { auditXss?: boolean }).auditXss)).toBeUndefined();

        await page.keyboard.press('Escape');
        await expect(detail).toBeHidden();
        await expect(button).toBeFocused();
        await expect(drawer).toBeVisible();
        await page.getByRole('button', { name: 'Đóng ngăn kéo' }).click();
      }
    });
  }
}

test('filter/page state, SETTINGS action sync, backdrop, toast isolation and role privacy', async ({ page }) => {
  await setupMockApi(page);
  const requests = await mockAudit(page);
  await openHistory(page, '/menu');
  await page.getByRole('button', { name: 'Trang sau' }).click();
  await expect(page.getByText(/Trang 2\/2/)).toBeVisible();
  await page.getByRole('button', { name: 'Xem chi tiết' }).click();
  const detail = page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
  await page.evaluate(async () => {
    const { toast } = await import('/src/components/ui/toast.tsx');
    toast({ title: 'Toast QA', duration: 30000 });
  });
  await page
    .getByTestId('toast-viewport-top-right')
    .getByRole('button', { name: 'Đóng thông báo', includeHidden: true })
    .click();
  await expect(detail).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(detail).toBeHidden();
  await expect(page.getByText(/Trang 2\/2/)).toBeVisible();

  await page.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Cập nhật món / topping' }).click();
  await expect.poll(() => requests.at(-1)).toContain('action=');
  await expect(page.getByText(/Trang 1\/2/)).toBeVisible();
  await page.getByRole('button', { name: 'Đóng ngăn kéo' }).click();

  // Check synced SETTINGS action dropdown options
  await openHistory(page, '/settings');
  await page.getByRole('combobox').click();
  await expect(page.getByRole('option', { name: 'Cập nhật cấu hình' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Cập nhật logo / favicon' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Xoá logo / favicon' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Đóng ngăn kéo' }).click();

  // Ordinary role without employees:update sees masked metadata notice on /employees
  const ordinaryUser = {
    ...MOCK_SUPER_ADMIN,
    isSuperAdmin: false,
    permissions: {
      ...defaultUserPermissions,
      ...MOCK_SUPER_ADMIN.permissions,
      employees: { view: true, create: false, update: false, delete: false },
    },
  };
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({ json: { accessToken: 'ordinary-token', user: ordinaryUser } }),
  );
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { accessToken: 'ordinary-token', user: ordinaryUser } }),
  );
  await page.route('**/api/v1/audit-logs/EMPLOYEES**', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 88,
            module: 'EMPLOYEES',
            action: 'Cập nhật hồ sơ',
            actorId: 1,
            actorFullName: 'Quản lý',
            actorUsername: 'admin',
            summary: 'Cập nhật thông tin nhân viên',
            ipAddress: null,
            deviceLabel: null,
            createdAt: '2026-12-06T01:02:03Z',
            metadata: {},
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
      },
    }),
  );

  await openHistory(page, '/employees');
  await expect(page.getByPlaceholder('Tìm theo tên, tài khoản hoặc nội dung...')).toBeVisible();
  await page.getByRole('button', { name: 'Xem chi tiết' }).click();
  const empDetail = page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
  await expect(empDetail).toContainText('Bạn không có quyền xem chi tiết thay đổi nhân sự');
  await expect(empDetail).not.toContainText('Private device');
  await page.getByRole('button', { name: 'Đóng hộp thoại' }).click();
});

test('Dashboard recent audit logs open Chi tiết thao tác modal with v2 and legacy Before/After views', async ({ page }) => {
  await setupMockApi(page);
  await page.route('**/api/v1/dashboard/overview**', (route) =>
    route.fulfill({
      json: {
        meta: {
          preset: 'today',
          fromDate: '2026-12-06',
          toDate: '2026-12-06',
          previousFromDate: '2026-12-05',
          previousToDate: '2026-12-05',
          generatedAt: '2026-12-06T08:00:00.000Z',
          isTodayIncluded: true,
          scope: {
            canPos: true,
            canInvoices: true,
            canInventory: true,
            canCashflow: true,
            canPaymentQr: true,
            canDiscounts: true,
            canSchedules: true,
            canPayroll: true,
            canViewProfit: true,
          },
        },
        alerts: { pendingQrTables: [], pendingPaymentEdits: [], nearLimitQrAccounts: [] },
        kpis: {
          revenue: {
            netPaidAmount: 12500000,
            subtotalAmount: 12500000,
            discountAmount: 0,
            paidOrderCount: 148,
            dineInCount: 120,
            takeawayCount: 28,
            qrSourceCount: 40,
            posSourceCount: 108,
            averageOrderValue: 84459,
            previousNetPaidAmount: 11000000,
            growthPercent: 13.6,
          },
          cashDrawer: {
            blindMode: false,
            openingBudget: 1000000,
            totalCashSales: 7000000,
            cashOnlySales: 7000000,
            splitCashSales: 0,
            totalCashImports: 2000000,
            expectedCashInDrawer: 6000000,
            estimatedHandOver: 5000000,
            latestSettlement: null,
          },
          transfer: {
            totalTransferSales: 5500000,
            transferOnlySales: 5500000,
            splitTransferSales: 0,
            transferOrderCount: 60,
            splitOrderCount: 0,
            sharePercent: 44,
            byAccount: [],
          },
          inventory: {
            totalImportCost: 2000000,
            cashDrawerImportCost: 2000000,
            externalImportCost: 0,
            importCount: 3,
            costToRevenuePercent: 16,
          },
          openOrders: {
            totalOpenAmount: 350000,
            occupiedTableCount: 8,
            pendingTableCount: 0,
            availableTableCount: 16,
            totalPhysicalTables: 24,
            takeawayOpenCount: 1,
            unprintedKitchenItemsCount: 0,
          },
          profit: null,
        },
        revenueSeries: null,
        paymentBreakdown: [],
        paymentQrAccounts: [],
        liveTables: null,
        kitchenStations: null,
        topProducts: { items: [], topModifiers: [] },
        discountsAndRisk: null,
        recentInventoryImports: [],
        staffing: null,
        recentInvoices: [],
        recentAuditLogs: [
          {
            id: 901,
            module: 'POS',
            action: 'Huỷ đơn',
            actorId: 1,
            actorFullName: 'Thân Thị Loan',
            actorUsername: 'admin',
            summary: 'Huỷ đơn HD-901 tại Bàn 07',
            ipAddress: '10.0.0.1',
            deviceLabel: 'Chrome',
            createdAt: '2026-12-06T07:55:00.000Z',
            metadata: {
              schemaVersion: 2,
              operationType: 'STATE_CHANGE',
              subject: 'HD-901 · Bàn 07',
              reason: 'Khách đổi bàn ngoài sân',
              changes: [
                { field: 'Trạng thái đơn', from: 'Đang phục vụ', to: 'Đã huỷ', group: 'Trạng thái', kind: 'status' },
              ],
            },
          },
          {
            id: 902,
            module: 'POS',
            action: 'Huỷ đơn',
            actorId: 1,
            actorFullName: 'Thân Thị Loan',
            actorUsername: 'admin',
            summary: 'Bản ghi cũ trước nâng cấp',
            ipAddress: null,
            deviceLabel: null,
            createdAt: '2026-12-05T07:55:00.000Z',
            metadata: {
              orderCode: 'HD-800',
              tableLabel: 'Bàn 02',
              voidReason: 'Báo nhầm món',
            },
          },
        ],
      },
    }),
  );

  await page.goto('/dashboard');
  const auditList = page.getByTestId('dashboard-audit-logs');
  await expect(auditList).toBeVisible();
  const firstBtn = auditList.getByRole('button').first();
  await firstBtn.click();

  const detail = page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
  await expect(detail).toContainText('HD-901 · Bàn 07');
  await expect(detail).toContainText('Đang phục vụ');
  await expect(detail).toContainText('Đã huỷ');
  await expect(detail).toContainText('Khách đổi bàn ngoài sân');
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
  await expect(firstBtn).toBeFocused();

  await auditList.getByRole('button').nth(1).click();
  await expect(detail).toContainText('Bản ghi trước bản nâng cấp chưa lưu ảnh chụp chi tiết Trước/Sau.');
  await expect(detail).toContainText('Báo nhầm món');
  await page.getByRole('button', { name: 'Đóng hộp thoại' }).click();
});

test('Touch shell history remains reachable', async ({ page }) => {
  await setupMockApi(page);
  await mockAudit(page);
  const isNarrow = page.viewportSize()!.width < 768;
  if (isNarrow) {
    await page.goto('/pos/touch/menu');
    await expect(page.getByText('Màn POS cảm ứng dành cho màn hình ngang (từ 768px)')).toBeVisible();
    await page.setViewportSize({ width: 1180, height: 820 });
  }
  await openHistory(page, '/pos/touch/menu', isNarrow);
  await page.getByRole('button', { name: 'Xem chi tiết' }).click();
  const detail = page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
  await expect(detail).toContainText('Giá trị Trước khi sửa');
  await detail.locator('details > summary').click();
  await expect(detail).toContainText(original);
  await page.getByRole('button', { name: 'Đóng hộp thoại' }).click();
  await expect(page.getByRole('button', { name: 'Xem chi tiết' })).toBeVisible();
});
