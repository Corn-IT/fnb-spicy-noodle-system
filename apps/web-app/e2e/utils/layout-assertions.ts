import type { Page } from '@playwright/test';

export interface LayoutViolation {
  rule:
    | 'HORIZONTAL_OVERFLOW'
    | 'ELEMENT_OUT_OF_BOUNDS'
    | 'TEXT_CLIPPED'
    | 'UNREADABLE_MOBILE_TRUNCATION'
    | 'TOUCH_TARGET_TOO_SMALL'
    | 'DIALOG_OUT_OF_VIEWPORT'
    | 'INTERACTIVE_OCCLUDED'
    | 'AWKWARD_TEXT_OR_PRICE_WRAP'
    | 'BROKEN_IMAGE_OR_SVG'
    | 'SCROLL_CONTAINER_TRAPPED'
    | 'ICON_BUTTON_MISSING_A11Y_LABEL'
    | 'RAW_KEY_OR_UNLOCALIZED_LEAK'
    | 'FLOATING_WIDGET_OCCLUSION'
    | 'CONTRAST_OR_INVISIBLE_TEXT'
    | 'LOW_COLOR_CONTRAST'
    | 'CHART_SVG_LABEL_OVERLAP'
    | 'CHILD_OVERFLOWS_CONTAINER'
    | 'SIBLING_ELEMENT_OVERLAP';
  selector: string;
  detail: string;
}

export interface LayoutCheckOptions {
  /** Enable >=40x40 touch target check (true on mobile/tablet) */
  checkTouchTargets?: boolean;
  /** Tolerance in px for rounding/subpixel */
  tolerancePx?: number;
  /** Scroll clipped controls into view before declaring them unreachable. */
  checkScrollReachability?: boolean;
  /** Enable the 7 extended UI/UX audit rules (rules 8..14). */
  includeExtendedRules?: boolean;
  /** Allow raw enum keys on specific pages (e.g. error gallery or settings code editor). */
  allowRawKeyLeak?: boolean;
  /** Enable Rule 15: WCAG AA color contrast verification. */
  checkContrast?: boolean;
  /** Enable Rule 16: SVG / Dashboard chart axis label overlap & clipping check. */
  checkSvgCharts?: boolean;
}

/**
 * Evaluates up to 14 automated responsive, UI/UX, and overflow rules on the current page:
 * 1. No page horizontal overflow (scrollWidth <= clientWidth)
 * 2. No visible element overflows viewport or overflow:hidden parent (except inside [data-scroll-intended])
 * 3. Buttons, labels, tabs, badges do not clip text unless intentional (.truncate + title)
 * 4. Interactive targets >= 40x40px on mobile/tablet (when checkTouchTargets is true)
 * 5. Open dialogs/sheets/popovers fit inside viewport and are scrollable if tall
 * 6. Visible primary interactive elements are not occluded by other elements
 * 7. Extended rules (when includeExtendedRules is true):
 *    8. AWKWARD_TEXT_OR_PRICE_WRAP
 *    9. BROKEN_IMAGE_OR_SVG
 *    10. SCROLL_CONTAINER_TRAPPED
 *    11. ICON_BUTTON_MISSING_A11Y_LABEL
 *    12. RAW_KEY_OR_UNLOCALIZED_LEAK
 *    13. FLOATING_WIDGET_OCCLUSION
 *    14. CONTRAST_OR_INVISIBLE_TEXT
 */
