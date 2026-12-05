# Story 22 · Chống bỏ sót & gian lận đồ gọi thêm trong Ghi chú QR (`QrNoteGuard`)

## Bối cảnh & bài toán

Khi khách tự đặt món qua QR tại bàn hoặc QR Mang về (`/q/:token`, `/qr/:token`), một số món/topping có tính thêm tiền (`extraPrice > 0`) được khai báo trong các nhóm **Tuỳ chọn** (`modifier_groups` / `modifiers`) hoặc bán kèm độc lập. Trong giờ cao điểm, nếu khách bỏ qua nút chọn trả phí phía trên rồi viết vào ô ghi chú (ví dụ: `"lấy thêm nấm kim châm"`, `"đổi ly lớn"`, `"thêm 2 xúc xích"`), thu ngân rất khó rà thủ công từng ghi chú, dễ gây thất thoát hoặc sai lệch phiếu bếp.

Đồng thời, hệ thống không được cản trở các **ghi chú chế biến hợp lệ** khi khách đã tích chọn topping trả phí (ví dụ: đã tích `"Nấm kim châm"` rồi ghi `"Để riêng phần Nấm Kim Châm ra không bỏ chung tô mì"`), không được tự ý cộng tiền âm thầm, không tạo truy vấn DB bổ sung trên từng phím gõ (`< 0.2 ms` mỗi lượt kiểm tra), và không thay đổi schema DB hiện hữu.

## Kiến trúc triển khai

### 1. Bộ máy dùng chung không phụ thuộc hạ tầng (`@fnb/shared`)

- Module thuần túy [qr-note-guard.util.ts](../../packages/shared/src/utils/qr-note-guard.util.ts) biên dịch trước chỉ mục từ khoá trực tiếp từ thực đơn (`buildProductNoteGuardIndex`, chạy cục bộ không dùng AI, tự bảo vệ ngay mọi món/tuỳ chọn tính phí mới tạo kèm tự sinh viết tắt chữ cái đầu an toàn ≥ 3 ký tự như `tct`/`pmq`/`nkc` và mở rộng biến thể `size/cỡ/ly/cốc/nồi`), xử lý tiếng Việt có/không dấu (phân biệt `bỏ` vs `bò`, `trứng` vs `trụng`), tách mệnh đề theo dấu câu/liên từ, đối chiếu:
  - Helper ngữ cảnh theo Trạm tầng 1 (`resolveQrNoteProductContext`, `resolveQrQuickNoteChipsForProduct`): chuyển tiêu đề/placeholder/sub-title/chip đúng ngữ cảnh **Ghi chú chế biến** (`BEP_NAU`, `BEP_CHIEN`, `BEP_*`, kèm ngoại lệ danh mục *Đồ Ăn Vặt Quầy Nước*), **Ghi chú pha chế** (`PHA_CHE` → `qr.noteGuard.helperHintDrink`), và **Ghi chú chế biến & pha chế** (`COMBO` → `qr.noteGuard.helperHintCombo`).
  - Danh sách miễn phí mặc định (`FREE_REQUEST_ALLOWLIST`: `nước dùng`, `hành lá`, `cay`, `đá`, `tương ớt`, `đũa`, `thìa`…).
  - Từ đồng nghĩa tích hợp (`BUILTIN_QR_NOTE_SYNONYMS`: `nấm kc`, `xx`, `size lớn`, `ly lớn`, `bò mỹ`…) và từ đồng nghĩa tuỳ chỉnh từ quán (`customSynonyms`).
  - Từ điển phủ định/giảm lượng (`không`, `ko`, `bỏ`, `đừng`, `ít`, `hạn chế`…) và bối cảnh chế biến ngay sau cụm (`để riêng`, `trụng kỹ`, `không bỏ chung`…), kèm bộ khử đồng âm tiếng Việt (`EXCLUDED_ACCENTED_HOMONYMS_BY_NORM`: `dầu mỡ`/`đau bụng` ≠ `Đậu`, `năm bát` ≠ `Nấm`, `bò` ≠ `bỏ`), bảo toàn cụm `bỏ <món> vào tô` (yêu cầu cho vào chứ không phải bỏ ra), chuẩn hoá đổi vị miễn phí (`"Đổi tôm sang mực"`), tách liên từ `và`/`với` đa ý định, tên viết liền (`namkimcham`, `them 2xx`, `sizeL`) và hậu tố tiền có khoảng trắng (`10 k`).
  - Món không có nhóm `0đ` mặc định (như `Bánh Mì Chảo`): không chặn nhầm ghi chú chế biến của khách (`"Pate chín kỹ"`), chuyển thành cờ thu ngân (`posReviewFlags`). Helper `isStandaloneAddonMenuProduct` dùng chung giữa Client và Backend.
