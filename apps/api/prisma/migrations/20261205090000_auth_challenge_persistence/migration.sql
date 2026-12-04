BEGIN;

CREATE TABLE "AuthChallenge" (
    "id" UUID NOT NULL,
    "registration_id" UUID,
    "account_id" UUID,
    "purpose" TEXT NOT NULL,
    "mobile_key" TEXT NOT NULL,
    "code_digest" BYTEA NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "attempt_count" INTEGER NOT NULL,
    "resend_count" INTEGER NOT NULL,
    "last_sent_at" TIMESTAMPTZ(6),
    "consumed_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "AuthChallenge_pkey" PRIMARY KEY ("id"),
    -- Kept in the migration because Prisma cannot describe this cross-column CHECK.
    CONSTRAINT "AuthChallenge_owner_purpose_check" CHECK (
        ("purpose" = 'registration' AND "registration_id" IS NOT NULL AND "account_id" IS NULL)
        OR ("purpose" = 'mobile_change' AND "account_id" IS NOT NULL AND "registration_id" IS NULL)
    )
);

CREATE INDEX "AuthChallenge_registration_id_idx" ON "AuthChallenge" ("registration_id");
CREATE INDEX "AuthChallenge_account_id_idx" ON "AuthChallenge" ("account_id");
CREATE INDEX "AuthChallenge_expires_at_idx" ON "AuthChallenge" ("expires_at");

ALTER TABLE "AuthChallenge" ADD CONSTRAINT "AuthChallenge_registration_id_fkey"
    FOREIGN KEY ("registration_id") REFERENCES "RegistrationAttempt" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "AuthChallenge" ADD CONSTRAINT "AuthChallenge_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "UserAccount" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT;
