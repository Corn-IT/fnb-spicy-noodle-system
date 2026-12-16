import { DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';
import jsQR from 'jsqr';

import { setupMockApi } from './fixtures/api-mock';

interface EscPosRasterDecoded {
  width: number;
  height: number;
  bandCount: number;
  blackPixelCount: number;
  hasInit: boolean;
  hasResetLeftMargin: boolean;
  hasAutoCut: boolean;
  hasForgedDrawerKick: boolean;
  rgba: Uint8ClampedArray;
}

interface ParsedEmvVietQr {
  tags: Record<string, string>;
  guid: string | undefined;
  bin: string | undefined;
  accountNo: string | undefined;
  serviceCode: string | undefined;
  memo: string | undefined;
}

function computeEmvCrc16(payloadWithTag6304: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payloadWithTag6304.length; i += 1) {
    crc ^= (payloadWithTag6304.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function parseEmvTlvMap(raw: string): Record<string, string> {
  const tags: Record<string, string> = {};
  let cursor = 0;
  while (cursor + 4 <= raw.length) {
    const tag = raw.slice(cursor, cursor + 2);
    const len = Number(raw.slice(cursor + 2, cursor + 4));
    if (!Number.isInteger(len) || len < 0 || cursor + 4 + len > raw.length) {
      throw new Error(`Malformed EMV TLV at offset ${cursor}: "${raw.slice(cursor)}"`);
    }
    tags[tag] = raw.slice(cursor + 4, cursor + 4 + len);
    cursor += 4 + len;
  }
  expect(cursor).toBe(raw.length);
  return tags;
}

function parseVietQrEmv(payload: string): ParsedEmvVietQr {
  expect(payload.length).toBeGreaterThanOrEqual(12);
  const crcFromPayload = payload.slice(-4);
  const expectedCrc = computeEmvCrc16(payload.slice(0, -4));
  expect(crcFromPayload).toBe(expectedCrc);

  const tags = parseEmvTlvMap(payload);
  expect(tags['63']).toBe(crcFromPayload);

  const tag38 = tags['38'] ? parseEmvTlvMap(tags['38']) : {};
  const beneficiary = tag38['01'] ? parseEmvTlvMap(tag38['01']) : {};
  const tag62 = tags['62'] ? parseEmvTlvMap(tags['62']) : {};

  return {
    tags,
    guid: tag38['00'],
    bin: beneficiary['00'],
    accountNo: beneficiary['01'],
    serviceCode: tag38['02'],
    memo: tag62['08'],
  };
}

function verifyVietQrEmv(
  payload: string,
  expected: { bin: string; accountNo: string; amount: number; memoIncludes?: string },
): ParsedEmvVietQr {
  const parsed = parseVietQrEmv(payload);
  expect(parsed.tags['00']).toBe('01');
  expect(parsed.guid).toBe('A000000727');
  expect(parsed.bin).toBe(expected.bin);
  expect(parsed.accountNo).toBe(expected.accountNo);
  expect(parsed.serviceCode).toBe('QRIBFTTA');
  expect(parsed.tags['53']).toBe('704');
  expect(parsed.tags['58']).toBe('VN');

  if (expected.amount > 0) {
    expect(parsed.tags['01']).toBe('12');
    expect(parsed.tags['54']).toBe(String(expected.amount));
  } else {
    expect(parsed.tags['01']).toBe('11');
    expect(parsed.tags['54']).toBeUndefined();
  }

  if (expected.memoIncludes) {
    expect(parsed.memo).toContain(expected.memoIncludes);
  }
  return parsed;
}

function containsSequence(bytes: Uint8Array, seq: readonly number[]): boolean {
  outer: for (let i = 0; i <= bytes.length - seq.length; i += 1) {
    for (let j = 0; j < seq.length; j += 1) {
      if (bytes[i + j] !== seq[j]) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * Parses an ESC/POS raster print payload emitted by `encodeThermalContainerToEscPos`,
 * verifying framing commands and reconstructing the full 576-dot monochrome bitmap as RGBA.
 */
function decodeEscPosRasterToRgba(payload: Uint8Array): EscPosRasterDecoded {
  const hasInit = containsSequence(payload, [0x1b, 0x40]);
  const hasResetLeftMargin = containsSequence(payload, [0x1d, 0x4c, 0x00, 0x00]);
  const hasAutoCut = containsSequence(payload, [0x1d, 0x56, 0x42, 0x00]);
  const hasForgedDrawerKick = containsSequence(payload, [0x1b, 0x70]);

  const bands: Array<{ widthBytes: number; heightRows: number; data: Uint8Array }> = [];
  let cursor = 0;
  let expectedWidthBytes: number | null = null;

  while (cursor + 8 <= payload.length) {
    if (
      payload[cursor] === 0x1d &&
      payload[cursor + 1] === 0x76 &&
      payload[cursor + 2] === 0x30 &&
      payload[cursor + 3] === 0x00
    ) {
      const widthBytes = payload[cursor + 4]! + (payload[cursor + 5]! << 8);
      const heightRows = payload[cursor + 6]! + (payload[cursor + 7]! << 8);
      const byteLen = widthBytes * heightRows;
      if (widthBytes > 0 && heightRows > 0 && cursor + 8 + byteLen <= payload.length) {
        if (expectedWidthBytes === null) expectedWidthBytes = widthBytes;
        expect(widthBytes).toBe(expectedWidthBytes);
        bands.push({
          widthBytes,
          heightRows,
          data: payload.subarray(cursor + 8, cursor + 8 + byteLen),
        });
        cursor += 8 + byteLen;
        continue;
      }
    }
    cursor += 1;
  }

  expect(bands.length).toBeGreaterThan(0);
  expect(expectedWidthBytes).toBe(72); // 576 dots (80mm paper)

  const width = expectedWidthBytes! * 8;
  const height = bands.reduce((sum, band) => sum + band.heightRows, 0);
  const rgba = new Uint8ClampedArray(width * height * 4);
  let blackPixelCount = 0;
  let globalRow = 0;

  for (const band of bands) {
    for (let row = 0; row < band.heightRows; row += 1) {
      const bandRowStart = row * band.widthBytes;
      const rgbaRowStart = (globalRow + row) * width * 4;
      for (let xByte = 0; xByte < band.widthBytes; xByte += 1) {
        const packed = band.data[bandRowStart + xByte]!;
        for (let bit = 0; bit < 8; bit += 1) {
          const isBlack = (packed & (1 << (7 - bit))) !== 0;
          if (isBlack) blackPixelCount += 1;
          const v = isBlack ? 0 : 255;
          const pxIdx = rgbaRowStart + (xByte * 8 + bit) * 4;
          rgba[pxIdx] = v;
          rgba[pxIdx + 1] = v;
          rgba[pxIdx + 2] = v;
          rgba[pxIdx + 3] = 255;
        }
      }
    }
    globalRow += band.heightRows;
  }

  return {
    width,
    height,
    bandCount: bands.length,
    blackPixelCount,
    hasInit,
    hasResetLeftMargin,
    hasAutoCut,
    hasForgedDrawerKick,
    rgba,
  };
}

/**
 * Decodes QR payload from a reconstructed 576-dot monochrome receipt bitmap.
 * Falls back to bottom-weighted vertical sliding windows because tall thermal slips
 * embed the ~240x240 QR near the lower half of the full receipt bitmap.
 */
function scanQrFromRgba(rgba: Uint8ClampedArray, width: number, height: number): string | null {
  const full = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
  if (full?.data) return full.data;

  const windowHeights = [Math.min(height, 420), Math.min(height, 340), Math.min(height, 560)];
  for (const winHeight of windowHeights) {
    if (winHeight <= 0) continue;
    const minStartY = Math.max(0, Math.floor(height * 0.25));
    const maxStartY = Math.max(0, height - winHeight);
    for (let y = maxStartY; y >= minStartY; y -= 60) {
      const slice = rgba.subarray(y * width * 4, (y + winHeight) * width * 4);
      const found = jsQR(slice, width, winHeight, { inversionAttempts: 'attemptBoth' });
      if (found?.data) return found.data;
    }
    if (minStartY > 0) {
      const slice = rgba.subarray(0, winHeight * width * 4);
      const found = jsQR(slice, width, winHeight, { inversionAttempts: 'attemptBoth' });
      if (found?.data) return found.data;
    }
  }
  return null;
}

async function decodeDomQrImage(page: Page, testId: string): Promise<string> {
  const img = page.getByTestId(testId);
  await expect(img).toBeAttached();
  const src = await img.getAttribute('src');
  expect(src?.startsWith('data:image/png;base64,')).toBe(true);

  const pixels = await page.evaluate(async (id) => {
    const el = document.querySelector(`[data-testid="${id}"]`) as HTMLImageElement | null;
    if (!el) throw new Error(`Image [data-testid="${id}"] not found`);
    if (!el.complete || el.naturalWidth === 0) {
      await new Promise<void>((resolve, reject) => {
        el.onload = () => resolve();
        el.onerror = () => reject(new Error('QR image failed to load'));
      });
    }
    const canvas = document.createElement('canvas');
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2d context unavailable');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(el, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: data.width, height: data.height, data: Array.from(data.data) };
  }, testId);

  const decoded = jsQR(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height);
  expect(decoded).not.toBeNull();
  return decoded!.data;
}

interface DiscountedMockSetupOptions {
  discountId?: number | null;
  discountCode?: string;
  discountName?: string;
  discountValue?: number;
  orderSubtotal?: number;
  orderDiscountAmount?: number;
  orderTotalAmount?: number;
  splitSubtotal?: number;
  splitDiscountAmount?: number;
  splitTotalAmount?: number;
}

async function setupDiscountedSplitPosPage(
  page: Page,
  opts: DiscountedMockSetupOptions = {},
): Promise<{
  capturedLanPayloads: Uint8Array[];
  capturedDrawerCalls: Array<Record<string, unknown>>;
  splitProvisionalBodies: Array<Record<string, unknown>>;
  splitCheckoutBodies: Array<Record<string, unknown>>;
}> {
  const discountId = opts.discountId === undefined ? 5 : opts.discountId;
  const discountCode = opts.discountCode ?? 'GIAM10';
  const discountName = opts.discountName ?? 'Giảm 10% toàn đơn';
  const discountValue = opts.discountValue ?? 10;
  const orderSubtotal = opts.orderSubtotal ?? 100000;
  const orderDiscountAmount = opts.orderDiscountAmount ?? 10000;
  const orderTotalAmount = opts.orderTotalAmount ?? 90000;
  const splitSubtotal = opts.splitSubtotal ?? 55000;
  const splitDiscountAmount = opts.splitDiscountAmount ?? 5000;
  const splitTotalAmount = opts.splitTotalAmount ?? 50000;

  const discountSnapshot = {
    kind: 'CODE' as const,
    discountId,
    code: discountCode,
    name: discountName,
    valueType: 'PERCENT' as const,
    value: discountValue,
    maxDiscountAmount: null,
    scope: 'ORDER' as const,
    targetCategoryIds: [],
    targetProductIds: [],
    minOrderAmount: null,
    appliedAt: '2026-11-23T06:32:00.000Z',
    appliedBy: 1,
    reason: null,
  };

  await page.addInitScript((baseConfig) => {
    localStorage.setItem(
      'fnb-thermal-printer-device-config',
      JSON.stringify({
        state: {
          config: {
            ...baseConfig,
            driver: 'LAN_ESCPOS',
            lanHost: '127.0.0.1',
            lanPort: 9191,
            paperWidthDots: 576,
            cashDrawerKick: true,
            leftMarginMm: 0,
            rightMarginMm: 0,
            feedLinesBeforeCut: 0,
          },
          deviceLabel: 'Mock LAN Printer 80mm',
          localBridgeToken: '',
        },
        version: 0,
      }),
    );
  }, DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG);

  await setupMockApi(page, {
    posOrderDetailOverride: {
      orderId: 101,
      orderCode: 'HD-20261123-0001',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 1,
      tableLabel: 'Bàn 01',
      takeawayNumber: null,
      status: 'SERVING',
      subtotalAmount: orderSubtotal,
      discountId,
      discountAmount: orderDiscountAmount,
      discountSnapshot,
      discountWarning: null,
      totalAmount: orderTotalAmount,
      items: [
        {
          id: 1001,
          productId: 1,
          categoryId: 10,
          name: 'Mì Cay Hải Sản',
          quantity: 1,
          unitPrice: 55000,
          lineTotal: 55000,
          modifiers: [],
          pricedModifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
        },
        {
          id: 1002,
          productId: 2,
          categoryId: 10,
          name: 'Mì Cay Bò Mỹ',
          quantity: 1,
          unitPrice: 45000,
          lineTotal: 45000,
          modifiers: [],
          pricedModifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
        },
      ],
    },
  });

  const capturedLanPayloads: Uint8Array[] = [];
  const capturedDrawerCalls: Array<Record<string, unknown>> = [];
  const splitProvisionalBodies: Array<Record<string, unknown>> = [];
  const splitCheckoutBodies: Array<Record<string, unknown>> = [];

  await page.route('**/api/v1/pos/orders/101/split-provisional-bill', async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    splitProvisionalBodies.push(body);
    const requestedTransfer =
      typeof body.transferAmount === 'number' && Number.isFinite(body.transferAmount)
        ? body.transferAmount
        : splitTotalAmount;

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        orderId: 101,
        openedAt: '2026-11-23T06:30:00.000Z',
        orderCode: 'HD-20261123-0001',
        orderType: 'DINE_IN',
        tableId: 1,
        takeawayNumber: null,
        items: [
          {
            name: 'Mì Cay Hải Sản',
            quantity: 1,
            unitPrice: 55000,
            lineTotal: 55000,
            modifiers: [],
            pricedModifiers: [],
            note: null,
          },
        ],
        subtotalAmount: splitSubtotal,
        discountAmount: splitDiscountAmount,
        discountSnapshot,
        discountWarning: null,
        totalAmount: splitTotalAmount,
        status: 'SERVING',
        splitQuoteId: '11111111-1111-4111-8111-111111111101',
        vietQrAmount: requestedTransfer,
        paymentAccount: {
          id: 1,
          label: 'VCB Quầy',
          bankCode: 'VCB',
          bankName: 'Vietcombank',
          accountNo: '0123456789',
          accountName: 'QUAN MI CAY DEMO',
        },
      }),
    });
  });

  await page.route('**/api/v1/pos/orders/101/split-checkout', async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    splitCheckoutBodies.push(body);

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        paidOrderId: 201,
        paidOrderCode: 'HD-20261123-0001-S1',
        paidSubtotalAmount: splitSubtotal,
        paidDiscountAmount: splitDiscountAmount,
        paidTotalAmount: splitTotalAmount,
        remainingOrderId: 101,
        remainingTotalAmount: orderTotalAmount - splitTotalAmount,
        isFullCheckout: false,
        tableFreed: false,
        status: 'SERVING',
        paidAt: '2026-11-23T07:05:00.000Z',
        cashDrawerGranted: true,
      }),
    });
  });

  await page.route('**/api/v1/pos/print/lan-escpos', async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as { payloadBase64?: string };
    const bytes = body.payloadBase64
      ? new Uint8Array(Buffer.from(body.payloadBase64, 'base64'))
      : new Uint8Array(0);
    capturedLanPayloads.push(bytes);

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        host: '127.0.0.1',
        port: 9191,
        bytesSent: bytes.byteLength,
        durationMs: 5,
      }),
    });
  });

  await page.route('**/api/v1/pos/orders/*/cash-drawer', async (route) => {
    const url = new URL(route.request().url());
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    capturedDrawerCalls.push({ pathname: url.pathname, body });

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        driver: 'LAN_ESCPOS',
        print: {
          success: true,
          host: '127.0.0.1',
          port: 9191,
          bytesSent: 7,
          durationMs: 3,
        },
      }),
    });
  });

  return {
    capturedLanPayloads,
    capturedDrawerCalls,
    splitProvisionalBodies,
    splitCheckoutBodies,
  };
}

