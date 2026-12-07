BEGIN;

-- The previous gateway reference identifies a session, not a financial receipt.
LOCK TABLE "SubscriptionOrder", "PaymentAttempt", "SubscriptionPeriod" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (
        SELECT FROM "SubscriptionOrder"
        WHERE "selected_attempt_id" IS NOT NULL
           OR "status" IN ('paid_pending_activation', 'completed', 'refunded')
    ) OR EXISTS (
        SELECT FROM "PaymentAttempt"
        WHERE "status" = 'confirmed' OR "gateway_paid_at" IS NOT NULL
           OR "verified_at" IS NOT NULL OR "verified_amount" IS NOT NULL OR "verified_unit" IS NOT NULL
    ) OR EXISTS (
        SELECT FROM "SubscriptionPeriod" WHERE "origin" = 'purchased'
    ) THEN
        RAISE EXCEPTION 'Historical payment data requires independently verified receipt evidence before applying this migration';
    END IF;
END;
$$;

-- CreateEnum
CREATE TYPE "PaymentReceiptDeliveryState" AS ENUM ('waiting_for_unblock', 'support_review', 'delivered');

-- CreateEnum
CREATE TYPE "PaymentReceiptHoldReason" AS ENUM ('account_blocked', 'plan_deactivated', 'queue_full', 'order_expired', 'order_cancelled', 'additional_receipt', 'payment_mismatch', 'account_ineligible', 'timeline_unset', 'other_review');

-- DropForeignKey
ALTER TABLE "SubscriptionPeriod" DROP CONSTRAINT "SubscriptionPeriod_order_owner_funding_fkey";

-- DropIndex
DROP INDEX "SubscriptionOrder_id_user_id_selected_attempt_id_key";

-- AlterTable
ALTER TABLE "SubscriptionOrder" ADD COLUMN     "selected_receipt_id" UUID;

-- AlterTable
ALTER TABLE "PaymentAttempt" ADD COLUMN     "plan_review_required_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "SubscriptionPeriod" ADD COLUMN     "funding_receipt_id" UUID;

