BEGIN;
-- CreateTable
CREATE TABLE "UploadSession" (
    "id" UUID NOT NULL,
    "playable_id" UUID NOT NULL,
    "size_expected" BIGINT NOT NULL,
    "part_bytes" INTEGER NOT NULL,
    "edition_kind" TEXT NOT NULL,
    "subtitle_source_id" UUID,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "UploadSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UploadPart" (
    "upload_id" UUID NOT NULL,
    "part_number" INTEGER NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_part_ref" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,

    CONSTRAINT "UploadPart_pkey" PRIMARY KEY ("upload_id","part_number")
);

-- CreateTable
CREATE TABLE "SourceFile" (
    "id" UUID NOT NULL,
    "playable_id" UUID NOT NULL,
    "upload_id" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "duration_ms" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoEdition" (
    "id" UUID NOT NULL,
    "playable_id" UUID NOT NULL,
    "edition_kind" TEXT NOT NULL,
    "active_release_id" UUID,

    CONSTRAINT "VideoEdition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaRelease" (
    "id" UUID NOT NULL,
    "edition_id" UUID NOT NULL,
    "playable_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "subtitle_source_id" UUID,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validated_at" TIMESTAMPTZ(6),

    CONSTRAINT "MediaRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcessingJob" (
    "id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "resolution" SMALLINT,
    "queue_number" BIGSERIAL NOT NULL,
    "status" TEXT NOT NULL,
    "enqueued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "lease_until" TIMESTAMPTZ(6),
    "lease_token" UUID,
    "failure_code" TEXT,
    "predecessor_id" UUID,

    CONSTRAINT "ProcessingJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityOutput" (
    "id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "resolution" SMALLINT NOT NULL,
    "hls_package_id" UUID,
    "hls_playlist_key" TEXT,
    "hls_status" TEXT NOT NULL,
    "download_status" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMPTZ(6),
    "hls_bytes" BIGINT,

    CONSTRAINT "QualityOutput_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HlsPackage" (
    "id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "manifest_key" TEXT NOT NULL,
    "health" TEXT NOT NULL,

    CONSTRAINT "HlsPackage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DownloadAsset" (
    "quality_id" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "duration_ms" BIGINT NOT NULL,

    CONSTRAINT "DownloadAsset_pkey" PRIMARY KEY ("quality_id")
);

-- CreateTable
CREATE TABLE "AdminNotification" (
    "id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "job_id" UUID,
    "event_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(6),

    CONSTRAINT "AdminNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UploadSession_status_expires_at_idx" ON "UploadSession"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "UploadSession_id_playable_id_key" ON "UploadSession"("id", "playable_id");

-- CreateIndex
CREATE UNIQUE INDEX "UploadPart_storage_part_ref_key" ON "UploadPart"("storage_part_ref");

-- CreateIndex
CREATE UNIQUE INDEX "SourceFile_upload_id_key" ON "SourceFile"("upload_id");

-- CreateIndex
CREATE UNIQUE INDEX "SourceFile_object_key_key" ON "SourceFile"("object_key");

-- CreateIndex
CREATE UNIQUE INDEX "SourceFile_upload_id_playable_id_key" ON "SourceFile"("upload_id", "playable_id");

-- CreateIndex
CREATE UNIQUE INDEX "SourceFile_id_playable_id_key" ON "SourceFile"("id", "playable_id");

-- CreateIndex
CREATE UNIQUE INDEX "VideoEdition_id_active_release_id_key" ON "VideoEdition"("id", "active_release_id");

-- CreateIndex
CREATE UNIQUE INDEX "VideoEdition_playable_id_edition_kind_key" ON "VideoEdition"("playable_id", "edition_kind");

-- CreateIndex
CREATE UNIQUE INDEX "VideoEdition_id_playable_id_key" ON "VideoEdition"("id", "playable_id");

-- CreateIndex
CREATE INDEX "MediaRelease_edition_id_created_at_idx" ON "MediaRelease"("edition_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "MediaRelease_edition_id_id_key" ON "MediaRelease"("edition_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "MediaRelease_id_source_id_key" ON "MediaRelease"("id", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessingJob_queue_number_key" ON "ProcessingJob"("queue_number");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessingJob_predecessor_id_key" ON "ProcessingJob"("predecessor_id");

-- CreateIndex
CREATE INDEX "ProcessingJob_status_queue_number_idx" ON "ProcessingJob"("status", "queue_number");

-- CreateIndex
CREATE INDEX "ProcessingJob_release_id_idx" ON "ProcessingJob"("release_id");

-- CreateIndex
CREATE UNIQUE INDEX "QualityOutput_release_id_resolution_key" ON "QualityOutput"("release_id", "resolution");

-- CreateIndex
CREATE UNIQUE INDEX "HlsPackage_release_id_key" ON "HlsPackage"("release_id");

-- CreateIndex
CREATE UNIQUE INDEX "HlsPackage_id_release_id_key" ON "HlsPackage"("id", "release_id");

-- CreateIndex
CREATE UNIQUE INDEX "DownloadAsset_object_key_key" ON "DownloadAsset"("object_key");

-- CreateIndex
CREATE UNIQUE INDEX "AdminNotification_event_key_key" ON "AdminNotification"("event_key");

-- CreateIndex
CREATE INDEX "AdminNotification_admin_id_read_at_created_at_idx" ON "AdminNotification"("admin_id", "read_at", "created_at");

-- AddForeignKey
ALTER TABLE "UploadSession" ADD CONSTRAINT "UploadSession_playable_id_fkey" FOREIGN KEY ("playable_id") REFERENCES "PlayableItem"("catalog_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UploadPart" ADD CONSTRAINT "UploadPart_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "UploadSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceFile" ADD CONSTRAINT "SourceFile_upload_id_playable_id_fkey" FOREIGN KEY ("upload_id", "playable_id") REFERENCES "UploadSession"("id", "playable_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoEdition" ADD CONSTRAINT "VideoEdition_playable_id_fkey" FOREIGN KEY ("playable_id") REFERENCES "PlayableItem"("catalog_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoEdition" ADD CONSTRAINT "VideoEdition_id_active_release_id_fkey" FOREIGN KEY ("id", "active_release_id") REFERENCES "MediaRelease"("edition_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "MediaRelease" ADD CONSTRAINT "MediaRelease_edition_id_playable_id_fkey" FOREIGN KEY ("edition_id", "playable_id") REFERENCES "VideoEdition"("id", "playable_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaRelease" ADD CONSTRAINT "MediaRelease_source_id_playable_id_fkey" FOREIGN KEY ("source_id", "playable_id") REFERENCES "SourceFile"("id", "playable_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaRelease" ADD CONSTRAINT "MediaRelease_subtitle_source_id_playable_id_fkey" FOREIGN KEY ("subtitle_source_id", "playable_id") REFERENCES "SourceFile"("id", "playable_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_predecessor_id_fkey" FOREIGN KEY ("predecessor_id") REFERENCES "ProcessingJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_release_id_source_id_fkey" FOREIGN KEY ("release_id", "source_id") REFERENCES "MediaRelease"("id", "source_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityOutput" ADD CONSTRAINT "QualityOutput_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "MediaRelease"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityOutput" ADD CONSTRAINT "QualityOutput_hls_package_id_release_id_fkey" FOREIGN KEY ("hls_package_id", "release_id") REFERENCES "HlsPackage"("id", "release_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HlsPackage" ADD CONSTRAINT "HlsPackage_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "MediaRelease"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DownloadAsset" ADD CONSTRAINT "DownloadAsset_quality_id_fkey" FOREIGN KEY ("quality_id") REFERENCES "QualityOutput"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminNotification" ADD CONSTRAINT "AdminNotification_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminNotification" ADD CONSTRAINT "AdminNotification_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "ProcessingJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "UploadSession" ADD CONSTRAINT "MediaUpload_shape" CHECK (
  size_expected > 0 AND part_bytes > 0 AND status IN ('open','completed','expired')
  AND edition_kind IN ('persian_dubbed','original','original_fa_burned','subtitle')
  AND (edition_kind = 'original_fa_burned') = (subtitle_source_id IS NOT NULL)
);
ALTER TABLE "UploadSession" ADD CONSTRAINT "MediaUpload_subtitle_owner" FOREIGN KEY (subtitle_source_id, playable_id)
  REFERENCES "SourceFile"(id, playable_id) ON DELETE RESTRICT;
ALTER TABLE "UploadPart" ADD CONSTRAINT "MediaUploadPart_shape" CHECK (part_number > 0 AND size_bytes > 0 AND checksum ~ '^[a-f0-9]{64}$');
ALTER TABLE "SourceFile" ADD CONSTRAINT "MediaSource_size" CHECK (size_bytes > 0);
ALTER TABLE "VideoEdition" ADD CONSTRAINT "MediaEdition_kind" CHECK (edition_kind IN ('persian_dubbed','original','original_fa_burned'));
ALTER TABLE "MediaRelease" ADD CONSTRAINT "MediaRelease_status" CHECK (status IN ('preparing','active','superseded'));
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "MediaJob_shape" CHECK (
  status IN ('queued','running','succeeded','failed','cancelled') AND scope IN ('hls','download')
  AND (resolution IS NULL OR resolution IN (480,720,1080))
  AND (status = 'running') = (lease_token IS NOT NULL AND lease_until IS NOT NULL)
  AND (lease_token IS NULL) = (lease_until IS NULL)
);
CREATE UNIQUE INDEX "MediaJob_one_outstanding" ON "ProcessingJob" (release_id, scope, COALESCE(resolution,0))
  WHERE status IN ('queued','running');
ALTER TABLE "QualityOutput" ADD CONSTRAINT "MediaQuality_resolution" CHECK (resolution IN (480,720,1080));
ALTER TABLE "AdminNotification" ADD CONSTRAINT "MediaNotification_kind" CHECK (kind IN ('processing_succeeded','processing_failed'));
COMMIT;
