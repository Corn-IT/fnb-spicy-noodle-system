import { DEFAULT_STORE_SETTINGS } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { setupMockApi } from './fixtures/api-mock';
import {
  auditPageLayout16,
  DISPLAY_SCALE_LEVELS,
  DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS,
  FULL_RESPONSIVE_VIEWPORTS,
} from './utils/layout-assertions';

const STRICT_LAYOUT_RULES = new Set([
  'HORIZONTAL_OVERFLOW',
  'ELEMENT_OUT_OF_BOUNDS',
  'TEXT_CLIPPED',
  'UNREADABLE_MOBILE_TRUNCATION',
  'TOUCH_TARGET_TOO_SMALL',
  'DIALOG_OUT_OF_VIEWPORT',
  'INTERACTIVE_OCCLUDED',
  'AWKWARD_TEXT_OR_PRICE_WRAP',
  'BROKEN_IMAGE_OR_SVG',
  'SCROLL_CONTAINER_TRAPPED',
  'ICON_BUTTON_MISSING_A11Y_LABEL',
  'RAW_KEY_OR_UNLOCALIZED_LEAK',
  'FLOATING_WIDGET_OCCLUSION',
  'CONTRAST_OR_INVISIBLE_TEXT',
]);

function filterBlockingViolations(
  violations: Awaited<ReturnType<typeof auditPageLayout16>>,
): Awaited<ReturnType<typeof auditPageLayout16>> {
  return violations.filter((v) => STRICT_LAYOUT_RULES.has(v.rule));
}

const SAMPLE_LONG_ITEMS = [
  '1× Mì Kim Chi Bò Mỹ (Cấp 2, Không hành, Thêm trứng lòng đào) — 65.000đ',
  '2× Trà Đào Cam Sả Ít Đường Nhiều Đá — 70.000đ',
  '1× Tokbokki Phô Mai Kéo Sợi — 59.000đ',
  '1× Kimbap Chiên Giòn Hải Sản — 49.000đ',
  '1× Gà Sốt Cay Hàn Quốc Phần Nhỏ — 89.000đ',
  '1× Nước Suối Aquafina 500ml — 15.000đ',
].join('\n');

