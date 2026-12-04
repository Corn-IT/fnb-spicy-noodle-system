ALTER TABLE "users"
  ADD COLUMN "active_session_recovery_expires_at" TIMESTAMPTZ(6),
  ADD COLUMN "mfa_recovery_code_hashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "mfa_pending_secret_encrypted" TEXT,
  ADD COLUMN "mfa_pending_session_id" VARCHAR(64),
  ADD COLUMN "mfa_pending_expires_at" TIMESTAMPTZ(6);
