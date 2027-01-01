ALTER TABLE "SeriesDetail"
  ADD COLUMN "short_synopsis" TEXT,
  ADD COLUMN "airing_status" TEXT,
  ADD CONSTRAINT "SeriesDetail_airing_status_check"
    CHECK ("airing_status" IN ('airing', 'ended'));
