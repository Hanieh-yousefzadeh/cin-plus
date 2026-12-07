BEGIN;
-- CreateEnum
CREATE TYPE "SupportFileFormat" AS ENUM ('PDF', 'JPG', 'JPEG', 'PNG', 'WEBP', 'TXT');

-- CreateTable
CREATE TABLE "SupportAttachment" (
    "id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "format" "SupportFileFormat" NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,

    CONSTRAINT "SupportAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportAttachmentSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "formats" "SupportFileFormat"[] DEFAULT ARRAY['PDF', 'JPG', 'JPEG', 'PNG', 'WEBP', 'TXT']::"SupportFileFormat"[],
    "max_file_bytes" INTEGER NOT NULL DEFAULT 10000000,

    CONSTRAINT "SupportAttachmentSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupportAttachment_object_key_key" ON "SupportAttachment"("object_key");

-- CreateIndex
CREATE INDEX "SupportAttachment_message_id_id_idx" ON "SupportAttachment"("message_id", "id");

-- AddForeignKey
ALTER TABLE "SupportAttachment" ADD CONSTRAINT "SupportAttachment_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "SupportMessage"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "SupportAttachment" ADD CONSTRAINT "SupportAttachment_size_check"
  CHECK (size_bytes BETWEEN 1 AND 30000000);
ALTER TABLE "SupportAttachmentSettings" ADD CONSTRAINT "SupportAttachmentSettings_limits_check"
  CHECK (id = 1 AND max_file_bytes BETWEEN 1 AND 30000000
    AND formats IS NOT NULL AND cardinality(formats) <= 6 AND array_position(formats, NULL) IS NULL);
INSERT INTO "SupportAttachmentSettings" (id) VALUES (1);
COMMIT;
