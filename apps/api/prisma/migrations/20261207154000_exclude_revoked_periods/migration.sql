BEGIN;

ALTER TABLE "SubscriptionPeriod"
  DROP CONSTRAINT "SubscriptionPeriod_no_overlap",
  ADD CONSTRAINT "SubscriptionPeriod_no_overlap"
    EXCLUDE USING gist (
      "user_id" public.gist_uuid_ops WITH =,
      tstzrange("starts_at", "ends_at", '[)') WITH &&
    )
    WHERE ("starts_at" IS NOT NULL AND "revoked_at" IS NULL)
    DEFERRABLE INITIALLY IMMEDIATE;

COMMIT;
