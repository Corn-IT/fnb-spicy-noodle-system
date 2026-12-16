-- Add Takeaway prepaid pickup queue tracking (WAITING_PICKUP / HANDED_OVER)
-- and composite index for /invoices paid_at sorting.

ALTER TABLE "orders"
  ADD COLUMN "takeaway_pickup_status" VARCHAR(20) NOT NULL DEFAULT 'NONE',
  ADD COLUMN "handed_over_at" TIMESTAMPTZ(6),
  ADD COLUMN "handed_over_by" INTEGER;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_handed_over_by_fkey"
  FOREIGN KEY ("handed_over_by") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill historical PAID TAKEAWAY orders to HANDED_OVER so they do not appear as pending pickup
UPDATE "orders"
SET "takeaway_pickup_status" = 'HANDED_OVER',
    "handed_over_at" = COALESCE("paid_at", "created_at")
WHERE "order_type" = 'TAKEAWAY' AND "status" = 'PAID';

ALTER TABLE "orders"
  ADD CONSTRAINT "chk_order_takeaway_pickup_status"
  CHECK (
    (
      "order_type" = 'DINE_IN'
      AND "takeaway_pickup_status" = 'NONE'
      AND "handed_over_at" IS NULL
      AND "handed_over_by" IS NULL
    )
    OR (
      "order_type" = 'TAKEAWAY'
      AND "takeaway_pickup_status" IN ('NONE', 'WAITING_PICKUP', 'HANDED_OVER')
      AND ("takeaway_pickup_status" <> 'WAITING_PICKUP' OR "status" = 'PAID')
      AND ("takeaway_pickup_status" <> 'HANDED_OVER' OR "handed_over_at" IS NOT NULL)
    )
  );

CREATE INDEX "idx_orders_takeaway_waiting_pickup"
  ON "orders" ("paid_at" ASC, "id" ASC)
  WHERE "order_type" = 'TAKEAWAY'
    AND "status" = 'PAID'
    AND "takeaway_pickup_status" = 'WAITING_PICKUP';

CREATE INDEX "idx_orders_status_paid_at"
  ON "orders" ("status", "paid_at" DESC, "id" DESC);
