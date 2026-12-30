BEGIN;

CREATE TYPE "SubscriptionPlanIcon" AS ENUM ('crown_outline', 'crown_filled', 'diamond');

ALTER TABLE "SubscriptionPlan" ADD COLUMN "icon" "SubscriptionPlanIcon";

UPDATE "SubscriptionPlan" AS plan
SET "icon" = artwork.icon::"SubscriptionPlanIcon"
FROM (VALUES
    ('f6b74788-8b6c-4dee-8894-8f3bf6b43236'::uuid, 'crown_outline'),
    ('582d4ccd-0b2c-43c7-82fd-5dde9b2a6023'::uuid, 'crown_filled'),
    ('8f003f4e-25ce-4632-818b-75812df99edf'::uuid, 'diamond')
) AS artwork(id, icon)
WHERE plan.id = artwork.id;

COMMIT;
