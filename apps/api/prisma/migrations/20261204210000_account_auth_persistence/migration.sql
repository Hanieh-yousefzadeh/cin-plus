BEGIN;

CREATE TABLE "UserAccount" (
    "id" UUID NOT NULL,
    "username_key" TEXT NOT NULL,
    "mobile_key" TEXT NOT NULL,
    "mobile_verified_at" TIMESTAMPTZ(6) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "verified_email_key" TEXT,
    "pending_email_key" TEXT,
    "status" TEXT NOT NULL,
    "blocked_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "login_locked_until" TIMESTAMPTZ(6),

    CONSTRAINT "UserAccount_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "UserAccount_status_timestamps_check" CHECK (
        "status" IN ('active', 'blocked', 'deleted')
        AND (("status" = 'deleted') = ("deleted_at" IS NOT NULL))
        AND ("status" = 'deleted' OR (("status" = 'blocked') = ("blocked_at" IS NOT NULL)))
    )
);

CREATE TABLE "AdminAccount" (
    "id" UUID NOT NULL,
    "username_key" TEXT NOT NULL,
    "email_key" TEXT,
    "password_hash" TEXT NOT NULL,
    "login_locked_until" TIMESTAMPTZ(6),

    CONSTRAINT "AdminAccount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuthSession" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "admin_id" UUID,
    "domain" TEXT NOT NULL,
    "token_digest" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AuthSession_owner_domain_check" CHECK (
        ("domain" = 'user' AND "user_id" IS NOT NULL AND "admin_id" IS NULL)
        OR ("domain" = 'admin' AND "admin_id" IS NOT NULL AND "user_id" IS NULL)
    )
);

CREATE TABLE "LoginAttempt" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "admin_id" UUID,
    "domain" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "outcome" TEXT NOT NULL,

    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LoginAttempt_owner_domain_check" CHECK (
        ("domain" = 'user' AND "admin_id" IS NULL)
        OR ("domain" = 'admin' AND "user_id" IS NULL)
    )
);

CREATE UNIQUE INDEX "UserAccount_username_key_key" ON "UserAccount" ("username_key");
CREATE UNIQUE INDEX "UserAccount_mobile_key_key" ON "UserAccount" ("mobile_key");
-- The expression index permits zero or one admin, with no bootstrap side effect.
CREATE UNIQUE INDEX "AdminAccount_singleton_idx" ON "AdminAccount" ((1));
CREATE UNIQUE INDEX "AuthSession_token_digest_key" ON "AuthSession" ("token_digest");
CREATE INDEX "AuthSession_user_id_idx" ON "AuthSession" ("user_id");
CREATE INDEX "AuthSession_admin_id_idx" ON "AuthSession" ("admin_id");
CREATE INDEX "AuthSession_expires_at_idx" ON "AuthSession" ("expires_at");
CREATE INDEX "LoginAttempt_user_id_occurred_at_idx" ON "LoginAttempt" ("user_id", "occurred_at");
CREATE INDEX "LoginAttempt_admin_id_occurred_at_idx" ON "LoginAttempt" ("admin_id", "occurred_at");

ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "UserAccount" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "AdminAccount" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "LoginAttempt" ADD CONSTRAINT "LoginAttempt_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "UserAccount" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "LoginAttempt" ADD CONSTRAINT "LoginAttempt_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "AdminAccount" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Uniqueness reserves a deleted account's keys as long as the row keeps them.
CREATE FUNCTION "UserAccount_reserve_deleted_identifiers"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD."deleted_at" IS NULL THEN
            RETURN OLD;
        END IF;
    ELSIF NOT (
        (OLD."deleted_at" IS NOT NULL AND NEW."deleted_at" IS NULL)
        OR ((OLD."deleted_at" IS NOT NULL OR NEW."deleted_at" IS NOT NULL) AND (
            NEW."username_key" IS DISTINCT FROM OLD."username_key"
            OR NEW."mobile_key" IS DISTINCT FROM OLD."mobile_key"
        ))
    ) THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Deleted account identifiers must remain reserved'
        USING ERRCODE = '23514', CONSTRAINT = 'UserAccount_deleted_identifiers_reserved';
END;
$$;

CREATE TRIGGER "UserAccount_deleted_identifiers_reserved"
BEFORE DELETE OR UPDATE OF "deleted_at", "username_key", "mobile_key" ON "UserAccount"
FOR EACH ROW EXECUTE FUNCTION "UserAccount_reserve_deleted_identifiers"();

COMMIT;