- Phân tách **2 tầng phản hồi**:
  - **Tầng 1 (Chặn & Chuyển đổi 1 chạm — `BLOCK_CONVERT` / `BLOCK_OUT_OF_STOCK` / `BLOCK_LIMIT_REACHED`):** Khi tuỳ chọn tính phí chưa được chọn nhưng được nhắc tới dưới dạng thêm mới/nâng size/không có phủ định; báo `hasConflictingSingleSelect` khi nhắc ≥ 2 tuỳ chọn trong cùng nhóm radio `maxSelect = 1`. Hàm `cleanQrNoteAfterConversion` / `cleanQrNoteForIssues` giữ lại từ nối `"Lấy thêm ..."` khi chuyển lẻ 1 trong nhiều món và xoá sạch toàn bộ khi chuyển tất cả.
  - **Tầng 2 (Gợi ý nhẹ hoặc Cờ thu ngân):** Khi tuỳ chọn đã được chọn từ trước nhưng khách viết thêm phần (`SOFT_INCREASE_QTY` kèm `maxAchievableQty` & `limitReached` khi chạm trần `maxSelect`, không chặn nút gửi) hoặc mệnh đề mơ hồ (`posReviewFlags`, giữ nguyên nếu có món tính phí chứ không bị xoá nhầm khi xen từ miễn phí như `"tô"`) để gắn cờ cho thu ngân tại quầy (`analyzePosOrderNoteFlags`).

### 2. Chốt chặn Backend (`@fnb/api-server`)

- Trong `PosQrHelper` ([pos-qr.helper.ts](../../apps/api-server/src/modules/pos/helpers/pos-qr.helper.ts)), đọc cấu hình `qr.noteGuard` từ `master_data` (`resolveStoreQrNoteGuardConfig`) **trước** khi mở `$transaction` / khoá dòng `FOR UPDATE`, truyền `orderLevelNote` vào `resolveOrderItems` cho **cả đơn `DINE_IN` lẫn `TAKEAWAY`**.
- Trong `resolveOrderItems` ([pos-shared.helper.ts](../../apps/api-server/src/modules/pos/helpers/pos-shared.helper.ts)), khi `options.enforceQrNoteGuard.enabled === true`:
  - Kiểm tra từng `itemNote` bằng `analyzeQrItemNote` và ghi chú cấp đơn (`orderLevelNote`) bằng `analyzeQrTakeawayNote`; chỉ truy vấn món topping bán rời (`isStandaloneAddonMenuProduct`) khi có `orderLevelNote` không rỗng — hỗ trợ bắt gian lận ngay cả khi giỏ chỉ gồm món không có modifier (như `Đùi Gà KFC`).
  - Nếu có vi phạm tầng 1 → ném `UnprocessableEntityException` (`HTTP 422`) với mã `ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER`, `details.items` gắn rõ `{ itemIndex, modifierId }` theo từng dòng + log cảnh báo có `requestId` (`Logger.warn`), không giữ khoá DB.
- Không chặn đơn nhân viên tạo/sửa trực tiếp trên POS quầy (`POS_COUNTER`).

### 3. Trải nghiệm Khách QR, Thu ngân POS & Cài đặt Quán (`@fnb/web-app`)

