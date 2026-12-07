BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

-- CreateEnum
CREATE TYPE "SubscriptionOrderStatus" AS ENUM ('pending', 'cancelled', 'expired', 'paid_pending_activation', 'completed', 'refunded');

-- CreateEnum
CREATE TYPE "SubscriptionNonpayableReason" AS ENUM ('account_blocked', 'plan_deactivated');

-- CreateEnum
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('in_progress', 'failed', 'cancelled', 'expired', 'unknown', 'confirmed');

-- CreateEnum
CREATE TYPE "SubscriptionPeriodOrigin" AS ENUM ('manual', 'purchased');

-- CreateEnum
CREATE TYPE "SubscriptionDurationUnit" AS ENUM ('month', 'year');

-- CreateTable
CREATE TABLE "SubscriptionOrder" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "plan_name_snapshot" TEXT NOT NULL,
    "term_snapshot" "SubscriptionPlanTerm" NOT NULL,
    "amount_snapshot" BIGINT NOT NULL,
    "unit_snapshot" TEXT NOT NULL,
    "status" "SubscriptionOrderStatus" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "payment_start_deadline" TIMESTAMPTZ(6) NOT NULL,
    "nonpayable_at" TIMESTAMPTZ(6),
    "nonpayable_reason" "SubscriptionNonpayableReason",
    "selected_attempt_id" UUID,

    CONSTRAINT "SubscriptionOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAttempt" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "merchant_scope" TEXT NOT NULL,
    "gateway_ref" TEXT,
    "status" "PaymentAttemptStatus" NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "gateway_paid_at" TIMESTAMPTZ(6),
    "verified_at" TIMESTAMPTZ(6),
    "verified_amount" BIGINT,
    "verified_unit" TEXT,

    CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "id" UUID NOT NULL,
    "scope_key" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "request_key" TEXT NOT NULL,
    "request_digest" BYTEA NOT NULL,
    "status" TEXT NOT NULL,
    "order_id" UUID,
    "result_ref" TEXT,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionPeriod" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "origin" "SubscriptionPeriodOrigin" NOT NULL,
    "order_id" UUID,
    "funding_attempt_id" UUID,
    "starts_at" TIMESTAMPTZ(6),
    "ends_at" TIMESTAMPTZ(6),
    "admin_approved_at" TIMESTAMPTZ(6),
    "duration_value" INTEGER NOT NULL,
    "duration_unit" "SubscriptionDurationUnit" NOT NULL,
    "queue_position" BIGINT NOT NULL,
    "first_started_at" TIMESTAMPTZ(6),
    "paused_remaining_us" BIGINT,

    CONSTRAINT "SubscriptionPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SubscriptionOrder_user_id_created_at_idx" ON "SubscriptionOrder"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "SubscriptionOrder_plan_id_idx" ON "SubscriptionOrder"("plan_id");

