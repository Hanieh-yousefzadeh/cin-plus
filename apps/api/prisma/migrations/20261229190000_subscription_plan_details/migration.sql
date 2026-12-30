BEGIN;

ALTER TABLE "SubscriptionPlan"
    ADD COLUMN "discount_price_toman" BIGINT,
    ADD COLUMN "features" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "badge" TEXT,
    ADD CONSTRAINT "SubscriptionPlan_discount_price_toman_check"
        CHECK ("discount_price_toman" > 0 AND "discount_price_toman" < "price_toman");

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "SubscriptionPlan") THEN
        RAISE EXCEPTION 'Existing subscription plans require review before importing the three account plans.';
    END IF;
END $$;

INSERT INTO "SubscriptionPlan" ("id", "name", "term", "price_toman", "is_active", "features", "badge")
SELECT plan.id::uuid, plan.name, plan.term::"SubscriptionPlanTerm", plan.price_toman, TRUE,
    ARRAY['کیفیت پخش تا 4K', 'دسترسی به هزاران فیلم', 'دوبله و زیرنویس به زبان‌های مختلف', 'تماشای آنلاین'],
    plan.badge
FROM (VALUES
    ('f6b74788-8b6c-4dee-8894-8f3bf6b43236', 'اشتراک یک‌ماهه', 'one_month', 250000, 'پلن محبوب'),
    ('582d4ccd-0b2c-43c7-82fd-5dde9b2a6023', 'اشتراک سه‌ماهه', 'three_months', 350000, 'پلن ویژه'),
    ('8f003f4e-25ce-4632-818b-75812df99edf', 'اشتراک یک‌ساله', 'one_year', 450000, 'Vip')
) AS plan(id, name, term, price_toman, badge);

COMMIT;
