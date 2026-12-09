import { HandbookSurface } from '@fnb/shared';
import { describe, expect, it } from 'vitest';

import {
  isTouchShortViewport,
  resolveArticleEffectiveSurface,
  resolveAutoHandbookSurface,
} from '../utils/handbook-surface';

describe('handbook-surface automatic device detection', () => {

  it('uses exact POS breakpoints at 767/768 px and 819/820 px', () => {
    // Desktop POS: switches at 820 px
    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: false,
      posDeviceMode: 'default',
      viewportWidth: 819,
    })).toBe(HandbookSurface.DESKTOP_NARROW);

    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: false,
      posDeviceMode: 'default',
      viewportWidth: 820,
    })).toBe(HandbookSurface.DESKTOP_WIDE);

    // Touch entry / device mode: requires >= 768 px
    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: true,
      posDeviceMode: 'default',
      viewportWidth: 767,
    })).toBe(HandbookSurface.DESKTOP_NARROW);

    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: true,
      posDeviceMode: 'default',
      viewportWidth: 768,
    })).toBe(HandbookSurface.TOUCH);

    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: false,
      posDeviceMode: 'touch',
      viewportWidth: 767,
    })).toBe(HandbookSurface.DESKTOP_NARROW);

    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: false,
      posDeviceMode: 'touch',
      viewportWidth: 768,
    })).toBe(HandbookSurface.TOUCH);
  });

  it('follows the running interface on tablets (768x1024 and 820x1180)', () => {
    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: false,
      posDeviceMode: 'default',
      viewportWidth: 768,
    })).toBe(HandbookSurface.DESKTOP_NARROW);

    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: true,
      posDeviceMode: 'default',
      viewportWidth: 768,
    })).toBe(HandbookSurface.TOUCH);

    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: false,
      posDeviceMode: 'default',
      viewportWidth: 820,
    })).toBe(HandbookSurface.DESKTOP_WIDE);

    expect(resolveAutoHandbookSurface({
      enteredFromTouchHub: false,
      posDeviceMode: 'touch',
      viewportWidth: 820,
    })).toBe(HandbookSurface.TOUCH);
  });

  it('distinguishes Touch short-screen action bar threshold at 640/641 px', () => {
    expect(isTouchShortViewport(640)).toBe(true);
    expect(isTouchShortViewport(641)).toBe(false);
  });

  it('keeps fixed-surface articles (e.g. pos-touch) locked to touch even on phone viewports', () => {
    expect(resolveArticleEffectiveSurface(HandbookSurface.TOUCH, HandbookSurface.DESKTOP_NARROW)).toBe(
      HandbookSurface.TOUCH,
    );
    expect(resolveArticleEffectiveSurface(undefined, HandbookSurface.DESKTOP_NARROW)).toBe(
      HandbookSurface.DESKTOP_NARROW,
    );
  });
});
