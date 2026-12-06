BEGIN;
-- CreateTable
CREATE TABLE "Category" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Genre" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Genre_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CategoryAssignment" (
    "catalog_item_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,

    CONSTRAINT "CategoryAssignment_pkey" PRIMARY KEY ("catalog_item_id","category_id")
);

-- CreateTable
CREATE TABLE "GenreAssignment" (
    "catalog_item_id" UUID NOT NULL,
    "genre_id" UUID NOT NULL,

    CONSTRAINT "GenreAssignment_pkey" PRIMARY KEY ("catalog_item_id","genre_id")
);

-- CreateTable
CREATE TABLE "Person" (
    "id" UUID NOT NULL,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "image_key" TEXT NOT NULL,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Credit" (
    "catalog_item_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "display_order" INTEGER NOT NULL,

    CONSTRAINT "Credit_pkey" PRIMARY KEY ("catalog_item_id","person_id","role")
);

-- CreateTable
CREATE TABLE "Trailer" (
    "catalog_item_id" UUID NOT NULL,
    "owner_kind" TEXT NOT NULL,
    "media_key" TEXT NOT NULL,

    CONSTRAINT "Trailer_pkey" PRIMARY KEY ("catalog_item_id")
);

-- CreateIndex
CREATE INDEX "Category_name_idx" ON "Category"("name");

-- CreateIndex
CREATE INDEX "Genre_name_idx" ON "Genre"("name");

-- CreateIndex
CREATE INDEX "CategoryAssignment_category_id_idx" ON "CategoryAssignment"("category_id");

-- CreateIndex
CREATE INDEX "GenreAssignment_genre_id_idx" ON "GenreAssignment"("genre_id");

-- CreateIndex
CREATE INDEX "Person_last_name_first_name_idx" ON "Person"("last_name", "first_name");

-- CreateIndex
CREATE INDEX "Credit_catalog_item_id_role_display_order_idx" ON "Credit"("catalog_item_id", "role", "display_order");

-- CreateIndex
CREATE INDEX "Credit_person_id_idx" ON "Credit"("person_id");

-- CreateIndex
CREATE UNIQUE INDEX "Trailer_catalog_item_id_owner_kind_key" ON "Trailer"("catalog_item_id", "owner_kind");

-- CreateIndex
CREATE INDEX "CatalogItem_release_year_idx" ON "CatalogItem"("release_year");

-- CreateIndex
CREATE INDEX "CatalogItem_age_rating_idx" ON "CatalogItem"("age_rating");

-- CreateIndex
CREATE INDEX "CatalogItem_countries_idx" ON "CatalogItem" USING GIN ("countries");

-- CreateIndex
CREATE INDEX "CatalogItem_languages_idx" ON "CatalogItem" USING GIN ("languages");

-- AddForeignKey
ALTER TABLE "CategoryAssignment" ADD CONSTRAINT "CategoryAssignment_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id") REFERENCES "CatalogItem"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CategoryAssignment" ADD CONSTRAINT "CategoryAssignment_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "GenreAssignment" ADD CONSTRAINT "GenreAssignment_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id") REFERENCES "CatalogItem"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "GenreAssignment" ADD CONSTRAINT "GenreAssignment_genre_id_fkey" FOREIGN KEY ("genre_id") REFERENCES "Genre"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Credit" ADD CONSTRAINT "Credit_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id") REFERENCES "CatalogItem"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Credit" ADD CONSTRAINT "Credit_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Trailer" ADD CONSTRAINT "Trailer_catalog_item_id_owner_kind_fkey" FOREIGN KEY ("catalog_item_id", "owner_kind") REFERENCES "CatalogItem"("id", "kind") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "Credit" ADD CONSTRAINT "Credit_role_check" CHECK (role IN ('actor', 'director') AND display_order >= 0);
ALTER TABLE "Trailer" ADD CONSTRAINT "Trailer_owner_kind_check" CHECK (owner_kind IN ('movie', 'series'));
ALTER TABLE "Person" ADD CONSTRAINT "Person_image_check" CHECK (length(btrim(image_key)) > 0);
COMMIT;
