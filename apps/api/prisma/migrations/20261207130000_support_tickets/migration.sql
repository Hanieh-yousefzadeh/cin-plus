BEGIN;
-- CreateEnum
CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateTable
CREATE TABLE "SupportConversation" (
    "id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),

    CONSTRAINT "SupportConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportMessage" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "sender_user_id" UUID,
    "sender_admin_id" UUID,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupportConversation_owner_user_id_created_at_id_idx" ON "SupportConversation"("owner_user_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "SupportConversation_created_at_id_idx" ON "SupportConversation"("created_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SupportConversation_id_owner_user_id_key" ON "SupportConversation"("id", "owner_user_id");

-- CreateIndex
CREATE INDEX "SupportMessage_conversation_id_created_at_id_idx" ON "SupportMessage"("conversation_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "SupportMessage_sender_admin_id_idx" ON "SupportMessage"("sender_admin_id");

-- AddForeignKey
ALTER TABLE "SupportConversation" ADD CONSTRAINT "SupportConversation_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "SupportConversation"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_owner_sender_fkey" FOREIGN KEY ("conversation_id", "sender_user_id") REFERENCES "SupportConversation"("id", "owner_user_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_sender_admin_id_fkey" FOREIGN KEY ("sender_admin_id") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE UNIQUE INDEX "SupportConversation_one_open_per_owner"
  ON "SupportConversation" ("owner_user_id") WHERE status = 'OPEN';

ALTER TABLE "SupportConversation" ADD CONSTRAINT "SupportConversation_closed_at_check"
  CHECK ((status = 'OPEN' AND closed_at IS NULL)
      OR (status = 'CLOSED' AND closed_at IS NOT NULL AND closed_at >= created_at));

ALTER TABLE "SupportMessage"
  ADD CONSTRAINT "SupportMessage_one_sender_check" CHECK (num_nonnulls(sender_user_id, sender_admin_id) = 1),
  ADD CONSTRAINT "SupportMessage_body_check" CHECK (body ~ '[^[:space:]]' AND char_length(body) <= 10000);
COMMIT;
