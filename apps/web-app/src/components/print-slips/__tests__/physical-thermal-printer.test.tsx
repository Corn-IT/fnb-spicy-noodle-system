import { UserPermissionsSchema } from '@fnb/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildCashDrawerKickPayload,
  computeThermalPrintArea,
  DesktopCashDrawerButton,
  dispatchLanEscPosPrint,
  dispatchRawbtUsbPrint,
  encodeMonochromeRasterBands,
  encodeThermalContainerToEscPos,
  ESC_POS_COMMANDS,
  KitchenSplitSlip,
  renderTicketPageToMonochrome,
  rgbaToMonochrome1Bit,
  THERMAL_PRINTER_CONFIG_STORAGE_KEY,
  ThermalPrintProvider,
  useThermalPrinter,
  useThermalPrinterConfigStore,
} from '@/components/print-slips';
import { PrinterHardwareSettingsPanel } from '@/features/store-settings/components/printer-hardware-settings-panel';
import { useToastStore } from '@/components/ui/toast';
import { apiClient } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { dispatchAuthorizedCashDrawer } from '../physical-print-transport.util';

function countSubsequenceOccurrences(haystack: Uint8Array, needle: Uint8Array): number {
  if (needle.byteLength === 0 || haystack.byteLength < needle.byteLength) return 0;
  let count = 0;
  for (let i = 0; i <= haystack.byteLength - needle.byteLength; i += 1) {
    let matched = true;
    for (let j = 0; j < needle.byteLength; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      count += 1;
    }
  }
  return count;
}

