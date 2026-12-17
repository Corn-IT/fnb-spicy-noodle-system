-- Story 24: Idempotent QR submission guard (client_submission_id on order_items)
ALTER TABLE "order_items"
  ADD COLUMN "client_submission_id" UUID;

CREATE INDEX "idx_order_items_client_submission"
  ON "order_items" ("client_submission_id")
  WHERE "client_submission_id" IS NOT NULL;
