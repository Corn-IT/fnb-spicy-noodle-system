import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchPublicMenu, submitQrOrder } from '@/features/qr-order/api/qr-order.api';
import { apiClient } from '@/lib/api-client';
import {
  resetAppVersionSyncForTests,
  setAppReloadHandlerForTests,
} from '@/lib/app-version-sync';

const validMenuPayload = {
  orderMode: 'DINE_IN',
  table: {
    tableId: 5,
    tableName: 'Bàn 05',
    status: 'OCCUPIED',
    activeOrderId: 101,
    groupJoinWindowEndsAt: '2026-12-21T12:00:00.000Z',
    activeOrderHint: { createdAt: '2026-12-21T11:45:00.000Z', itemCount: 2, futureHintKey: 'ok' },
    futureTableField: true,
  },
  products: [],
  futureRootField: 'hello',
};

describe('qr-order API forward compatibility and safe reload recovery', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetAppVersionSyncForTests();
  });

  afterEach(() => {
    resetAppVersionSyncForTests();
  });

  it('accepts extra forward-compatible fields on PublicMenuResponseSchema without reloading', async () => {
    const reloadMock = vi.fn();
    setAppReloadHandlerForTests(reloadMock);
    vi.spyOn(apiClient, 'get').mockResolvedValue(validMenuPayload);

    const menu = await fetchPublicMenu('tok-123');
    expect(menu.table.tableName).toBe('Bàn 05');
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it('reloads once on structural mismatch, then throws friendly AppVersionMismatchError inside 30s cooldown', async () => {
    const reloadMock = vi.fn();
    setAppReloadHandlerForTests(reloadMock);
    vi.spyOn(apiClient, 'get').mockResolvedValue({ broken: true });

    // 1st structural failure -> triggers reload and stays pending (no crash flash)
    let firstSettled = false;
    const firstPromise = fetchPublicMenu('tok-123').then(
      () => {
        firstSettled = true;
      },
      () => {
        firstSettled = true;
      },
    );
    await Promise.resolve();
    expect(reloadMock).toHaveBeenCalledTimes(1);
    expect(firstSettled).toBe(false);
    void firstPromise;

    // 2nd structural failure within 30s -> does NOT loop; throws friendly AppVersionMismatchError
    await expect(fetchPublicMenu('tok-123')).rejects.toMatchObject({
      name: 'AppVersionMismatchError',
      message: expect.stringContaining('tải lại trang'),
    });
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('reloads once on submitQrOrder response mismatch and throws friendly error if cooldown active', async () => {
    const reloadMock = vi.fn();
    setAppReloadHandlerForTests(reloadMock);
    vi.spyOn(apiClient, 'post').mockResolvedValue({ unexpected: 1 });

    const validOrderReq = {
      qrToken: '11111111-1111-4111-8111-111111111111',
      items: [{ productId: 1, quantity: 1, modifiers: [] }],
    };

    void submitQrOrder(validOrderReq);
    await Promise.resolve();
    expect(reloadMock).toHaveBeenCalledTimes(1);

    await expect(submitQrOrder(validOrderReq)).rejects.toMatchObject({
      name: 'AppVersionMismatchError',
    });
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });
});
