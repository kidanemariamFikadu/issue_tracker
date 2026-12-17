-- NFR-2 / NFR-5 - the audit trail of the emergency `recover-account` operator command.
-- No foreign keys on purpose: the record outlives a removed account. It holds counts and
-- names only, never a secret, token or link.

-- CreateTable
CREATE TABLE "account_recovery_log" (
    "id" BIGSERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "user_email" TEXT NOT NULL,
    "user_role" TEXT NOT NULL,
    "via" TEXT NOT NULL,
    "performed_on" TEXT,
    "authenticator_removed" BOOLEAN NOT NULL,
    "passkeys_removed" INTEGER NOT NULL,
    "recovery_codes_cleared" BOOLEAN NOT NULL,
    "sessions_revoked" INTEGER NOT NULL,
    "api_tokens_revoked" INTEGER NOT NULL,
    "admins_notified" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_recovery_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "account_recovery_log_user_id_at_idx" ON "account_recovery_log"("user_id", "at");

-- Append-only: a row, once written, can be neither changed nor removed through SQL
-- UPDATE or DELETE. (TRUNCATE, which only a table owner can run, is not blocked; the
-- integration suite empties every table with it between tests.)
CREATE FUNCTION "account_recovery_log_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'account_recovery_log is append-only (% refused)', TG_OP;
END;
$$;

CREATE TRIGGER "account_recovery_log_no_change"
  BEFORE UPDATE OR DELETE ON "account_recovery_log"
  FOR EACH ROW EXECUTE FUNCTION "account_recovery_log_append_only"();
