ALTER TABLE "users"
  ADD COLUMN "active_session_mfa_verified" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "mfa_secret_encrypted" TEXT,
  ADD COLUMN "mfa_last_used_step" INTEGER,
  ADD COLUMN "mfa_failed_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "mfa_attempt_window_at" TIMESTAMPTZ(6);
