BEGIN;

-- Existing nonempty databases must explicitly resolve historical addresses before applying this migration.
ALTER TABLE "UserAccount" ADD COLUMN "registered_email_key" TEXT NOT NULL;
CREATE UNIQUE INDEX "UserAccount_registered_email_key_key" ON "UserAccount" ("registered_email_key");
ALTER TABLE "RegistrationAttempt" ALTER COLUMN "pending_email_key" SET NOT NULL;

-- Reuse the existing deletion guard and retain its protections for username and mobile.
CREATE OR REPLACE FUNCTION "UserAccount_reserve_deleted_identifiers"() RETURNS trigger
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
            OR NEW."registered_email_key" IS DISTINCT FROM OLD."registered_email_key"
        ))
    ) THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Deleted account identifiers must remain reserved'
        USING ERRCODE = '23514', CONSTRAINT = 'UserAccount_deleted_identifiers_reserved';
END;
$$;

DROP TRIGGER "UserAccount_deleted_identifiers_reserved" ON "UserAccount";
CREATE TRIGGER "UserAccount_deleted_identifiers_reserved"
BEFORE DELETE OR UPDATE OF "deleted_at", "username_key", "mobile_key", "registered_email_key" ON "UserAccount"
FOR EACH ROW EXECUTE FUNCTION "UserAccount_reserve_deleted_identifiers"();

COMMIT;
