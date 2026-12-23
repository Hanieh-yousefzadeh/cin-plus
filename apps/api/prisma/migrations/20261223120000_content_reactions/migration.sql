BEGIN;

CREATE TYPE "ContentReaction" AS ENUM ('like', 'dislike');

ALTER TABLE "ContentLike" ADD COLUMN "reaction" "ContentReaction" NOT NULL DEFAULT 'like';

COMMIT;
