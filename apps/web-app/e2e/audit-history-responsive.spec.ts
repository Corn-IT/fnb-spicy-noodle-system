import { AUDIT_MODULE_CONFIG, defaultUserPermissions, type AuditModule } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';

const routes: Record<AuditModule, string> = { POS: '/pos', MENU: '/menu', DISCOUNTS: '/discounts', INVOICES: '/invoices', INVENTORY: '/inventory', CASHFLOW: '/cashflow', EMPLOYEES: '/employees', SCHEDULES: '/schedules', PAYROLL: '/payroll', MDM: '/master-data', RBAC: '/rbac', PAYMENT_QR: '/payment-qr', SETTINGS: '/settings' };
const original = '<script>window.auditXss=true</script> ' + 'Nội dung lịch sử đầy đủ — tiếng Việt 🍜 '.repeat(25);
async function mockAudit(page: Page) {
  const requests: string[] = [];
  await page.route('**/api/v1/audit-logs/**', (route) => {
    const url = new URL(route.request().url()); requests.push(url.pathname + url.search);
    const module = url.pathname.split('/').at(-1) as AuditModule;
    const pageNumber = Number(url.searchParams.get('page') || 1);
    return route.fulfill({ json: { items: [{ id: pageNumber, module, action: 'Cập nhật món ăn', actorId: 1, actorFullName: 'Quản lý', actorUsername: 'admin', summary: original, ipAddress: '10.0.0.9', deviceLabel: 'Private device', createdAt: '2026-11-29T01:02:03Z', metadata: { productName: 'Mì cay '.repeat(30), changes: [{ field: 'Tên món', from: 'Tên cũ '.repeat(70), to: 'Tên mới '.repeat(70) }, { field: 'Giá', from: 0, to: false }] } }], total: 21, page: pageNumber, limit: 20 } });
  });
  return requests;
}
async function openHistory(page: Page, path: string) {
  await page.goto(path);
  await page.getByRole('button', { name: /^Lịch sử(?: thao tác| giảm giá| xoay vòng QR)?$/ }).click();
  await expect(page.getByRole('button', { name: 'Xem chi tiết' })).toBeVisible();
}
for (const theme of ['light', 'dark']) for (const scale of [80, 100, 125, 150]) {
  test(`13 modules, ${theme}, ${scale}% — compact details and keyboard`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await setupMockApi(page, { storeSettingsOverride: { defaultTheme: theme, displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: 100 } } });
    const requests = await mockAudit(page);
    for (const module of Object.keys(routes) as AuditModule[]) {
      await openHistory(page, routes[module]);
      const drawer = page.getByRole('dialog');
      await expect(drawer).not.toContainText(original);
      if (page.viewportSize()!.width < 640) {
        expect(await page.getByTestId('audit-record-list').evaluate((el) => el.scrollWidth <= el.clientWidth + 2)).toBe(true);
      }
      const button = page.getByRole('button', { name: 'Xem chi tiết' });
      const saveEvidence = theme === 'light' && scale === 100 && testInfo.project.name === 'chromium-desktop';
      if (saveEvidence) await page.screenshot({ path: path.resolve(`../../docs/qa/audit-history-2026-11-29/fixture-${module}-drawer.png`) });
      const count = requests.length;
      await button.focus(); await page.keyboard.press('Enter');
      const detail = page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
      await expect(detail).toContainText(original);
      await expect(detail).toContainText(AUDIT_MODULE_CONFIG[module].moduleLabel);
      await expect(detail).toContainText('false');
      if (saveEvidence) await page.screenshot({ path: path.resolve(`../../docs/qa/audit-history-2026-11-29/fixture-${module}-detail.png`) });
      expect(requests).toHaveLength(count);
      expect(await detail.evaluate((el) => ({ overflow: el.scrollWidth > el.clientWidth + 2, inViewport: el.getBoundingClientRect().right <= innerWidth + 2 && el.getBoundingClientRect().left >= -2 }))).toEqual({ overflow: false, inViewport: true });
      expect(await page.evaluate(() => (window as Window & { auditXss?: boolean }).auditXss)).toBeUndefined();
      await expect(detail.getByRole('button', { name: 'Đóng hộp thoại' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(detail).toBeHidden(); await expect(button).toBeFocused();
      await expect(drawer).toBeVisible();
      await page.getByRole('button', { name: 'Đóng ngăn kéo' }).click();
    }
  });
}

test('filter/page state, backdrop, toast isolation and ordinary-role privacy', async ({ page }) => {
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
  await page.getByTestId('toast-viewport-top-right').getByRole('button', { name: 'Đóng thông báo', includeHidden: true }).click();
  await expect(detail).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(detail).toBeHidden();
  await expect(page.getByText(/Trang 2\/2/)).toBeVisible();
  await page.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Cập nhật món / topping' }).click();
  await expect.poll(() => requests.at(-1)).toContain('action=');
  await expect(page.getByText(/Trang 1\/2/)).toBeVisible();
  await page.getByRole('button', { name: 'Xem chi tiết' }).click();
  await page.getByRole('button', { name: 'Đóng hộp thoại' }).click();
  await page.getByRole('button', { name: 'Đóng ngăn kéo' }).click();
  const ordinaryUser = { ...MOCK_SUPER_ADMIN, isSuperAdmin: false, permissions: { ...defaultUserPermissions, ...MOCK_SUPER_ADMIN.permissions } };
  await page.route('**/api/v1/auth/refresh', (route) => route.fulfill({ json: { accessToken: 'ordinary-token', user: ordinaryUser } }));
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { accessToken: 'ordinary-token', user: ordinaryUser } }));
  await openHistory(page, '/menu');
  await expect(page.getByPlaceholder('Tìm theo tên, tài khoản hoặc nội dung...')).toBeVisible();
  await page.getByRole('button', { name: 'Xem chi tiết' }).click();
  await expect(page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true })).not.toContainText('Private device');
});

test('Touch shell history remains reachable', async ({ page }) => {
  await setupMockApi(page); await mockAudit(page);
  if (page.viewportSize()!.width < 768) {
    await page.goto('/pos/touch/menu');
    await expect(page.getByText('Màn POS cảm ứng dành cho màn hình ngang (từ 768px)')).toBeVisible();
    await page.setViewportSize({ width: 1180, height: 820 });
  }
  await openHistory(page, '/pos/touch/menu');
  await page.getByRole('button', { name: 'Xem chi tiết' }).click();
  await expect(page.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true })).toContainText(original);
  await page.getByRole('button', { name: 'Đóng hộp thoại' }).click();
  await expect(page.getByRole('button', { name: 'Xem chi tiết' })).toBeVisible();
});
