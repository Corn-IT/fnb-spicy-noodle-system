-- Thêm cột sort_order cho modifier_groups và modifiers để giữ thứ tự cấu hình ổn định khi bảo toàn ID
ALTER TABLE "modifier_groups" ADD COLUMN "sort_order" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "modifiers" ADD COLUMN "sort_order" INTEGER NOT NULL DEFAULT 0;

-- Backfill sort_order dựa trên thứ tự ID tăng dần hiện có trong từng sản phẩm / từng nhóm
WITH ranked_groups AS (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "product_id" ORDER BY "id" ASC) - 1)::INTEGER AS "next_sort"
  FROM "modifier_groups"
)
UPDATE "modifier_groups" AS mg
SET "sort_order" = rg."next_sort"
FROM ranked_groups AS rg
WHERE mg."id" = rg."id";

WITH ranked_modifiers AS (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "group_id" ORDER BY "id" ASC) - 1)::INTEGER AS "next_sort"
  FROM "modifiers"
)
UPDATE "modifiers" AS m
SET "sort_order" = rm."next_sort"
FROM ranked_modifiers AS rm
WHERE m."id" = rm."id";

-- Chuẩn hoá dữ liệu cũ trước khi thêm CHECK constraint:
-- 1. Nhóm Đổi món chính (allow_substitution) luôn phải bật is_auto_select
UPDATE "modifier_groups"
SET "is_auto_select" = TRUE
WHERE "allow_substitution" = TRUE AND "is_auto_select" = FALSE;

-- 2. Nhóm Có sẵn mặc định / Đổi món chính cố định phụ thu = 0đ
UPDATE "modifiers" AS m
SET "extra_price" = 0.00
FROM "modifier_groups" AS mg
WHERE m."group_id" = mg."id"
  AND (mg."is_auto_select" = TRUE OR mg."allow_substitution" = TRUE)
  AND m."extra_price" <> 0.00;

ALTER TABLE "modifier_groups"
  ADD CONSTRAINT "chk_modifier_group_substitution_requires_auto"
  CHECK (NOT "allow_substitution" OR "is_auto_select");

CREATE INDEX "idx_modifier_groups_product_sort" ON "modifier_groups"("product_id", "sort_order", "id");
CREATE INDEX "idx_modifiers_group_sort" ON "modifiers"("group_id", "sort_order", "id");
