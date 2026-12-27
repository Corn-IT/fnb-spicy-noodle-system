import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';

import { bootstrapApplication } from '@/lib/bootstrap-runner';

describe('bootstrapApplication', () => {
  it('configures Zod jitless and installs chunk recovery BEFORE evaluating main module', async () => {
    const order: string[] = [];
    const ok = await bootstrapApplication(
      async () => {
        order.push('import-main');
      },
      {
        configureZod: () => order.push('zod-jitless'),
        installRecovery: () => {
          order.push('install-recovery');
          return () => undefined;
        },
        reloadOnce: () => false,
        reportBootFailure: vi.fn(),
      },
    );

    expect(ok).toBe(true);
    expect(order).toEqual(['zod-jitless', 'install-recovery', 'import-main']);
  });

  it('reloads once on chunk error during main import and reports fallback when cooldown blocks reload', async () => {
    const reloadOnce = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    const reportBootFailure = vi.fn();

    const first = await bootstrapApplication(
      async () => {
        throw new Error('Failed to fetch dynamically imported module: /assets/main-old.js');
      },
      {
        configureZod: () => undefined,
        installRecovery: () => () => undefined,
        reloadOnce,
        reportBootFailure,
      },
    );
    expect(first).toBe(false);
    expect(reloadOnce).toHaveBeenCalledTimes(1);
    expect(reportBootFailure).not.toHaveBeenCalled();

    const second = await bootstrapApplication(
      async () => {
        throw new Error('Failed to fetch dynamically imported module: /assets/main-old.js');
      },
      {
        configureZod: () => undefined,
        installRecovery: () => () => undefined,
        reloadOnce,
        reportBootFailure,
      },
    );
    expect(second).toBe(false);
    expect(reportBootFailure).toHaveBeenCalledWith(
      'CHUNK_LOAD_ERROR',
      expect.stringContaining('dynamically imported module'),
    );
  });

  it('reports RUNTIME_CRASH immediately without reloading for non-chunk boot errors', async () => {
    const reloadOnce = vi.fn();
    const reportBootFailure = vi.fn();

    const ok = await bootstrapApplication(
      async () => {
        throw new SyntaxError('Unexpected token');
      },
      {
        configureZod: () => undefined,
        installRecovery: () => () => undefined,
        reloadOnce,
        reportBootFailure,
      },
    );

    expect(ok).toBe(false);
    expect(reloadOnce).not.toHaveBeenCalled();
    expect(reportBootFailure).toHaveBeenCalledWith('RUNTIME_CRASH', 'Unexpected token');
  });

  it('zod-init enables jitless mode before schema evaluation', async () => {
    await import('@/lib/zod-init');
    expect(z.config().jitless).toBe(true);
  });
});