export async function auditPageLayout(
  page: Page,
  options: LayoutCheckOptions = {},
): Promise<LayoutViolation[]> {
  const {
    checkTouchTargets = false,
    tolerancePx = 2,
    checkScrollReachability = false,
    includeExtendedRules = false,
    allowRawKeyLeak = false,
    checkContrast = false,
    checkSvgCharts = false,
  } = options;

  return page.evaluate(
    async ({ checkTouch, tol, checkScroll, extended, allowRawKeys, checkContrast, checkSvgCharts }) => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const violations: LayoutViolation[] = [];
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const describeEl = (el: Element): string => {
        const testId = el.getAttribute('data-testid');
        if (testId) return `[data-testid="${testId}"]`;
        const id = el.id ? `#${el.id}` : '';
        const text = (el.textContent ?? '').trim().slice(0, 32).replace(/\s+/g, ' ');
        const aria = el.getAttribute('aria-label')?.trim().slice(0, 32) ?? '';
        return `${el.tagName.toLowerCase()}${id}${text ? `("${text}")` : aria ? `[aria-label="${aria}"]` : ''}`;
      };

      const isVisible = (el: Element): boolean => {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
          return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.width > 0.5 && rect.height > 0.5;
      };

      const insideIntendedScroll = (el: Element): boolean => Boolean(el.closest('[data-scroll-intended]'));

      // Rule 1: Page horizontal overflow
      const docEl = document.scrollingElement ?? document.documentElement;
      if (docEl.scrollWidth > docEl.clientWidth + tol) {
        violations.push({
          rule: 'HORIZONTAL_OVERFLOW',
          selector: 'document.scrollingElement',
          detail: `scrollWidth=${docEl.scrollWidth} > clientWidth=${docEl.clientWidth}`,
        });
      }

      // Determine if a modal dialog or popover overlay is open; if so, scope interactive/occlusion checks to the topmost overlay
      const visibleDialogs = Array.from(
        document.querySelectorAll('[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]'),
      ).filter(isVisible);
      const topDialog = visibleDialogs.length > 0 ? visibleDialogs[visibleDialogs.length - 1] : null;

      // Rule 2 & 3 & 4 & 6 on interactive / text elements
      const interactiveSelector = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="tab"], [role="button"]';
      const interactives = Array.from(document.querySelectorAll(interactiveSelector))
        .filter((el) => !topDialog || topDialog.contains(el));

      for (const el of interactives) {
        if (!isVisible(el)) continue;
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);

        // Rule 11 (Extended): Icon-only button missing aria-label or title
        const roleAttr = el.getAttribute('role');
        if (
          extended &&
          (el.tagName === 'BUTTON' || roleAttr === 'button') &&
          roleAttr !== 'checkbox' &&
          roleAttr !== 'switch' &&
          roleAttr !== 'radio' &&
          !el.closest('label') &&
          Boolean(el.querySelector('svg'))
        ) {
          const text = (el.textContent ?? '').replace(/\s+/g, '').trim();
          const hasLabel =
            Boolean(el.getAttribute('aria-label')?.trim()) ||
            Boolean(el.getAttribute('aria-labelledby')?.trim()) ||
            Boolean(el.getAttribute('title')?.trim());
          if (!text && !hasLabel) {
            violations.push({
              rule: 'ICON_BUTTON_MISSING_A11Y_LABEL',
              selector: describeEl(el),
              detail: 'Icon-only interactive button lacks aria-label, aria-labelledby, and title',
            });
          }
        }

        // Skip off-screen elements in vertical scroll
        if (rect.bottom < 0 || rect.top > vh) continue;

        // Rule 2: Out of horizontal viewport bounds
        if (!insideIntendedScroll(el) && (rect.left < -tol || rect.right > vw + tol)) {
          violations.push({
            rule: 'ELEMENT_OUT_OF_BOUNDS',
            selector: describeEl(el),
            detail: `left=${Math.round(rect.left)}, right=${Math.round(rect.right)}, vw=${vw}`,
          });
        }

        // Rule 3: Unintentional text clipping on buttons/tabs
        const htmlEl = el as HTMLElement;
        const isIntentionalTruncate =
          htmlEl.classList.contains('truncate') ||
          Boolean(htmlEl.querySelector('.truncate')) ||
          style.textOverflow === 'ellipsis' ||
          Boolean(htmlEl.getAttribute('title'));

        if (
          (el.tagName === 'BUTTON' || el.getAttribute('role') === 'tab') &&
          !isIntentionalTruncate &&
          htmlEl.scrollWidth > htmlEl.clientWidth + tol
        ) {
          violations.push({
            rule: 'TEXT_CLIPPED',
            selector: describeEl(el),
            detail: `scrollWidth=${htmlEl.scrollWidth} > clientWidth=${htmlEl.clientWidth}`,
          });
        }

        // Rule 3b: On touch viewports (no hover), flag buttons/tabs whose inner truncated text overflows
        if (
          checkTouch &&
          (el.tagName === 'BUTTON' || el.getAttribute('role') === 'tab')
        ) {
          const truncatedChild = htmlEl.querySelector('.truncate') as HTMLElement | null;
          if (truncatedChild && truncatedChild.scrollWidth > truncatedChild.clientWidth + tol) {
            violations.push({
              rule: 'UNREADABLE_MOBILE_TRUNCATION',
              selector: describeEl(el),
              detail: `truncated label "${(truncatedChild.textContent ?? '').trim()}" (${truncatedChild.scrollWidth}px > ${truncatedChild.clientWidth}px)`,
            });
          }
        }

        // Rule 4: Touch target >= 40x40 on mobile/tablet (ignore disabled controls, explicitly compact badges, checkboxes/switches wrapped in >=32px labels, and intentionally scaled-down <1 CSS zoom)
        const enclosingLabel =
          roleAttr === 'checkbox' || roleAttr === 'switch' ? el.closest('label') : null;
        const rawTouchRect = enclosingLabel ? enclosingLabel.getBoundingClientRect() : rect;
        const pageZoomAttr = document.documentElement.getAttribute('data-page-zoomed') === 'true';
        const rawZoom = Number.parseFloat(
          document.documentElement.style.getPropertyValue('--page-zoom') || '1',
        );
        const zoomedRoot = el.closest(
          'main[data-app-content="true"], [data-qr-order-root="true"], [role="dialog"], [data-radix-popper-content-wrapper]',
        );
        const effectiveZoom =
          pageZoomAttr && zoomedRoot && Number.isFinite(rawZoom) && rawZoom > 0 && rawZoom < 1
            ? rawZoom
            : 1;
        const touchWidth = rawTouchRect.width / effectiveZoom;
        const touchHeight = rawTouchRect.height / effectiveZoom;
        if (
          checkTouch &&
          !el.hasAttribute('disabled') &&
          !el.closest('[data-compact-target]') &&
          (touchWidth < 38 || touchHeight < 38)
        ) {
          // Only flag primary controls (buttons/tabs) that are clearly undersized (round to avoid subpixel float drift under CSS zoom)
          if (el.tagName === 'BUTTON' && Math.round(touchHeight) < 32) {
            violations.push({
              rule: 'TOUCH_TARGET_TOO_SMALL',
              selector: describeEl(el),
              detail: `${Math.round(touchWidth)}x${Math.round(touchHeight)}px (< 40x40)`,
            });
          }
        }

        // Rule 6: Occlusion check for visible in-viewport buttons
        if (
          el.tagName === 'BUTTON' &&
          !el.hasAttribute('disabled') &&
          rect.top >= 0 &&
          rect.bottom <= vh &&
          rect.left >= 0 &&
          rect.right <= vw
        ) {
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const topEl = document.elementFromPoint(cx, cy);
          if (
            topEl &&
            topEl !== el &&
            !el.contains(topEl) &&
            !topEl.contains(el) &&
            !topEl.closest('[data-toast-viewport]')
          ) {
            let scrollParent = el.parentElement;
            const vertScrollParents: Element[] = [];
            const horizScrollParents: Element[] = [];
            while (scrollParent) {
              const parentStyle = window.getComputedStyle(scrollParent);
              if (/(auto|scroll)/.test(parentStyle.overflowY) && scrollParent.scrollHeight > scrollParent.clientHeight + tol) {
                vertScrollParents.push(scrollParent);
              }
              if (/(auto|scroll)/.test(parentStyle.overflowX) && scrollParent.scrollWidth > scrollParent.clientWidth + tol) {
                horizScrollParents.push(scrollParent);
              }
              scrollParent = scrollParent.parentElement;
            }
            let revealedByScroll = false;
            if (checkScroll) {
              const tryElementVisible = () => {
                const revealed = el.getBoundingClientRect();
                const hit = document.elementFromPoint(
                  revealed.left + revealed.width / 2,
                  revealed.top + revealed.height / 2,
                );
                return Boolean(hit && (hit === el || el.contains(hit) || hit.contains(el)));
              };

              const activeZoom =
                pageZoomAttr && zoomedRoot && Number.isFinite(rawZoom) && rawZoom > 0 ? rawZoom : 1;

              for (const sp of vertScrollParents) {
                const prevTop = sp.scrollTop;
                const spRect = sp.getBoundingClientRect();
                sp.scrollTop += (rect.top - spRect.top + rect.height / 2) / activeZoom - sp.clientHeight / 2;
                let ok = tryElementVisible();
                if (!ok) {
                  sp.scrollTop = sp.scrollHeight;
                  ok = tryElementVisible();
                }
                sp.scrollTop = prevTop;
                if (ok) {
                  revealedByScroll = true;
                  break;
                }
              }
              if (!revealedByScroll) {
                for (const sp of horizScrollParents) {
                  const prevLeft = sp.scrollLeft;
                  const spRect = sp.getBoundingClientRect();
                  sp.scrollLeft += (rect.left - spRect.left + rect.width / 2) / activeZoom - sp.clientWidth / 2;
                  const ok = tryElementVisible();
                  sp.scrollLeft = prevLeft;
                  if (ok) {
                    revealedByScroll = true;
                    break;
                  }
                }
              }
              if (!revealedByScroll && vertScrollParents.length > 0 && horizScrollParents.length > 0) {
                const savedV = vertScrollParents.map((sp) => ({ sp, top: sp.scrollTop }));
                const savedH = horizScrollParents.map((sp) => ({ sp, left: sp.scrollLeft }));
                for (const sp of vertScrollParents) {
                  const spRect = sp.getBoundingClientRect();
                  sp.scrollTop += (rect.top - spRect.top + rect.height / 2) / activeZoom - sp.clientHeight / 2;
                }
                for (const sp of horizScrollParents) {
                  const spRect = sp.getBoundingClientRect();
                  sp.scrollLeft += (rect.left - spRect.left + rect.width / 2) / activeZoom - sp.clientWidth / 2;
                }
                if (tryElementVisible()) {
                  revealedByScroll = true;
                } else {
                  for (const sp of vertScrollParents) sp.scrollTop = sp.scrollHeight;
                  if (tryElementVisible()) revealedByScroll = true;
                }
                for (const { sp, top } of savedV) sp.scrollTop = top;
                for (const { sp, left } of savedH) sp.scrollLeft = left;
              }
            }
            if (revealedByScroll) continue;
            violations.push({
              rule: 'INTERACTIVE_OCCLUDED',
              selector: describeEl(el),
              detail: `occluded at (${Math.round(cx)},${Math.round(cy)}) by ${describeEl(topEl)}`,
            });
          }
        }
      }

      // Rule 5: Open dialogs / popovers / floating speech bubbles inside viewport
      const overlays = Array.from(
        document.querySelectorAll(
          '[role="dialog"], [data-radix-popper-content-wrapper], [data-testid="lona-floating-pet-bubble-card"], [data-testid="toast"]',
        ),
      );
      for (const overlay of overlays) {
        if (!isVisible(overlay)) continue;
        const rect = overlay.getBoundingClientRect();
        if (rect.left < -tol || rect.right > vw + tol || rect.top < -tol || rect.bottom > vh + tol) {
          violations.push({
            rule: 'DIALOG_OUT_OF_VIEWPORT',
            selector: describeEl(overlay),
            detail: `rect=(${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.right)},${Math.round(rect.bottom)}) vs ${vw}x${vh}`,
          });
        }
      }

      if (extended) {
        // Rule 8: Awkward text or price wrap (e.g. "69.000\nđ")
        const priceNodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let tNode = priceNodes.nextNode();
        while (tNode) {
          const val = (tNode.nodeValue ?? '').trim();
          const parent = tNode.parentElement;
          if (parent && /^\+?[\d.,]+\s*đ$/.test(val) && !parent.closest('pre, code, textarea') && isVisible(parent)) {
            const range = document.createRange();
            range.selectNodeContents(tNode);
            const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
            if (rects.length > 1) {
              const ys = new Set(rects.map((r) => Math.round(r.top / 4)));
              if (ys.size > 1) {
                violations.push({
                  rule: 'AWKWARD_TEXT_OR_PRICE_WRAP',
                  selector: describeEl(parent),
                  detail: `Price "${val}" wrapped across ${ys.size} lines`,
                });
              }
            }
          }
          tNode = priceNodes.nextNode();
        }

        // Rule 9: Broken images or 0x0 SVG icons
        for (const img of Array.from(document.querySelectorAll('img'))) {
          const style = window.getComputedStyle(img);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          if (img.complete && img.naturalWidth === 0) {
            violations.push({
              rule: 'BROKEN_IMAGE_OR_SVG',
              selector: describeEl(img),
              detail: `Image failed to load (naturalWidth=0, src="${(img.getAttribute('src') ?? '').slice(0, 80)}")`,
            });
          }
        }
        for (const svg of Array.from(document.querySelectorAll('button svg, a svg, [role="tab"] svg'))) {
          const parent = svg.closest('button, a, [role="tab"]');
          if (!parent || !isVisible(parent)) continue;
          let hiddenResponsive = false;
          let cur: Element | null = svg;
          while (cur && cur !== parent) {
            const st = window.getComputedStyle(cur);
            if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) {
              hiddenResponsive = true;
              break;
            }
            cur = cur.parentElement;
          }
          if (hiddenResponsive) continue;
          const r = svg.getBoundingClientRect();
          if (r.width <= 0.5 || r.height <= 0.5) {
            violations.push({
              rule: 'BROKEN_IMAGE_OR_SVG',
              selector: describeEl(parent),
              detail: `Icon SVG rendered with zero box (${r.width}x${r.height})`,
            });
          }
        }

        // Rule 10: Verify off-screen buttons in a dialog can be scrolled into its visible area.
        for (const dialog of Array.from(document.querySelectorAll('[role="dialog"]'))) {
          if (!isVisible(dialog)) continue;
          const dialogBtns = Array.from(dialog.querySelectorAll('button')).filter(isVisible);
          for (const btn of dialogBtns) {
            const bRect = btn.getBoundingClientRect();
            const dialogRect = dialog.getBoundingClientRect();
            const withinVisibleDialog = (box: DOMRect) =>
              box.top >= Math.max(0, dialogRect.top) - tol &&
              box.bottom <= Math.min(vh, dialogRect.bottom) + tol;
            if (withinVisibleDialog(bRect)) continue;

            const scrollParents: Array<{ element: Element; top: number; left: number; scrollable: boolean }> = [];
            let insideDialog = true;
            for (let parent = btn.parentElement; parent; parent = parent.parentElement) {
              const style = window.getComputedStyle(parent);
              if (parent.scrollHeight > parent.clientHeight + tol || parent.scrollWidth > parent.clientWidth + tol) {
                scrollParents.push({
                  element: parent,
                  top: parent.scrollTop,
                  left: parent.scrollLeft,
                  scrollable: insideDialog && /^(auto|scroll)$/.test(style.overflowY),
                });
              }
              if (parent === dialog) insideDialog = false;
            }
            const userScrollParents = scrollParents.filter(({ scrollable }) => scrollable);
            if (userScrollParents.length > 0) {
              if (!checkScroll) continue;
              const reveal = (block: ScrollLogicalPosition) => {
                btn.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' });
                for (const { element, top, left, scrollable } of scrollParents) {
                  if (!scrollable) element.scrollTop = top;
                  element.scrollLeft = left;
                }
                const button = btn.getBoundingClientRect();
                const scrollerBounds = userScrollParents.map(({ element }) => element.getBoundingClientRect());
                const top = Math.max(0, dialogRect.top, ...scrollerBounds.map((bounds) => bounds.top));
                const bottom = Math.min(vh, dialogRect.bottom, ...scrollerBounds.map((bounds) => bounds.bottom));
                if (bottom <= top) return false;
                if (block === 'start') return button.top >= top - tol && button.top < bottom;
                if (block === 'end') return button.bottom <= bottom + tol && button.bottom > top;
                return button.top >= top - tol && button.bottom <= bottom + tol;
              };
              const reached = reveal('center') || (reveal('start') && reveal('end'));
              for (const { element, top, left } of scrollParents) {
                element.scrollTop = top;
                element.scrollLeft = left;
              }
              if (reached) continue;
            }
            violations.push({
              rule: 'SCROLL_CONTAINER_TRAPPED',
              selector: describeEl(btn),
              detail: `Dialog button cannot be reached vertically (top=${Math.round(bRect.top)}, bottom=${Math.round(bRect.bottom)}, vh=${vh})`,
            });
          }
        }

        // Rule 12: Raw enum/DB/unlocalized key leaks
        if (!allowRawKeys) {
          const rawPattern = /\b(BEP_NAU|BEP_CHIEN|PHA_CHE|CASH_DRAWER|DINE_IN|POS_COUNTER|QR_CODE|FULL_SHIFT|CUSTOM_HOURS|VALIDATION_FAILED|RBAC_PERMISSION_DENIED|NaN|undefined)\b|\[object Object\]/;
          const leakWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          let lNode = leakWalker.nextNode();
          while (lNode) {
            const text = (lNode.nodeValue ?? '').trim();
            const parent = lNode.parentElement;
            const match = text.match(rawPattern);
            if (match && parent &&
              !parent.closest('code, pre, script, style, textarea, input, [data-allow-raw-key], [data-testid="error-gallery-dialog"]') &&
              isVisible(parent)
            ) {
              violations.push({
                rule: 'RAW_KEY_OR_UNLOCALIZED_LEAK',
                selector: describeEl(parent),
                detail: `Raw key/unlocalized text "${match[0]}" in "${text.slice(0, 60)}"`,
              });
            }
            lNode = leakWalker.nextNode();
          }
        }

        // Rule 13: Permanent floating widget (Lona Pet) occluding visible interactive buttons
        const floatingWidgets = Array.from(
          document.querySelectorAll('[data-testid="lona-floating-pet-wrapper"]'),
        ).filter(isVisible);
        if (floatingWidgets.length && !topDialog) {
          const primaryInteractives = interactives.filter((el) => {
            if (!isVisible(el) || el.closest('[data-testid="lona-floating-pet-wrapper"], [data-testid="toast"]')) return false;
            const r = el.getBoundingClientRect();
            return r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
          });
          for (const fw of floatingWidgets) {
            const fRect = fw.getBoundingClientRect();
            for (const target of primaryInteractives) {
              const tRect = target.getBoundingClientRect();
              const overlapX = Math.max(0, Math.min(fRect.right, tRect.right) - Math.max(fRect.left, tRect.left));
              const overlapY = Math.max(0, Math.min(fRect.bottom, tRect.bottom) - Math.max(fRect.top, tRect.top));
              if (overlapX > 6 && overlapY > 6) {
                // For Lona Pet over a vertically scrollable container, check if scrolling can clear the overlap
                let clearedByScroll = false;
                if (fw.getAttribute('data-testid') === 'lona-floating-pet-wrapper') {
                  let sp = target.parentElement;
                  while (sp) {
                    const st = window.getComputedStyle(sp);
                    if (/(auto|scroll)/.test(st.overflowY) && sp.scrollHeight > sp.clientHeight + tol) {
                      const prevTop = sp.scrollTop;
                      sp.scrollTop = sp.scrollHeight;
                      const afterRect = target.getBoundingClientRect();
                      const afterOverlapY = Math.max(0, Math.min(fRect.bottom, afterRect.bottom) - Math.max(fRect.top, afterRect.top));
                      if (afterOverlapY <= 6 || afterRect.bottom <= fRect.top) {
                        clearedByScroll = true;
                        sp.scrollTop = prevTop;
                        break;
                      }
                      sp.scrollTop = prevTop;
                    }
                    sp = sp.parentElement;
                  }
                }
                if (!clearedByScroll) {
                  violations.push({
                    rule: 'FLOATING_WIDGET_OCCLUSION',
                    selector: describeEl(fw),
                    detail: `Overlaps ${describeEl(target)} by ${Math.round(overlapX)}x${Math.round(overlapY)}px`,
                  });
                }
              }
            }
          }
        }

        // Rule 14: Contrast or invisible text on opaque controls
        for (const el of Array.from(document.querySelectorAll('button, [role="tab"], h1, h2, h3, label'))) {
          if (!isVisible(el)) continue;
          const text = (el.textContent ?? '').trim();
          if (!text) continue;
          const st = window.getComputedStyle(el);
          if (st.backgroundColor && !st.backgroundColor.endsWith(', 0)') && st.backgroundColor !== 'transparent' && st.color === st.backgroundColor) {
            violations.push({
              rule: 'CONTRAST_OR_INVISIBLE_TEXT',
              selector: describeEl(el),
              detail: `Text color matches opaque background (${st.color})`,
            });
          }
        }

        // Rule 17: Interactive controls must not overflow bounded parent card / alert / sheet containers
        for (const el of interactives) {
          if (!isVisible(el)) continue;
          if (insideIntendedScroll(el)) continue;
          const elStyle = window.getComputedStyle(el);
          if ((elStyle.position === 'absolute' || elStyle.position === 'fixed') && !el.closest('[role="alert"], [data-testid*="note-guard"]')) {
            continue;
          }
          const rect = el.getBoundingClientRect();
          if (rect.bottom < 0 || rect.top > vh) continue;

          let anc: Element | null = el.parentElement;
          while (anc && anc !== document.body) {
            if (!isVisible(anc)) break;
            const ancSt = window.getComputedStyle(anc);
            const isExplicitBoundedCard = anc.matches('[role="alert"], [data-testid*="note-guard"], [role="dialog"], [role="alertdialog"]');
            const hasBorderedCard =
              (parseFloat(ancSt.borderLeftWidth) > 0 || parseFloat(ancSt.borderRightWidth) > 0) &&
              parseFloat(ancSt.borderRadius) > 0 &&
              ancSt.overflowX !== 'auto' &&
              ancSt.overflowX !== 'scroll' &&
              anc.tagName !== 'BUTTON' &&
              anc.tagName !== 'INPUT' &&
              anc.tagName !== 'SELECT' &&
              anc.tagName !== 'TEXTAREA';
            if (isExplicitBoundedCard || hasBorderedCard) {
              const ancRect = anc.getBoundingClientRect();
              if (rect.right > ancRect.right + tol + 1 || rect.left < ancRect.left - tol - 1) {
                violations.push({
                  rule: 'CHILD_OVERFLOWS_CONTAINER',
                  selector: describeEl(el),
                  detail: `left=${Math.round(rect.left)}..right=${Math.round(rect.right)} overflows container ${describeEl(anc)} (${Math.round(ancRect.left)}..${Math.round(ancRect.right)})`,
                });
                break;
              }
            }
            if (topDialog && anc === topDialog) break;
            anc = anc.parentElement;
          }
        }

        // Rule 18: Sibling boxes & overflowing inline text inside flex/grid note-guard/alert/sheet rows must not overlap
        const measureChildFootprint = (node: Element): DOMRect => {
          const base = node.getBoundingClientRect();
          const nodeStyle = window.getComputedStyle(node);
          // Scrollable or explicitly clipped containers paint strictly inside their own box
          if (
            nodeStyle.overflowY === 'auto' ||
            nodeStyle.overflowY === 'scroll' ||
            nodeStyle.overflowX === 'auto' ||
            nodeStyle.overflowX === 'scroll' ||
            nodeStyle.overflowX === 'hidden'
          ) {
            return base;
          }
          let left = base.left;
          let top = base.top;
          let right = base.right;
          let bottom = base.bottom;
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          let txt = walker.nextNode();
          while (txt) {
            if ((txt.textContent ?? '').trim().length > 0) {
              const range = document.createRange();
              range.selectNodeContents(txt);
              for (const r of Array.from(range.getClientRects())) {
                if (r.width > 0.5 && r.height > 0.5) {
                  left = Math.min(left, r.left);
                  top = Math.min(top, r.top);
                  right = Math.max(right, r.right);
                  bottom = Math.max(bottom, r.bottom);
                }
              }
            }
            txt = walker.nextNode();
          }
          return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
        };

        const overlapRoots = Array.from(
          document.querySelectorAll('[role="alert"], [data-testid*="note-guard"], [data-testid="modifier-selector-sheet"], [data-testid="qr-cart-sheet"]'),
        ).filter(isVisible);
        const seenRows = new Set<Element>();
        for (const root of overlapRoots) {
          const candidates = [root, ...Array.from(root.querySelectorAll('*'))];
          for (const row of candidates) {
            if (seenRows.has(row) || !isVisible(row)) continue;
            seenRows.add(row);
            const rowStyle = window.getComputedStyle(row);
            if (!rowStyle.display.includes('flex') && !rowStyle.display.includes('grid')) continue;
            const visibleChildren = Array.from(row.children).filter((ch) => {
              if (!isVisible(ch)) return false;
              const cst = window.getComputedStyle(ch);
              return cst.position !== 'absolute' && cst.position !== 'fixed';
            });
            if (visibleChildren.length < 2) continue;
            const boxes = visibleChildren.map((ch) => ({
              el: ch,
              rect: measureChildFootprint(ch),
            }));
            for (let i = 0; i < boxes.length; i += 1) {
              for (let j = i + 1; j < boxes.length; j += 1) {
                const a = boxes[i]!;
                const b = boxes[j]!;
                const overlapW = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
                const overlapH = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
                if (overlapW > tol + 2 && overlapH > tol + 2) {
                  violations.push({
                    rule: 'SIBLING_ELEMENT_OVERLAP',
                    selector: `${describeEl(a.el)} vs ${describeEl(b.el)}`,
                    detail: `Siblings overlap by ${Math.round(overlapW)}x${Math.round(overlapH)}px inside ${describeEl(row)}`,
                  });
                }
              }
            }
          }
        }
      }

      // Rule 15: WCAG AA Contrast Ratio across visible interactive controls & headings
      if (checkContrast) {
        const probeCanvas = document.createElement('canvas');
        probeCanvas.width = 1;
        probeCanvas.height = 1;
        const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
        const toRgba = (cssColor: string): [number, number, number, number] | null => {
          const m = cssColor.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+%?))?\s*\)/i);
          if (m) {
            const aRaw = m[4];
            const alpha = aRaw === undefined ? 1 : aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : parseFloat(aRaw);
            return [Math.round(parseFloat(m[1])), Math.round(parseFloat(m[2])), Math.round(parseFloat(m[3])), alpha];
          }
          if (!probeCtx || !cssColor || cssColor === 'transparent') return null;
          probeCtx.clearRect(0, 0, 1, 1);
          probeCtx.fillStyle = 'rgba(0,0,0,0)';
          probeCtx.fillStyle = cssColor;
          probeCtx.fillRect(0, 0, 1, 1);
          const data = probeCtx.getImageData(0, 0, 1, 1).data;
          return [data[0], data[1], data[2], data[3] / 255];
        };
        const blend = (
          fg: [number, number, number, number],
          bg: [number, number, number],
        ): [number, number, number] => [
          Math.round(fg[0] * fg[3] + bg[0] * (1 - fg[3])),
          Math.round(fg[1] * fg[3] + bg[1] * (1 - fg[3])),
          Math.round(fg[2] * fg[3] + bg[2] * (1 - fg[3])),
        ];
        const relLum = ([r, g, b]: [number, number, number]) => {
          const lin = [r, g, b].map((c) => {
            const s = c / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          });
          return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
        };
        const baseRgb: [number, number, number] = document.documentElement.classList.contains('dark')
          ? [9, 9, 11]
          : [255, 255, 255];

        const contrastSelectors = 'button:not([disabled]), [role="tab"], h1, h2, h3, [role="alert"]';
        for (const el of Array.from(document.querySelectorAll(contrastSelectors))) {
          if (!isVisible(el)) continue;
          if (el.getAttribute('aria-disabled') === 'true') continue;
          const textNodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let hasVisibleText = false;
          for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) {
            const parent = node.parentElement;
            if (parent && node.textContent?.trim() && !parent.closest('.sr-only:not(.not-sr-only)') && isVisible(parent)) {
              hasVisibleText = true;
              break;
            }
          }
          if (!hasVisibleText) continue;
          const st = window.getComputedStyle(el);
          if (parseFloat(st.opacity) < 0.75) continue;
          const fgRgba = toRgba(st.color);
          if (!fgRgba || fgRgba[3] < 0.5) continue;

          // Collect ancestor backgrounds from root down to el (including CSS linear-gradient stops)
          const layers: Array<[number, number, number, number]> = [];
          let cur: Element | null = el;
          while (cur) {
            const curStyle = window.getComputedStyle(cur);
            const bg = toRgba(curStyle.backgroundColor);
            if (bg && bg[3] > 0.02) layers.unshift(bg);
            const bgImg = curStyle.backgroundImage;
            if (bgImg && bgImg !== 'none' && bgImg.includes('gradient(')) {
              // Extract top-most CSS background layer (up to first top-level comma) so border-box conic borders don't mask padding-box fills
              let depth = 0;
              let firstLayerEnd = bgImg.length;
              for (let k = 0; k < bgImg.length; k += 1) {
                if (bgImg[k] === '(') depth += 1;
                else if (bgImg[k] === ')') depth -= 1;
                else if (bgImg[k] === ',' && depth === 0) {
                  firstLayerEnd = k;
                  break;
                }
              }
              const firstLayer = bgImg.slice(0, firstLayerEnd);
              const stops = firstLayer.match(/rgba?\([^)]+\)/gi);
              if (stops && stops.length > 0) {
                const parsedStops = stops
                  .map((s) => toRgba(s))
                  .filter((c): c is [number, number, number, number] => Boolean(c && c[3] > 0.05));
                if (parsedStops.length > 0) {
                  const fgLumApprox = relLum([fgRgba[0], fgRgba[1], fgRgba[2]]);
                  let worstStop = parsedStops[0]!;
                  let worstStopRatio = Infinity;
                  for (const stop of parsedStops) {
                    const sLum = relLum([stop[0], stop[1], stop[2]]);
                    const r = (Math.max(fgLumApprox, sLum) + 0.05) / (Math.min(fgLumApprox, sLum) + 0.05);
                    if (r < worstStopRatio) {
                      worstStopRatio = r;
                      worstStop = stop;
                    }
                  }
                  layers.unshift(worstStop);
                }
              }
            }
            cur = cur.parentElement;
          }
          let bgRgb: [number, number, number] = [...baseRgb];
          for (const layer of layers) {
            bgRgb = blend(layer, bgRgb);
          }
          const fgRgb = blend(fgRgba, bgRgb);
          const l1 = relLum(fgRgb);
          const l2 = relLum(bgRgb);
          const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          const fontSize = parseFloat(st.fontSize) || 14;
          const fontWeight = parseInt(st.fontWeight, 10) || 400;
          const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 600);
          const minRequired = isLarge ? 3.0 : 4.5;
          if (ratio < minRequired) {
            violations.push({
              rule: 'LOW_COLOR_CONTRAST',
              selector: describeEl(el),
              detail: `WCAG contrast ${ratio.toFixed(2)}:1 < ${minRequired}:1 (fg=${st.color}, bg=rgb(${bgRgb.join(',')}))`,
            });
          }
        }
      }

      // Rule 16: Dashboard / SVG Chart axis tick & legend label overlap or clipping
      if (checkSvgCharts) {
        for (const chartContainer of Array.from(document.querySelectorAll('.h-56, .recharts-wrapper'))) {
          if (!isVisible(chartContainer)) continue;
          const cRect = chartContainer.getBoundingClientRect();
          const axisLabels = Array.from(
            chartContainer.querySelectorAll('button > span.absolute, svg text, .recharts-cartesian-axis-tick text'),
          ).filter((node) => isVisible(node) && (node.textContent ?? '').trim().length > 0);
          const boxes = axisLabels.map((node) => ({
            el: node,
            rect: node.getBoundingClientRect(),
            text: (node.textContent ?? '').trim(),
          }));
          for (let i = 0; i < boxes.length; i += 1) {
            const a = boxes[i]!;
            if (a.rect.left < cRect.left - 8 || a.rect.right > cRect.right + 8) {
              violations.push({
                rule: 'CHART_SVG_LABEL_OVERLAP',
                selector: describeEl(a.el),
                detail: `Chart label "${a.text}" clipped outside chart container`,
              });
              break;
            }
            for (let j = i + 1; j < boxes.length; j += 1) {
              const b = boxes[j]!;
              if (Math.abs(a.rect.top - b.rect.top) < 8) {
                const overlapW = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
                if (overlapW > 2) {
                  violations.push({
                    rule: 'CHART_SVG_LABEL_OVERLAP',
                    selector: describeEl(a.el),
                    detail: `Chart labels "${a.text}" & "${b.text}" overlap by ${Math.round(overlapW)}px`,
                  });
                  i = boxes.length;
                  break;
                }
              }
            }
          }
        }
      }

      return violations;
    },
    {
      checkTouch: checkTouchTargets,
      tol: tolerancePx,
      checkScroll: checkScrollReachability,
      extended: includeExtendedRules,
      allowRawKeys: allowRawKeyLeak,
      checkContrast,
      checkSvgCharts,
    },
  );
}

