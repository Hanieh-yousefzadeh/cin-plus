BEGIN;

ALTER TABLE "FinancialSms" ADD COLUMN destination_mobile TEXT;

-- Recover a pending legacy destination only if the current number was already
-- verified when the event was created. Unknown destinations stay out of dispatch.
UPDATE "FinancialSms" AS sms
SET destination_mobile = account.mobile_key
FROM "PaymentReceipt" AS receipt
JOIN "SubscriptionOrder" AS purchase ON purchase.id = receipt.order_id
JOIN "UserAccount" AS account ON account.id = purchase.user_id
WHERE sms.receipt_id = receipt.id AND sms.sent_at IS NULL AND sms.skipped_at IS NULL
  AND account.deleted_at IS NULL AND account.mobile_verified_at <= sms.created_at;

CREATE FUNCTION enforce_financial_sms_destination() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.destination_mobile IS NULL THEN
      RAISE EXCEPTION 'Financial SMS requires a destination' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.destination_mobile IS DISTINCT FROM OLD.destination_mobile THEN
    RAISE EXCEPTION 'Financial SMS destination is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER financial_sms_destination_immutable
BEFORE INSERT OR UPDATE OF destination_mobile ON "FinancialSms"
FOR EACH ROW EXECUTE FUNCTION enforce_financial_sms_destination();

DROP INDEX "FinancialSms_pending_idx";
CREATE INDEX "FinancialSms_pending_idx" ON "FinancialSms" (next_attempt_at, id)
 WHERE sent_at IS NULL AND skipped_at IS NULL AND destination_mobile IS NOT NULL;

COMMIT;