test.describe('Mock Thermal Printer (80mm ESC/POS Raster) & Offline EMVCo VietQR for Discounted Split Orders', () => {
  test('1. Discounted split provisional bill (GIAM10) encodes 576-dot GS v 0 raster with scannable 50,000 VND VietQR', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const { capturedLanPayloads, splitProvisionalBodies } = await setupDiscountedSplitPosPage(page);

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-1').click();
    await page.getByTestId('btn-provisional-bill').click();
    await page.getByTestId('provisional-option-split').click();

    await expect(page.getByTestId('split-order-items-dialog')).toBeVisible();
    await page.getByTestId('split-item-toggle-1001').click();

    await expect(page.getByTestId('split-selected-subtotal')).toContainText('55.000 đ');
    await expect(page.getByTestId('split-selected-discount')).toContainText('-5.000 đ');
    await expect(page.getByTestId('split-selected-total')).toContainText('50.000 đ');

    await page.getByTestId('confirm-split-provisional-btn').click();
    await expect(page.getByTestId('split-order-items-dialog')).toBeHidden();
    await expect.poll(() => capturedLanPayloads.length, { timeout: 15_000 }).toBe(1);

    expect(splitProvisionalBodies).toHaveLength(1);
    expect(splitProvisionalBodies[0]).toMatchObject({
      items: [{ orderItemId: 1001, quantity: 1 }],
      transferAmount: 50000,
    });

    const slip = page.getByTestId('provisional-vietqr-slip');
    await expect(slip).toBeAttached();
    await expect(page.getByTestId('provisional-subtotal-amount')).toContainText('55.000 đ');
    await expect(page.getByTestId('provisional-discount-line')).toContainText('GIAM10');
    await expect(page.getByTestId('provisional-discount-line')).toContainText('-5.000 đ');
    await expect(page.getByTestId('provisional-total-amount')).toContainText('50.000 đ');

    const domQrPayload = await decodeDomQrImage(page, 'provisional-vietqr-image');
    const decodedRaster = decodeEscPosRasterToRgba(capturedLanPayloads[0]!);
    expect(decodedRaster.width).toBe(576);
    expect(decodedRaster.bandCount).toBeGreaterThan(0);
    expect(decodedRaster.blackPixelCount).toBeGreaterThan(1000);
    expect(decodedRaster.hasInit).toBe(true);
    expect(decodedRaster.hasResetLeftMargin).toBe(true);
    expect(decodedRaster.hasAutoCut).toBe(true);
    expect(decodedRaster.hasForgedDrawerKick).toBe(false);

    const rasterQrPayload = scanQrFromRgba(
      decodedRaster.rgba,
      decodedRaster.width,
      decodedRaster.height,
    );
    expect(rasterQrPayload).toBe(domQrPayload);

    verifyVietQrEmv(rasterQrPayload!, {
      bin: '970436',
      accountNo: '0123456789',
      amount: 50000,
      memoIncludes: 'HD-20261123-0001',
    });

    expect(consoleErrors).toEqual([]);
  });

  test('2. Discounted split provisional bill with partial transfer embeds 30,000 VND in both DOM & thermal ESC/POS VietQR', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const { capturedLanPayloads, splitProvisionalBodies } = await setupDiscountedSplitPosPage(page);

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-1').click();
    await page.getByTestId('btn-provisional-bill').click();
    await page.getByTestId('provisional-option-split').click();

    await page.getByTestId('split-item-toggle-1001').click();
    await page.locator('#split-provisional-transfer').fill('30000');
    await page.getByTestId('confirm-split-provisional-btn').click();

    await expect(page.getByTestId('split-order-items-dialog')).toBeHidden();
    await expect.poll(() => capturedLanPayloads.length, { timeout: 15_000 }).toBe(1);

    expect(splitProvisionalBodies[0]).toMatchObject({
      items: [{ orderItemId: 1001, quantity: 1 }],
      transferAmount: 30000,
    });

    const slip = page.getByTestId('provisional-vietqr-slip');
    await expect(slip).toContainText('Chuyển khoản qua VietQR:');
    await expect(slip).toContainText('30.000 đ');
    await expect(page.getByTestId('provisional-total-amount')).toContainText('50.000 đ');

    const domQrPayload = await decodeDomQrImage(page, 'provisional-vietqr-image');
    const decodedRaster = decodeEscPosRasterToRgba(capturedLanPayloads[0]!);
    expect(decodedRaster.hasForgedDrawerKick).toBe(false);
    expect(decodedRaster.hasAutoCut).toBe(true);

    const rasterQrPayload = scanQrFromRgba(
      decodedRaster.rgba,
      decodedRaster.width,
      decodedRaster.height,
    );
    expect(rasterQrPayload).toBe(domQrPayload);

    verifyVietQrEmv(rasterQrPayload!, {
      bin: '970436',
      accountNo: '0123456789',
      amount: 30000,
      memoIncludes: 'HD-20261123-0001',
    });

    expect(consoleErrors).toEqual([]);
  });

  test('3. Discounted split official receipt (CASH + printReceipt) prints 576-dot ESC/POS breakdown and triggers separate drawer kick', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const { capturedLanPayloads, capturedDrawerCalls, splitCheckoutBodies } =
      await setupDiscountedSplitPosPage(page);

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-1').click();
    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-split').click();

    await expect(page.getByTestId('split-order-items-dialog')).toBeVisible();
    await page.getByTestId('split-item-toggle-1001').click();
    await page.getByTestId('split-payment-method-CASH').click();
    await page.getByTestId('confirm-split-checkout-print-btn').click();

    await expect(page.getByTestId('split-order-items-dialog')).toBeHidden();
    await expect.poll(() => capturedLanPayloads.length, { timeout: 15_000 }).toBe(1);
    await expect.poll(() => capturedDrawerCalls.length, { timeout: 15_000 }).toBe(1);

    expect(splitCheckoutBodies[0]).toMatchObject({
      items: [{ orderItemId: 1001, quantity: 1 }],
      paymentMethod: 'CASH',
      cashAmount: 50000,
      transferAmount: 0,
      printReceipt: true,
      cashDrawer: { driver: 'LAN_ESCPOS' },
    });

    const receiptSlip = page.getByTestId('official-receipt-slip');
    await expect(receiptSlip).toBeAttached();
    await expect(page.getByTestId('official-receipt-subtotal-amount')).toContainText('55.000 đ');
    await expect(page.getByTestId('official-receipt-discount-line')).toContainText('GIAM10');
    await expect(page.getByTestId('official-receipt-discount-line')).toContainText('-5.000 đ');
    await expect(page.getByTestId('official-receipt-total-amount')).toContainText('50.000 đ');
    await expect(page.getByTestId('official-receipt-cash-amount')).toContainText('50.000 đ');
    await expect(page.getByTestId('official-receipt-transfer-amount')).toContainText('0 đ');

    const decodedRaster = decodeEscPosRasterToRgba(capturedLanPayloads[0]!);
    expect(decodedRaster.width).toBe(576);
    expect(decodedRaster.bandCount).toBeGreaterThan(0);
    expect(decodedRaster.blackPixelCount).toBeGreaterThan(1000);
    expect(decodedRaster.hasAutoCut).toBe(true);
    expect(decodedRaster.hasForgedDrawerKick).toBe(false);

    expect(capturedDrawerCalls[0]).toMatchObject({
      pathname: '/api/v1/pos/orders/201/cash-drawer',
    });

    expect(consoleErrors).toEqual([]);
  });

  test('4. 100% discounted split provisional bill (0 VND) emits static EMVCo VietQR (01=11) inside 576-dot thermal raster', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const { capturedLanPayloads } = await setupDiscountedSplitPosPage(page, {
      discountId: 6,
      discountCode: 'FREE100',
      discountName: 'Miễn phí 100%',
      discountValue: 100,
      orderSubtotal: 100000,
      orderDiscountAmount: 100000,
      orderTotalAmount: 0,
      splitSubtotal: 55000,
      splitDiscountAmount: 55000,
      splitTotalAmount: 0,
    });

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-1').click();
    await page.getByTestId('btn-provisional-bill').click();
    await page.getByTestId('provisional-option-split').click();

    await page.getByTestId('split-item-toggle-1001').click();
    await expect(page.getByTestId('split-selected-subtotal')).toContainText('55.000 đ');
    await expect(page.getByTestId('split-selected-discount')).toContainText('-55.000 đ');
    await expect(page.getByTestId('split-selected-total')).toContainText('0 đ');

    await page.getByTestId('confirm-split-provisional-btn').click();
    await expect(page.getByTestId('split-order-items-dialog')).toBeHidden();
    await expect.poll(() => capturedLanPayloads.length, { timeout: 15_000 }).toBe(1);

    await expect(page.getByTestId('provisional-total-amount')).toContainText('0 đ');
    await expect(page.getByTestId('provisional-discount-line')).toContainText('FREE100');
    await expect(page.getByTestId('provisional-discount-line')).toContainText('-55.000 đ');

    const domQrPayload = await decodeDomQrImage(page, 'provisional-vietqr-image');
    const decodedRaster = decodeEscPosRasterToRgba(capturedLanPayloads[0]!);
    expect(decodedRaster.width).toBe(576);
    expect(decodedRaster.hasAutoCut).toBe(true);
    expect(decodedRaster.hasForgedDrawerKick).toBe(false);

    const rasterQrPayload = scanQrFromRgba(
      decodedRaster.rgba,
      decodedRaster.width,
      decodedRaster.height,
    );
    expect(rasterQrPayload).toBe(domQrPayload);

    verifyVietQrEmv(rasterQrPayload!, {
      bin: '970436',
      accountNo: '0123456789',
      amount: 0,
      memoIncludes: 'HD-20261123-0001',
    });

    expect(consoleErrors).toEqual([]);
  });
});
