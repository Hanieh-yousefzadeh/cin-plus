-- CreateTable
CREATE TABLE "HomepageSliderItem" (
    "id" UUID NOT NULL,
    "catalog_item_id" UUID NOT NULL,
    "catalog_kind" TEXT NOT NULL,
    "display_order" INTEGER NOT NULL,

    CONSTRAINT "HomepageSliderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HomepageSection" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "display_order" INTEGER NOT NULL,
    "purpose" TEXT,

    CONSTRAINT "HomepageSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HomepageSectionItem" (
    "section_id" UUID NOT NULL,
    "catalog_item_id" UUID NOT NULL,
    "display_order" INTEGER NOT NULL,

    CONSTRAINT "HomepageSectionItem_pkey" PRIMARY KEY ("section_id","catalog_item_id")
);

-- CreateTable
CREATE TABLE "HomepageStarSelection" (
    "person_id" UUID NOT NULL,
    "display_order" INTEGER NOT NULL,

    CONSTRAINT "HomepageStarSelection_pkey" PRIMARY KEY ("person_id")
);

-- CreateTable
CREATE TABLE "StaticPage" (
    "id" UUID NOT NULL,
    "page_key" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "StaticPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicContactSettings" (
    "page_id" UUID NOT NULL,
    "page_key" TEXT NOT NULL DEFAULT 'contact',
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,

    CONSTRAINT "PublicContactSettings_pkey" PRIMARY KEY ("page_id")
);

-- CreateTable
CREATE TABLE "PublicSocialLink" (
    "id" UUID NOT NULL,
    "contact_settings_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "display_order" INTEGER NOT NULL,

    CONSTRAINT "PublicSocialLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HomepageSliderItem_catalog_item_id_key" ON "HomepageSliderItem"("catalog_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "HomepageSliderItem_display_order_key" ON "HomepageSliderItem"("display_order");

-- CreateIndex
CREATE UNIQUE INDEX "HomepageSliderItem_catalog_item_id_catalog_kind_key" ON "HomepageSliderItem"("catalog_item_id", "catalog_kind");

-- CreateIndex
CREATE UNIQUE INDEX "HomepageSection_purpose_key" ON "HomepageSection"("purpose");

-- CreateIndex
CREATE INDEX "HomepageSection_purpose_display_order_id_idx" ON "HomepageSection"("purpose", "display_order", "id");

-- CreateIndex
CREATE INDEX "HomepageSectionItem_catalog_item_id_idx" ON "HomepageSectionItem"("catalog_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "HomepageSectionItem_section_id_display_order_key" ON "HomepageSectionItem"("section_id", "display_order");

-- CreateIndex
CREATE UNIQUE INDEX "HomepageStarSelection_display_order_key" ON "HomepageStarSelection"("display_order");

-- CreateIndex
CREATE UNIQUE INDEX "StaticPage_page_key_key" ON "StaticPage"("page_key");

-- CreateIndex
CREATE UNIQUE INDEX "StaticPage_id_page_key_key" ON "StaticPage"("id", "page_key");

-- CreateIndex
CREATE UNIQUE INDEX "PublicContactSettings_page_id_page_key_key" ON "PublicContactSettings"("page_id", "page_key");

-- CreateIndex
CREATE UNIQUE INDEX "PublicSocialLink_contact_settings_id_display_order_key" ON "PublicSocialLink"("contact_settings_id", "display_order");

-- AddForeignKey
ALTER TABLE "HomepageSliderItem" ADD CONSTRAINT "HomepageSliderItem_catalog_item_id_catalog_kind_fkey" FOREIGN KEY ("catalog_item_id", "catalog_kind") REFERENCES "CatalogItem"("id", "kind") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "HomepageSectionItem" ADD CONSTRAINT "HomepageSectionItem_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "HomepageSection"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "HomepageSectionItem" ADD CONSTRAINT "HomepageSectionItem_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id") REFERENCES "CatalogItem"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "HomepageStarSelection" ADD CONSTRAINT "HomepageStarSelection_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PublicContactSettings" ADD CONSTRAINT "PublicContactSettings_page_id_page_key_fkey" FOREIGN KEY ("page_id", "page_key") REFERENCES "StaticPage"("id", "page_key") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PublicSocialLink" ADD CONSTRAINT "PublicSocialLink_contact_settings_id_fkey" FOREIGN KEY ("contact_settings_id") REFERENCES "PublicContactSettings"("page_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Enforce the fixed homepage slider, purpose, and page contracts.
ALTER TABLE "HomepageSliderItem"
    ADD CONSTRAINT "HomepageSliderItem_kind_check" CHECK ("catalog_kind" IN ('movie', 'series')),
    ADD CONSTRAINT "HomepageSliderItem_order_check" CHECK ("display_order" >= 0);
ALTER TABLE "HomepageSection"
    ADD CONSTRAINT "HomepageSection_purpose_check" CHECK ("purpose" IS NULL OR "purpose" = 'recommendations'),
    ADD CONSTRAINT "HomepageSection_order_check" CHECK ("display_order" >= 0);
ALTER TABLE "HomepageSectionItem"
    ADD CONSTRAINT "HomepageSectionItem_order_check" CHECK ("display_order" >= 0);
ALTER TABLE "HomepageStarSelection"
    ADD CONSTRAINT "HomepageStarSelection_order_check" CHECK ("display_order" >= 0);
ALTER TABLE "StaticPage"
    ADD CONSTRAINT "StaticPage_key_check" CHECK ("page_key" IN ('about', 'contact'));
ALTER TABLE "PublicContactSettings"
    ADD CONSTRAINT "PublicContactSettings_page_check" CHECK ("page_key" = 'contact');
ALTER TABLE "PublicSocialLink"
    ADD CONSTRAINT "PublicSocialLink_order_check" CHECK ("display_order" >= 0);
