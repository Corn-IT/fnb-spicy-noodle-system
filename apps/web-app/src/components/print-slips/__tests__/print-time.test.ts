import { describe, expect, it } from 'vitest';
import { formatPrintTime } from '../print-time.util';

describe('formatPrintTime', () => {
  it('formats the print instant in Vietnam time across the UTC day boundary', () => {
    expect(formatPrintTime('2026-11-27T17:05:12.000Z')).toBe('00:05:12 28/11/2026');
  });

  it('preserves invalid legacy text instead of printing an invalid date', () => {
    expect(formatPrintTime('legacy time')).toBe('legacy time');
  });
});
