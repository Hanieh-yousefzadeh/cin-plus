BEGIN;
-- CreateEnum
CREATE TYPE "FinancialSmsEvent" AS ENUM ('payment_confirmed', 'manual_activation');

-- CreateTable
CREATE TABLE "FinancialSms" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "period_id" UUID,
    "event" "FinancialSmsEvent" NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_token" UUID,
    "lease_until" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "skipped_at" TIMESTAMPTZ(6),

    CONSTRAINT "FinancialSms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FinancialSms_receipt_id_event_key" ON "FinancialSms"("receipt_id", "event");

-- AddForeignKey
ALTER TABLE "FinancialSms" ADD CONSTRAINT "FinancialSms_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "PaymentReceipt"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "FinancialSms" ADD CONSTRAINT "FinancialSms_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "SubscriptionPeriod"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "FinancialSms"
 ADD CONSTRAINT "FinancialSms_shape_check" CHECK (
  (("event" = 'manual_activation') = ("period_id" IS NOT NULL))
  AND (("lease_token" IS NULL) = ("lease_until" IS NULL))
  AND ("sent_at" IS NULL OR "skipped_at" IS NULL)
 );
CREATE INDEX "FinancialSms_pending_idx" ON "FinancialSms"("next_attempt_at", "id")
 WHERE "sent_at" IS NULL AND "skipped_at" IS NULL;
COMMIT;
