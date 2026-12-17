-- Story 25: Dine-in pay-and-hold table (table_hold_status = NONE | HOLDING | RELEASED)
ALTER TABLE "orders"
  ADD COLUMN "table_hold_status" VARCHAR(20) NOT NULL DEFAULT 'NONE',
  ADD COLUMN "table_hold_released_at" TIMESTAMPTZ(6),
  ADD COLUMN "table_hold_released_by" INTEGER REFERENCES "users"("id") ON DELETE SET NULL;

ALTER TABLE "orders"
  ADD CONSTRAINT "chk_order_table_hold"
  CHECK (
    "table_hold_status" IN ('NONE', 'HOLDING', 'RELEASED')
    AND (
      "table_hold_status" = 'NONE'
      OR (
        "order_type" = 'DINE_IN'
        AND "table_id" IS NOT NULL
        AND (
          "status" = 'PAID'
          OR ("table_hold_status" = 'RELEASED' AND "status" = 'VOIDED')
        )
      )
    )
  );

CREATE UNIQUE INDEX "idx_one_holding_order_per_table"
  ON "orders" ("table_id")
  WHERE "table_hold_status" = 'HOLDING';
