BEGIN;
-- CreateEnum
CREATE TYPE "FinancialConflictResolution" AS ENUM ('duplicate_evidence', 'belongs_to_another_order', 'financial_mismatch', 'external_follow_up_required');

-- CreateEnum
CREATE TYPE "FinancialActionOperation" AS ENUM ('resolve_conflict', 'approve_delivery', 'decline_delivery');

-- AlterTable
ALTER TABLE "PaymentReceiptConflict" ADD COLUMN     "resolution" "FinancialConflictResolution";

-- CreateTable
CREATE TABLE "FinancialAdminAction" (
    "id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "operation" "FinancialActionOperation" NOT NULL,
    "order_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "conflict_id" UUID,
    "period_id" UUID,
    "ticket_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,
    "result" JSONB NOT NULL,
    "http_status" INTEGER NOT NULL,
    "request_key" UUID NOT NULL,
    "request_digest" BYTEA NOT NULL,

    CONSTRAINT "FinancialAdminAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinancialAdminAction_order_id_created_at_id_idx" ON "FinancialAdminAction"("order_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "FinancialAdminAction_conflict_id_idx" ON "FinancialAdminAction"("conflict_id");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialAdminAction_admin_id_request_key_key" ON "FinancialAdminAction"("admin_id", "request_key");

-- AddForeignKey
ALTER TABLE "FinancialAdminAction" ADD CONSTRAINT "FinancialAdminAction_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "FinancialAdminAction" ADD CONSTRAINT "FinancialAdminAction_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "SubscriptionOrder"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "FinancialAdminAction" ADD CONSTRAINT "FinancialAdminAction_conflict_id_fkey" FOREIGN KEY ("conflict_id") REFERENCES "PaymentReceiptConflict"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "FinancialAdminAction" ADD CONSTRAINT "FinancialAdminAction_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "SubscriptionPeriod"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "FinancialAdminAction" ADD CONSTRAINT "FinancialAdminAction_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "SupportConversation"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "FinancialAdminAction"
  ADD CONSTRAINT "FinancialAdminAction_shape_check" CHECK (
    ("http_status" IN (200, 409)) AND octet_length("request_digest") = 32
    AND ("period_id" IS NULL OR ("operation" = 'approve_delivery' AND "http_status" = 200))
    AND (("operation" = 'resolve_conflict' AND "conflict_id" IS NOT NULL AND "conflict_id" = "target_id")
         OR ("operation" <> 'resolve_conflict' AND "conflict_id" IS NULL))
  );

CREATE FUNCTION "financial_admin_action_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Financial administrative actions are append-only' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "financial_admin_action_immutable"
BEFORE UPDATE OR DELETE ON "FinancialAdminAction"
FOR EACH ROW EXECUTE FUNCTION "financial_admin_action_immutable"();
ALTER TABLE "PaymentReceiptConflict"
  ADD CONSTRAINT "PaymentReceiptConflict_resolution_check" CHECK (
    "resolution" IS NULL OR (("resolution" = 'external_follow_up_required') = ("resolved_at" IS NULL))
  );

CREATE FUNCTION "preserve_payment_conflict_evidence"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(OLD) - 'resolution' - 'resolved_at') IS DISTINCT FROM (to_jsonb(NEW) - 'resolution' - 'resolved_at')
    OR (OLD.resolved_at IS NOT NULL AND (OLD.resolution, OLD.resolved_at) IS DISTINCT FROM (NEW.resolution, NEW.resolved_at))
  THEN
    RAISE EXCEPTION 'Financial conflict evidence and final decisions are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "preserve_payment_conflict_evidence"
BEFORE UPDATE ON "PaymentReceiptConflict"
FOR EACH ROW EXECUTE FUNCTION "preserve_payment_conflict_evidence"();
COMMIT;
