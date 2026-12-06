BEGIN;
-- CreateTable
CREATE TABLE "CatalogItem" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "release_year" INTEGER,
    "age_rating" TEXT,
    "countries" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "image_key" TEXT,
    "published_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "CatalogItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeriesDetail" (
    "catalog_item_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,

    CONSTRAINT "SeriesDetail_pkey" PRIMARY KEY ("catalog_item_id")
);

-- CreateTable
CREATE TABLE "Season" (
    "id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "season_number" INTEGER NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "Season_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayableItem" (
    "catalog_item_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "season_id" UUID,
    "episode_number" INTEGER,
    "access_level" TEXT NOT NULL,
    "republish_required" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PlayableItem_pkey" PRIMARY KEY ("catalog_item_id")
);

-- CreateTable
CREATE TABLE "UrlRecord" (
    "id" UUID NOT NULL,
    "catalog_item_id" UUID,
    "season_id" UUID,
    "scope_key" TEXT NOT NULL,
    "slug_key" TEXT NOT NULL,
    "is_current" BOOLEAN NOT NULL,

    CONSTRAINT "UrlRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CatalogItem_id_kind_key" ON "CatalogItem"("id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "SeriesDetail_catalog_item_id_kind_key" ON "SeriesDetail"("catalog_item_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Season_series_id_season_number_key" ON "Season"("series_id", "season_number");

-- CreateIndex
CREATE UNIQUE INDEX "PlayableItem_catalog_item_id_kind_key" ON "PlayableItem"("catalog_item_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "PlayableItem_season_id_episode_number_key" ON "PlayableItem"("season_id", "episode_number");

-- CreateIndex
CREATE INDEX "UrlRecord_catalog_item_id_idx" ON "UrlRecord"("catalog_item_id");

-- CreateIndex
CREATE INDEX "UrlRecord_season_id_idx" ON "UrlRecord"("season_id");

-- CreateIndex
CREATE UNIQUE INDEX "UrlRecord_scope_key_slug_key_key" ON "UrlRecord"("scope_key", "slug_key");

-- AddForeignKey
ALTER TABLE "SeriesDetail" ADD CONSTRAINT "SeriesDetail_catalog_item_id_kind_fkey" FOREIGN KEY ("catalog_item_id", "kind") REFERENCES "CatalogItem"("id", "kind") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Season" ADD CONSTRAINT "Season_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "SeriesDetail"("catalog_item_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PlayableItem" ADD CONSTRAINT "PlayableItem_catalog_item_id_kind_fkey" FOREIGN KEY ("catalog_item_id", "kind") REFERENCES "CatalogItem"("id", "kind") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PlayableItem" ADD CONSTRAINT "PlayableItem_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "Season"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "UrlRecord" ADD CONSTRAINT "UrlRecord_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id") REFERENCES "CatalogItem"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "UrlRecord" ADD CONSTRAINT "UrlRecord_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "Season"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "CatalogItem" ADD CONSTRAINT "CatalogItem_kind_check" CHECK (kind IN ('movie', 'series', 'episode'));
ALTER TABLE "CatalogItem" ADD CONSTRAINT "CatalogItem_release_year_check" CHECK (release_year BETWEEN 1 AND 9999);
ALTER TABLE "SeriesDetail" ADD CONSTRAINT "SeriesDetail_kind_check" CHECK (kind = 'series');
ALTER TABLE "Season" ADD CONSTRAINT "Season_number_check" CHECK (season_number >= 0);
ALTER TABLE "PlayableItem" ADD CONSTRAINT "PlayableItem_shape_check" CHECK (
  (kind = 'movie' AND season_id IS NULL AND episode_number IS NULL)
  OR (kind = 'episode' AND season_id IS NOT NULL AND episode_number IS NOT NULL AND episode_number >= 0)
);
ALTER TABLE "PlayableItem" ADD CONSTRAINT "PlayableItem_access_check" CHECK (access_level IN ('free', 'subscription'));
ALTER TABLE "UrlRecord" ADD CONSTRAINT "UrlRecord_owner_check" CHECK (num_nonnulls(catalog_item_id, season_id) = 1);
CREATE UNIQUE INDEX "UrlRecord_current_item" ON "UrlRecord" (catalog_item_id) WHERE is_current AND catalog_item_id IS NOT NULL;
CREATE UNIQUE INDEX "UrlRecord_current_season" ON "UrlRecord" (season_id) WHERE is_current AND season_id IS NOT NULL;
COMMIT;