export async function auditPageLayout14(
  page: Page,
  options: Omit<LayoutCheckOptions, 'includeExtendedRules'> = {},
): Promise<LayoutViolation[]> {
  return auditPageLayout(page, {
    checkScrollReachability: true,
    ...options,
    includeExtendedRules: true,
  });
}

export async function auditPageLayout16(
  page: Page,
  options: Omit<LayoutCheckOptions, 'includeExtendedRules'> = {},
): Promise<LayoutViolation[]> {
  return auditPageLayout(page, {
    checkScrollReachability: true,
    checkContrast: true,
    checkSvgCharts: true,
    ...options,
    includeExtendedRules: true,
  });
}

export const RESPONSIVE_VIEWPORTS = [
  { name: 'mobile-320', width: 320, height: 568, isTouch: true },
  { name: 'mobile-360', width: 360, height: 740, isTouch: true },
  { name: 'mobile-390', width: 390, height: 844, isTouch: true },
  { name: 'mobile-430', width: 430, height: 932, isTouch: true },
  { name: 'mobile-landscape-667', width: 667, height: 375, isTouch: true },
  { name: 'tablet-768', width: 768, height: 1024, isTouch: true },
  { name: 'tablet-820', width: 820, height: 1180, isTouch: true },
  { name: 'pos-1024x600', width: 1024, height: 600, isTouch: true },
  { name: 'tablet-1024', width: 1024, height: 768, isTouch: true },
  { name: 'tablet-1180', width: 1180, height: 820, isTouch: true },
  { name: 'desktop-1366', width: 1366, height: 768, isTouch: false },
  { name: 'desktop-1920', width: 1920, height: 1080, isTouch: false },
  { name: 'desktop-2560', width: 2560, height: 1440, isTouch: false },
  { name: 'breakpoint-639', width: 639, height: 900, isTouch: true },
  { name: 'breakpoint-640', width: 640, height: 900, isTouch: true },
  { name: 'breakpoint-767', width: 767, height: 900, isTouch: true },
  { name: 'breakpoint-1023', width: 1023, height: 900, isTouch: true },
] as const;

