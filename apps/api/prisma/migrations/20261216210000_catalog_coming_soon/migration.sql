ALTER TABLE "CatalogItem"
    ADD COLUMN "synopsis" TEXT,
    ADD COLUMN "is_coming_soon" BOOLEAN NOT NULL DEFAULT false,
    ADD CONSTRAINT "CatalogItem_coming_soon_check" CHECK (
        NOT "is_coming_soon" OR (
            "kind" IN ('movie', 'series') AND
            "original_release_date" IS NOT NULL AND
            "published_at" IS NULL
        )
    );

ALTER TABLE "HomepageSection" DROP CONSTRAINT "HomepageSection_purpose_check";
ALTER TABLE "HomepageSection" ADD CONSTRAINT "HomepageSection_purpose_check"
    CHECK ("purpose" IS NULL OR "purpose" IN ('recommendations', 'coming-soon'));
