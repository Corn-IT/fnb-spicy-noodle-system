-- The historical D15 migration inserted a receiving account when it created the
-- table. Fresh installations require an operator to configure VietQR explicitly.
-- Keep the historical migration and preserve accounts on initialized databases.
DO $$
BEGIN
    IF to_regclass('_prisma_migrations') IS NULL THEN
        RETURN;
    END IF;

    DELETE FROM "payment_accounts" AS account
    USING "_prisma_migrations" AS legacy
    WHERE legacy.migration_name = '20261115101500_add_payment_accounts_qr_rotation'
      AND legacy.rolled_back_at IS NULL
      AND account.id = 1
      AND account.created_at BETWEEN legacy.started_at AND legacy.finished_at
      AND account.updated_at = account.created_at
      AND NOT EXISTS (SELECT 1 FROM "users")
      AND NOT EXISTS (SELECT 1 FROM "employees")
      AND NOT EXISTS (SELECT 1 FROM "orders");
END
$$;
