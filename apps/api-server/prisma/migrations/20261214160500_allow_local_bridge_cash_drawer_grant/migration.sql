ALTER TABLE "cash_drawer_grants"
    DROP CONSTRAINT IF EXISTS "chk_cash_drawer_grants_driver";

ALTER TABLE "cash_drawer_grants"
    ADD CONSTRAINT "chk_cash_drawer_grants_driver"
    CHECK ("driver" IN ('LAN_ESCPOS', 'RAWBT_USB', 'LOCAL_BRIDGE'));
