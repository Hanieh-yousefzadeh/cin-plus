ALTER TABLE "CatalogItem" ADD COLUMN "original_release_date" DATE;

CREATE INDEX "catalog_original_release_order_idx"
  ON "CatalogItem" ("kind", "original_release_date", "id");
