BEGIN;

ALTER TABLE "Genre" ADD COLUMN slug TEXT;
CREATE UNIQUE INDEX "Genre_slug_key" ON "Genre"(slug);
UPDATE "Genre" g SET slug = mapping.slug
FROM (VALUES ('درام','drama'), ('کمدی','comedy'), ('عاشقانه','romance'),
  ('اکشن','action'), ('جنایی','crime'), ('ترسناک','horror'), ('هیجان‌انگیز','thriller'),
  ('علمی‌تخیلی','science-fiction'), ('انیمیشن','animation')) AS mapping(name, slug)
WHERE g.name = mapping.name
  AND (SELECT count(*) FROM "Genre" existing WHERE existing.name = mapping.name) = 1;

ALTER TABLE "HomepageSection" DROP CONSTRAINT "HomepageSection_purpose_check";
ALTER TABLE "HomepageSection" ADD CONSTRAINT "HomepageSection_purpose_check"
  CHECK (purpose IS NULL OR purpose IN ('recommendations', 'coming-soon', 'recent-movies', 'recent-series'));
UPDATE "HomepageSection" section SET purpose = mapping.purpose
FROM (VALUES ('فیلم‌های به‌روز شده','recent-movies'), ('سریال‌های به‌روز شده','recent-series')) AS mapping(title, purpose)
WHERE section.purpose IS NULL AND section.title = mapping.title
  AND (SELECT count(*) FROM "HomepageSection" existing WHERE existing.purpose IS NULL AND existing.title = mapping.title) = 1;

COMMIT;
