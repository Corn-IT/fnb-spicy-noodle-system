# Story 28 · Cải tiến Phiếu in Nhiệt (`paymentMethod` toggle, `Vào/Ra`, `ĐC | ĐT`)

## Phạm vi

Áp dụng cho `OfficialReceiptSlip` (Hoá đơn thanh toán) và `ProvisionalVietQrSlip` (Phiếu tạm tính) trên cả Browser Print và ESC/POS Monochrome Raster (`576 dots` / 80mm và `384 dots` / 58mm).

## Thay đổi chi tiết

1. **Công tắc `"Phương thức thanh toán"` (độc lập với `paymentBreakdown`):**
   - Thêm `printTemplates.official.blocks.paymentMethod: z.boolean()` (mặc định `true`) vào `packages/shared/src/schemas/store-settings.schema.ts`, tự động backfill `true` cho dữ liệu cũ qua `mergePrintTemplateBranch`.
   - Thêm nhãn diff `Hoá đơn thanh toán · Hiện phương thức thanh toán` trong `packages/shared/src/utils/audit-diff.util.ts`.
   - Thêm công tắc `{ key: 'paymentMethod', label: 'Phương thức thanh toán' }` trong `PrintTemplateCustomizer` và bọc dòng `Phương thức thanh toán:` trên `OfficialReceiptSlip`.
2. **Định dạng `Vào` / `Ra` (`Asia/Ho_Chi_Minh`, `hour12: false`) trên cả 2 phiếu:**
   - Helper `formatReceiptInOutLines(inIso, outIso)` trong `apps/web-app/src/components/print-slips/print-time.util.ts`:
     - **Cùng ngày (`DD/MM/YYYY`):** 1 dòng `Vào: HH:mm:ss - Ra: HH:mm:ss - DD/MM/YYYY` (`data-print-scale="0.9"`, đồng bộ cỡ chữ bình thường với các dòng metadata đầu phiếu, bỏ `fontSize: '0.85em'` lồng nhau).
     - **Khác ngày (`DD/MM/YYYY`):** 2 dòng, **`Vào` luôn nằm trên `Ra`**: `Vào: HH:mm:ss DD/MM/YYYY` rồi `Ra: HH:mm:ss DD/MM/YYYY` (`data-print-scale="0.9"`).
     - Timestamp không hợp lệ fallback an toàn, không crash render.
3. **Gộp dòng `ĐC | ĐT` trên cả 2 phiếu:**
   - Helper `formatReceiptContactLine({ address, phone, showAddress, showPhone })` trong `print-time.util.ts`.
   - Giữ nguyên `activeSettings.receipt.address.trim()` (đã có tiền tố `ĐC:` sẵn như `ĐC: Lạng Giang - Bắc Ninh`, không nhân đôi `ĐC:`).
   - Ghép `ĐT: ${phone.trim()}` bằng `' | '` chỉ khi cả hai bật và có nội dung; nếu chỉ còn 1 phần thì không dư dấu `|`; tắt/rỗng cả hai thì không render thẻ trống.

## Tiêu chí nghiệm thu chính

- Unit test cho `mergeStoreSettingsWithDefaults`, `diffStoreSettings`, `formatReceiptInOutLines` (cùng ngày, khác ngày, biên UTC/`+07:00`, invalid date), `formatReceiptContactLine` (cả 4 tổ hợp), và `paymentMethod` độc lập với `paymentBreakdown`.
- Test ESC/POS raster cho cả `576 dots` (80mm) và `384 dots` (58mm).
- Playwright `/settings?tab=receipt` + `pos-print-layout.spec.ts` (320/820/1366px) + ma trận 4 display scales + `@real` persist `PUT /api/v1/settings` đều pass.
