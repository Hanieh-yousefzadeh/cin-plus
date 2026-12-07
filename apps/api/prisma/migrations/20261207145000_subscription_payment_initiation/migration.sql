BEGIN;

-- Stop rather than silently discard any unresolved historical gateway attempts.
LOCK TABLE "PaymentAttempt", "IdempotencyRecord" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (
        SELECT FROM "PaymentAttempt"
        WHERE "status" IN ('in_progress', 'unknown')
        GROUP BY "order_id" HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Multiple unresolved payment attempts for a subscription order require review before migration';
    END IF;
END;
$$;

ALTER TABLE "PaymentAttempt" ADD COLUMN "dispatch_claimed_at" TIMESTAMPTZ(6);
ALTER TABLE "IdempotencyRecord" ADD COLUMN "payment_attempt_id" UUID;

ALTER TABLE "IdempotencyRecord"
    ADD CONSTRAINT "IdempotencyRecord_payment_attempt_fkey"
        FOREIGN KEY ("order_id", "payment_attempt_id") REFERENCES "PaymentAttempt"("order_id", "id")
        ON DELETE RESTRICT ON UPDATE NO ACTION,
    ADD CONSTRAINT "IdempotencyRecord_payment_attempt_scope_check" CHECK (
        ("operation" = 'start_subscription_payment' AND "order_id" IS NOT NULL AND "payment_attempt_id" IS NOT NULL)
        OR ("operation" <> 'start_subscription_payment' AND "payment_attempt_id" IS NULL)
    );

CREATE INDEX "IdempotencyRecord_order_id_payment_attempt_id_idx"
    ON "IdempotencyRecord"("order_id", "payment_attempt_id");
DROP INDEX "IdempotencyRecord_order_id_idx";

CREATE UNIQUE INDEX "PaymentAttempt_one_unresolved_per_order_key"
    ON "PaymentAttempt"("order_id") WHERE "status" IN ('in_progress', 'unknown');
DROP INDEX "PaymentAttempt_one_in_progress_per_order_key";

COMMIT;
