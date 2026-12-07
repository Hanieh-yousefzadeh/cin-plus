BEGIN;

-- CreateEnum
CREATE TYPE "SubscriptionPlanTerm" AS ENUM ('one_month', 'three_months', 'one_year');

-- CreateTable
CREATE TABLE "SubscriptionPlan" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "term" "SubscriptionPlanTerm" NOT NULL,
    "price_toman" BIGINT NOT NULL,
    "is_active" BOOLEAN NOT NULL,

    CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SubscriptionPlan_is_active_idx" ON "SubscriptionPlan"("is_active");

ALTER TABLE "SubscriptionPlan" ADD CONSTRAINT "SubscriptionPlan_price_toman_check" CHECK ("price_toman" > 0);

COMMIT;
