# PostgreSQL و Prisma در محیط محلی CIN+

فرمان‌ها را از ریشهٔ مخزن، با Node.js 24، نسخهٔ pnpm ثبت‌شده در پروژه و Docker Compose اجرا کنید.
اگر وابستگی‌ها هنوز نصب نشده‌اند، ابتدا `pnpm install --frozen-lockfile` را اجرا کنید.

## تنظیم و راه‌اندازی

در اولین راه‌اندازی، فایل محلی زیر را بسازید.

```sh
(umask 077; cp .env.example .env)
```

در `.env`، برای `POSTGRES_DEV_PASSWORD` و `POSTGRES_TEST_PASSWORD` دو رمز محلی متفاوت انتخاب کنید. مقدارهای جای‌نگهدار در `DATABASE_URL` و `TEST_DATABASE_URL` را با همان رمزها عوض کنید. اگر رمز نویسهٔ ویژه دارد، در URL آن را با percent-encoding وارد کنید. `.env` در Git نادیده گرفته می‌شود.

```sh
docker compose up -d --wait
pnpm --filter @cin-plus/api db:validate
pnpm --filter @cin-plus/api db:generate
```

هر دو سرویس از تصویر ثابت PostgreSQL 17.12 استفاده می‌کنند و فقط روی loopback منتشر می‌شوند.

| محیط | سرویس Compose | آدرس محلی | نام پایگاه داده و نقش | نگهداری |
|---|---|---|---|---|
| توسعه | `postgres-dev` | `127.0.0.1:55432` | `cin_plus_dev` | volume نام‌دار |
| آزمون | `postgres-test` | `127.0.0.1:55433` | `cin_plus_test` | `tmpfs` جداگانه، با توقف پاک می‌شود |

## بررسی اتصال و آزمون HTTP

```sh
pnpm --filter @cin-plus/api db:check
pnpm --filter @cin-plus/api db:check test
pnpm --filter @cin-plus/api test
```

فرمان اول با `DATABASE_URL` و فرمان دوم با `TEST_DATABASE_URL`، از طریق Prisma Client و آداپتور PostgreSQL وصل می‌شوند، `SELECT 1` را اجرا می‌کنند و اتصال را می‌بندند. فرمان آزمون به URL توسعه برنمی‌گردد. پس از تغییر schema، کلاینت را دوباره با `db:generate` تولید کنید. آزمون‌های HTTP با پایگاه دادهٔ خاموش هم قابل اجرا هستند و `GET /health` وضعیت سرور HTTP را نشان می‌دهد.

## توقف

```sh
docker compose down
```

فرمان توقف، دادهٔ توسعه را در volume نگه می‌دارد. برای شروع آزمون با پایگاه خالی در حالی که محیط توسعه روشن است، فقط سرویس آزمون را دوباره ایجاد کنید.

```sh
docker compose up -d --wait --force-recreate postgres-test
```
