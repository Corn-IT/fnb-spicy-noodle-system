import { HandbookSurface, HandbookSurfaceChoice } from '@fnb/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  HANDBOOK_SURFACE_SESSION_KEY,
  isTouchShortViewport,
  readStoredHandbookSurfaceChoice,
  resolveActiveHandbookSurface,
  resolveAutoHandbookSurface,
  writeStoredHandbookSurfaceChoice,
} from '../utils/handbook-surface';

describe('handbook-surface auto detection and persistence', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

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

  it('honors manual surface choice and restores auto resolution when reset', () => {
    expect(resolveActiveHandbookSurface({
      choice: HandbookSurfaceChoice.TOUCH,
      enteredFromTouchHub: false,
      posDeviceMode: 'default',
      viewportWidth: 390,
    })).toBe(HandbookSurface.TOUCH);

    expect(resolveActiveHandbookSurface({
      choice: HandbookSurfaceChoice.AUTO,
      enteredFromTouchHub: false,
      posDeviceMode: 'default',
      viewportWidth: 390,
    })).toBe(HandbookSurface.DESKTOP_NARROW);
  });

  it('persists manual choice in sessionStorage and clears it on auto', () => {
    expect(readStoredHandbookSurfaceChoice()).toBe(HandbookSurfaceChoice.AUTO);
    writeStoredHandbookSurfaceChoice(HandbookSurfaceChoice.TOUCH);
    expect(sessionStorage.getItem(HANDBOOK_SURFACE_SESSION_KEY)).toBe('touch');
    expect(readStoredHandbookSurfaceChoice()).toBe(HandbookSurfaceChoice.TOUCH);

    writeStoredHandbookSurfaceChoice(HandbookSurfaceChoice.AUTO);
    expect(sessionStorage.getItem(HANDBOOK_SURFACE_SESSION_KEY)).toBeNull();
    expect(readStoredHandbookSurfaceChoice()).toBe(HandbookSurfaceChoice.AUTO);
  });
});
