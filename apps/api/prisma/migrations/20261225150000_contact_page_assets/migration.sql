BEGIN;

CREATE TABLE "ContactPageAsset" (
  "page_id" UUID NOT NULL,
  "page_key" TEXT NOT NULL DEFAULT 'contact' CHECK ("page_key" = 'contact'),
  "slot" TEXT NOT NULL CHECK ("slot" IN ('banner', 'mascot')),
  "svg" BYTEA NOT NULL CHECK (octet_length("svg") BETWEEN 1 AND 3145728),
  CONSTRAINT "ContactPageAsset_pkey" PRIMARY KEY ("page_id", "slot"),
  CONSTRAINT "ContactPageAsset_page_id_page_key_fkey" FOREIGN KEY ("page_id", "page_key")
    REFERENCES "StaticPage" ("id", "page_key") ON DELETE CASCADE ON UPDATE CASCADE
);

COMMIT;
