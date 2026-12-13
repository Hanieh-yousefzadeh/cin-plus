# CIN+ backend on native Windows

Run Node.js 24, pnpm 11.25.0, FFmpeg, and FFprobe from Windows PowerShell. Docker Desktop runs only the existing PostgreSQL services. CIN+ commands run in PowerShell. The Compose file and database targets stay the same as in [the database guide](backend-local-database.fa.md).

## Startup

From the repository root, after the existing development database is running and migrated:

```powershell
pnpm --filter @cin-plus/api db:generate
pnpm dev
```

The development command starts the API in watch mode. The default health endpoint is `http://127.0.0.1:3000/health`. The API and workers read the root `.env` when present. Run each needed worker in its own PowerShell terminal:

```powershell
pnpm --filter @cin-plus/api start:media
pnpm --filter @cin-plus/api start:payments
```

Start the payment worker for payment work. Stop an interactive API or worker with Ctrl+C. The Next.js app still runs separately through its existing Windows development script.

## Media

Set `MEDIA_ROOT` to an absolute path on a local Windows drive outside the repository. Restrict the directory's NTFS permissions to trusted local users and the account that runs CIN+. Use the same root for the API and media worker. The private reader checks storage keys and rejects existing redirects before opening a file. It assumes trusted local writers and does not defend against concurrent directory replacement by a hostile local process.

`ffmpeg.exe` and `ffprobe.exe` must be available on the API and worker's PATH. Check for H.264 via `libx264`, AAC, HLS and MP4 muxers, and the libass `subtitles` filter. Ensure the Windows account running FFmpeg can access a font that renders Persian and verify shaping with a sample subtitle. The [media guide](backend-media-pipeline.fa.md) documents the existing API and output contracts. This runbook supplies the Windows startup commands.

## Checks

```powershell
pnpm --filter @cin-plus/api typecheck
pnpm --filter @cin-plus/api test
```

Both checks run directly from source.

For integration tests, start the existing `postgres-test` service from the repository root:

```powershell
docker compose up -d --wait postgres-test
```

Before running the suite, confirm the existing migrations are applied to the isolated test database and Prisma Client is generated. The effective `TEST_DATABASE_URL` must point to `127.0.0.1:55433`, with both database and role set to `cin_plus_test`. PowerShell environment variables take precedence over values in `.env`. Clear any stale overrides before running tests. Keep development and shadow databases separate.

Run all API integration tests, including media and payment worker cases, from the repository root:

```powershell
$integrationTests = @(Get-ChildItem -LiteralPath 'apps/api/tests' -Filter '*.integration.mjs' -File |
    Sort-Object Name | Select-Object -ExpandProperty FullName)
if ($integrationTests.Count -eq 0) { throw 'No API integration tests found.' }
node --env-file=.env --test --test-concurrency=1 @integrationTests
```

The suite runs serially against the shared test database. It writes test fixtures and requires FFmpeg and FFprobe on PATH.