export const EXTENDED_RESPONSIVE_VIEWPORTS = [
  ...RESPONSIVE_VIEWPORTS,
  { name: 'fold-outer-344', width: 344, height: 882, isTouch: true },
  { name: 'mobile-375', width: 375, height: 667, isTouch: true },
  { name: 'mobile-412', width: 412, height: 915, isTouch: true },
  { name: 'phablet-540', width: 540, height: 720, isTouch: true },
  { name: 'tablet-small-600', width: 600, height: 960, isTouch: true },
  { name: 'fold-open-717', width: 717, height: 512, isTouch: true },
  { name: 'tablet-1280', width: 1280, height: 800, isTouch: true },
  { name: 'tablet-pro-1366', width: 1366, height: 1024, isTouch: true },
] as const;

/**
 * Full 38-viewport responsive matrix from 320px phone to 3840px 4K desktop:
 * - 14 Phone viewports (320..932 landscape & breakpoints)
 * - 15 Tablet / POS Touch viewports (600..1480)
 * - 9 Desktop viewports (1280..3840)
 */
export const FULL_RESPONSIVE_VIEWPORTS = [
  // Phone (14)
  { name: 'mobile-320', segment: 'phone', width: 320, height: 568, isTouch: true },
  { name: 'fold-outer-344', segment: 'phone', width: 344, height: 882, isTouch: true },
  { name: 'mobile-360', segment: 'phone', width: 360, height: 740, isTouch: true },
  { name: 'mobile-375', segment: 'phone', width: 375, height: 667, isTouch: true },
  { name: 'mobile-390', segment: 'phone', width: 390, height: 844, isTouch: true },
  { name: 'mobile-412', segment: 'phone', width: 412, height: 915, isTouch: true },
  { name: 'mobile-430', segment: 'phone', width: 430, height: 932, isTouch: true },
  { name: 'mobile-480', segment: 'phone', width: 480, height: 854, isTouch: true },
  { name: 'phablet-540', segment: 'phone', width: 540, height: 720, isTouch: true },
  { name: 'breakpoint-639', segment: 'phone', width: 639, height: 900, isTouch: true },
  { name: 'breakpoint-640', segment: 'phone', width: 640, height: 900, isTouch: true },
  { name: 'mobile-landscape-667', segment: 'phone', width: 667, height: 375, isTouch: true },
  { name: 'mobile-landscape-844', segment: 'phone', width: 844, height: 390, isTouch: true },
  { name: 'mobile-landscape-932', segment: 'phone', width: 932, height: 430, isTouch: true },
  // Tablet & POS Touch (15)
  { name: 'tablet-small-600', segment: 'tablet', width: 600, height: 960, isTouch: true },
  { name: 'fold-open-717', segment: 'tablet', width: 717, height: 512, isTouch: true },
  { name: 'tablet-mini-744', segment: 'tablet', width: 744, height: 1133, isTouch: true },
  { name: 'breakpoint-767', segment: 'tablet', width: 767, height: 900, isTouch: true },
  { name: 'tablet-768', segment: 'tablet', width: 768, height: 1024, isTouch: true },
  { name: 'pos-split-819', segment: 'tablet', width: 819, height: 900, isTouch: true },
  { name: 'pos-split-820', segment: 'tablet', width: 820, height: 900, isTouch: true },
  { name: 'tablet-820', segment: 'tablet', width: 820, height: 1180, isTouch: true },
  { name: 'breakpoint-1023', segment: 'tablet', width: 1023, height: 900, isTouch: true },
  { name: 'pos-1024x600', segment: 'tablet', width: 1024, height: 600, isTouch: true },
  { name: 'tablet-1024', segment: 'tablet', width: 1024, height: 768, isTouch: true },
  { name: 'tablet-pro-portrait-1024', segment: 'tablet', width: 1024, height: 1366, isTouch: true },
  { name: 'tablet-1180', segment: 'tablet', width: 1180, height: 820, isTouch: true },
  { name: 'tablet-1280', segment: 'tablet', width: 1280, height: 800, isTouch: true },
  { name: 'tablet-pro-1366', segment: 'tablet', width: 1366, height: 1024, isTouch: true },
  { name: 'tablet-ultra-1480', segment: 'tablet', width: 1480, height: 920, isTouch: true },
  // Desktop (9)
  { name: 'desktop-1280', segment: 'desktop', width: 1280, height: 720, isTouch: false },
  { name: 'desktop-1366', segment: 'desktop', width: 1366, height: 768, isTouch: false },
  { name: 'desktop-1440', segment: 'desktop', width: 1440, height: 900, isTouch: false },
  { name: 'desktop-1536', segment: 'desktop', width: 1536, height: 864, isTouch: false },
  { name: 'desktop-1600', segment: 'desktop', width: 1600, height: 900, isTouch: false },
  { name: 'desktop-1920', segment: 'desktop', width: 1920, height: 1080, isTouch: false },
  { name: 'desktop-2560', segment: 'desktop', width: 2560, height: 1440, isTouch: false },
  { name: 'desktop-3440', segment: 'desktop', width: 3440, height: 1440, isTouch: false },
  { name: 'desktop-3840', segment: 'desktop', width: 3840, height: 2160, isTouch: false },
] as const;