async function setupRichAuditRoutes(page: Page) {
  await page.route('**/api/v1/audit-logs/**', (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const mod = pathname.split('/').at(-1) ?? 'POS';
    return route.fulfill({
      json: {
        items: [
          {
            id: 4338,
            module: mod,
            action: 'Huỷ đơn',
            actorId: 1,
            actorFullName: 'Thân Thị Loan',
            actorUsername: 'admin',
            summary: 'Huỷ đơn HD-20261205-0008 tại Bàn 07 theo yêu cầu của khách hàng.',
            ipAddress: '10.0.0.5',
            deviceLabel: 'Chrome · macOS',
            createdAt: '2026-12-06T02:14:19Z',
            metadata: {
              schemaVersion: 2,
              operationType: 'STATE_CHANGE',
              subject: 'HD-20261205-0008 · Bàn 07',
              reason: 'Khách đổi ý đổi sang món khác và ghép bàn với nhóm 6 người',
              changes: [
                {
                  field: 'Trạng thái đơn',
                  from: 'Đang phục vụ',
                  to: 'Đã huỷ',
                  group: 'Trạng thái & Bàn',
                  kind: 'status',
                },
                {
                  field: 'Tổng tiền đơn',
                  from: '347.000đ',
                  to: '0đ',
                  group: 'Số tiền & Chiết khấu',
                  kind: 'money',
                },
                {
                  field: 'Danh sách món trong đơn (6 dòng)',
                  from: SAMPLE_LONG_ITEMS,
                  to: 'Đã huỷ toàn bộ',
                  group: 'Chi tiết gọi món',
                  kind: 'list',
                  collapsible: true,
                },
              ],
            },
          },
          {
            id: 4339,
            module: 'INVOICES',
            action: 'In lại hoá đơn',
            actorId: 1,
            actorFullName: 'Thân Thị Loan',
            actorUsername: 'admin',
            summary: 'In lại hoá đơn HD-20261205-0009',
            ipAddress: '10.0.0.5',
            deviceLabel: 'Chrome · macOS',
            createdAt: '2026-12-06T02:20:00Z',
            metadata: {
              schemaVersion: 2,
              operationType: 'EVENT',
              subject: 'HD-20261205-0009 · Bàn 12',
              context: [
                { label: 'Mã hoá đơn', value: 'HD-20261205-0009', group: 'Thông tin hoá đơn' },
                { label: 'Tổng thanh toán', value: '285.000đ', group: 'Thông tin hoá đơn', kind: 'money' },
              ],
            },
          },
        ],
        total: 2,
        page: 1,
        limit: 20,
      },
    });
  });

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
            id: 4338,
            module: 'POS',
            action: 'Huỷ đơn',
            actorId: 1,
            actorFullName: 'Thân Thị Loan',
            actorUsername: 'admin',
            summary: 'Huỷ đơn HD-20261205-0008 tại Bàn 07',
            ipAddress: '10.0.0.5',
            deviceLabel: 'Chrome · macOS',
            createdAt: '2026-12-06T02:14:19.000Z',
            metadata: {
              schemaVersion: 2,
              operationType: 'STATE_CHANGE',
              subject: 'HD-20261205-0008 · Bàn 07',
              reason: 'Khách đổi ý không dùng nữa',
              changes: [
                { field: 'Trạng thái đơn', from: 'Đang phục vụ', to: 'Đã huỷ', group: 'Trạng thái', kind: 'status' },
              ],
            },
          },
        ],
      },
    }),
  );
}

async function setupMatrixApp(page: Page, theme: 'light' | 'dark', globalPercent = 100) {
  await setupMockApi(page, {
    storeSettingsOverride: {
      ...DEFAULT_STORE_SETTINGS,
      defaultTheme: theme,
      displayScale: { globalPercent, perPath: {}, qrOrderPercent: 100 },
    },
  });
  await setupRichAuditRoutes(page);
}

