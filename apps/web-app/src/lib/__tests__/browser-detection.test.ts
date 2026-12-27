import { describe, expect, it } from 'vitest';

import { detectBrowserLabel } from '@/lib/browser-detection';

describe('detectBrowserLabel', () => {
  it('identifies iOS, Android, regional browsers, and in-app WebViews accurately', () => {
    const cases: Array<[string, string]> = [
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 12_5_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1.2 Mobile/15E148 Safari/604.1',
        'Safari/12.1.2 (iOS)',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
        'Safari/18.6 (iOS)',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 26_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/159.0.8154.57 Mobile/15E148 Safari/604.1',
        'Chrome/159.0.8154.57 (iOS)',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/124.0 Mobile/15E148 Safari/605.1.15',
        'Firefox/124.0 (iOS)',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) OPiOS/4.5.0 Mobile/15E148 Safari/605.1.15',
        'Opera/4.5.0 (iOS)',
      ],
      [
        'Mozilla/5.0 (Linux; Android 17; ) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36 Zalo android/261201901',
        'Zalo/261201901 (Android)',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 Zalo/261201901',
        'Zalo/261201901 (iOS)',
      ],
      [
        'Mozilla/5.0 (Linux; Android 13; SM-A536E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36 coc_coc_browser/114.0.120',
        'CocCoc/114.0.120 (Android)',
      ],
      [
        'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Brave/1.64.0 Chrome/123.0.0.0 Mobile Safari/537.36',
        'Brave/1.64.0 (Android)',
      ],
      [
        'Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 OPR/79.2.4195.76400',
        'Opera/79.2.4195.76400 (Android)',
      ],
      [
        'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
        'SamsungBrowser/23.0 (Android)',
      ],
      [
        'Mozilla/5.0 (Linux; U; Android 11; vi-vn; CPH2239) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.5970.168 Mobile Safari/537.36 HeyTapBrowser/45.15.2.1',
        'HeyTapBrowser/45.15.2.1 (Android)',
      ],
      [
        'Mozilla/5.0 (Linux; U; Android 12; Redmi Note 11) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.127 Mobile Safari/537.36 XiaoMi/MiuiBrowser/13.28.0',
        'MiuiBrowser/13.28.0 (Android)',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 [FBAN/FBIOS;FBAV/445.0.0.30.115;]',
        'Facebook/445.0.0.30.115 (iOS)',
      ],
      [
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 EdgA/124.0.2478.62',
        'Edge/124.0.2478.62 (Android)',
      ],
      [
        'Mozilla/5.0 (Android 13; Mobile; rv:124.0) Gecko/124.0 Firefox/124.0',
        'Firefox/124.0 (Android)',
      ],
    ];

    for (const [ua, expected] of cases) {
      expect(detectBrowserLabel(ua)).toBe(expected);
    }
  });

  it('handles empty and oversized user-agent strings safely within 64 chars', () => {
    expect(detectBrowserLabel('')).toBe('Unknown');
    expect(detectBrowserLabel('   ')).toBe('Unknown');
    const oversized = `Chrome/${'9'.repeat(600)} Mobile Android`;
    expect(detectBrowserLabel(oversized).length).toBeLessThanOrEqual(64);
  });
});
