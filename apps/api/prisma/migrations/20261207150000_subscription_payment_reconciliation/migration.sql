BEGIN;

ALTER TABLE "PaymentAttempt"
    ADD COLUMN "reconcile_after" TIMESTAMPTZ(6),
    ADD COLUMN "reconcile_lease_token" UUID,
    ADD COLUMN "reconcile_lease_until" TIMESTAMPTZ(6),
    ADD CONSTRAINT "PaymentAttempt_reconcile_lease_pair_check" CHECK (
        ("reconcile_lease_token" IS NULL AND "reconcile_lease_until" IS NULL)
        OR ("reconcile_lease_token" IS NOT NULL AND "reconcile_lease_until" IS NOT NULL
            AND "dispatch_claimed_at" IS NOT NULL)
    );

CREATE INDEX "PaymentAttempt_reconcile_due_idx"
    ON "PaymentAttempt"("provider", "merchant_scope", "reconcile_after" NULLS FIRST, "dispatch_claimed_at", "id")
    WHERE "status" IN ('in_progress', 'unknown') AND "dispatch_claimed_at" IS NOT NULL;

CREATE TYPE "MockPaymentOutcome" AS ENUM ('pending', 'paid', 'failed', 'cancelled', 'expired');
CREATE TABLE "MockPaymentSession" (
    "attempt_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "outcome" "MockPaymentOutcome" NOT NULL DEFAULT 'pending',
    "settled_at" TIMESTAMPTZ(6),
    "receipt_ref" UUID,
    CONSTRAINT "MockPaymentSession_pkey" PRIMARY KEY ("attempt_id"),
    CONSTRAINT "MockPaymentSession_outcome_check" CHECK (
        "amount" > 0
        AND ("outcome" = 'pending') = ("settled_at" IS NULL)
        AND ("outcome" = 'paid') = ("receipt_ref" IS NOT NULL)
    ),
    CONSTRAINT "MockPaymentSession_attempt_id_fkey" FOREIGN KEY ("attempt_id")
        REFERENCES "PaymentAttempt"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "MockPaymentSession_receipt_ref_key" ON "MockPaymentSession"("receipt_ref");

COMMIT;
