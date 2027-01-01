CREATE TABLE "PlaybackQualitySetting" (
    "kind" TEXT NOT NULL,
    "quality" INTEGER NOT NULL,
    CONSTRAINT "PlaybackQualitySetting_pkey" PRIMARY KEY ("kind"),
    CONSTRAINT "PlaybackQualitySetting_kind_check" CHECK ("kind" IN ('movies', 'series')),
    CONSTRAINT "PlaybackQualitySetting_quality_check" CHECK ("quality" IN (1080, 720, 480))
);
