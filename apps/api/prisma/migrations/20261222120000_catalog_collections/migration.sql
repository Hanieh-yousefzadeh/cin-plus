CREATE TABLE "Collection" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "banner_key" TEXT,
    "published_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "revision" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "Collection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Collection_revision_check" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "Collection_slug_key" ON "Collection"("slug");

CREATE TABLE "CollectionItem" (
    "collection_id" UUID NOT NULL,
    "catalog_item_id" UUID NOT NULL,
    "catalog_kind" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "CollectionItem_pkey" PRIMARY KEY ("collection_id", "catalog_item_id"),
    CONSTRAINT "CollectionItem_position_check" CHECK ("position" >= 0),
    CONSTRAINT "CollectionItem_kind_check" CHECK ("catalog_kind" IN ('movie', 'series')),
    CONSTRAINT "CollectionItem_collection_id_fkey"
        FOREIGN KEY ("collection_id") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CollectionItem_catalog_item_id_catalog_kind_fkey"
        FOREIGN KEY ("catalog_item_id", "catalog_kind") REFERENCES "CatalogItem"("id", "kind")
        ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "CollectionItem_collection_id_position_key" ON "CollectionItem"("collection_id", "position");
CREATE INDEX "CollectionItem_catalog_item_id_idx" ON "CollectionItem"("catalog_item_id");
