-- Add 2-layer table turnover seat-state tracking on orders:
-- 1) SEATED: occupying the physical dining table
-- 2) QUEUED: new QR guest order created while table still has an active SEATED order
-- 3) DETACHED: counter released table to AVAILABLE while original order settles at counter

ALTER TABLE "orders"
  ADD COLUMN "table_seat_state" VARCHAR(16) NOT NULL DEFAULT 'SEATED',
  ADD COLUMN "table_released_at" TIMESTAMPTZ(6),
  ADD COLUMN "provisional_printed_at" TIMESTAMPTZ(6);

-- Backfill historical TAKEAWAY rows to NONE so seat-state invariant holds
UPDATE "orders"
SET "table_seat_state" = 'NONE',
    "table_released_at" = NULL
WHERE "order_type" = 'TAKEAWAY';

-- Best-effort backfill for active DINE_IN orders that already generated dynamic QR provisional payment info
UPDATE "orders"
SET "provisional_printed_at" = "created_at"
WHERE "status" = 'SERVING'
  AND "order_type" = 'DINE_IN'
  AND "payment_account_id" IS NOT NULL;

-- Replace single active-order-per-table constraint with separate unique partial indexes
-- for at most 1 SEATED order and at most 1 QUEUED order per table.
DROP INDEX IF EXISTS "idx_one_active_order_per_table";

ALTER TABLE "orders"
  ADD CONSTRAINT "chk_order_table_seat_state"
  CHECK (
    (
      "order_type" = 'TAKEAWAY'
      AND "table_seat_state" = 'NONE'
      AND "table_released_at" IS NULL
    )
    OR (
      "order_type" = 'DINE_IN'
      AND (
        ("table_seat_state" IN ('SEATED', 'QUEUED') AND "table_released_at" IS NULL)
        OR ("table_seat_state" = 'DETACHED' AND "table_released_at" IS NOT NULL)
      )
    )
  );

CREATE UNIQUE INDEX "idx_one_seated_order_per_table"
  ON "orders" ("table_id")
  WHERE "status" IN ('PENDING', 'SERVING')
    AND "table_seat_state" = 'SEATED'
    AND "table_id" IS NOT NULL;

CREATE UNIQUE INDEX "idx_one_queued_order_per_table"
  ON "orders" ("table_id")
  WHERE "status" IN ('PENDING', 'SERVING')
    AND "table_seat_state" = 'QUEUED'
    AND "table_id" IS NOT NULL;

CREATE INDEX "idx_orders_counter_settling"
  ON "orders" ("table_seat_state", "table_released_at")
  WHERE "status" IN ('PENDING', 'SERVING')
    AND "table_seat_state" = 'DETACHED';