test.describe('Audit History Before/After — Full-Size Responsive Matrix (38 viewports)', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`${theme}: drawer + Before/After detail modal across all 38 FULL_RESPONSIVE_VIEWPORTS`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(360_000);
      await setupMatrixApp(page, theme, 100);
      await page.goto('/pos', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('table-card-1')).toBeVisible();
      await page.getByRole('button', { name: /^Lịch sử(?: thao tác| giảm giá| xoay vòng QR)?$/ }).click();
      await expect(page.getByTestId('audit-record-list')).toBeVisible();

      const failures: string[] = [];
      for (const vp of FULL_RESPONSIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const drawerViolations = filterBlockingViolations(
          await auditPageLayout16(page, {
            checkTouchTargets: vp.isTouch,
            checkScrollReachability: true,
            checkContrast: true,
          }),
        );
        failures.push(...drawerViolations.map((v) => `[${theme} drawer ${vp.name}] ${v.rule} ${v.selector}: ${v.detail}`));

        await page.getByRole('button', { name: 'Xem chi tiết' }).first().click();
        const detail = page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
        await expect(detail).toBeVisible();

        const detailViolations = filterBlockingViolations(
          await auditPageLayout16(page, {
            checkTouchTargets: vp.isTouch,
            checkScrollReachability: true,
            checkContrast: true,
          }),
        );
        failures.push(...detailViolations.map((v) => `[${theme} detail ${vp.name}] ${v.rule} ${v.selector}: ${v.detail}`));

        // Check expanded long list at mobile min (320px), tablet (768px), desktop (1280px)
        if (vp.width === 320 || vp.width === 768 || vp.width === 1280) {
          await detail.getByRole('button', { name: /Xem đầy đủ/ }).first().click();
          const expandedViolations = filterBlockingViolations(
            await auditPageLayout16(page, {
              checkTouchTargets: vp.isTouch,
              checkScrollReachability: true,
              checkContrast: true,
            }),
          );
          failures.push(
            ...expandedViolations.map((v) => `[${theme} detail-expanded ${vp.name}] ${v.rule} ${v.selector}: ${v.detail}`),
          );
          await detail.getByRole('button', { name: /Thu gọn/ }).first().click();
        }

        await page.keyboard.press('Escape');
        await expect(detail).toBeHidden();
      }

      // Navigate back to /pos for fresh EVENT modal check, then inspect /dashboard recent audit modal
      await page.getByRole('button', { name: 'Đóng ngăn kéo' }).click();
      await page.getByRole('button', { name: /^Lịch sử(?: thao tác| giảm giá| xoay vòng QR)?$/ }).click();
      await page.getByRole('button', { name: 'Xem chi tiết' }).nth(1).click();
      const eventDetail = page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
      await expect(eventDetail).toContainText('285.000đ');
      for (const vp of [FULL_RESPONSIVE_VIEWPORTS[0]!, FULL_RESPONSIVE_VIEWPORTS[15]!, FULL_RESPONSIVE_VIEWPORTS[31]!]) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: vp.isTouch, checkScrollReachability: true, checkContrast: true }),
        );
        failures.push(...v.map((item) => `[${theme} event-detail ${vp.name}] ${item.rule} ${item.selector}: ${item.detail}`));
      }

      await page.keyboard.press('Escape');
      await expect(eventDetail).toBeHidden();
      await page.getByRole('button', { name: 'Đóng ngăn kéo' }).click();

      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      const dashAuditBtn = page.getByTestId('dashboard-audit-logs').getByRole('button').first();
      await expect(dashAuditBtn).toBeVisible();
      await dashAuditBtn.click();
      await expect(page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true })).toBeVisible();
      for (const vp of [FULL_RESPONSIVE_VIEWPORTS[0]!, FULL_RESPONSIVE_VIEWPORTS[15]!, FULL_RESPONSIVE_VIEWPORTS[31]!]) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: vp.isTouch, checkScrollReachability: true, checkContrast: true }),
        );
        failures.push(...v.map((item) => `[${theme} dashboard-detail ${vp.name}] ${item.rule} ${item.selector}: ${item.detail}`));
      }

      await testInfo.attach(`audit-matrix-${theme}`, {
        body: JSON.stringify(failures, null, 2),
        contentType: 'application/json',
      });
      expect(failures, failures.join('\n')).toEqual([]);
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    for (const scale of DISPLAY_SCALE_LEVELS) {
      test(`${theme} ${scale}% displayScale across representative viewports`, async ({ page }, testInfo) => {
        test.setTimeout(180_000);
        await setupMatrixApp(page, theme, scale);
        await page.goto('/pos', { waitUntil: 'domcontentloaded' });
        await expect(page.getByTestId('table-card-1')).toBeVisible();
        await page.getByRole('button', { name: /^Lịch sử(?: thao tác| giảm giá| xoay vòng QR)?$/ }).click();
        await page.getByRole('button', { name: 'Xem chi tiết' }).first().click();

        const detail = page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
        await expect(detail).toBeVisible();

        const failures: string[] = [];
        for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          const v = filterBlockingViolations(
            await auditPageLayout16(page, {
              checkTouchTargets: vp.isTouch,
              checkScrollReachability: true,
              checkContrast: true,
            }),
          );
          failures.push(...v.map((item) => `[${theme} scale=${scale}% ${vp.name}] ${item.rule} ${item.selector}: ${item.detail}`));
        }

        await testInfo.attach(`audit-scale-${theme}-${scale}`, {
          body: JSON.stringify(failures, null, 2),
          contentType: 'application/json',
        });
        expect(failures, failures.join('\n')).toEqual([]);
      });
    }
  }
});
