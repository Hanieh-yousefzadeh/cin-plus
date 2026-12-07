BEGIN;
-- CreateTable
CREATE TABLE "Favorite" (
    "account_id" UUID NOT NULL,
    "catalog_item_id" UUID NOT NULL,
    "catalog_kind" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Favorite_pkey" PRIMARY KEY ("account_id","catalog_item_id")
);

-- CreateTable
CREATE TABLE "ContentLike" (
    "account_id" UUID NOT NULL,
    "catalog_item_id" UUID NOT NULL,
    "catalog_kind" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentLike_pkey" PRIMARY KEY ("account_id","catalog_item_id")
);

-- CreateIndex
CREATE INDEX "Favorite_catalog_item_id_idx" ON "Favorite"("catalog_item_id");

-- CreateIndex
CREATE INDEX "ContentLike_catalog_item_id_idx" ON "ContentLike"("catalog_item_id");

-- AddForeignKey
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_catalog_item_id_catalog_kind_fkey" FOREIGN KEY ("catalog_item_id", "catalog_kind") REFERENCES "CatalogItem"("id", "kind") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ContentLike" ADD CONSTRAINT "ContentLike_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ContentLike" ADD CONSTRAINT "ContentLike_catalog_item_id_catalog_kind_fkey" FOREIGN KEY ("catalog_item_id", "catalog_kind") REFERENCES "CatalogItem"("id", "kind") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_catalog_kind_check" CHECK (catalog_kind IN ('movie', 'series'));
ALTER TABLE "ContentLike" ADD CONSTRAINT "ContentLike_catalog_kind_check" CHECK (catalog_kind IN ('movie', 'series'));
COMMIT;
