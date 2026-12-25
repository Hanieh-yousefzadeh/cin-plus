BEGIN;

ALTER TABLE "StaticPage" ADD COLUMN "about_content" JSONB;
ALTER TABLE "StaticPage" ADD CONSTRAINT "StaticPage_about_content_owner"
  CHECK ("page_key" = 'about' OR "about_content" IS NULL);
CREATE TABLE "AboutPageAsset" (
  "page_id" UUID NOT NULL,
  "page_key" TEXT NOT NULL DEFAULT 'about' CHECK ("page_key" = 'about'),
  "slot" TEXT NOT NULL CHECK ("slot" IN ('banner', 'introduction', 'features')),
  "svg" BYTEA NOT NULL CHECK (octet_length("svg") BETWEEN 1 AND 3145728),
  CONSTRAINT "AboutPageAsset_pkey" PRIMARY KEY ("page_id", "slot"),
  CONSTRAINT "AboutPageAsset_page_id_page_key_fkey" FOREIGN KEY ("page_id", "page_key")
    REFERENCES "StaticPage" ("id", "page_key") ON DELETE CASCADE ON UPDATE CASCADE
);

COMMIT;