-- CreateIndex
CREATE INDEX "SubscriptionOrder_status_payment_start_deadline_idx" ON "SubscriptionOrder"("status", "payment_start_deadline");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionOrder_id_user_id_selected_attempt_id_key" ON "SubscriptionOrder"("id", "user_id", "selected_attempt_id");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_order_id_id_key" ON "PaymentAttempt"("order_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_provider_merchant_scope_gateway_ref_key" ON "PaymentAttempt"("provider", "merchant_scope", "gateway_ref");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_order_id_idx" ON "IdempotencyRecord"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyRecord_scope_key_operation_request_key_key" ON "IdempotencyRecord"("scope_key", "operation", "request_key");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPeriod_order_id_key" ON "SubscriptionPeriod"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPeriod_funding_attempt_id_key" ON "SubscriptionPeriod"("funding_attempt_id");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPeriod_user_id_queue_position_key" ON "SubscriptionPeriod"("user_id", "queue_position");

-- AddForeignKey
ALTER TABLE "SubscriptionOrder" ADD CONSTRAINT "SubscriptionOrder_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SubscriptionOrder" ADD CONSTRAINT "SubscriptionOrder_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SubscriptionOrder" ADD CONSTRAINT "SubscriptionOrder_selected_attempt_fkey" FOREIGN KEY ("id", "selected_attempt_id") REFERENCES "PaymentAttempt"("order_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "SubscriptionOrder"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "IdempotencyRecord" ADD CONSTRAINT "IdempotencyRecord_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "SubscriptionOrder"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SubscriptionPeriod" ADD CONSTRAINT "SubscriptionPeriod_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SubscriptionPeriod" ADD CONSTRAINT "SubscriptionPeriod_order_owner_funding_fkey" FOREIGN KEY ("order_id", "user_id", "funding_attempt_id") REFERENCES "SubscriptionOrder"("id", "user_id", "selected_attempt_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "SubscriptionOrder"
    ADD CONSTRAINT "SubscriptionOrder_amount_snapshot_check" CHECK ("amount_snapshot" > 0),
    ADD CONSTRAINT "SubscriptionOrder_unit_snapshot_check" CHECK ("unit_snapshot" = 'toman'),
    ADD CONSTRAINT "SubscriptionOrder_payment_start_deadline_check"
        CHECK ("payment_start_deadline" = "created_at" + INTERVAL '15 minutes'),
    ADD CONSTRAINT "SubscriptionOrder_nonpayable_pair_check"
        CHECK (("nonpayable_at" IS NULL) = ("nonpayable_reason" IS NULL));

CREATE FUNCTION "SubscriptionOrder_preserve_purchase_facts"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(NEW.plan_name_snapshot, NEW.term_snapshot, NEW.amount_snapshot, NEW.unit_snapshot)
        IS DISTINCT FROM
       ROW(OLD.plan_name_snapshot, OLD.term_snapshot, OLD.amount_snapshot, OLD.unit_snapshot) THEN
        RAISE EXCEPTION USING ERRCODE = '23514',
            CONSTRAINT = 'SubscriptionOrder_snapshot_immutable',
            MESSAGE = 'Subscription order snapshots cannot change';
    END IF;

    IF OLD.nonpayable_at IS NOT NULL AND
       ROW(NEW.nonpayable_at, NEW.nonpayable_reason)
        IS DISTINCT FROM ROW(OLD.nonpayable_at, OLD.nonpayable_reason) THEN
        RAISE EXCEPTION USING ERRCODE = '23514',
            CONSTRAINT = 'SubscriptionOrder_nonpayable_immutable',
            MESSAGE = 'First subscription order nonpayability cannot change';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "SubscriptionOrder_preserve_purchase_facts"
BEFORE UPDATE OF "plan_name_snapshot", "term_snapshot", "amount_snapshot", "unit_snapshot",
    "nonpayable_at", "nonpayable_reason"
ON "SubscriptionOrder"
FOR EACH ROW EXECUTE FUNCTION "SubscriptionOrder_preserve_purchase_facts"();

CREATE UNIQUE INDEX "PaymentAttempt_one_in_progress_per_order_key"
    ON "PaymentAttempt"("order_id") WHERE "status" = 'in_progress';

ALTER TABLE "SubscriptionPeriod"
    ADD CONSTRAINT "SubscriptionPeriod_origin_references_check" CHECK (
        ("origin" = 'manual' AND "order_id" IS NULL AND "funding_attempt_id" IS NULL)
        OR ("origin" = 'purchased' AND "order_id" IS NOT NULL AND "funding_attempt_id" IS NOT NULL)
    ),
    ADD CONSTRAINT "SubscriptionPeriod_duration_positive_check" CHECK ("duration_value" > 0),
    ADD CONSTRAINT "SubscriptionPeriod_effective_interval_check" CHECK (
        ("starts_at" IS NULL AND "ends_at" IS NULL)
        OR ("starts_at" IS NOT NULL AND "ends_at" IS NOT NULL AND "ends_at" > "starts_at")
    ),
    ADD CONSTRAINT "SubscriptionPeriod_paused_remaining_check" CHECK (
        "paused_remaining_us" IS NULL OR (
            "paused_remaining_us" > 0 AND "first_started_at" IS NOT NULL AND "starts_at" IS NULL
        )
    ),
    ADD CONSTRAINT "SubscriptionPeriod_no_overlap"
        EXCLUDE USING gist (
            "user_id" public.gist_uuid_ops WITH =,
            tstzrange("starts_at", "ends_at", '[)') WITH &&
        )
        WHERE ("starts_at" IS NOT NULL)
        DEFERRABLE INITIALLY IMMEDIATE;

COMMIT;
