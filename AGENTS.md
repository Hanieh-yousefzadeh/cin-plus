# CIN+ Repository Instructions

## Project and authority

CIN+ is a pnpm workspace. The root `package.json` pins the package manager, and `pnpm-workspace.yaml` includes `apps/*`. The existing backend in `apps/api` uses Node.js, TypeScript, Express, Prisma, and PostgreSQL. The frontend will be developed separately. Keep the existing backend in place.

The user is the product owner and makes technical and product decisions. Codex inspects, proposes, explains tradeoffs, and implements approved work. Before changing anything, explain the intended result, exact files, purpose of each change, risks, dependencies, and planned checks. Wait for explicit approval. Approval applies only to the agreed scope. If the work needs a different file, action, or decision, explain the change and obtain approval before doing that part.

Obtain explicit approval before installing, removing, or upgrading dependencies or changing package manifests, lockfiles, environment configuration, database schema, migrations, or backend behavior. Preserve existing user changes and unrelated work.

## Git safety and protected documents

- **Before each task:** Check the current branch and inspect staged, unstaged, and untracked changes. Identify existing local branches and relevant remote branches. Preserve all pre-existing user changes.
- **Refresh the remote baseline:** Strictly read-only reviews do not require `git fetch origin`. For other tasks, run `git fetch origin`, inspect the latest `origin/main` commit, and compare the current branch with it. Never assume local `main` is current, and never reset, overwrite, or silently modify it.
- **Choose a focused branch:** Check existing branches first. Reuse a branch only when it clearly matches the approved task and is safe to continue. Otherwise, create a branch from the latest `origin/main`. Use `feat/…`, `fix/…`, `refactor/…`, `docs/…`, `test/…`, or `chore/…` for features, fixes, refactoring, documentation, tests, or maintenance. Keep each branch focused on one coherent task or group of related changes. Avoid unnecessary branches, placeholder commits, and unrelated work on the same branch.
- **Stage and commit deliberately:** Stage only files in the approved scope. Never stage unrelated user changes. Never stage any of the five protected original Phase 3 documents under general task approval. Only separate, explicit user permission naming the relevant document can authorize staging it. Group related work into meaningful commits and use multiple commits for distinct logical steps. Avoid tiny commits without a clear purpose and large commits mixing unrelated work. Prefer accurate conventional messages such as `feat(auth): add login form`, `fix(media): handle missing source files`, `docs(frontend): document API integration workflow`, and `test(subscription): cover expiration cases`. Describe only changes actually made.
- **Respect approval boundaries:** Once the user explicitly approves an implementation task and its scope, Codex may select or create its branch, switch to it, stage task-related files, and create logical commits as needed for that task. This permission covers only the approved scope. Obtain separate explicit approval before pushing, opening a pull request, merging, rebasing a shared branch, changing Git configuration, or running destructive Git operations. If unexpected changes or conflicts make the workflow unsafe, stop and report the situation. Preserve existing work.
- **Hand off the task:** Report the branch used or created, commit hashes and messages, changed files, verification commands and actual results, and whether anything was staged, committed, or pushed. Wait for explicit approval to push or merge.
- **After an approved merge:** Fetch `origin` again, inspect the updated `origin/main`, and use it as the starting point for the next task. Check the base again before reusing a branch or commit.

The five original Phase 3 analysis documents are protected. Their exact paths remain unknown after repeated searches. Never guess their identities. Obtain explicit user permission before editing, deleting, renaming, moving, regenerating, or overwriting any of them. If a task could affect an original, pause the affected work and ask the user to identify the relevant paths. Continue unrelated approved work.

## Backend and API contracts

Frontend work must follow the existing backend implementation and API contracts. Compare `apps/api/src/openapi.ts` and the module OpenAPI definitions with the routes registered in `apps/api/src/app.ts`. The running API serves Swagger UI at `/docs` and OpenAPI JSON at `/openapi.json`. Report discrepancies and verify what the frontend can support. Never invent endpoints, payload fields, authentication behavior, or permissions. If a frontend flow needs a backend change, explain the gap and obtain separate explicit approval.

