ALTER TABLE "CatalogItem"
    ADD COLUMN "backdrop_key" TEXT,
    ADD COLUMN "runtime_minutes" INTEGER,
    ADD CONSTRAINT "CatalogItem_runtime_minutes_check" CHECK ("runtime_minutes" > 0);
