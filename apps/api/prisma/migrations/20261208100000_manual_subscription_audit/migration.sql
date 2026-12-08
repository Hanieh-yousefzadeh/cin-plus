BEGIN;

CREATE TYPE "ManualSubscriptionOperation" AS ENUM ('grant', 'extend');

CREATE TABLE "ManualSubscriptionAction" (
    "period_id" UUID PRIMARY KEY REFERENCES "SubscriptionPeriod"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    "admin_id" UUID NOT NULL REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    "operation" "ManualSubscriptionOperation" NOT NULL,
    "reason" TEXT NOT NULL,
    "ticket_id" UUID REFERENCES "SupportConversation"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "result" JSONB NOT NULL,
    "request_key" UUID NOT NULL,
    "request_digest" BYTEA NOT NULL,
    CONSTRAINT "ManualSubscriptionAction_reason_check"
      CHECK (length("reason") BETWEEN 1 AND 1000 AND "reason" ~ '[^[:space:]]'),
    CONSTRAINT "ManualSubscriptionAction_digest_check" CHECK (octet_length("request_digest") = 32)
);

CREATE UNIQUE INDEX "ManualSubscriptionAction_admin_id_request_key_key"
    ON "ManualSubscriptionAction"("admin_id", "request_key");

CREATE TRIGGER "manual_subscription_action_immutable"
BEFORE UPDATE OR DELETE ON "ManualSubscriptionAction"
FOR EACH ROW EXECUTE FUNCTION "financial_admin_action_immutable"();

COMMIT;
