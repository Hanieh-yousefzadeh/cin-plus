BEGIN;
-- CreateTable
CREATE TABLE "CommentLike" (
    "account_id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(6),

    CONSTRAINT "CommentLike_pkey" PRIMARY KEY ("account_id","comment_id")
);

-- CreateIndex
CREATE INDEX "CommentLike_comment_id_removed_at_idx" ON "CommentLike"("comment_id", "removed_at");

-- AddForeignKey
ALTER TABLE "CommentLike" ADD CONSTRAINT "CommentLike_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CommentLike" ADD CONSTRAINT "CommentLike_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "Comment"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "CommentLike" ADD CONSTRAINT "CommentLike_removed_at_check"
  CHECK (removed_at IS NULL OR removed_at >= created_at);
COMMIT;
