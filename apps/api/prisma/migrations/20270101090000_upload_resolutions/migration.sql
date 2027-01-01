ALTER TABLE "UploadSession"
  ADD COLUMN "requested_resolutions" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD CONSTRAINT "UploadSession_requested_resolutions_check" CHECK (
    "requested_resolutions" <@ ARRAY[480, 720, 1080]
    AND array_position("requested_resolutions", NULL) IS NULL
    AND cardinality("requested_resolutions") <= 3
    AND ("edition_kind" <> 'subtitle' OR cardinality("requested_resolutions") = 0)
  );
