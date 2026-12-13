export function trackBrowserViewport(): () => void {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.setAttribute('data-browser-viewport-probe', 'true');
  probe.style.cssText =
    'position:fixed;left:0;bottom:0;width:0;height:0;pointer-events:none;visibility:hidden;z-index:-1;';
  (document.body ?? root).appendChild(probe);

  let previousInset = 0;
  let previousEdge = 0;

  const update = () => {
    const layoutHeight = window.innerHeight;
    const probeBottom = probe.getBoundingClientRect().bottom;
    const fixedBottom = probeBottom > 0 ? probeBottom : layoutHeight;
    const reportedInset =
      viewport && Math.abs(viewport.scale - 1) < 0.01
        ? Math.max(0, Math.round(fixedBottom - Math.floor(viewport.height + viewport.offsetTop + 0.5)))
        : 0;
    // Ignore a one-pixel discrepancy between integer and fractional viewport measurements.
    const visualInset = reportedInset > 1 ? reportedInset : 0;
    const edge = Math.max(0, Math.round(fixedBottom - visualInset));

    if (visualInset === previousInset && (!visualInset || edge === previousEdge)) return;
    previousInset = visualInset;
    previousEdge = edge;
    root.toggleAttribute('data-browser-bottom-inset', visualInset > 0);
    root.style.setProperty('--browser-visual-inset', `${visualInset}px`);
    if (visualInset > 0) root.style.setProperty('--browser-viewport-bottom', `${edge}px`);
    else root.style.removeProperty('--browser-viewport-bottom');
  };

  window.addEventListener('resize', update);
  viewport?.addEventListener('resize', update);
  viewport?.addEventListener('scroll', update);
  update();

  return () => {
    window.removeEventListener('resize', update);
    viewport?.removeEventListener('resize', update);
    viewport?.removeEventListener('scroll', update);
    probe.remove();
    root.removeAttribute('data-browser-bottom-inset');
    root.style.removeProperty('--browser-visual-inset');
    root.style.removeProperty('--browser-viewport-bottom');
  };
}