describe('Physical Thermal Printer Engine (iMin D3-505 + iPOS.vn iTP6 80mm ESC/POS & RJ11 Cash Drawer)', () => {
  beforeEach(() => {
    localStorage.clear();
    useToastStore.getState().clearToasts();
    useThermalPrinterConfigStore.getState().setLocalBridgeToken('');
    useThermalPrinterConfigStore.getState().resetConfig();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('1. ESC/POS Monochrome Raster & Command Encoder (576 dots / 80mm iPOS iTP6)', () => {
    it('packs RGBA pixels into 1-bit monochrome bytes (MSB first, black=1, white=0, transparent composited over white)', () => {
      // 8x1 row: [Black, White, Black, Transparent, DarkGray, LightGray, Black, White]
      const rgba = new Uint8ClampedArray([
        0, 0, 0, 255,       // bit 7 = 1 (black)
        255, 255, 255, 255, // bit 6 = 0 (white)
        10, 10, 10, 255,    // bit 5 = 1 (black)
        0, 0, 0, 0,         // bit 4 = 0 (transparent over white paper -> white)
        40, 40, 40, 255,    // bit 3 = 1 (dark gray < 165)
        220, 220, 220, 255, // bit 2 = 0 (light gray >= 165)
        0, 0, 0, 255,       // bit 1 = 1 (black)
        255, 255, 255, 255, // bit 0 = 0 (white)
      ]);

      const mono = rgbaToMonochrome1Bit(rgba, 8, 1);
      expect(mono.byteLength).toBe(1);
      // 0b10101010 = 0xAA (170)
      expect(mono[0]).toBe(0b10101010);
    });

    it('slices monochrome bitmaps into horizontal GS v 0 bands (<= 128 rows) so iPOS iTP6 buffer never overflows', () => {
      const widthDots = 576; // 72 bytes per row
      const heightDots = 300; // Should split into 3 bands: 128 + 128 + 44 rows
      const monoBytes = new Uint8Array((widthDots / 8) * heightDots).fill(0xff);

      const encoded = encodeMonochromeRasterBands(monoBytes, widthDots, heightDots, 128);
      const gsV0Header = new Uint8Array([0x1d, 0x76, 0x30, 0x00, 72, 0]);

      // Must contain 3 GS v 0 raster band headers with widthBytes = 72 (0x48, 0x00)
      expect(countSubsequenceOccurrences(encoded, gsV0Header)).toBe(3);
      // Total size = 3 * 8-byte header + 72 * 300 data bytes
      expect(encoded.byteLength).toBe(3 * 8 + 72 * 300);
    });

    it('builds standalone RJ11 24V Cash Drawer kick payload (ESC @ + ESC p 0 50 250)', () => {
      const kick = buildCashDrawerKickPayload();
      expect(Array.from(kick)).toEqual([
        0x1b, 0x40, // ESC @
        0x1b, 0x70, 0x00, 0x32, 0xfa, // ESC p 0 50 250
      ]);
    });

    it('emits 3 separate GS V 66 0 auto-cutter commands when encoding a 3-station KitchenSplitSlip (Hard Invariant 3)', async () => {
      const { container } = render(
        <div id="thermal-print-container">
          <KitchenSplitSlip
            orderCode="HD-20261122-0088"
            tableLabel="BÀN 09"
            transferFromTable="Bàn 02"
            transferToTable="Bàn 09"
            tickets={[
              {
                station: 'BEP_NAU',
                stationTitle: 'BẾP NẤU (MÌ CAY)',
                logoType: 'CHEF_HAT_NOODLE',
                batchNo: 2,
                items: [{ name: 'Mì Cay Hải Sản', qty: 2, modifiers: ['Cấp độ 3'], note: 'Ít hành' }],
              },
              {
                station: 'BEP_CHIEN',
                stationTitle: 'BẾP CHIÊN',
                logoType: 'FRENCH_FRIES',
                batchNo: 2,
                items: [{ name: 'Khoai Tây Chiên', qty: 1, modifiers: [], note: '' }],
              },
              {
                station: 'PHA_CHE',
                stationTitle: 'QUẦY NƯỚC UỐNG',
                logoType: 'DRINK_CUP',
                batchNo: 2,
                items: [{ name: 'Trà Đào Cam Sả', qty: 2, modifiers: ['Ít đá'], note: '' }],
              },
            ]}
          />
        </div>,
      );

      const printContainer = container.querySelector('#thermal-print-container') as HTMLElement;
      expect(printContainer.querySelectorAll('.ticket-page')).toHaveLength(3);

      const escPosBytes = await encodeThermalContainerToEscPos(printContainer, {
        paperWidthDots: 576,
        kickCashDrawer: false,
      });

      // Starts with ESC @ (0x1B 0x40)
      expect(escPosBytes[0]).toBe(0x1b);
      expect(escPosBytes[1]).toBe(0x40);

      // Does not kick cash drawer for kitchen tickets
      expect(countSubsequenceOccurrences(escPosBytes, ESC_POS_COMMANDS.CASH_DRAWER_KICK)).toBe(0);

      // Emits exactly 3 paper cutter commands (GS V 66 0) — one for each kitchen station
      expect(countSubsequenceOccurrences(escPosBytes, ESC_POS_COMMANDS.AUTO_CUT_PARTIAL)).toBe(3);

      // Emits GS L 0 0 + ESC a 0 (left align) and NO ESC d 4 when feedLinesBeforeCut is 0
      expect(countSubsequenceOccurrences(escPosBytes, ESC_POS_COMMANDS.RESET_LEFT_MARGIN)).toBe(1);
      expect(countSubsequenceOccurrences(escPosBytes, ESC_POS_COMMANDS.ALIGN_LEFT)).toBe(1);
      expect(countSubsequenceOccurrences(escPosBytes, ESC_POS_COMMANDS.FEED_BEFORE_CUT)).toBe(0);

      // Even with leftMarginMm=3 and rightMarginMm=6, GS v 0 stays full 576 dots (72 bytes) with
      // explicit white margin pixels inside the canvas (and GS L stays 0 0) so RawBT USB never
      // auto-scales or re-centers narrower raster bitmaps.
      const calibrated = await encodeThermalContainerToEscPos(printContainer, {
        paperWidthDots: 576,
        leftMarginMm: 3,
        rightMarginMm: 6,
        feedLinesBeforeCut: 2,
      });
      expect(countSubsequenceOccurrences(calibrated, ESC_POS_COMMANDS.RESET_LEFT_MARGIN)).toBe(1);
      expect(countSubsequenceOccurrences(calibrated, ESC_POS_COMMANDS.ALIGN_LEFT)).toBe(1);
      expect(
        countSubsequenceOccurrences(calibrated, new Uint8Array([0x1b, 0x64, 2])),
      ).toBe(3);
      expect(
        countSubsequenceOccurrences(calibrated, new Uint8Array([0x1d, 0x76, 0x30, 0x00, 72, 0])),
      ).toBe(3);
    });

    it('computes ESC/POS printable area keeping full paperWidth raster and baking left/right margins inside canvas', () => {
      expect(computeThermalPrintArea(576, 0, 0)).toEqual({
        leftMarginDots: 0,
        rightMarginDots: 0,
        rasterWidthDots: 576,
        contentWidthDots: 576,
      });
      expect(computeThermalPrintArea(576, 3, 0)).toEqual({
        leftMarginDots: 24,
        rightMarginDots: 0,
        rasterWidthDots: 576,
        contentWidthDots: 552,
      });
      expect(computeThermalPrintArea(576, 2, 3)).toEqual({
        leftMarginDots: 16,
        rightMarginDots: 24,
        rasterWidthDots: 576,
        contentWidthDots: 536,
      });
      expect(computeThermalPrintArea(576, 0, 6)).toEqual({
        leftMarginDots: 0,
        rightMarginDots: 48,
        rasterWidthDots: 576,
        contentWidthDots: 528,
      });
      expect(computeThermalPrintArea(384, 8, 8)).toEqual({
        leftMarginDots: 64,
        rightMarginDots: 64,
        rasterWidthDots: 384,
        contentWidthDots: 256,
      });
    });

    it('embeds left and right margins as white canvas pixels inside full 576-dot raster', async () => {
      const textPositions: Array<{ text: string; x: number; align: CanvasTextAlign }> = [];
      const qrDraws: Array<{ x: number; w: number }> = [];
      const mockCtx = {
        fillStyle: '#FFFFFF',
        strokeStyle: '#000000',
        lineWidth: 1,
        font: '18px monospace',
        textAlign: 'left' as CanvasTextAlign,
        textBaseline: 'top' as CanvasTextBaseline,
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        setLineDash: vi.fn(),
        drawImage: vi.fn((_img: unknown, x: number, _y: number, w: number) => {
          qrDraws.push({ x, w });
        }),
        measureText: (txt: string) => ({ width: txt.length * 8 }),
        fillText: vi.fn((txt: string, x: number) => {
          textPositions.push({ text: txt, x, align: mockCtx.textAlign });
        }),
        getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(255),
          width: w,
          height: h,
        })),
      } as unknown as CanvasRenderingContext2D;

      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as never);

      const ticketDiv = document.createElement('div');
      ticketDiv.className = 'ticket-page';
      ticketDiv.innerHTML = `
        <div class="text-base font-extrabold">QUẦY NƯỚC UỐNG</div>
        <div class="flex justify-between"><span>Matcha Latte Nóng</span><span>02</span></div>
        <img data-testid="provisional-vietqr-image" alt="VietQR" width="176" height="176" />
      `;
      const img = ticketDiv.querySelector('img')!;
      Object.defineProperty(img, 'complete', { value: true });
      Object.defineProperty(img, 'naturalWidth', { value: 176 });

      // Simulate 576-dot full raster with 2mm left (16 dots) and 3mm right (24 dots) => contentWidth 536 dots
      const result = await renderTicketPageToMonochrome(ticketDiv, 576, 165, 536, 16);
      expect(result.widthDots).toBe(576);

      const headingDraw = textPositions.find((p) => p.text === 'QUẦY NƯỚC UỐNG');
      expect(headingDraw?.x).toBe(16 + 268); // offsetX + contentWidth / 2
      expect(headingDraw?.align).toBe('center');

      const leftItemDraw = textPositions.find((p) => p.text === 'Matcha Latte Nóng');
      expect(leftItemDraw?.x).toBe(16);
      expect(leftItemDraw?.align).toBe('left');

      const qtyDraw = textPositions.find((p) => p.text === '02');
      expect(qtyDraw?.x).toBe(16 + 536); // 552, leaving 24 white dots (3mm) on the right
      expect(qtyDraw?.align).toBe('right');

      expect(qrDraws).toHaveLength(1);
      expect(qrDraws[0]).toEqual({ x: 16 + Math.floor((536 - 220) / 2), w: 220 });
    });

    it('keeps every drawn element (divider, banner, table, pair) strictly inside [leftMarginDots, 576 - rightMarginDots]', async () => {
      const fillRectCalls: Array<{ x: number; w: number; fill: string }> = [];
      const lineSegments: Array<{ x1: number; x2: number }> = [];
      const textXPositions: Array<{ text: string; x: number; align: CanvasTextAlign }> = [];
      let lastMoveX = 0;

      const mockCtx = {
        fillStyle: '#FFFFFF',
        strokeStyle: '#000000',
        lineWidth: 1,
        font: '18px monospace',
        textAlign: 'left' as CanvasTextAlign,
        textBaseline: 'top' as CanvasTextBaseline,
        fillRect: vi.fn((x: number, _y: number, w: number) => {
          fillRectCalls.push({ x, w, fill: String(mockCtx.fillStyle) });
        }),
        strokeRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn((x: number) => {
          lastMoveX = x;
        }),
        lineTo: vi.fn((x: number) => {
          lineSegments.push({ x1: lastMoveX, x2: x });
        }),
        stroke: vi.fn(),
        setLineDash: vi.fn(),
        drawImage: vi.fn(),
        measureText: (txt: string) => ({ width: txt.length * 8 }),
        fillText: vi.fn((txt: string, x: number) => {
          textXPositions.push({ text: txt, x, align: mockCtx.textAlign });
        }),
        getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(255),
          width: w,
          height: h,
        })),
      } as unknown as CanvasRenderingContext2D;

      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as never);

      const ticketDiv = document.createElement('div');
      ticketDiv.className = 'ticket-page';
      ticketDiv.innerHTML = `
        <div data-print-kind="heading">BẾP CHIÊN</div>
        <div data-print-kind="divider"></div>
        <div data-print-kind="pair"><span>BÀN 04</span><span>Lượt 1</span></div>
        <div data-print-kind="banner">*** BẢN SAO - IN LẠI ***</div>
        <table data-print-kind="table">
          <thead><tr><th data-print-col-width="70">Món</th><th data-print-col-width="30" data-print-align="right">SL</th></tr></thead>
          <tbody><tr><td>Cánh Gà KFC</td><td data-print-align="right">01</td></tr></tbody>
        </table>
      `;

      // leftMargin = 0mm (0 dots), rightMargin = 6mm (48 dots) => content in [0, 528] inside 576-dot raster
      const result = await renderTicketPageToMonochrome(ticketDiv, 576, 165, 528, 0);
      expect(result.widthDots).toBe(576);

      // White canvas background clears full 576 dots (including right 48-dot margin)
      const bgClear = fillRectCalls.find((r) => r.fill === '#FFFFFF');
      expect(bgClear).toEqual({ x: 0, w: 576, fill: '#FFFFFF' });

      // Black banner must stay within [0, 528]
      const bannerRect = fillRectCalls.find((r) => r.fill === '#000000');
      expect(bannerRect).toEqual({ x: 0, w: 528, fill: '#000000' });

      // All divider and table stroke lines must stay within [0, 528]
      expect(lineSegments.length).toBeGreaterThan(0);
      for (const seg of lineSegments) {
        expect(seg.x1).toBeGreaterThanOrEqual(0);
        expect(seg.x2).toBeLessThanOrEqual(528);
      }

      // Right-aligned text ("Lượt 1", "SL", "01") must stop at or before x = 528
      const rightTexts = textXPositions.filter((t) => t.align === 'right');
      expect(rightTexts.map((t) => t.text)).toEqual(expect.arrayContaining(['Lượt 1', 'SL', '01']));
      for (const rt of rightTexts) {
        expect(rt.x).toBeLessThanOrEqual(528);
      }
    });

    it('throws a clear error when canvas getImageData fails instead of printing synthetic garbage raster', async () => {
      const mockCtx = {
        fillStyle: '#FFFFFF',
        strokeStyle: '#000000',
        lineWidth: 1,
        font: '18px monospace',
        textAlign: 'left',
        textBaseline: 'top',
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        setLineDash: vi.fn(),
        drawImage: vi.fn(),
        measureText: (txt: string) => ({ width: txt.length * 10 }),
        fillText: vi.fn(),
        getImageData: vi.fn(() => {
          throw new DOMException('Tainted canvases may not be exported.', 'SecurityError');
        }),
      } as unknown as CanvasRenderingContext2D;

      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx);
      const el = document.createElement('div');
      el.className = 'ticket-page';
      el.textContent = 'Test slip';

      await expect(renderTicketPageToMonochrome(el, 576)).rejects.toThrow(
        /Không thể dựng ảnh phiếu in nhiệt/,
      );
    });

    it('renders ticket visual elements through 2D Canvas context when getContext("2d") is available', async () => {
      const fillTextCalls: string[] = [];
      const fontsUsed: string[] = [];
      const mockCtx = {
        fillStyle: '#FFFFFF',
        strokeStyle: '#000000',
        lineWidth: 1,
        font: '18px monospace',
        textAlign: 'left',
        textBaseline: 'top',
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        setLineDash: vi.fn(),
        drawImage: vi.fn(),
        measureText: (txt: string) => { fontsUsed.push(mockCtx.font); return { width: txt.length * 10 }; },
        fillText: vi.fn((txt: string) => {
          fontsUsed.push(mockCtx.font);
          fillTextCalls.push(txt);
        }),
        getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(255),
          width: w,
          height: h,
        })),
      } as unknown as CanvasRenderingContext2D;

      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as never);

      const ticketDiv = document.createElement('div');
      ticketDiv.className = 'ticket-page';
      ticketDiv.dataset.thermalFont = 'roboto';
      ticketDiv.innerHTML = `
        <div class="text-base font-extrabold">MÌ CAY SƠN BẢO</div>
        <div class="border-2 border-black">[GỌI THÊM - LƯỢT 2]</div>
        <div class="flex justify-between border-b"><span>Mì Cay Bò Mỹ</span><span>55.000 đ</span></div>
        <table><tbody><tr><td class="font-bold">Mì cay Đặng</td><td>60.000 đ</td></tr></tbody></table>
        <img data-testid="provisional-vietqr-image" alt="VietQR" width="176" height="176" />
      `;
      const img = ticketDiv.querySelector('img')!;
      Object.defineProperty(img, 'complete', { value: true });
      Object.defineProperty(img, 'naturalWidth', { value: 176 });

      const result = await renderTicketPageToMonochrome(ticketDiv, 576);
      expect(result.widthDots).toBe(576);
      expect(result.heightDots).toBeGreaterThan(100);
      expect(fillTextCalls).toContain('MÌ CAY SƠN BẢO');
      expect(fillTextCalls).toContain('[GỌI THÊM - LƯỢT 2]');
      expect(fillTextCalls).toContain('Mì Cay Bò Mỹ');
      expect(fillTextCalls).toContain('55.000 đ');
      expect(fontsUsed.length).toBeGreaterThan(0);
      expect(fontsUsed.every((font) => font.includes('"Roboto", sans-serif'))).toBe(true);
    });
  });

  describe('2. RawBT USB Bridge (ws://127.0.0.1:40213 & rawbt:base64 Intent) and LAN (:9100) Transports', () => {
    it('sends binary ESC/POS payload over RawBT local WebSocket when running on Android POS', async () => {
      const sentPayloads: Uint8Array[] = [];
      let closedWithCode: number | undefined;

      class MockWebSocket {
        static OPEN = 1;
        binaryType = 'blob';
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public url: string) {
          setTimeout(() => {
            this.onopen?.();
          }, 5);
        }
        send(data: Uint8Array) {
          sentPayloads.push(data);
        }
        close(code?: number) {
          closedWithCode = code;
        }
      }

      vi.stubGlobal('WebSocket', MockWebSocket);

      const payload = new Uint8Array([0x1b, 0x40, 0x1d, 0x56, 0x42, 0x00]);
      const res = await dispatchRawbtUsbPrint(payload, {
        wsUrl: 'ws://127.0.0.1:40213/',
        fallbackToIntent: true,
      });

      expect(res.transport).toBe('RAWBT_WS');
      expect(res.bytesSent).toBe(6);
      expect(sentPayloads).toHaveLength(1);
      expect(Array.from(sentPayloads[0]!)).toEqual([0x1b, 0x40, 0x1d, 0x56, 0x42, 0x00]);
      expect(closedWithCode).toBe(1000);
    });

    it('falls back to rawbt:base64,... Android Intent URI when RawBT WebSocket is unavailable', async () => {
      class FailingWebSocket {
        binaryType = 'blob';
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public url: string) {
          setTimeout(() => {
            this.onerror?.();
          }, 5);
        }
        send() {}
        close() {}
      }

      vi.stubGlobal('WebSocket', FailingWebSocket);

      let capturedIntentUri = '';
      const payload = new Uint8Array([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x32, 0xfa]);
      const res = await dispatchRawbtUsbPrint(payload, {
        wsUrl: 'ws://127.0.0.1:40213/',
        fallbackToIntent: true,
        onIntentUri: (uri) => {
          capturedIntentUri = uri;
        },
      });

      expect(res.transport).toBe('RAWBT_INTENT');
      expect(capturedIntentUri.startsWith('rawbt:base64,')).toBe(true);
      expect(res.rawbtUri).toBe(capturedIntentUri);
    });

    it('authorizes a RawBT drawer before opening the local connection', async () => {
      const sent = vi.fn();
      const opened = vi.fn();
      class FixtureWebSocket {
        onopen: (() => void) | null = null;
        send = sent;
        close() {}
        constructor() {
          opened();
          queueMicrotask(() => this.onopen?.());
        }
      }
      vi.stubGlobal('WebSocket', FixtureWebSocket);
      const post = vi.spyOn(apiClient, 'post')
        .mockRejectedValueOnce(new Error('Phiên không có quyền mở két'))
        .mockResolvedValueOnce({ driver: 'RAWBT_USB' });
      const config = useThermalPrinterConfigStore.getState().config;
      await expect(dispatchAuthorizedCashDrawer(config, 91)).rejects.toThrow('Phiên không có quyền mở két');
      expect(opened).not.toHaveBeenCalled();
      await expect(dispatchAuthorizedCashDrawer(config, 91)).resolves.toMatchObject({ transport: 'RAWBT_WS' });
      expect(post).toHaveBeenCalledWith('/api/v1/pos/orders/91/cash-drawer', {});
      expect(sent).toHaveBeenCalledExactlyOnceWith(buildCashDrawerKickPayload());
    });

    it('dispatches ESC/POS base64 payload to backend LAN endpoint POST /api/v1/pos/print/lan-escpos', async () => {
      const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
        success: true,
        host: '192.168.1.200',
        port: 9100,
        bytesSent: 7,
        durationMs: 11,
      });

      const payload = buildCashDrawerKickPayload();
      const res = await dispatchLanEscPosPrint(payload, {
        lanHost: '192.168.1.200',
        lanPort: 9100,
        lanTimeoutMs: 4000,
      });

      expect(res.transport).toBe('LAN_ESCPOS');
      expect(res.bytesSent).toBe(7);
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/print/lan-escpos', {
        host: '192.168.1.200',
        port: 9100,
        payloadBase64: 'G0AbcAAy+g==',
        timeoutMs: 4000,
      });
    });
  });

  describe('3. ThermalPrintProvider Multi-Driver Routing, Cash Drawer Kick & Hard Invariant 9', () => {
    it('preserves physical thermal printer device configuration in localStorage across user logout (Hard Invariant 9)', () => {
      useThermalPrinterConfigStore.getState().updateConfig({
        driver: 'RAWBT_USB',
        paperWidthDots: 576,
        cashDrawerKick: true,
        rawbtWsUrl: 'ws://127.0.0.1:40213/',
      });

      useAuthStore.getState().setAuth({
        accessToken: 'token-1',
        user: {
          id: 2,
          employeeId: 2,
          username: 'cashier01',
          fullName: 'Thu Ngân Ca Sáng',
          isSuperAdmin: false,
          permissions: {} as never,
        },
      });

      // Simulate cashier logout
      useAuthStore.getState().clearAuth();

      expect(useAuthStore.getState().user).toBeNull();
      expect(useThermalPrinterConfigStore.getState().config.driver).toBe('RAWBT_USB');
      expect(localStorage.getItem(THERMAL_PRINTER_CONFIG_STORAGE_KEY)).toContain('RAWBT_USB');
    });

    it('defaults rightMarginMm to 0 when rehydrating legacy localStorage config without rightMarginMm', async () => {
      localStorage.setItem(
        THERMAL_PRINTER_CONFIG_STORAGE_KEY,
        JSON.stringify({
          state: {
            config: {
              driver: 'RAWBT_USB',
              paperWidthDots: 576,
              cashDrawerKick: true,
              rawbtWsUrl: 'ws://127.0.0.1:40213/',
              rawbtFallbackToIntent: true,
              lanHost: '192.168.1.200',
              lanPort: 9100,
              lanTimeoutMs: 4000,
              leftMarginMm: 3,
              feedLinesBeforeCut: 1,
            },
          },
          version: 0,
        }),
      );

      await useThermalPrinterConfigStore.persist.rehydrate();
      const cfg = useThermalPrinterConfigStore.getState().config;
      expect(cfg.driver).toBe('RAWBT_USB');
      expect(cfg.leftMarginMm).toBe(3);
      expect(cfg.rightMarginMm).toBe(0);
      expect(cfg.feedLinesBeforeCut).toBe(1);
    });

    it('keeps cash drawer commands out of official cash and transfer receipts', async () => {
      const sentPayloads: Uint8Array[] = [];

      class MockWebSocket {
        binaryType = 'blob';
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public url: string) {
          setTimeout(() => this.onopen?.(), 2);
        }
        send(data: Uint8Array) {
          sentPayloads.push(data);
        }
        close() {}
      }

      vi.stubGlobal('WebSocket', MockWebSocket);

      useThermalPrinterConfigStore.getState().updateConfig({
        driver: 'RAWBT_USB',
        paperWidthDots: 576,
        cashDrawerKick: true,
      });

      function TestHarness() {
        const printer = useThermalPrinter();
        return (
          <div>
            <button
              type="button"
              data-testid="print-cash-btn"
              onClick={() =>
                printer.printOfficialReceipt({
                  orderCode: 'HD-CASH-01',
                  tableLabel: 'BÀN 01',
                  paymentMethod: 'CASH',
                  cashAmount: 50000,
                  transferAmount: 0,
                  totalAmount: 50000,
                  items: [
                    {
                      name: 'Mì Cay Bò',
                      quantity: 1,
                      unitPrice: 50000,
                      lineTotal: 50000,
                      modifiers: ['Cấp độ 1'],
                      note: null,
                    },
                  ],
                })
              }
            >
              In Cash
            </button>
            <button
              type="button"
              data-testid="print-transfer-btn"
              onClick={() =>
                printer.printOfficialReceipt({
                  orderCode: 'HD-QR-02',
                  tableLabel: 'BÀN 02',
                  paymentMethod: 'TRANSFER',
                  cashAmount: 0,
                  transferAmount: 60000,
                  totalAmount: 60000,
                  items: [
                    {
                      name: 'Mì Cay Hải Sản',
                      quantity: 1,
                      unitPrice: 60000,
                      lineTotal: 60000,
                      modifiers: ['Cấp độ 2'],
                      note: null,
                    },
                  ],
                })
              }
            >
              In Transfer
            </button>
          </div>
        );
      }

      render(
        <ThermalPrintProvider>
          <TestHarness />
        </ThermalPrintProvider>,
      );

      fireEvent.click(screen.getByTestId('print-cash-btn'));
      await waitFor(() => {
        expect(sentPayloads.length).toBe(1);
      });
      // Drawer dispatch is independent of the receipt payload.
      expect(
        countSubsequenceOccurrences(sentPayloads[0]!, ESC_POS_COMMANDS.CASH_DRAWER_KICK),
      ).toBe(0);

      fireEvent.click(screen.getByTestId('print-transfer-btn'));
      await waitFor(() => {
        expect(sentPayloads.length).toBe(2);
      });
      // TRANSFER receipt MUST NOT kick cash drawer
      expect(
        countSubsequenceOccurrences(sentPayloads[1]!, ESC_POS_COMMANDS.CASH_DRAWER_KICK),
      ).toBe(0);
    });
  });

  describe('4. PrinterHardwareSettingsPanel UI (Settings Tab -> Phiếu in)', () => {
    it('allows switching between BROWSER, RAWBT_USB (iMin D3-505 + iPOS iTP6), and LAN_ESCPOS, validating LAN IP, and testing print + RJ11 cash drawer kick', async () => {
      useAuthStore.setState({ user: { ...useAuthStore.getState().user!, isSuperAdmin: true } });
      const user = userEvent.setup();
      const result = { success: true, host: '192.168.1.200', port: 9100, bytesSent: 7, durationMs: 8 };
      const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (path) =>
        path === '/api/v1/pos/print/cash-drawer' ? { driver: 'LAN_ESCPOS', print: result } : result,
      );

      render(
        <ThermalPrintProvider>
          <PrinterHardwareSettingsPanel />
        </ThermalPrintProvider>,
      );

      // Default is BROWSER
      expect(useThermalPrinterConfigStore.getState().config.driver).toBe('BROWSER');

      // Switch to RAWBT_USB (Android USB / Wi-Fi / LAN) and inspect both USB & Wi-Fi guide tabs
      await user.click(screen.getByTestId('printer-driver-option-RAWBT_USB'));
      expect(useThermalPrinterConfigStore.getState().config.driver).toBe('RAWBT_USB');
      expect(screen.getByTestId('printer-rawbt-usb-config-box')).toBeInTheDocument();
      expect(screen.getByTestId('rawbt-guide-panel-usb')).toBeInTheDocument();
      await user.click(screen.getByTestId('rawbt-guide-tab-wifi'));
      const wifiGuide = await screen.findByTestId('rawbt-guide-panel-wifi');
      expect(wifiGuide).toHaveTextContent(/Self-test/i);
      expect(wifiGuide).toHaveTextContent(/2\.4GHz/i);
      expect(wifiGuide).toHaveTextContent(/IP tĩnh/i);
      expect(wifiGuide).toHaveTextContent(/9100/);

      // Switch to LAN_ESCPOS (Server-side TCP Port 9100) and verify VPS infrastructure note
      await user.click(screen.getByTestId('printer-driver-option-LAN_ESCPOS'));
      expect(useThermalPrinterConfigStore.getState().config.driver).toBe('LAN_ESCPOS');
      expect(screen.getByTestId('printer-lan-escpos-config-box')).toBeInTheDocument();
      expect(screen.getByTestId('printer-lan-server-vps-warning')).toHaveTextContent(/VPS/i);

      // Enter invalid public IP -> shows SSRF/LAN validation warning
      const hostInput = screen.getByTestId('input-lan-printer-host');
      fireEvent.change(hostInput, { target: { value: '8.8.8.8' } });
      expect(screen.getByTestId('lan-printer-host-error')).toBeInTheDocument();

      // Enter valid LAN IP of iPOS iTP6
      fireEvent.change(hostInput, { target: { value: '192.168.1.200' } });
      expect(screen.queryByTestId('lan-printer-host-error')).not.toBeInTheDocument();

      // Click [Test bung két tiền (RJ11)]
      await user.click(screen.getByTestId('btn-test-cash-drawer-kick'));
      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/print/cash-drawer', { driver: 'LAN_ESCPOS' });
      });
      expect(screen.getByTestId('printer-hardware-status-message')).toHaveTextContent(
        /Đã phát xung mở két tiền RJ11/i,
      );

      // Click [In phiếu kiểm tra kết nối (80mm)]
      await user.click(screen.getByTestId('btn-test-thermal-print'));
      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledTimes(2);
      });
      expect(screen.getByTestId('printer-last-dispatch-badge')).toHaveTextContent(/LAN_ESCPOS/i);

      // Update left & right margin inputs and verify store + CSS custom properties update cleanly
      const leftMarginInput = screen.getByTestId('input-printer-left-margin-mm');
      const rightMarginInput = screen.getByTestId('input-printer-right-margin-mm');
      expect(rightMarginInput).toHaveValue(0);

      fireEvent.change(leftMarginInput, { target: { value: '2.5' } });
      fireEvent.change(rightMarginInput, { target: { value: '3.5' } });
      expect(useThermalPrinterConfigStore.getState().config.leftMarginMm).toBe(2.5);
      expect(useThermalPrinterConfigStore.getState().config.rightMarginMm).toBe(3.5);

      const printContainer = screen.getByTestId('thermal-print-container');
      expect(printContainer.style.getPropertyValue('--thermal-left-margin-mm')).toBe('2.5mm');
      expect(printContainer.style.getPropertyValue('--thermal-right-margin-mm')).toBe('3.5mm');

      // Out-of-range value clamps safely to 8mm
      fireEvent.change(rightMarginInput, { target: { value: '12' } });
      expect(useThermalPrinterConfigStore.getState().config.rightMarginMm).toBe(8);
    });

    it('prints deviceLabel on test receipt, warns when persistent storage is denied, and supports JSON import preview', async () => {
      useAuthStore.setState({ user: { ...useAuthStore.getState().user!, isSuperAdmin: true } });
      useThermalPrinterConfigStore.getState().setDeviceLabel('');
      useThermalPrinterConfigStore.getState().resetConfig();

      const originalStorage = navigator.storage;
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
          persisted: vi.fn(async () => false),
          persist: vi.fn(async () => false),
        },
      });

      try {
        const user = userEvent.setup();
        render(
          <ThermalPrintProvider>
            <PrinterHardwareSettingsPanel />
          </ThermalPrintProvider>,
        );

        expect(await screen.findByTestId('printer-storage-persistence-warning')).toBeInTheDocument();

        const labelInput = screen.getByTestId('input-printer-device-label');
        fireEvent.change(labelInput, { target: { value: 'Quầy Thu Ngân 1' } });
        expect(screen.getByTestId('printer-device-label-badge')).toHaveTextContent(
          'Thiết bị: Quầy Thu Ngân 1',
        );

        await user.click(screen.getByTestId('btn-test-thermal-print'));
        const slip = await screen.findByTestId('official-receipt-slip');
        expect(slip).toHaveTextContent(/BÀN TEST 80MM · QUẦY THU NGÂN 1/i);

        // Reject oversized file (> 64 KB) before parsing
        const fileInput = screen.getByTestId('input-import-printer-config-file') as HTMLInputElement;
        const oversizedFile = new File(['x'.repeat(65 * 1024)], 'huge.json', { type: 'application/json' });
        fireEvent.change(fileInput, { target: { files: [oversizedFile] } });
        expect(await screen.findByTestId('printer-hardware-status-message')).toHaveTextContent(
          /64 KB/i,
        );

        // Import invalid JSON -> error message, config unchanged
        const badFile = new File(['{bad-json'], 'bad.json', { type: 'application/json' });
        fireEvent.change(fileInput, { target: { files: [badFile] } });
        expect(await screen.findByTestId('printer-hardware-status-message')).toHaveTextContent(
          /JSON hợp lệ/i,
        );
        expect(useThermalPrinterConfigStore.getState().config.driver).toBe('BROWSER');

        // Import valid JSON -> opens preview dialog, confirm applies config while keeping deviceLabel
        const validPayload = JSON.stringify({
          schemaVersion: 1,
          config: {
            driver: 'RAWBT_USB',
            paperWidthDots: 384,
            cashDrawerKick: false,
            rawbtWsUrl: 'ws://127.0.0.1:40213/',
            rawbtFallbackToIntent: true,
            lanHost: '192.168.1.200',
            lanPort: 9100,
            lanTimeoutMs: 4000,
            leftMarginMm: 1,
            rightMarginMm: 1,
            feedLinesBeforeCut: 1,
          },
        });
        const goodFile = new File([validPayload], 'printer.json', { type: 'application/json' });
        fireEvent.change(fileInput, { target: { files: [goodFile] } });
        expect(await screen.findByTestId('printer-import-preview-dialog')).toBeInTheDocument();
        await user.click(screen.getByTestId('btn-confirm-import-printer-config'));

        expect(useThermalPrinterConfigStore.getState().config.driver).toBe('RAWBT_USB');
        expect(useThermalPrinterConfigStore.getState().config.paperWidthDots).toBe(384);
        expect(useThermalPrinterConfigStore.getState().deviceLabel).toBe('Quầy Thu Ngân 1');
      } finally {
        Object.defineProperty(navigator, 'storage', {
          configurable: true,
          value: originalStorage,
        });
      }
    });

    it('handles RawBT WebSocket failure modes, DOM intent fallback, and LAN response schema fallback directly', async () => {
      const payload = new Uint8Array([0x1b, 0x40, 0x0a]);

      // 1. WebSocket undefined + fallbackToIntent=false rejects cleanly; true falls back to DOM anchor click
      vi.stubGlobal('WebSocket', undefined);
      await expect(
        dispatchRawbtUsbPrint(payload, { fallbackToIntent: false }),
      ).rejects.toThrow('Trình duyệt không hỗ trợ WebSocket');

      let capturedTarget = '';
      let capturedRel = '';
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        capturedTarget = this.target;
        capturedRel = this.rel;
      });
      const domFallback = await dispatchRawbtUsbPrint(payload, { fallbackToIntent: true });
      expect(domFallback.transport).toBe('RAWBT_INTENT');
      expect(domFallback.rawbtUri).toMatch(/^rawbt:base64,/);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(capturedTarget).toBe('_blank');
      expect(capturedRel).toBe('noopener noreferrer');

      // 2. WebSocket throwing on construction + onerror + timeout + send throwing
      vi.stubGlobal(
        'WebSocket',
        vi.fn(() => {
          throw new Error('WS constructor blocked');
        }),
      );
      await expect(dispatchRawbtUsbPrint(payload, { fallbackToIntent: false })).rejects.toThrow(
        'WS constructor blocked',
      );

      class ErrorWebSocket {
        binaryType = 'blob';
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        close = vi.fn();
        send = vi.fn();
        constructor() {
          queueMicrotask(() => this.onerror?.());
        }
      }
      vi.stubGlobal('WebSocket', ErrorWebSocket);
      await expect(
        dispatchRawbtUsbPrint(payload, { wsUrl: 'ws://127.0.0.1:40213/', fallbackToIntent: false }),
      ).rejects.toThrow('Không kết nối được RawBT WebSocket');

      class SendThrowWebSocket {
        binaryType = 'blob';
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        close = vi.fn();
        send = vi.fn(() => {
          throw new Error('Buffer full');
        });
        constructor() {
          queueMicrotask(() => this.onopen?.());
        }
      }
      vi.stubGlobal('WebSocket', SendThrowWebSocket);
      await expect(dispatchRawbtUsbPrint(payload, { fallbackToIntent: false })).rejects.toThrow('Buffer full');

      vi.useFakeTimers();
      try {
        class HangingWebSocket {
          binaryType = 'blob';
          onopen: (() => void) | null = null;
          onerror: (() => void) | null = null;
          close = vi.fn();
          send = vi.fn();
        }
        vi.stubGlobal('WebSocket', HangingWebSocket);
        const pending = expect(
          dispatchRawbtUsbPrint(payload, { fallbackToIntent: false, wsTimeoutMs: 250 }),
        ).rejects.toThrow('Quá thời gian kết nối RawBT WebSocket (250ms)');
        await vi.advanceTimersByTimeAsync(260);
        await pending;
      } finally {
        vi.useRealTimers();
      }

      // 3. dispatchLanEscPosPrint falls back safely when API returns partial payload
      vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ partial: true });
      const lanRes = await dispatchLanEscPosPrint(payload, {
        lanHost: ' 192.168.1.201 ',
        lanPort: 9100,
        lanTimeoutMs: 3000,
      });
      expect(lanRes).toMatchObject({
        transport: 'LAN_ESCPOS',
        bytesSent: 3,
        lanResponse: { host: '192.168.1.201', port: 9100, bytesSent: 3 },
      });
    });

    it('renders indented topping rows and dynamic pair SL columns ("x2", "x2/món") without overflow on 58mm & 80mm ESC/POS', async () => {
      for (const [paperWidthDots, contentWidth, offsetX] of [
        [576, 536, 16],
        [384, 360, 12],
      ] as const) {
        const textPositions: Array<{ text: string; x: number; align: CanvasTextAlign; maxWidth?: number }> = [];
        const mockCtx = {
          fillStyle: '#FFFFFF',
          strokeStyle: '#000000',
          lineWidth: 1,
          font: '18px monospace',
          textAlign: 'left' as CanvasTextAlign,
          textBaseline: 'top' as CanvasTextBaseline,
          fillRect: vi.fn(),
          strokeRect: vi.fn(),
          beginPath: vi.fn(),
          moveTo: vi.fn(),
          lineTo: vi.fn(),
          stroke: vi.fn(),
          setLineDash: vi.fn(),
          drawImage: vi.fn(),
          measureText: (txt: string) => ({ width: txt.length * 8 }),
          fillText: vi.fn((txt: string, x: number, _y: number, maxWidth?: number) => {
            textPositions.push({ text: txt, x, align: mockCtx.textAlign, maxWidth });
          }),
          getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4).fill(255),
            width: w,
            height: h,
          })),
        } as unknown as CanvasRenderingContext2D;

        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as never);

        const ticketDiv = document.createElement('div');
        ticketDiv.className = 'ticket-page';
        ticketDiv.innerHTML = `
          <div data-print-kind="heading">BẾP NẤU</div>
          <div data-print-kind="pair" data-print-bold><span>Mì Sườn Sụn</span><span>02</span></div>
          <div data-print-kind="text" data-print-indent="1">+ Bò Mỹ (10k)</div>
          <div data-print-kind="pair" data-print-indent="1" data-print-bold><span>+ Xúc xích thêm đặc biệt (5k)</span><span>x2/món</span></div>
        `;

        const result = await renderTicketPageToMonochrome(ticketDiv, paperWidthDots, 165, contentWidth, offsetX);
        expect(result.widthDots).toBe(paperWidthDots);

        const boMy = textPositions.find((p) => p.text === '+ Bò Mỹ (10k)');
        expect(boMy?.x).toBeGreaterThan(offsetX);
        expect(boMy?.align).toBe('left');

        const toppingRight = textPositions.find((p) => p.text === 'x2/món');
        expect(toppingRight?.x).toBe(offsetX + contentWidth);
        expect(toppingRight?.align).toBe('right');

        const toppingLeftLines = textPositions.filter((p) => p.text.startsWith('+ Xúc') || p.text.startsWith('chế') || p.x > offsetX && p.align === 'left' && p.text !== '+ Bò Mỹ (10k)');
        expect(toppingLeftLines.length).toBeGreaterThan(0);
        for (const leftDraw of toppingLeftLines) {
          expect(leftDraw.x).toBeGreaterThan(offsetX);
          expect((leftDraw.x - offsetX) + (leftDraw.maxWidth ?? 0)).toBeLessThanOrEqual(contentWidth);
        }
      }
    });
  });

  describe('5. PC Local Bridge (Independent Cash Drawer, 1-Touch Silent Print & Desktop Button)', () => {
    it('rejects manual cash drawer in BROWSER mode when Local Bridge is disabled without calling backend or RawBT', async () => {
      const postSpy = vi.spyOn(apiClient, 'post');
      const wsSpy = vi.fn();
      vi.stubGlobal('WebSocket', wsSpy);

      const cfg = useThermalPrinterConfigStore.getState().config;
      await expect(dispatchAuthorizedCashDrawer(cfg, undefined, '')).rejects.toThrow(/Local Bridge/i);
      expect(postSpy).not.toHaveBeenCalled();
      expect(wsSpy).not.toHaveBeenCalled();
    });

    it('authorizes manual LOCAL_BRIDGE drawer with backend and dispatches kick to Local Bridge with X-Bridge-Token', async () => {
      useThermalPrinterConfigStore.getState().updateConfig({
        driver: 'BROWSER',
        localBridgeEnabled: true,
        localBridgeUrl: 'http://127.0.0.1:40214',
        localBridgeTargetType: 'OS_PRINTER',
        localBridgePrinterName: 'Sapo SPR02 (XP-80C)',
        localBridgePin: 0,
      });
      useThermalPrinterConfigStore.getState().setLocalBridgeToken('bridge-secret-token');

      const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ driver: 'LOCAL_BRIDGE' });
      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          transport: 'OS_PRINTER',
          target: 'Sapo SPR02 (XP-80C)',
          bytesSent: 7,
        }),
      });
      vi.stubGlobal('fetch', fetchSpy);

      const state = useThermalPrinterConfigStore.getState();
      const res = await dispatchAuthorizedCashDrawer(state.config, undefined, state.localBridgeToken);

      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/print/cash-drawer', { driver: 'LOCAL_BRIDGE' });
      expect(fetchSpy).toHaveBeenCalledWith(
        'http://127.0.0.1:40214/cash-drawer/kick',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
            'X-Bridge-Token': 'bridge-secret-token',
          }),
        }),
      );
      expect(res).toEqual({
        transport: 'LOCAL_BRIDGE_OS_PRINTER',
        target: 'Sapo SPR02 (XP-80C)',
        bytesSent: 7,
      });
    });

    it('routes BROWSER print jobs through Local Bridge /print/escpos when localBridgeSilentPrint is enabled without window.print or ESC p', async () => {
      useThermalPrinterConfigStore.getState().updateConfig({
        driver: 'BROWSER',
        localBridgeEnabled: true,
        localBridgeSilentPrint: true,
        localBridgeUrl: 'http://127.0.0.1:40214',
        localBridgeTargetType: 'OS_PRINTER',
        localBridgePrinterName: 'Sapo SPR02 (XP-80C)',
      });
      useThermalPrinterConfigStore.getState().setLocalBridgeToken('silent-print-token');

      const windowPrintSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
      let sentBody: { targetType?: string; printerName?: string; payloadBase64?: string } = {};
      const fetchSpy = vi.fn().mockImplementation(async (_url, init?: RequestInit) => {
        sentBody = JSON.parse(String(init?.body ?? '{}'));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            transport: 'OS_PRINTER',
            target: 'Sapo SPR02 (XP-80C)',
            bytesSent: 120,
          }),
        };
      });
      vi.stubGlobal('fetch', fetchSpy);

      function SilentPrintHarness() {
        const printer = useThermalPrinter();
        return (
          <button
            type="button"
            data-testid="btn-silent-print-test"
            onClick={() =>
              printer.printOfficialReceipt({
                orderCode: 'HD-BRIDGE-01',
                tableLabel: 'BÀN 03',
                paymentMethod: 'CASH',
                cashAmount: 50000,
                transferAmount: 0,
                totalAmount: 50000,
                items: [
                  {
                    name: 'Mì Cay Bò',
                    quantity: 1,
                    unitPrice: 50000,
                    lineTotal: 50000,
                    modifiers: [],
                    note: null,
                  },
                ],
              })
            }
          >
            Print
          </button>
        );
      }

      render(
        <ThermalPrintProvider>
          <SilentPrintHarness />
        </ThermalPrintProvider>,
      );

      fireEvent.click(screen.getByTestId('btn-silent-print-test'));
      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith(
          'http://127.0.0.1:40214/print/escpos',
          expect.objectContaining({
            method: 'POST',
            headers: expect.objectContaining({
              'X-Bridge-Token': 'silent-print-token',
            }),
          }),
        );
      });
      expect(windowPrintSpy).not.toHaveBeenCalled();
      expect(sentBody.targetType).toBe('OS_PRINTER');
      expect(sentBody.printerName).toBe('Sapo SPR02 (XP-80C)');
      const decoded = Uint8Array.from(atob(sentBody.payloadBase64 ?? ''), (c) => c.charCodeAt(0));
      expect(countSubsequenceOccurrences(decoded, ESC_POS_COMMANDS.CASH_DRAWER_KICK)).toBe(0);
    });

    it('renders DesktopCashDrawerButton according to RBAC and triggers 1-click Local Bridge drawer kick', async () => {
      useAuthStore.getState().setAuth({
        accessToken: 'tok',
        user: {
          id: 9,
          employeeId: 9,
          username: 'cashier-nodrawer',
          fullName: 'Không quyền mở két',
          isSuperAdmin: false,
          permissions: UserPermissionsSchema.parse({ pos: { view: true, openCashDrawer: false } }),
        },
      });
      const { rerender } = render(
        <ThermalPrintProvider>
          <DesktopCashDrawerButton />
        </ThermalPrintProvider>,
      );
      expect(screen.queryByTestId('pos-desktop-open-cash-drawer-btn')).not.toBeInTheDocument();

      useAuthStore.getState().setAuth({
        accessToken: 'tok',
        user: {
          id: 10,
          employeeId: 10,
          username: 'cashier-drawer',
          fullName: 'Có quyền mở két',
          isSuperAdmin: false,
          permissions: UserPermissionsSchema.parse({ pos: { view: true, openCashDrawer: true } }),
        },
      });
      useThermalPrinterConfigStore.getState().updateConfig({
        driver: 'BROWSER',
        localBridgeEnabled: true,
        localBridgePrinterName: 'Sapo SPR02 (XP-80C)',
      });
      useThermalPrinterConfigStore.getState().setLocalBridgeToken('desktop-btn-token');

      const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ driver: 'LOCAL_BRIDGE' });
      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          transport: 'OS_PRINTER',
          target: 'Sapo SPR02 (XP-80C)',
          bytesSent: 7,
        }),
      });
      vi.stubGlobal('fetch', fetchSpy);

      rerender(
        <ThermalPrintProvider>
          <DesktopCashDrawerButton />
        </ThermalPrintProvider>,
      );

      const btn = screen.getByTestId('pos-desktop-open-cash-drawer-btn');
      fireEvent.click(btn);
      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/print/cash-drawer', { driver: 'LOCAL_BRIDGE' });
        expect(fetchSpy).toHaveBeenCalledWith(
          'http://127.0.0.1:40214/cash-drawer/kick',
          expect.anything(),
        );
      });
      useAuthStore.getState().clearAuth();
    });

    it('configures Local Bridge controls in PrinterHardwareSettingsPanel (health check, printer list, silent print & drawer kick)', async () => {
      useAuthStore.setState({ user: { ...useAuthStore.getState().user!, isSuperAdmin: true } });
      const user = userEvent.setup();

      const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ driver: 'LOCAL_BRIDGE' });
      const fetchSpy = vi.fn().mockImplementation(async (url: string) => {
        if (url.endsWith('/health')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, version: '1.0.0', platform: 'win32', host: '127.0.0.1', port: 40214 }),
          };
        }
        if (url.endsWith('/printers')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, platform: 'win32', printers: ['Sapo SPR02 (XP-80C)'] }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            transport: 'OS_PRINTER',
            target: 'Sapo SPR02 (XP-80C)',
            bytesSent: 7,
          }),
        };
      });
      vi.stubGlobal('fetch', fetchSpy);

      render(
        <ThermalPrintProvider>
          <PrinterHardwareSettingsPanel />
        </ThermalPrintProvider>,
      );

      expect(screen.getByTestId('printer-local-bridge-config-box')).toBeInTheDocument();
      await user.click(screen.getByTestId('local-bridge-enabled-checkbox'));
      expect(useThermalPrinterConfigStore.getState().config.localBridgeEnabled).toBe(true);

      const tokenInput = screen.getByTestId('input-local-bridge-token');
      fireEvent.change(tokenInput, { target: { value: 'panel-bridge-token' } });
      expect(useThermalPrinterConfigStore.getState().localBridgeToken).toBe('panel-bridge-token');

      await user.click(screen.getByTestId('btn-check-local-bridge-health'));
      expect(await screen.findByTestId('local-bridge-check-note')).toHaveTextContent(/Local Bridge v1\.0\.0/i);

      await user.click(screen.getByTestId('btn-fetch-local-bridge-printers'));
      const chip = await screen.findByTestId('local-bridge-printer-chip-Sapo SPR02 (XP-80C)');
      await user.click(chip);
      expect(useThermalPrinterConfigStore.getState().config.localBridgePrinterName).toBe('Sapo SPR02 (XP-80C)');

      await user.click(screen.getByTestId('local-bridge-silent-print-checkbox'));
      expect(useThermalPrinterConfigStore.getState().config.localBridgeSilentPrint).toBe(true);

      await user.click(screen.getByTestId('btn-test-cash-drawer-kick'));
      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/print/cash-drawer', { driver: 'LOCAL_BRIDGE' });
      });
      expect(screen.getByTestId('printer-hardware-status-message')).toHaveTextContent(/Cầu nối PC/i);
    });

    it('preserves localBridgeToken across logout (Invariant 9) and covers LAN_TCP, invalid URL, token toggle, setup guide & error notes', async () => {
      useAuthStore.getState().setAuth({
        accessToken: 'tok-bridge',
        user: {
          id: 1,
          employeeId: 1,
          username: 'admin',
          fullName: 'Quản trị',
          isSuperAdmin: true,
          permissions: UserPermissionsSchema.parse({ pos: { view: true, openCashDrawer: true, configureDevicePrinter: true } }),
        },
      });
      const user = userEvent.setup();
      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ error: 'X-Bridge-Token không đúng' }),
      });
      vi.stubGlobal('fetch', fetchSpy);

      render(
        <ThermalPrintProvider>
          <PrinterHardwareSettingsPanel />
        </ThermalPrintProvider>,
      );

      await user.click(screen.getByTestId('local-bridge-enabled-checkbox'));
      const setupGuide = screen.getByTestId('local-bridge-setup-guide');
      expect(setupGuide).toHaveTextContent(/install-windows-startup\.ps1/i);
      expect(setupGuide).toHaveTextContent(/Private Network Access/i);

      // Token visibility toggle & logout preservation (Invariant 9)
      const tokenInput = screen.getByTestId('input-local-bridge-token') as HTMLInputElement;
      expect(tokenInput.type).toBe('password');
      await user.click(screen.getByTestId('btn-toggle-local-bridge-token'));
      expect(tokenInput.type).toBe('text');

      fireEvent.change(tokenInput, { target: { value: 'keep-after-logout-token' } });
      useAuthStore.getState().clearAuth();
      expect(useThermalPrinterConfigStore.getState().localBridgeToken).toBe('keep-after-logout-token');
      expect(useThermalPrinterConfigStore.getState().config.localBridgeEnabled).toBe(true);

      // Re-auth as SuperAdmin to test controls
      useAuthStore.setState({
        user: {
          id: 1,
          employeeId: 1,
          username: 'admin',
          fullName: 'Quản trị',
          isSuperAdmin: true,
          permissions: UserPermissionsSchema.parse({ pos: { view: true, openCashDrawer: true, configureDevicePrinter: true } }),
        },
      });

      // Invalid Local Bridge URL -> displays inline error
      fireEvent.change(screen.getByTestId('input-local-bridge-url'), {
        target: { value: 'https://evil.example:40214' },
      });
      expect(screen.getByTestId('local-bridge-url-error')).toBeInTheDocument();

      // Restore valid URL and test 401 health-check error surface
      fireEvent.change(screen.getByTestId('input-local-bridge-url'), {
        target: { value: 'http://127.0.0.1:40214' },
      });
      expect(screen.queryByTestId('local-bridge-url-error')).not.toBeInTheDocument();
      await user.click(screen.getByTestId('btn-check-local-bridge-health'));
      expect(await screen.findByTestId('local-bridge-check-note')).toHaveTextContent(/X-Bridge-Token không đúng/i);

      // Switch Local Bridge target to LAN_TCP & select Pin 5
      await user.click(screen.getByTestId('local-bridge-target-LAN_TCP'));
      expect(useThermalPrinterConfigStore.getState().config.localBridgeTargetType).toBe('LAN_TCP');
      await user.click(screen.getByTestId('local-bridge-pin-1'));
      expect(useThermalPrinterConfigStore.getState().config.localBridgePin).toBe(1);

      // Silent print with empty token shows clear error instead of crashing
      useThermalPrinterConfigStore.getState().setLocalBridgeToken('');
      await user.click(screen.getByTestId('local-bridge-silent-print-checkbox'));
      await user.click(screen.getByTestId('btn-test-thermal-print'));
      expect(screen.getByTestId('printer-hardware-status-message')).toHaveTextContent(/Token/i);
    });

    it('surfaces destructive toast when silent Local Bridge print fails on /pos', async () => {
      useThermalPrinterConfigStore.getState().updateConfig({
        driver: 'BROWSER',
        localBridgeEnabled: true,
        localBridgeSilentPrint: true,
        localBridgeUrl: 'http://127.0.0.1:40214',
        localBridgeTargetType: 'OS_PRINTER',
        localBridgePrinterName: 'Sapo SPR02 (XP-80C)',
      });
      useThermalPrinterConfigStore.getState().setLocalBridgeToken('silent-print-err-token');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce({
          ok: false,
          status: 502,
          json: async () => ({ error: 'WinSpool StartDocPrinter failed' }),
        }),
      );

      function SilentPrintFailureHarness() {
        const printer = useThermalPrinter();
        return (
          <button
            type="button"
            data-testid="btn-silent-print-fail"
            onClick={() =>
              printer.printOfficialReceipt({
                orderCode: 'HD-BRIDGE-ERR',
                tableLabel: 'BÀN 04',
                paymentMethod: 'CASH',
                cashAmount: 50000,
                transferAmount: 0,
                totalAmount: 50000,
                items: [
                  {
                    name: 'Mì Cay Bò',
                    quantity: 1,
                    unitPrice: 50000,
                    lineTotal: 50000,
                    modifiers: [],
                    note: null,
                  },
                ],
              })
            }
          >
            Print Fail
          </button>
        );
      }

      render(
        <ThermalPrintProvider>
          <SilentPrintFailureHarness />
        </ThermalPrintProvider>,
      );

      fireEvent.click(screen.getByTestId('btn-silent-print-fail'));
      await waitFor(() => {
        const destructive = useToastStore
          .getState()
          .toasts.find((item) => item.variant === 'destructive');
        expect(destructive).toBeDefined();
        expect(destructive?.title).toBe('Không thể in phiếu nhiệt');
        expect(destructive?.description).toContain('WinSpool StartDocPrinter failed');
      });
    });

    it('S28-U01: renders Story 28 merged contact & In/Out lines into monochrome ESC/POS raster at 576 dots (80mm) and 384 dots (58mm)', async () => {
      const drawnTexts: string[] = [];
      const mockCtx = {
        fillStyle: '#FFFFFF',
        strokeStyle: '#000000',
        lineWidth: 1,
        font: '18px monospace',
        textAlign: 'left' as CanvasTextAlign,
        textBaseline: 'top' as CanvasTextBaseline,
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        setLineDash: vi.fn(),
        drawImage: vi.fn(),
        measureText: (txt: string) => ({ width: txt.length * 8 }),
        fillText: vi.fn((txt: string) => {
          drawnTexts.push(txt);
        }),
        getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(255),
          width: w,
          height: h,
        })),
      } as unknown as CanvasRenderingContext2D;
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as never);

      const ticketDiv = document.createElement('div');
      ticketDiv.className = 'ticket-page';
      ticketDiv.innerHTML = `
        <div data-print-kind="text" data-print-scale="0.85" data-print-align="center">ĐC: Lạng Giang - Bắc Ninh | ĐT: 0355859392</div>
        <div data-print-kind="text" data-print-scale="0.85">In: 11:00:00 - Out: 12:30:00 - 15/11/2026</div>
      `;

      const raster80 = await renderTicketPageToMonochrome(ticketDiv, 576, 165, 576, 0);
      expect(raster80.widthDots).toBe(576);
      expect(drawnTexts.join(' ')).toContain('ĐC: Lạng Giang - Bắc Ninh');
      expect(drawnTexts.join(' ')).toContain('In: 11:00:00');

      drawnTexts.length = 0;
      const raster58 = await renderTicketPageToMonochrome(ticketDiv, 384, 165, 384, 0);
      expect(raster58.widthDots).toBe(384);
      expect(drawnTexts.join(' ')).toContain('0355859392');
      expect(drawnTexts.join(' ')).toContain('15/11/2026');
    });
  });
});
