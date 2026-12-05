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

## ساخت و اجرای API

```sh
docker compose up -d --wait postgres-dev
pnpm --filter @cin-plus/api db:generate
pnpm --filter @cin-plus/api build
pnpm --filter @cin-plus/api start
```

Prisma Client در `apps/api/src/generated/prisma` تولید و همراه API به JavaScript در `apps/api/dist` کامپایل می‌شود. پس از نصب روی checkout تازه یا تغییر schema، پیش از build و typecheck فرمان `db:generate` را اجرا کنید. فایل‌های تولیدشده در Git ثبت نمی‌شوند.

اسکریپت `start` نقطهٔ ورود `dist/index.js` را روی Node.js 24.x اجرا می‌کند و در صورت وجود، فایل `.env` ریشه را می‌خواند. در محیط استقرار، متغیر `DATABASE_URL` را به فرایند Node بدهید. با `PORT=0` سیستم یک پورت آزاد انتخاب می‌کند و نشانی واقعی در پیام راه‌اندازی می‌آید.

API در زمان راه‌اندازی URL را بررسی و یک Prisma Client مشترک با آداپتور PostgreSQL آماده می‌کند. پورت پیش‌فرض PostgreSQL برابر ۵۴۳۲ است. پورت در query string مجاز است، به شرط آنکه با پورت صریح URL تعارض نداشته باشد. مقصد و اعتبارنامه در بخش اصلی URL قرار می‌گیرند و گزینه‌های معتبر TLS مانند `sslmode=verify-full` قابل استفاده‌اند. اتصال شبکه در اولین عملیات پایگاه داده برقرار می‌شود. URL نامعتبر راه‌اندازی را با پیام ثابت متوقف می‌کند و خطای اتصال در درخواست به پاسخ عمومی `503` تبدیل می‌شود. `GET /health` همچنان فقط پاسخ‌گویی HTTP را نشان می‌دهد.

با `SIGINT` یا `SIGTERM`، سرور اتصال تازه نمی‌پذیرد و درخواست تازه روی اتصال باز را با `503` و `Connection: close` رد می‌کند. درخواست‌های پذیرفته‌شده حداکثر ۱۰ ثانیه برای اتمام فرصت دارند. پس از این مهلت، اتصال‌های HTTP باقی‌مانده بسته می‌شوند. قطع اتصال Prisma تا ۵ ثانیهٔ دیگر فرصت دارد. سیگنال تکراری پاک‌سازی را دوباره آغاز نمی‌کند. شکست یا عبور از مهلت با پیام ثابت و کد خروج غیرصفر گزارش می‌شود.

## ایجاد اولیه و نشست Super Admin

پس از اعمال مهاجرت‌های موجود و ساخت API، اپراتور مجاز از ترمینال تعاملی و با `DATABASE_URL` محیط مقصد، فرمان زیر را اجرا می‌کند. آرگومان دوم اختیاری است.

```sh
pnpm --filter @cin-plus/api db:provision-admin admin-name admin@example.test
```

رمز را در پیام تعاملی وارد کنید. ورودی رمز نمایش داده نمی‌شود. حساب موجود با اجرای دوبارهٔ فرمان تغییر نمی‌کند.

ورود مدیر با `POST /admin/auth/login` و بدنهٔ JSON شامل `identifier` و `password` انجام می‌شود. پاسخ موفق، `token` و `expiresAt` را برمی‌گرداند. توکن را در سرآیند `Authorization: Bearer <token>` و روی HTTPS بفرستید. `POST /admin/auth/logout` فقط نشست جاری را باطل می‌کند.

`ADMIN_LOGIN_FAILURE_THRESHOLD`، `ADMIN_LOGIN_LOCK_SECONDS` و `ADMIN_SESSION_TTL_SECONDS` به‌ترتیب پیش‌فرض‌های ۵، ۹۰۰ و ۳۶۰۰ دارند. API در شروع، صحیح و مثبت بودن این مقادیر را بررسی می‌کند.

## ثبت‌نام و تأیید موبایل

`POST /auth/registration` نام کاربری، موبایل، رمز، تأیید رمز و ایمیل اختیاری را می‌گیرد. پس از دریافت `registrationId`، کد شش‌رقمی را با `POST /auth/registration/{registrationId}/verify` و بدنهٔ `{"code":"123456"}` بفرستید. مسیر `POST /auth/registration/{registrationId}/resend` برای درخواست کد تازه است. حساب فقط پس از تأیید ساخته می‌شود و ایمیل اختیاری در انتظار تأیید می‌ماند.

