BEGIN;
-- AlterTable
ALTER TABLE "SupportMessage" ADD COLUMN     "idempotency_key" UUID,
ADD COLUMN     "payload_digest" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "SupportMessage_user_idempotency_key" ON "SupportMessage"("conversation_id", "sender_user_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "SupportMessage_admin_idempotency_key" ON "SupportMessage"("conversation_id", "sender_admin_id", "idempotency_key");

ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_idempotency_pair_check"
  CHECK ((idempotency_key IS NULL AND payload_digest IS NULL)
      OR (idempotency_key IS NOT NULL AND payload_digest IS NOT NULL
          AND payload_digest ~ '^[0-9a-f]{64}$'));
COMMIT;
