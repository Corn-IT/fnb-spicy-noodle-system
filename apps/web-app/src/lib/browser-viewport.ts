const BRAVE_ANDROID_UNREPORTED_TOOLBAR_PX = 64;

export function trackBrowserViewport() {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const appMode = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)');
  const browser = navigator as Navigator & {
    brave?: { isBrave?: () => Promise<boolean> };
    standalone?: boolean;
  };
  let isBraveAndroid = false;
  let previousInset = 0;
  let previousEdge = 0;
  let previousFallback = 0;

  const update = () => {
    const layoutHeight = window.innerHeight;
    const reportedInset = viewport && Math.abs(viewport.scale - 1) < 0.01
      ? Math.max(0, layoutHeight - Math.floor(viewport.height + viewport.offsetTop + 0.5))
      : 0;
    // Ignore a one-pixel discrepancy between integer and fractional viewport measurements.
    const visualInset = reportedInset > 1 ? reportedInset : 0;
    const toolbarFallback = visualInset === 0 && isBraveAndroid && !appMode.matches && !browser.standalone
      ? BRAVE_ANDROID_UNREPORTED_TOOLBAR_PX
      : 0;
    const inset = visualInset + toolbarFallback;
    const edge = layoutHeight - inset;

    if (inset === previousInset && toolbarFallback === previousFallback && (!inset || edge === previousEdge)) return;
    previousInset = inset;
    previousEdge = edge;
    previousFallback = toolbarFallback;
    root.toggleAttribute('data-browser-bottom-inset', inset > 0);
    root.style.setProperty('--browser-visual-inset', `${visualInset}px`);
    root.style.setProperty('--browser-toolbar-fallback', `${toolbarFallback}px`);
    if (inset > 0) root.style.setProperty('--browser-viewport-bottom', `${edge}px`);
    else root.style.removeProperty('--browser-viewport-bottom');
  };

  window.addEventListener('resize', update);
  viewport?.addEventListener('resize', update);
  viewport?.addEventListener('scroll', update);
  appMode.addEventListener('change', update);
  update();

  // Brave can report the same height across all viewport APIs while its bottom toolbar
  // overlays the page on first navigation. Use the estimate only when no inset is reported.
  // https://github.com/brave/brave-browser/issues/59940
  if (/Android/i.test(browser.userAgent)) {
    void browser.brave?.isBrave?.().catch(() => false).then((isBrave) => {
      isBraveAndroid = isBrave;
      update();
    });
  }
}
