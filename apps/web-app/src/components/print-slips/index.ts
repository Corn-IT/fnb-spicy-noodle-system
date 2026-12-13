export {
  buildCashDrawerKickPayload,
  buildFeedLinesCommand,
  buildLeftMarginCommand,
  computeThermalPrintArea,
  concatUint8Arrays,
  encodeMonochromeRasterBands,
  encodeThermalContainerToEscPos,
  ESC_POS_COMMANDS,
  ptToThermalDots,
  renderTicketPageToMonochrome,
  rgbaToMonochrome1Bit,
  uint8ArrayToBase64,
  type EscPosEncodeOptions,
  type ThermalPrintAreaMetrics,
} from './escpos-encoder.util';
export {
  KitchenCancelItemSlip,
  type KitchenCancelItemSlipProps,
  type KitchenCancelSlipItem,
} from './kitchen-cancel-item-slip';
export { KitchenSplitSlip, type KitchenSplitSlipProps } from './kitchen-split-slip';
export {
  OfficialReceiptSlip,
  type OfficialReceiptItem,
  type OfficialReceiptSlipProps,
} from './official-receipt-slip';
export {
  DesktopCashDrawerButton,
  type DesktopCashDrawerButtonProps,
} from './desktop-cash-drawer-button';
export {
  checkLocalBridgeHealth,
  dispatchAuthorizedCashDrawer,
  dispatchLanEscPosPrint,
  dispatchLocalBridgeCashDrawer,
  dispatchLocalBridgeEscPosPrint,
  dispatchRawbtUsbPrint,
  fetchLocalBridgePrinters,
  sendEscPosViaRawbtWebSocket,
  triggerRawbtIntentUri,
  validateLocalBridgeReady,
  type LocalBridgeHealthResult,
  type LocalBridgePrintersResult,
  type PhysicalPrintDispatchResult,
  type RawbtDispatchOptions,
} from './physical-print-transport.util';
export {
  buildThermalPrinterExportPayload,
  MAX_DEVICE_LABEL_LENGTH,
  MAX_LOCAL_BRIDGE_TOKEN_LENGTH,
  MAX_PRINTER_IMPORT_FILE_BYTES,
  parseThermalPrinterImportJson,
  summarizePrinterConfigDiff,
  THERMAL_PRINTER_CONFIG_STORAGE_KEY,
  useThermalPrinterConfigStore,
  type PrinterConfigDiffItem,
  type ThermalPrinterConfigState,
} from './printer-config.store';
export {
  ProvisionalVietQrSlip,
  type ProvisionalVietQrSlipData,
  type ProvisionalVietQrSlipProps,
} from './provisional-vietqr-slip';
export {
  STATION_META,
  StationLogo,
  type StationLogoProps,
  type StationLogoType,
} from './station-logos';
export {
  TableTransferNoticeSlip,
  type TableTransferNoticeSlipProps,
} from './table-transfer-notice-slip';
export { TableQrSlip, type TableQrSlipProps } from './table-qr-slip';
export {
  ThermalPrintProvider,
  useThermalPrinter,
  type ThermalPrinterContextValue,
  type ThermalPrintJob,
  type ThermalPrintProviderProps,
} from './thermal-print-provider';
export {
  buildVietQrEmvPayload,
  computeEmvCrc16,
  generateVietQrDataUrl,
  sanitizeVietQrMemo,
  type VietQrEmvOptions,
} from './vietqr-emv.util';
export {
  buildVietQrFallbackSvgDataUrl,
  buildVietQrImageUrl,
  buildVietQrTransferMemo,
  formatTableOrTakeawayShortCode,
  type VietQrFallbackOptions,
  type VietQrTableOptions,
  type VietQrUrlOptions,
} from './vietqr-url.util';
