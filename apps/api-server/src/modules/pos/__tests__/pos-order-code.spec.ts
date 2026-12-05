import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { nextOrderCode } from '../helpers/pos-shared.helper';

describe('nextOrderCode (PRE-73 regression)', () => {
  const day = {
    key: '20261205',
    start: new Date('2026-12-04T17:00:00.000Z'),
    end: new Date('2026-12-05T17:00:00.000Z'),
  };

  it('starts from 0001 when no order matches today prefix', async () => {
    const findFirst = vi.fn().mockResolvedValueOnce(null);
    const code = await nextOrderCode({ order: { findFirst } } as never, day);

    expect(code).toBe('HD-20261205-0001');
    expect(findFirst).toHaveBeenCalledWith({
      where: { orderCode: { startsWith: 'HD-20261205-' } },
      orderBy: { orderCode: 'desc' },
      select: { orderCode: true },
    });
  });

  it('increments from highest prefix regardless of createdAt skew/backdate', async () => {
    const findFirst = vi.fn().mockResolvedValueOnce({ orderCode: 'HD-20261205-0005' });
    const code = await nextOrderCode({ order: { findFirst } } as never, day);

    expect(code).toBe('HD-20261205-0006');
    const [callArg] = findFirst.mock.calls[0]!;
    expect(callArg.where).toEqual({ orderCode: { startsWith: 'HD-20261205-' } });
    expect(callArg.where).not.toHaveProperty('createdAt');
  });

  it('throws ConflictException when daily sequence exceeds 9999', async () => {
    const findFirst = vi.fn().mockResolvedValueOnce({ orderCode: 'HD-20261205-9999' });
    await expect(nextOrderCode({ order: { findFirst } } as never, day)).rejects.toBeInstanceOf(ConflictException);
  });
});