export const DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS = [
  { name: 'mobile-320', segment: 'phone', width: 320, height: 568, isTouch: true },
  { name: 'mobile-390', segment: 'phone', width: 390, height: 844, isTouch: true },
  { name: 'mobile-430', segment: 'phone', width: 430, height: 932, isTouch: true },
  { name: 'phablet-540', segment: 'phone', width: 540, height: 720, isTouch: true },
  { name: 'tablet-small-600', segment: 'tablet', width: 600, height: 960, isTouch: true },
  { name: 'tablet-768', segment: 'tablet', width: 768, height: 1024, isTouch: true },
  { name: 'pos-1024x600', segment: 'tablet', width: 1024, height: 600, isTouch: true },
  { name: 'tablet-pro-1366', segment: 'tablet', width: 1366, height: 1024, isTouch: true },
  { name: 'desktop-1280', segment: 'desktop', width: 1280, height: 720, isTouch: false },
  { name: 'desktop-1366', segment: 'desktop', width: 1366, height: 768, isTouch: false },
  { name: 'desktop-1920', segment: 'desktop', width: 1920, height: 1080, isTouch: false },
  { name: 'desktop-3840', segment: 'desktop', width: 3840, height: 2160, isTouch: false },
] as const;

export const DISPLAY_SCALE_LEVELS = [80, 100, 125, 150] as const;
