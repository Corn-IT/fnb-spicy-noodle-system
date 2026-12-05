-- Nâng cấp cấu hình màu thương hiệu mặc định từ #E11D48 sang #C86428 (Cam Đất Quán)
-- và chuyển defaultTheme sang 'system' (Theo thiết bị) CHỈ khi cửa hàng vẫn đang dùng
-- màu mặc định cũ (#E11D48). Giữ nguyên hoàn toàn nếu quản trị đã chọn màu thương hiệu riêng.
UPDATE "master_data"
SET "metadata" = (
  "metadata"::jsonb
  || jsonb_build_object(
       'brandColor', '#C86428',
       'defaultTheme', 'system'
     )
  || CASE
       WHEN UPPER(COALESCE("metadata"->'qrCard'->>'accentColor', '')) = '#E11D48'
       THEN jsonb_build_object(
              'qrCard',
              COALESCE("metadata"->'qrCard', '{}'::jsonb) || jsonb_build_object('accentColor', '#C86428')
            )
       ELSE '{}'::jsonb
     END
)
WHERE "category" = 'SYSTEM_CONFIG'
  AND "normalized_name" = 'store_settings'
  AND "is_active" = TRUE
  AND UPPER(COALESCE("metadata"->>'brandColor', '')) = '#E11D48';
