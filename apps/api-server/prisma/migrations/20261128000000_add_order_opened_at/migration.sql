ALTER TABLE "orders" ADD COLUMN "opened_at" TIMESTAMPTZ(6);
UPDATE "orders" SET "opened_at" = "created_at";
ALTER TABLE "orders" ALTER COLUMN "opened_at" SET NOT NULL;
ALTER TABLE "orders" ALTER COLUMN "opened_at" SET DEFAULT CURRENT_TIMESTAMP;
