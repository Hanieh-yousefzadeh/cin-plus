BEGIN;

DO $$
DECLARE changed integer;
BEGIN
    UPDATE "SubscriptionPlan"
    SET "features" = ARRAY[
        'دسترسی به تمام فیلم و سریال',
        'کیفیت پخش تا 4K',
        'دوبله و زیرنویس فارسی',
        'تماشای آنلاین'
    ]
    WHERE "id" IN (
        'f6b74788-8b6c-4dee-8894-8f3bf6b43236'::uuid,
        '582d4ccd-0b2c-43c7-82fd-5dde9b2a6023'::uuid,
        '8f003f4e-25ce-4632-818b-75812df99edf'::uuid
    );
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 3 THEN
        RAISE EXCEPTION 'Expected to update exactly three subscription plans; found %.', changed;
    END IF;
END $$;

COMMIT;
