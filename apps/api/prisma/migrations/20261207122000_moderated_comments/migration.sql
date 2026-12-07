BEGIN;
-- CreateTable
CREATE TABLE "Comment" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "catalog_item_id" UUID NOT NULL,
    "catalog_kind" TEXT NOT NULL,
    "parent_id" UUID,
    "body" TEXT NOT NULL,
    "moderation_status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "Comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommentModeration" (
    "id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "previous" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "CommentModeration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Comment_public_page_idx" ON "Comment"("catalog_item_id", "parent_id", "moderation_status", "created_at", "id");

-- CreateIndex
CREATE INDEX "Comment_parent_id_idx" ON "Comment"("parent_id");

-- CreateIndex
CREATE INDEX "Comment_account_id_idx" ON "Comment"("account_id");

-- CreateIndex
CREATE INDEX "Comment_created_at_id_idx" ON "Comment"("created_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Comment_id_catalog_item_id_key" ON "Comment"("id", "catalog_item_id");

-- CreateIndex
CREATE INDEX "CommentModeration_comment_id_created_at_id_idx" ON "CommentModeration"("comment_id", "created_at", "id");

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_catalog_item_id_catalog_kind_fkey" FOREIGN KEY ("catalog_item_id", "catalog_kind") REFERENCES "CatalogItem"("id", "kind") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_parent_id_catalog_item_id_fkey" FOREIGN KEY ("parent_id", "catalog_item_id") REFERENCES "Comment"("id", "catalog_item_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CommentModeration" ADD CONSTRAINT "CommentModeration_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "Comment"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CommentModeration" ADD CONSTRAINT "CommentModeration_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "Comment" ADD CONSTRAINT "Comment_kind_check" CHECK (catalog_kind IN ('movie', 'series'));
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_status_check" CHECK (moderation_status IN ('pending', 'approved', 'rejected'));
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_body_check" CHECK (char_length(body) BETWEEN 1 AND 2000 AND btrim(body) <> '');
ALTER TABLE "CommentModeration" ADD CONSTRAINT "CommentModeration_transition_check" CHECK (
  previous IN ('pending', 'approved', 'rejected') AND decision IN ('approved', 'rejected') AND previous <> decision
);

CREATE FUNCTION check_comment_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.parent_id, NEW.catalog_item_id, NEW.account_id)
        IS DISTINCT FROM (OLD.id, OLD.parent_id, OLD.catalog_item_id, OLD.account_id) THEN
      RAISE check_violation USING MESSAGE = 'Comment ownership and parent are immutable', CONSTRAINT = 'Comment_parent_immutable';
    END IF;
  ELSIF NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Comment" p WHERE p.id = NEW.parent_id AND p.catalog_item_id = NEW.catalog_item_id AND p.parent_id IS NULL
  ) THEN
    RAISE check_violation USING MESSAGE = 'Comment parent must be a top-level comment on the same work', CONSTRAINT = 'Comment_parent_top_level';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER comment_parent_guard BEFORE INSERT OR UPDATE OF id, parent_id, catalog_item_id, account_id
  ON "Comment" FOR EACH ROW EXECUTE FUNCTION check_comment_parent();

COMMIT;
