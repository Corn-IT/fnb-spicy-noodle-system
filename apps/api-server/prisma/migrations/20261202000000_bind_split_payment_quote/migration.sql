CREATE TABLE "split_payment_quotes" (
    "id" UUID NOT NULL,
    "order_id" INTEGER NOT NULL,
    "selection_key" CHAR(64) NOT NULL,
    "snapshot_key" CHAR(64) NOT NULL,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "transfer_amount" DECIMAL(12,2) NOT NULL,
    "payment_account_id" INTEGER,
    "recipient_key" CHAR(64) NOT NULL,
    "qr_rotated" BOOLEAN NOT NULL,
    "qr_over_limit" BOOLEAN NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    CONSTRAINT "split_payment_quotes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_split_payment_quote_amounts" CHECK ("transfer_amount" >= 0 AND "transfer_amount" <= "total_amount" AND ("transfer_amount" > 0 OR "total_amount" = 0)),
    CONSTRAINT "split_payment_quotes_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "split_payment_quotes_payment_account_id_fkey" FOREIGN KEY ("payment_account_id") REFERENCES "payment_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_split_payment_quotes_selection" ON "split_payment_quotes"("order_id", "selection_key");
CREATE INDEX "idx_split_payment_quotes_account" ON "split_payment_quotes"("payment_account_id");

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fnb_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "split_payment_quotes" TO "fnb_runtime";
    END IF;
END $$;
