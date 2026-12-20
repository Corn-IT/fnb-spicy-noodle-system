import { expect, test } from '@playwright/test';

import { setupMockApi } from './fixtures/api-mock';

for (const viewport of [
  { width: 320, height: 568 },
  { width: 820, height: 1180 },
  { width: 1366, height: 768 },
]) {
  test(`shows the updated thermal slips at ${viewport.width}px`, async ({ page }, testInfo) => {
    await setupMockApi(page);
    await page.setViewportSize(viewport);
    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /Phiếu in/i }).click();

    await page.getByTestId('print-template-tab-kitchen').click();
    const kitchen = page.locator('[data-testid^="kitchen-ticket-page-"]').first();
    const table = kitchen.locator('[data-print-scale="1.25"]');
    await expect(table).toContainText('BÀN 05');
    await expect(table).toHaveAttribute('data-print-align', 'center');
    await expect(kitchen).toContainText('12:30:00 15/11/2026');
    await expect(kitchen).not.toContainText('Thời gian:');
    const sizes = await kitchen.evaluate((element) => ({
      heading: parseFloat(getComputedStyle(element.querySelector('[data-print-kind="heading"]')!).fontSize),
      table: parseFloat(getComputedStyle(element.querySelector('[data-print-scale="1.25"] span')!).fontSize),
      body: parseFloat(getComputedStyle(element.querySelector('[data-print-scale="0.85"]')!).fontSize),
    }));
    expect(sizes.body).toBeLessThan(sizes.table);
    expect(sizes.table).toBeLessThan(sizes.heading);
    if (testInfo.project.name === 'chromium-desktop' && viewport.width === 320) {
      await page.getByTestId('receipt-live-preview').screenshot({ path: testInfo.outputPath('kitchen-preview-320.png') });
    }

    for (const [tab, slipId, contactId, inoutId] of [
      ['official', 'official-receipt-slip', 'official-receipt-contact', 'official-receipt-inout'],
      ['provisional', 'provisional-vietqr-slip', 'provisional-receipt-contact', 'provisional-receipt-inout'],
    ] as const) {
      await page.getByTestId(`print-template-tab-${tab}`).click();
      const slip = page.getByTestId(slipId);
      await expect(slip.getByTestId(inoutId)).toContainText('Vào: 11:00:00 - Ra: 12:30:00 - 15/11/2026');
      await expect(slip.getByTestId(inoutId).locator('> div').first()).toHaveAttribute('data-print-scale', '0.9');
      await expect(slip).not.toContainText('Giờ vào');
      await expect(slip).not.toContainText('Giờ ra');
      await expect(slip).not.toContainText('Ngày:');
      await expect(slip.getByTestId(contactId)).toContainText('| ĐT:');
      await expect(slip.getByTestId(contactId)).not.toContainText('ĐC: ĐC:');
      if (testInfo.project.name === 'chromium-desktop' && viewport.width === 320) {
        await page.getByTestId('receipt-live-preview').screenshot({ path: testInfo.outputPath(`${tab}-preview-320.png`) });
      }
      if (testInfo.project.name === 'chromium-desktop' && viewport.width === 1366) {
        await page.getByTestId('receipt-live-preview').screenshot({ path: testInfo.outputPath(`${tab}-preview-1366.png`) });
      }
    }
  });
}
