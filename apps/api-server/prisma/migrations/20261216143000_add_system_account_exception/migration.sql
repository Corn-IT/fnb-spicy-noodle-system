ALTER TABLE "users"
  ADD COLUMN "is_system_account" BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX "uq_users_single_system_account"
  ON "users" ("is_system_account")
  WHERE "is_system_account" = TRUE;

ALTER TABLE "users"
  ADD CONSTRAINT "chk_users_system_account_super_admin"
  CHECK (NOT "is_system_account" OR "is_super_admin");

ALTER TABLE "orders"
  ADD COLUMN "voided_by_system" BOOLEAN NOT NULL DEFAULT FALSE;
