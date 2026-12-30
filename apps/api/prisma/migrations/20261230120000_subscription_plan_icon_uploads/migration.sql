ALTER TABLE "SubscriptionPlan"
    ADD COLUMN "icon_svg" BYTEA,
    ADD CONSTRAINT "SubscriptionPlan_icon_svg_size_check"
        CHECK (octet_length("icon_svg") BETWEEN 1 AND 16384);
