BEGIN;

CREATE TABLE "RegistrationAttempt" (
    "id" UUID NOT NULL,
    "username_key" TEXT NOT NULL,
    "mobile_key" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "pending_email_key" TEXT,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "RegistrationAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RegistrationAttempt_expires_at_idx" ON "RegistrationAttempt" ("expires_at");

COMMIT;
