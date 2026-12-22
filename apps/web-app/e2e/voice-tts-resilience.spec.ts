import { expect, test } from '@playwright/test';
import { setupMockApi } from './fixtures/api-mock';

test.describe('Voice & TTS Hybrid Resilience', () => {
  test('plays pre-generated whole-sentence MP3 for default template with zero /public/tts calls, and falls back gracefully on 503 for custom text', async ({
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

    // 1. Default template ("Bàn 5 có đơn mới") -> hits static whole-sentence MP3, 0 Cloud TTS calls
    await page.getByTestId('voice-settings-test-new-btn').click();
    await expect
      .poll(() => staticPhraseRequests.length, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);
    expect(staticPhraseRequests[0]?.url).toContain('/audio/vi/phrases/ban-05-new.mp3');
    expect(staticPhraseRequests[0]?.status).toBe(200);
    expect(staticPhraseRequests[0]?.contentType).toContain('audio/');
    expect(cloudTtsRequests).toHaveLength(0);

    // 2. Customized template -> calls /api/v1/public/tts, handles 503 gracefully without crashing
    const input = page.getByTestId('voice-new-order-template-input');
    await input.fill('Chú ý: {tableLabel} vừa đặt món');
    await page.getByTestId('voice-settings-test-new-btn').click();

    await expect
      .poll(() => cloudTtsRequests.length, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);
    await expect
      .poll(() => fallbackClipRequests.some((u) => u.includes('/audio/vi/ban.mp3')), { timeout: 10_000 })
      .toBe(true);
    expect(pageErrors).toEqual([]);
  });
});
