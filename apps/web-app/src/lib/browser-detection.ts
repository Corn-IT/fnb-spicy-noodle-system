/**
 * Detects a concise, human-readable browser + OS label (max 64 chars) across Android & iOS,
 * including Vietnamese/regional browsers and in-app WebViews (Zalo, Cốc Cốc, Brave, Opera,
 * Samsung Internet, HeyTapBrowser, MIUI, Facebook/Messenger, Chrome iOS, Firefox iOS).
 */
export function detectBrowserLabel(userAgent?: string): string {
  const source =
    userAgent !== undefined
      ? userAgent
      : typeof navigator !== 'undefined'
        ? (navigator.userAgent ?? '')
        : '';

  if (!source.trim()) return 'Unknown';

  const osTag = /iPhone|iPad|iPod/i.test(source)
    ? 'iOS'
    : /Android/i.test(source)
      ? 'Android'
      : '';

  let label = 'Unknown';
  let match: RegExpMatchArray | null = null;

  if ((match = source.match(/Zalo(?:[\s/]+(?:android|ios))?\/([\d.]+)/i))) {
    label = `Zalo/${match[1]}`;
  } else if (/Zalo/i.test(source)) {
    label = 'Zalo';
  } else if ((match = source.match(/coc_coc_browser\/([\d.]+)/i))) {
    label = `CocCoc/${match[1]}`;
  } else if ((match = source.match(/Brave\/([\d.]+)/i))) {
    label = `Brave/${match[1]}`;
  } else if ((match = source.match(/(?:OPR|OPiOS|Opera)\/([\d.]+)/i))) {
    label = `Opera/${match[1]}`;
  } else if ((match = source.match(/SamsungBrowser\/([\d.]+)/i))) {
    label = `SamsungBrowser/${match[1]}`;
  } else if ((match = source.match(/HeyTapBrowser\/([\d.]+)/i))) {
    label = `HeyTapBrowser/${match[1]}`;
  } else if ((match = source.match(/MiuiBrowser\/([\d.]+)/i))) {
    label = `MiuiBrowser/${match[1]}`;
  } else if ((match = source.match(/(?:FBAV|FBIOS)\/([\d.]+)/i)) || /FBAN|FB_IAB/i.test(source)) {
    label = match ? `Facebook/${match[1]}` : 'Facebook';
  } else if ((match = source.match(/CriOS\/([\d.]+)/i))) {
    label = `Chrome/${match[1]}`;
  } else if ((match = source.match(/FxiOS\/([\d.]+)/i))) {
    label = `Firefox/${match[1]}`;
  } else if ((match = source.match(/(?:Edg|EdgA|EdgiOS)\/([\d.]+)/i))) {
    label = `Edge/${match[1]}`;
  } else if ((match = source.match(/Firefox\/([\d.]+)/i))) {
    label = `Firefox/${match[1]}`;
  } else if ((match = source.match(/Chrome\/([\d.]+)/i))) {
    label = `Chrome/${match[1]}`;
  } else if ((match = source.match(/Version\/([\d.]+).*Safari/i))) {
    label = `Safari/${match[1]}`;
  } else if ((match = source.match(/Safari\/([\d.]+)/i))) {
    label = `Safari/${match[1]}`;
  }

  if (osTag && label.length + osTag.length + 3 <= 64) {
    return `${label} (${osTag})`;
  }
  return label.slice(0, 64);
}