-- CreateTable
CREATE TABLE "PaymentReceipt" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "merchant_scope" TEXT NOT NULL,
    "receipt_ref" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "unit" TEXT NOT NULL,
    "gateway_paid_at" TIMESTAMPTZ(6),
    "verified_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "delivery_state" "PaymentReceiptDeliveryState" NOT NULL,
    "hold_reason" "PaymentReceiptHoldReason",

    CONSTRAINT "PaymentReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentReceiptConflict" (
    "id" UUID NOT NULL,
    "existing_receipt_id" UUID NOT NULL,
    "observed_order_id" UUID NOT NULL,
    "observed_attempt_id" UUID NOT NULL,
    "observed_amount" BIGINT NOT NULL,
    "observed_unit" TEXT NOT NULL,
    "observed_paid_at" TIMESTAMPTZ(6),
    "first_verified_at" TIMESTAMPTZ(6) NOT NULL,
    "evidence_digest" BYTEA NOT NULL,
    "resolved_at" TIMESTAMPTZ(6),

    CONSTRAINT "PaymentReceiptConflict_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_provider_merchant_scope_receipt_ref_key" ON "PaymentReceipt"("provider", "merchant_scope", "receipt_ref");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_order_id_attempt_id_id_key" ON "PaymentReceipt"("order_id", "attempt_id", "id");

-- CreateIndex
CREATE INDEX "PaymentReceiptConflict_observed_order_id_idx" ON "PaymentReceiptConflict"("observed_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceiptConflict_evidence_key" ON "PaymentReceiptConflict"("existing_receipt_id", "observed_attempt_id", "evidence_digest");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionOrder_selected_funding_key" ON "SubscriptionOrder"("id", "user_id", "selected_attempt_id", "selected_receipt_id");

-- AddForeignKey
ALTER TABLE "SubscriptionOrder" ADD CONSTRAINT "SubscriptionOrder_selected_receipt_fkey" FOREIGN KEY ("id", "selected_attempt_id", "selected_receipt_id") REFERENCES "PaymentReceipt"("order_id", "attempt_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_order_id_attempt_id_fkey" FOREIGN KEY ("order_id", "attempt_id") REFERENCES "PaymentAttempt"("order_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentReceiptConflict" ADD CONSTRAINT "PaymentReceiptConflict_existing_receipt_id_fkey" FOREIGN KEY ("existing_receipt_id") REFERENCES "PaymentReceipt"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentReceiptConflict" ADD CONSTRAINT "PaymentReceiptConflict_observed_attempt_fkey" FOREIGN KEY ("observed_order_id", "observed_attempt_id") REFERENCES "PaymentAttempt"("order_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SubscriptionPeriod" ADD CONSTRAINT "SubscriptionPeriod_order_owner_funding_fkey" FOREIGN KEY ("order_id", "user_id", "funding_attempt_id", "funding_receipt_id") REFERENCES "SubscriptionOrder"("id", "user_id", "selected_attempt_id", "selected_receipt_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "PaymentReceipt"
    ADD CONSTRAINT "PaymentReceipt_financial_facts_check" CHECK (
        "amount" > 0 AND "unit" = 'toman'
        AND btrim("provider") <> '' AND btrim("merchant_scope") <> '' AND btrim("receipt_ref") <> ''
    ),
    ADD CONSTRAINT "PaymentReceipt_delivery_hold_check" CHECK (
        ("delivery_state" = 'waiting_for_unblock' AND "hold_reason" IS NOT DISTINCT FROM 'account_blocked')
        OR ("delivery_state" = 'support_review' AND "hold_reason" IS NOT NULL AND "hold_reason" <> 'account_blocked')
        OR ("delivery_state" = 'delivered' AND "hold_reason" IS NULL)
    );

ALTER TABLE "PaymentReceiptConflict"
    ADD CONSTRAINT "PaymentReceiptConflict_evidence_check" CHECK (
        "observed_amount" > 0 AND btrim("observed_unit") <> '' AND octet_length("evidence_digest") = 32
    );

CREATE INDEX "PaymentReceiptConflict_unresolved_idx"
    ON "PaymentReceiptConflict"("first_verified_at", "id") WHERE "resolved_at" IS NULL;
CREATE INDEX "PaymentReceipt_waiting_order_idx"
    ON "PaymentReceipt"("order_id") WHERE "delivery_state" = 'waiting_for_unblock';

ALTER TABLE "SubscriptionOrder"
    ADD CONSTRAINT "SubscriptionOrder_selected_funding_pair_check" CHECK (
        ("selected_attempt_id" IS NULL) = ("selected_receipt_id" IS NULL)
    ),
    ADD CONSTRAINT "SubscriptionOrder_completed_funding_check" CHECK (
        "status" <> 'completed' OR "selected_receipt_id" IS NOT NULL
    );

ALTER TABLE "SubscriptionPeriod"
    DROP CONSTRAINT "SubscriptionPeriod_origin_references_check",
    ADD CONSTRAINT "SubscriptionPeriod_origin_references_check" CHECK (
        ("origin" = 'manual' AND "order_id" IS NULL AND "funding_attempt_id" IS NULL AND "funding_receipt_id" IS NULL)
        OR ("origin" = 'purchased' AND "order_id" IS NOT NULL AND "funding_attempt_id" IS NOT NULL AND "funding_receipt_id" IS NOT NULL)
    );

CREATE FUNCTION "PaymentReceipt_preserve_financial_facts"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(NEW.id, NEW.order_id, NEW.attempt_id, NEW.provider, NEW.merchant_scope, NEW.receipt_ref,
           NEW.amount, NEW.unit, NEW.gateway_paid_at, NEW.verified_at, NEW.created_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.order_id, OLD.attempt_id, OLD.provider, OLD.merchant_scope, OLD.receipt_ref,
           OLD.amount, OLD.unit, OLD.gateway_paid_at, OLD.verified_at, OLD.created_at) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'PaymentReceipt_financial_facts_immutable',
            MESSAGE = 'Verified payment receipt facts cannot change';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "PaymentReceipt_preserve_financial_facts"
BEFORE UPDATE ON "PaymentReceipt"
FOR EACH ROW EXECUTE FUNCTION "PaymentReceipt_preserve_financial_facts"();

CREATE FUNCTION "SubscriptionOrder_preserve_delivered_funding"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status IN ('completed', 'refunded') AND OLD.selected_receipt_id IS NOT NULL AND
       ROW(NEW.selected_attempt_id, NEW.selected_receipt_id)
       IS DISTINCT FROM ROW(OLD.selected_attempt_id, OLD.selected_receipt_id) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'SubscriptionOrder_delivered_funding_immutable',
            MESSAGE = 'Delivered subscription order funding cannot change';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "SubscriptionOrder_preserve_delivered_funding"
BEFORE UPDATE OF "selected_attempt_id", "selected_receipt_id" ON "SubscriptionOrder"
FOR EACH ROW EXECUTE FUNCTION "SubscriptionOrder_preserve_delivered_funding"();

CREATE FUNCTION "PaymentAttempt_preserve_plan_review"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.plan_review_required_at IS NOT NULL AND
       NEW.plan_review_required_at IS DISTINCT FROM OLD.plan_review_required_at THEN
        RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'PaymentAttempt_plan_review_immutable',
            MESSAGE = 'Payment attempt plan review marker cannot change';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "PaymentAttempt_preserve_plan_review"
BEFORE UPDATE OF "plan_review_required_at" ON "PaymentAttempt"
FOR EACH ROW EXECUTE FUNCTION "PaymentAttempt_preserve_plan_review"();

-- The plan update, pending-order invalidation and these review holds commit together.
CREATE FUNCTION "SubscriptionPlan_hold_unresolved_payments"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE "PaymentAttempt" AS attempt
    SET plan_review_required_at = clock_timestamp()
    FROM "SubscriptionOrder" AS purchase
    WHERE purchase.plan_id = NEW.id AND purchase.id = attempt.order_id
      AND attempt.plan_review_required_at IS NULL
      AND NOT EXISTS (
          SELECT FROM "PaymentReceipt" AS receipt
          WHERE receipt.order_id = attempt.order_id AND receipt.attempt_id = attempt.id
            AND receipt.delivery_state = 'delivered'
      );

    UPDATE "PaymentReceipt" AS receipt
    SET delivery_state = 'support_review', hold_reason = 'plan_deactivated'
    FROM "SubscriptionOrder" AS purchase
    WHERE purchase.plan_id = NEW.id AND purchase.id = receipt.order_id
      AND receipt.delivery_state = 'waiting_for_unblock';
    RETURN NEW;
END;
$$;

CREATE TRIGGER "SubscriptionPlan_hold_unresolved_payments"
AFTER UPDATE OF "is_active" ON "SubscriptionPlan"
FOR EACH ROW WHEN (OLD.is_active AND NOT NEW.is_active)
EXECUTE FUNCTION "SubscriptionPlan_hold_unresolved_payments"();

COMMIT;
