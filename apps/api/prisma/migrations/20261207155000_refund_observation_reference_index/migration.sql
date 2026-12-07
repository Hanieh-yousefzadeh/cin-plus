CREATE INDEX "PaymentRefundEvidence_provider_merchant_scope_refund_ref_idx"
ON "PaymentRefundEvidence"("provider", "merchant_scope", "refund_ref");
