CREATE TABLE "PasswordRecoveryCode" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "email_key" TEXT NOT NULL,
    "code_digest" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "last_sent_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "attempt_count" INTEGER NOT NULL,
    "send_count" INTEGER NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    CONSTRAINT "PasswordRecoveryCode_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PasswordRecoveryCode_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "UserAccount"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE INDEX "PasswordRecoveryCode_account_id_created_at_idx" ON "PasswordRecoveryCode"("account_id", "created_at");
CREATE INDEX "PasswordRecoveryCode_expires_at_idx" ON "PasswordRecoveryCode"("expires_at");
