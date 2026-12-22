import { expect, test } from '@playwright/test';
import { setupMockApi } from './fixtures/api-mock';

test.describe('QR Voice & TTS Hybrid Resilience (Cross-Browser)', () => {
  test('plays static whole-sentence MP3s for default templates, enforces 60s Cloud TTS cooldown on 503, and avoids horizontal overflow', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const staticPhraseRequests: Array<{ url: string; status: number; contentType: string }> = [];
    const cloudTtsRequests: Array<{ url: string; status: number }> = [];
    const fallbackClipRequests: string[] = [];

    await setupMockApi(page);

    await page.route('**/api/v1/public/tts**', async (route) => {
      cloudTtsRequests.push({ url: route.request().url(), status: 503 });
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 503,
          error: 'Service Unavailable',
          code: 'TTS_UPSTREAM_UNAVAILABLE',
          message: 'Không thể kết nối dịch vụ tổng hợp giọng nói trực tuyến',
        }),
      });
    });

    page.on('response', (res) => {
      const url = res.url();
      if (url.includes('/audio/vi/phrases/')) {
        staticPhraseRequests.push({
          url,
          status: res.status(),
          contentType: res.headers()['content-type'] ?? '',
        });
      } else if (url.includes('/audio/vi/') && !url.includes('/phrases/')) {
        fallbackClipRequests.push(url);
      }
    });

    await page.goto('/settings');
    const notificationsTab = page.getByRole('tab', { name: 'Thông báo' });
    await expect(notificationsTab).toBeVisible({ timeout: 15_000 });
    await notificationsTab.click();
    const card = page.getByTestId('voice-announcer-settings-card');
    await expect(card).toBeVisible({ timeout: 15_000 });

    // Responsive check: no horizontal overflow on the page or voice settings card
    const hasOverflow = await page.evaluate(() => {
      const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
      const el = document.querySelector('[data-testid="voice-announcer-settings-card"]');
      const cardOverflow = el ? el.scrollWidth > el.clientWidth + 1 : false;
      return { docOverflow, cardOverflow };
    });
    expect(hasOverflow).toEqual({ docOverflow: false, cardOverflow: false });

    // 1. Default templates ("Đơn mới", "Gọi thêm", "Nhắc lại") -> static whole-sentence MP3s, 0 Cloud TTS calls
    await page.getByTestId('voice-settings-test-new-btn').click();
    await expect
      .poll(() => staticPhraseRequests.some((r) => r.url.includes('/audio/vi/phrases/ban-05-new.mp3')), {
        timeout: 10_000,
      })
      .toBe(true);

    const addonBtn = page.getByTestId('voice-settings-test-addon-btn');
    if (await addonBtn.isVisible().catch(() => false)) {
      await addonBtn.click();
      await expect
        .poll(() => staticPhraseRequests.some((r) => r.url.includes('/audio/vi/phrases/ban-05-addon.mp3')), {
          timeout: 10_000,
        })
        .toBe(true);
    }

    const reminderBtn = page.getByTestId('voice-settings-test-new-reminder-btn');
    if (await reminderBtn.isVisible().catch(() => false)) {
      await reminderBtn.click();
      await expect
        .poll(
          () => staticPhraseRequests.some((r) => r.url.includes('/audio/vi/phrases/ban-05-new-reminder.mp3')),
          { timeout: 10_000 },
        )
        .toBe(true);
    }

    for (const req of staticPhraseRequests) {
      expect(req.status).toBe(200);
      expect(req.contentType).toContain('audio/');
    }
    expect(cloudTtsRequests).toHaveLength(0);

    // 2. Customized template with 503 Cloud TTS -> triggers 2 attempts, falls back to spliced MP3s,
    //    and 3rd click inside 60s skips Cloud TTS entirely (client circuit cooldown).
    const input = page.getByTestId('voice-new-order-template-input');
    await input.fill('Chú ý: {tableLabel} vừa đặt món A');
    await page.getByTestId('voice-settings-test-new-btn').click();
    await expect.poll(() => cloudTtsRequests.length, { timeout: 10_000 }).toBe(1);
    await expect
      .poll(() => fallbackClipRequests.some((u) => u.includes('/audio/vi/ban.mp3')), { timeout: 10_000 })
      .toBe(true);

    await input.fill('Chú ý: {tableLabel} vừa đặt món B');
    await page.getByTestId('voice-settings-test-new-btn').click();
    await expect.poll(() => cloudTtsRequests.length, { timeout: 10_000 }).toBe(2);

    // 3rd click inside 60s cooldown must NOT hit /api/v1/public/tts again
    await input.fill('Chú ý: {tableLabel} vừa đặt món C');
    await page.getByTestId('voice-settings-test-new-btn').click();
    await page.waitForTimeout(800);
    expect(cloudTtsRequests).toHaveLength(2);
    expect(pageErrors).toEqual([]);
  });
});
