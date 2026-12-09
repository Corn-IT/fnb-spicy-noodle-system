-- Add product temporary hidden flag, enforce availability/hidden invariant,
-- backfill archived rows, and normalize active product sort_order to contiguous 1..N.

ALTER TABLE "products"
  ADD COLUMN "is_hidden" BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE "products"
SET "is_hidden" = TRUE,
    "is_available" = FALSE
WHERE "sort_order" < 0;

UPDATE "products"
SET "is_available" = FALSE
WHERE "is_hidden" = TRUE AND "is_available" = TRUE;

WITH ranked AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "sort_order" ASC, "id" ASC)::int AS new_pos
  FROM "products"
  WHERE "sort_order" >= 0
)
UPDATE "products" p
SET "sort_order" = ranked.new_pos
FROM ranked
WHERE p."id" = ranked."id"
  AND p."sort_order" <> ranked.new_pos;

ALTER TABLE "products"
  ADD CONSTRAINT "chk_products_hidden_unavailable"
  CHECK (NOT ("is_hidden" AND "is_available"));

CREATE INDEX "idx_products_visibility_sort"
  ON "products" ("is_hidden", "sort_order", "id");