- **QR Khách (`/q/:token`, `/qr/:token`):**
  - [modifier-selector-sheet.tsx](../../apps/web-app/src/features/qr-order/components/modifier-selector-sheet.tsx): Đổi động tiêu đề (`Ghi chú chế biến` / `Ghi chú pha chế` / `Ghi chú chế biến & pha chế`), placeholder, hướng dẫn và bộ chip gợi ý nhanh theo Trạm tầng 1 (`resolveQrNoteProductContext`, `resolveQrQuickNoteChipsForProduct`); phân tích Tầng 1 **đồng bộ tức thì `0ms`** (`liveAnalysis`, giữ debounce `250ms` cho Tầng 2), dùng icon phi-AI (`PlusCircle`, `ListChecks`) thay cho `Sparkles`. Hỗ trợ chế độ sửa lại món từ giỏ hàng (`initialQuantity`, `initialModifiers`, `initialItemNote`, `confirmLabel` qua `hydrateModifierSelectionFromExisting`), ẩn nút **Chuyển tất cả** khi có `hasConflictingSingleSelect` (hiện gợi ý chọn 1 cỡ), và ẩn nút **Tăng lên xN** khi Tầng 2 `limitReached = true`.
  - [qr-cart-sheet.tsx](../../apps/web-app/src/features/qr-order/components/qr-cart-sheet.tsx) & [qr-order-page.tsx](../../apps/web-app/src/features/qr-order/components/qr-order-page.tsx): Phân tích đồng bộ `0ms` cho `takeawayNote` (`liveTakeawayAnalysis`) kèm sub-title thích ứng theo giỏ đồ ăn/uống/combo, nút **Sửa** (bút chì) trực tiếp trên từng dòng trong giỏ và tự mở giỏ + tô sáng đúng dòng có lỗi `{ itemIndex, modifierId }` khi backend trả `422 QR_NOTE_CONTAINS_PAID_MODIFIER`.
- **POS Desktop & POS Cảm ứng:**
  - [live-invoice-panel.tsx](../../apps/web-app/src/features/pos-counter/components/live-invoice-panel.tsx) & [touch-cart-panel.tsx](../../apps/web-app/src/features/pos-counter/touch/touch-cart-panel.tsx): Hiển thị banner tóm tắt và huy hiệu **Kiểm tra ghi chú** cho các món `NEW` thuộc đơn `QR_CODE` có ghi chú nghi vấn hoặc mơ hồ; thu ngân chạm thẳng để mở dialog sửa tuỳ chọn/giá, hoàn toàn không chặn thao tác.
- **Cài đặt Cửa hàng (`/settings` → Tab `Trang khách QR`):**
  - Không đổi DB schema: lưu dưới `StoreSettings.qr.noteGuard` (`enabled`, `quickNoteChips`, `quickNoteChipsByStation`, `customSynonyms`) trong `master_data` (`SYSTEM_CONFIG / store_settings`), đồng bộ realtime qua `store-settings:updated`.
  - [qr-note-guard-settings-card.tsx](../../apps/web-app/src/features/store-settings/components/qr-note-guard-settings-card.tsx): Bật/tắt bộ lọc, quản lý chip gợi ý nhanh theo từng Trạm tầng 1 (`BEP_NAU`, `BEP_CHIEN`, `PHA_CHE`, `COMBO`, trạm `BEP_*` mở rộng & `Mặc định chung`), ghi chú minh bạch chạy cục bộ không dùng AI và tự bảo vệ mọi tuỳ chọn tính phí mới tạo, thu gọn *Từ đồng nghĩa tuỳ chỉnh* vào khối **Tuỳ chọn nâng cao** đóng mặc định, và khung thử nghiệm nhanh (`FlaskConical`) cho chọn trực tiếp món thật từ thực đơn (fallback 2 mẫu Đồ ăn & Đồ uống).

## Tiêu chí nghiệm thu & kiểm thử

- `@fnb/shared`: Unit test 13 tình huống (happy path, hardening `FP-01..04`, `FN-01..05`, `UX-01..03`, idempotency chip chế biến) + benchmark 1.000 lượt chạy `< 250 ms`.
- `@fnb/api-server`: Integration spec kiểm tra `422 QR_NOTE_CONTAINS_PAID_MODIFIER` cho `itemNote`, `orderLevelNote` (cả `DINE_IN` lẫn `TAKEAWAY`), món 0 modifier kèm topping bán rời, `details.items` gắn `itemIndex` + **corpus toàn bộ 164 món thực từ `seed-data.ts`** (`qr-note-guard-seed-corpus.spec.ts`: `0` false positive, `100%` bắt bypass).
- `@fnb/web-app`: Vitest component test cho `ModifierSelectorSheet`, `QrCartSheet`, `QrOrderPage` (`422` recovery), `LiveInvoicePanel`, `TouchCartPanel`, `QrNoteGuardSettingsCard`; Playwright E2E mock trên Chromium Desktop + WebKit Mobile (`qr-note-guard-pos-flow.spec.ts`) kèm `auditPageLayout` và bộ `@real` (`qr-note-guard-real.spec.ts`).
