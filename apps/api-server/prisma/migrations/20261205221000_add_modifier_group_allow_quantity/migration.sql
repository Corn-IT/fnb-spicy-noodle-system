-- Thêm cờ allow_quantity cho modifier_groups để cho phép chọn số lượng nhiều (>= 2) trên từng tuỳ chọn
ALTER TABLE "modifier_groups" ADD COLUMN "allow_quantity" BOOLEAN NOT NULL DEFAULT FALSE;

-- Backfill các nhóm gọi thêm hiện có (chọn nhiều, không tự bật sẵn, không đổi món chính, có tuỳ chọn cộng giá)
UPDATE "modifier_groups" AS mg
SET "allow_quantity" = TRUE
WHERE mg."is_auto_select" = FALSE
  AND mg."allow_substitution" = FALSE
  AND mg."max_select" > 1
  AND EXISTS (
    SELECT 1
    FROM "modifiers" AS m
    WHERE m."group_id" = mg."id"
      AND m."extra_price" > 0
  );

ALTER TABLE "modifier_groups"
  ADD CONSTRAINT "chk_modifier_group_allow_quantity"
  CHECK (
    NOT "allow_quantity"
    OR (NOT "is_auto_select" AND NOT "allow_substitution" AND "max_select" >= 2)
  );
