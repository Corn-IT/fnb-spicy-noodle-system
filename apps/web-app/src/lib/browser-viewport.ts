const BRAVE_ANDROID_TOOLBAR_RESERVE_PX = 72;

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

  const update = () => {
    const layoutHeight = window.innerHeight;
    const visualInset = viewport && Math.abs(viewport.scale - 1) < 0.01
      ? Math.max(0, layoutHeight - Math.floor(viewport.height + viewport.offsetTop + 0.5))
      : 0;
    const toolbarReserve = isBraveAndroid && !appMode.matches && !browser.standalone
      ? BRAVE_ANDROID_TOOLBAR_RESERVE_PX
      : 0;
    const inset = Math.max(visualInset, toolbarReserve);
    const edge = layoutHeight - inset;

    if (inset === previousInset && (!inset || edge === previousEdge)) return;
    previousInset = inset;
    previousEdge = edge;
    root.toggleAttribute('data-browser-bottom-inset', inset > 0);
    if (inset > 0) {
      root.style.setProperty('--browser-bottom-inset', `${inset}px`);
      root.style.setProperty('--browser-viewport-bottom', `${edge}px`);
    } else {
      root.style.removeProperty('--browser-bottom-inset');
      root.style.removeProperty('--browser-viewport-bottom');
    }
  };

  window.addEventListener('resize', update);
  viewport?.addEventListener('resize', update);
  viewport?.addEventListener('scroll', update);
  appMode.addEventListener('change', update);
  update();

  // Brave can report the same height across all viewport APIs while its bottom toolbar
  // overlays the page on first navigation. Reserve space in Android browser tabs only.
  // https://github.com/brave/brave-browser/issues/59940
  if (/Android/i.test(browser.userAgent)) {
    void browser.brave?.isBrave?.().then((isBrave) => {
      isBraveAndroid = isBrave;
      update();
    }).catch(() => {});
  }
}
