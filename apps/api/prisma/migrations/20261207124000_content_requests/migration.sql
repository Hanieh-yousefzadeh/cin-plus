BEGIN;
-- CreateEnum
CREATE TYPE "ContentRequestKind" AS ENUM ('movie', 'series');

-- CreateEnum
CREATE TYPE "ContentRequestStatus" AS ENUM ('pending', 'accepted', 'rejected');

-- CreateTable
CREATE TABLE "ContentRequestGroup" (
    "id" UUID NOT NULL,
    "normalized_title" TEXT NOT NULL,
    "kind" "ContentRequestKind" NOT NULL,
    "year" SMALLINT,
    "status" "ContentRequestStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,

    CONSTRAINT "ContentRequestGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentRequest" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContentRequestGroup_status_normalized_title_idx" ON "ContentRequestGroup"("status", "normalized_title");

-- CreateIndex
CREATE INDEX "ContentRequestGroup_decided_by_idx" ON "ContentRequestGroup"("decided_by");

-- CreateIndex
CREATE INDEX "ContentRequest_group_id_id_idx" ON "ContentRequest"("group_id", "id");

-- CreateIndex
CREATE INDEX "ContentRequest_account_id_idx" ON "ContentRequest"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "ContentRequest_group_id_account_id_key" ON "ContentRequest"("group_id", "account_id");

-- AddForeignKey
ALTER TABLE "ContentRequestGroup" ADD CONSTRAINT "ContentRequestGroup_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ContentRequest" ADD CONSTRAINT "ContentRequest_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "ContentRequestGroup"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ContentRequest" ADD CONSTRAINT "ContentRequest_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Pending identities compare missing years as equal. Prisma cannot express
-- NULLS NOT DISTINCT together with this partial unique index.
CREATE UNIQUE INDEX "ContentRequestGroup_pending_identity_key"
  ON "ContentRequestGroup" ("normalized_title", "kind", "year") NULLS NOT DISTINCT
  WHERE "status" = 'pending';

ALTER TABLE "ContentRequestGroup"
  ADD CONSTRAINT "ContentRequestGroup_title_year_check"
    CHECK (char_length(normalized_title) BETWEEN 1 AND 250 AND (year IS NULL OR year BETWEEN 1 AND 9999)),
  ADD CONSTRAINT "ContentRequestGroup_decision_check"
    CHECK ((status = 'pending' AND decided_at IS NULL AND decided_by IS NULL)
      OR (status IN ('accepted', 'rejected') AND decided_at IS NOT NULL AND decided_by IS NOT NULL));

ALTER TABLE "ContentRequest"
  ADD CONSTRAINT "ContentRequest_text_check"
    CHECK (char_length(title) BETWEEN 1 AND 250 AND (description IS NULL OR char_length(description) BETWEEN 1 AND 2000));
COMMIT;
