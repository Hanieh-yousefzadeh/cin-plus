BEGIN;
-- CreateEnum
CREATE TYPE "RefundEvidenceReason" AS ENUM ('amount_or_unit_mismatch', 'reference_conflict', 'additional_refund');

-- AlterEnum
ALTER TYPE "PaymentReceiptHoldReason" ADD VALUE 'refunded';

-- AlterTable
ALTER TABLE "SubscriptionPeriod" ADD COLUMN     "revoked_at" TIMESTAMPTZ(6),
ADD COLUMN     "revoked_by_refund_id" UUID;

-- CreateTable
CREATE TABLE "PaymentRefund" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "merchant_scope" TEXT NOT NULL,
    "refund_ref" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "unit" TEXT NOT NULL,
    "refunded_at" TIMESTAMPTZ(6) NOT NULL,
    "verified_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidence_digest" BYTEA NOT NULL,

    CONSTRAINT "PaymentRefund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentRefundEvidence" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "original_refund_id" UUID,
    "provider" TEXT NOT NULL,
    "merchant_scope" TEXT NOT NULL,
    "refund_ref" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "unit" TEXT NOT NULL,
    "refunded_at" TIMESTAMPTZ(6) NOT NULL,
    "verified_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidence_digest" BYTEA NOT NULL,
    "reason" "RefundEvidenceReason" NOT NULL,

    CONSTRAINT "PaymentRefundEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRefund_receipt_id_key" ON "PaymentRefund"("receipt_id");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRefund_provider_merchant_scope_refund_ref_key" ON "PaymentRefund"("provider", "merchant_scope", "refund_ref");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRefund_id_receipt_id_key" ON "PaymentRefund"("id", "receipt_id");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRefundEvidence_evidence_digest_key" ON "PaymentRefundEvidence"("evidence_digest");

-- CreateIndex
CREATE INDEX "PaymentRefundEvidence_receipt_id_verified_at_id_idx" ON "PaymentRefundEvidence"("receipt_id", "verified_at", "id");

-- AddForeignKey
ALTER TABLE "SubscriptionPeriod" ADD CONSTRAINT "SubscriptionPeriod_revocation_funding_fkey" FOREIGN KEY ("revoked_by_refund_id", "funding_receipt_id") REFERENCES "PaymentRefund"("id", "receipt_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "PaymentReceipt"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentRefundEvidence" ADD CONSTRAINT "PaymentRefundEvidence_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "PaymentReceipt"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentRefundEvidence" ADD CONSTRAINT "PaymentRefundEvidence_original_refund_id_fkey" FOREIGN KEY ("original_refund_id") REFERENCES "PaymentRefund"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "PaymentRefund"
  ADD CONSTRAINT "PaymentRefund_facts_check" CHECK ("amount" > 0 AND "unit" = 'toman' AND octet_length("evidence_digest") = 32);
ALTER TABLE "PaymentRefundEvidence"
  ADD CONSTRAINT "PaymentRefundEvidence_facts_check" CHECK ("amount" > 0 AND octet_length("evidence_digest") = 32);
ALTER TABLE "SubscriptionPeriod"
  ADD CONSTRAINT "SubscriptionPeriod_revocation_shape_check" CHECK (
    ("revoked_at" IS NULL AND "revoked_by_refund_id" IS NULL)
    OR ("origin" = 'purchased' AND "revoked_at" IS NOT NULL AND "revoked_by_refund_id" IS NOT NULL)
  );

CREATE FUNCTION "preserve_verified_refund"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM "PaymentReceipt" AS receipt WHERE receipt.id = NEW.receipt_id
               AND receipt.amount = NEW.amount AND receipt.unit = NEW.unit
               AND receipt.provider = NEW.provider AND receipt.merchant_scope = NEW.merchant_scope) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Full refund does not match the verified receipt' USING ERRCODE = '23514';
  END IF;
  RAISE EXCEPTION 'Verified refund evidence is immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "preserve_verified_refund"
BEFORE INSERT OR UPDATE OR DELETE ON "PaymentRefund"
FOR EACH ROW EXECUTE FUNCTION "preserve_verified_refund"();
CREATE TRIGGER "preserve_refund_observation"
BEFORE UPDATE OR DELETE ON "PaymentRefundEvidence"
FOR EACH ROW EXECUTE FUNCTION "preserve_verified_refund"();

CREATE FUNCTION "preserve_period_revocation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL AND (NEW.revoked_at, NEW.revoked_by_refund_id, NEW.funding_receipt_id)
    IS DISTINCT FROM (OLD.revoked_at, OLD.revoked_by_refund_id, OLD.funding_receipt_id)
  THEN
    RAISE EXCEPTION 'Refunded subscription period cannot be restored' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "preserve_period_revocation"
BEFORE UPDATE ON "SubscriptionPeriod"
FOR EACH ROW EXECUTE FUNCTION "preserve_period_revocation"();
COMMIT;