هر کد ۵ دقیقه اعتبار و ۵ فرصت تأیید دارد. فاصلهٔ ارسال برای هر شماره ۶۰ ثانیه و سقف آن ۳ بار در پنجرهٔ متحرک ۱۵ دقیقه‌ای است. شناسهٔ تلاش تا ۳۰ دقیقه پس از آخرین رزرو ارسال معتبر است. اگر فرستنده خطا بدهد، API شناسهٔ تلاش را با پاسخ `503` برمی‌گرداند تا مشتری پس از رعایت فاصله، همان تلاش را دوباره استفاده کند. ارسال ناموفق هم در سقف منظور می‌شود، چون ممکن است پیام پیش از گزارش خطا تحویل شده باشد.

برنامهٔ عادی تا انتخاب سرویس پیامک با `503` پاسخ می‌دهد. آزمون یکپارچه با `createApp`، فرستندهٔ آزمایشی و کلید OTP را تزریق می‌کند. پیاده‌سازی فرستنده باید `AbortSignal` را برای پایان مهلت ارسال رعایت کند.

## ورود و نشست کاربر عادی

`POST /auth/login` بدنهٔ JSON شامل `username`، `mobile` ثبت‌شده و `password` می‌گیرد. `email` اختیاری است و مقدار غیرخالی آن باید با ایمیل تأییدشدهٔ همان حساب مطابق باشد. ورود عادی مرحلهٔ OTP ندارد. پاسخ موفق، `token` و `expiresAt` را برمی‌گرداند. توکن را روی HTTPS با سرآیند `Authorization: Bearer <token>` بفرستید. `POST /auth/logout` فقط نشست جاری کاربر را باطل می‌کند.

`USER_LOGIN_FAILURE_THRESHOLD`، `USER_LOGIN_LOCK_SECONDS` و `USER_SESSION_TTL_SECONDS` به‌ترتیب پیش‌فرض‌های ۵، ۹۰۰ و ۳۶۰۰ دارند. مسدودی یا حذف حساب دسترسی با نشست موجود را هم قطع می‌کند. هنگام پیاده‌سازی عملیات مدیریتی مسدودسازی یا حذف، تغییر وضعیت و ابطال نشست‌های حساب باید در یک تراکنش انجام شوند.

## بررسی اتصال و آزمون‌ها

```sh
pnpm --filter @cin-plus/api db:check
pnpm --filter @cin-plus/api db:check test
pnpm --filter @cin-plus/api test
```

فرمان اول با `DATABASE_URL` و فرمان دوم با `TEST_DATABASE_URL` از طریق Prisma Client و آداپتور PostgreSQL وصل می‌شوند، `SELECT 1` را اجرا می‌کنند و اتصال را می‌بندند. `pnpm test` پس از تولید Client و با PostgreSQL خاموش هم قابل اجراست.

برای آزمون اتصال واقعی نسخهٔ buildشده، فقط سرویس آزمون را لازم دارید.

```sh
docker compose up -d --wait postgres-test
pnpm --filter @cin-plus/api db:generate
pnpm --filter @cin-plus/api build
node --env-file=.env --test apps/api/tests/database-runtime.integration.mjs
```

این آزمون فقط `TEST_DATABASE_URL` را به نسخهٔ buildشده می‌دهد و میزبان، پورت، نام پایگاه و نقش آزمون را کنترل می‌کند. سپس یک کوئری خواندنی اجرا می‌کند و بسته‌شدن سرور HTTP و اتصال PostgreSQL را بررسی می‌کند. ساخت رکورد تجاری یا اجرای مهاجرت برای این آزمون لازم نیست.

آزمون ورود مدیر به همان پایگاه ایزوله با مهاجرت‌های اعمال‌شده و بدون حساب مدیر از قبل نیاز دارد. برای بررسی ورودی مخفی فرمان ایجاد مدیر، آزمون از ابزار `script` در لینوکس استفاده می‌کند.

```sh
node --env-file=.env --test apps/api/tests/admin-auth.integration.mjs
```

آزمون ثبت‌نام به همان پایگاه آزمون با مهاجرت‌های اعمال‌شده نیاز دارد و از پیامک واقعی استفاده نمی‌کند.

```sh
node --env-file=.env --test apps/api/tests/registration.integration.mjs
```

آزمون ورود و نشست کاربر نیز با مهاجرت‌های موجود روی همان پایگاه ایزوله اجرا می‌شود.

```sh
node --env-file=.env --test apps/api/tests/user-auth.integration.mjs
```

## توقف

```sh
docker compose down
```

فرمان توقف، دادهٔ توسعه را در volume نگه می‌دارد. برای شروع آزمون با پایگاه خالی در حالی که محیط توسعه روشن است، فقط سرویس آزمون را دوباره ایجاد کنید.

```sh
docker compose up -d --wait --force-recreate postgres-test
```
