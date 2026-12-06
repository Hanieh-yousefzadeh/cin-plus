BEGIN;

CREATE TABLE "EmailVerificationToken" (
    "id" UUID PRIMARY KEY,
    "account_id" UUID NOT NULL,
    "email_key" TEXT NOT NULL,
    "token_digest" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    CONSTRAINT "EmailVerificationToken_account_id_fkey" FOREIGN KEY ("account_id")
        REFERENCES "UserAccount" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "EmailVerificationToken_token_digest_key" ON "EmailVerificationToken" ("token_digest");
CREATE INDEX "EmailVerificationToken_account_id_created_at_idx" ON "EmailVerificationToken" ("account_id", "created_at");
CREATE INDEX "EmailVerificationToken_expires_at_idx" ON "EmailVerificationToken" ("expires_at");

COMMIT;
