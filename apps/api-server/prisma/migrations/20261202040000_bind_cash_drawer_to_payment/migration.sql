CREATE TABLE "cash_drawer_grants" (
    "order_id" INTEGER NOT NULL,
    "request_id" UUID NOT NULL,
    "session_id" VARCHAR(64) NOT NULL,
    "driver" VARCHAR(16) NOT NULL,
    "lan_endpoint" VARCHAR(32),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    CONSTRAINT "cash_drawer_grants_pkey" PRIMARY KEY ("order_id"),
    CONSTRAINT "cash_drawer_grants_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "chk_cash_drawer_grants_driver" CHECK ("driver" IN ('LAN_ESCPOS', 'RAWBT_USB'))
);

CREATE UNIQUE INDEX "uq_cash_drawer_grants_request_id" ON "cash_drawer_grants"("request_id");

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fnb_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "cash_drawer_grants" TO "fnb_runtime";
    END IF;
END $$;
