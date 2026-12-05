BEGIN;

ALTER TABLE "AuthChallenge" DROP CONSTRAINT "AuthChallenge_owner_purpose_check";
ALTER TABLE "AuthChallenge" ADD CONSTRAINT "AuthChallenge_owner_purpose_check" CHECK (
    ("purpose" = 'registration' AND "registration_id" IS NOT NULL AND "account_id" IS NULL)
    OR ("purpose" IN ('mobile_change', 'login') AND "account_id" IS NOT NULL AND "registration_id" IS NULL)
);

CREATE TABLE "PasswordResetToken" (
    "id" UUID PRIMARY KEY,
    "account_id" UUID NOT NULL,
    "email_key" TEXT NOT NULL,
    "token_digest" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    CONSTRAINT "PasswordResetToken_account_id_fkey" FOREIGN KEY ("account_id")
        REFERENCES "UserAccount" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "PasswordResetToken_token_digest_key" ON "PasswordResetToken" ("token_digest");
CREATE INDEX "PasswordResetToken_account_id_created_at_idx" ON "PasswordResetToken" ("account_id", "created_at");
CREATE INDEX "PasswordResetToken_expires_at_idx" ON "PasswordResetToken" ("expires_at");

COMMIT;
