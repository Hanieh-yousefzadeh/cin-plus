ALTER TABLE "CatalogItem"
  ADD COLUMN "imdb_score" DOUBLE PRECISION,
  ADD CONSTRAINT "CatalogItem_imdb_score_check"
    CHECK ("imdb_score" BETWEEN 1 AND 10);
