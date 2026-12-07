BEGIN;
-- CreateEnum
CREATE TYPE "SupportDeliveryChannel" AS ENUM ('email', 'sms');

-- CreateEnum
CREATE TYPE "SupportDeliveryStatus" AS ENUM ('PENDING', 'UNAVAILABLE', 'INELIGIBLE', 'SENT', 'FAILED');

-- AlterTable
ALTER TABLE "SupportMessage" ADD COLUMN     "delivery_status" "SupportDeliveryStatus",
ADD COLUMN     "external_channel" "SupportDeliveryChannel";

ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_delivery_check"
  CHECK (num_nonnulls(external_channel, delivery_status) = 0
    OR (num_nonnulls(external_channel, delivery_status) = 2 AND sender_admin_id IS NOT NULL));
COMMIT;