## Frontend direction

Check existing dependencies before proposing any additions. The intended direction is React, Next.js App Router, and TypeScript, with Axios for HTTP, TanStack Query for server state, TanStack Table where table behavior is needed, and React Hook Form with Zod for forms and validation. Use Redux Toolkit only when a concrete client-side state requirement justifies it. This direction grants no permission to install packages.

Use Next.js App Router for routing. Obtain approval before adding another routing library.

## Figma-first workflow

Figma is the source of truth for the UI. Inspect the relevant frames, components, variables, typography, spacing, assets, responsive variants, and interactions before implementing a page. Ask the user to resolve important ambiguities. Use the approved designs and assets. Do not invent visual designs or substitute unrelated reference sites.

1. Audit the relevant Figma designs.
2. Establish approved design tokens and shared UI foundations.
3. Implement one page at a time.
4. Connect that page to its actual backend API immediately after implementing its UI.
5. Handle loading, error, empty, and success states.
6. Test interactions and verify the responsive acceptance criteria before marking the page complete.
7. Present the integrated page for user review before moving to the next page.

Responsive design is mandatory for every frontend page and component. Support mobile, tablet, laptop, and desktop layouts wherever the UI applies. Follow approved Figma responsive variants and measurements when available, and reuse established project breakpoints. Adapt the layout to each context and prevent unintended horizontal overflow. Define responsive acceptance criteria before implementation and verify each page at representative mobile, tablet, and desktop widths before marking it complete. Verify laptop layouts separately when they have distinct behavior.

## Media and playback

CIN+ has two approved content variants:

- `persian_dubbed`: Persian-dubbed video.
- `original_fa_burned`: Original-language video with Persian subtitles permanently burned into the video.

The backend can return `original`. Keep it hidden from product selection unless the product owner approves it as a separate choice. Never label it as `original_fa_burned`. Report any edition outside the two approved choices and request product-owner approval before exposing it.

Each variant has its own available qualities and file sizes. Users select a variant and quality, then watch online or download it. Burned-in subtitles require no separate player toggle.

Support HLS adaptive streaming and manual quality selection in the first release. Verify the backend's actual media outputs, playback URLs, and authorization requirements before implementing a player. A frontend library's features alone do not establish backend support. See `docs/backend-media-pipeline.fa.md`.

## Windows development and Linux production

Windows is the intended local development environment, and Linux is the intended production environment. The media pipeline is expected to work in both. Before proposing media portability changes, identify platform-specific dependencies, including the current use of Linux `/proc/self/fd` in `apps/api/src/media/storage.ts`. Prefer a portable abstraction or an OS-specific adapter when appropriate. Obtain separate explicit approval before changing the media pipeline or backend.

## Dates and business rules

The backend owns subscription calculations and financial rules. Subscription durations are calculated using the Gregorian calendar in `Asia/Tehran`, and the resulting timestamps are stored in UTC. Use Jalali dates only for Persian display and input. Keep subscription-period calculations in the backend.

## Database and migrations

Read `apps/api/package.json` and `docs/backend-local-database.fa.md` before suggesting startup commands. Use `prisma migrate dev` for controlled development migration creation and application. Use `prisma migrate deploy` in production to apply previously created migrations. Obtain explicit approval before running migrations, resetting a database, or performing database writes. Keep credentials and secrets out of prompts, logs, and reports.

## Code quality and verification

Use strict TypeScript and explicit types at important boundaries. Avoid `any`, unsafe assertions, and suppression comments. Explain any necessary exception. Reuse existing patterns and keep changes focused. Explain important decisions, commands, and technical risks in plain language for a developer learning frontend development.

Inspect available scripts before running commands. In the handoff, list changed files, commands actually run, test results, known limitations, and unfinished work. Label suggested commands and skipped or blocked checks clearly. Claim a check passed only after running it successfully.
