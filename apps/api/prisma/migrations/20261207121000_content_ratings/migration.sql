BEGIN;
-- CreateTable
CREATE TABLE "Rating" (
    "account_id" UUID NOT NULL,
    "catalog_item_id" UUID NOT NULL,
    "catalog_kind" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Rating_pkey" PRIMARY KEY ("account_id","catalog_item_id")
);

-- CreateIndex
CREATE INDEX "Rating_catalog_item_id_idx" ON "Rating"("catalog_item_id");

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_catalog_item_id_catalog_kind_fkey" FOREIGN KEY ("catalog_item_id", "catalog_kind") REFERENCES "CatalogItem"("id", "kind") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "Rating" ADD CONSTRAINT "Rating_catalog_kind_check" CHECK (catalog_kind IN ('movie', 'series'));
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_score_check" CHECK (score BETWEEN 1 AND 4);
COMMIT;
