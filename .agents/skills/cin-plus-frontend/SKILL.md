---
name: cin-plus-frontend
description: Plan, implement, integrate, or review one CIN+ frontend page at a time using approved Figma designs and verified backend contracts.
---

# CIN+ frontend

CIN+ serves a Persian-language streaming and download catalog, subscriber accounts, support, and admin tools. The frontend owns presentation and interaction. Figma defines the UI, and the existing backend defines API behavior, permissions, and business rules. Follow the repository-root `AGENTS.md` for approval and scope.

## Deliver one page at a time

1. Inspect the pnpm workspace, application folders, manifests, scripts, and relevant frontend code. Confirm the actual package path and tools. Treat missing frontend scaffolding as a separate planning decision.
2. Inspect the approved Figma frames and variants for the page. Check shared components, tokens, typography, spacing, assets, responsive layouts, and interactions. Reuse approved foundations and resolve missing states or important design ambiguities with the user.
3. Map the page's data, actor permissions, and actions to real API operations. From the repository root, read `apps/api/src/openapi.ts`, the matching module OpenAPI definitions, and the handlers mounted in `apps/api/src/app.ts`. Verify methods, payloads, auth, response and error shapes, pagination, and content types as applicable. Report mismatches or missing capabilities before implementing the affected flow.
4. Present the page scope, exact files, dependencies, risks, and verification plan for approval. Implement the approved UI and connect it to the actual API before moving to another page. Include loading, error, empty, and success states and show which actions are unavailable and why.
5. Verify the integration, interactions, and responsive acceptance criteria. Present the integrated page for review before starting the next one.

## Frontend implementation

- Use React and strict TypeScript with Next.js App Router for routing. Keep route files focused on composition. Use server components for server-rendered work and client boundaries for interactive controls, hooks, or browser APIs. Keep private configuration and credentials out of client bundles and shared caches.
- Organize page-specific components, schemas, queries, and mutations by feature. Share primitives and design tokens when they have a common purpose. With approved and installed TanStack Table, keep column, filter, sort, and pagination logic separate from table rendering. Match client or server pagination to the contract.
- With approved and installed Axios, use one configured client with an environment-based API URL and centralized error normalization. Scope auth interceptors to the approved API origin and the correct session. Preserve HTTP status, validation details, and retry information the UI needs. Avoid automatic retries of writes unless the operation supports them.
- With approved and installed TanStack Query, use stable keys scoped by feature, parameters, and account where relevant. Invalidate or refetch affected queries after mutations. With approved and installed React Hook Form and Zod, use them for form state and validation. Keep transient UI state local and consider Redux Toolkit only for a concrete shared client-state need.
- On logout or account switching, stop rendering the previous session's private data immediately. Cancel its in-flight requests or ignore their results so late responses cannot repopulate state. Clear its private data from memory and any persisted caches before rendering for the next account. Apply this rule with any state or caching library. Verify that private data from the previous session never appears in the signed-out view or the next account's session, even briefly.
- Treat proposed libraries, including Axios, TanStack Query, React Hook Form, Zod, and TanStack Table, as candidates until you confirm both installation in the target frontend package and user approval for their use. Never assume, import, or install an unapproved dependency. Evaluate fit, browser and RTL support where relevant, maintenance, and bundle impact before recommending a library. Obtain explicit approval before adding, removing, or replacing dependencies.
- Set Persian surfaces to `lang="fa"` and `dir="rtl"`. Use logical layout properties and isolate mixed-direction identifiers, URLs, and codes. Use Jalali dates for display and input while preserving API date formats and time-zone semantics. Leave subscription-period and financial calculations to the backend. Check narrow and wide layouts, keyboard access, focus visibility, accessible names, contrast, and announcements for dynamic feedback.

### Cursor behavior for interactive elements

- Every enabled element that supports clicking or user interaction must display `cursor-pointer` when hovered.
- This includes links, buttons, clickable cards, navigation triggers, carousel controls, and other enabled interactive targets.
- Do not apply `cursor-pointer` to decorative elements, display-only containers, plain text, or disabled controls.
- Preserve existing keyboard accessibility, focus behavior, and disabled states.
- Include cursor behavior in the UI review and verification checklist.

## Match CIN+ domain behavior

- Keep user and admin sessions separate. Follow the actual auth routes for expiry, verification, resend limits, and errors. Read `docs/authentication-requirements-amendment.fa.md` for requirements and `docs/backend-local-database.fa.md` for provider limitations. Represent unavailable OTP or recovery flows accurately.
- Use backend order, subscription, and payment states. Preserve the documented idempotency key for a retry of the same action. Show pending or unverified payments as such until the API confirms the outcome. Verify gateway availability in the target environment.
- For catalog and support, follow returned visibility, canonical paths, filters, pagination, and upload limits. Use the documented multipart contract when attachments are needed. For admin screens, verify the required role and allowed actions in the route. The API remains responsible for authorization.

## Playback and downloads

Read `docs/backend-media-pipeline.fa.md` before player work. Check it against `apps/api/src/media/delivery-openapi.ts` and `apps/api/src/media/delivery-routes.ts`.

- Use the delivery response to determine availability and download metadata for the two approved choices: `persian_dubbed` and `original_fa_burned`. Keep their qualities and file sizes separate. Burned-in Persian subtitles are always visible in `original_fa_burned`. The API may also return `original`. Never show it as a third choice without approval or label it as `original_fa_burned`. Report any edition outside the approved choices and request product-owner approval before exposing it.
- Support HLS adaptive playback and manual quality selection in the first release. Get playable qualities from the selected edition's actual HLS manifest. Use the returned download entries for MP4 options. An edition may offer downloads without a playable master URL.
- For subscriber content, send the bearer header to the API origin for the master playlist, rendition playlists, segments, and downloads as documented. Verify browser and player support for those requests, including any cross-origin requirements, before recommending a player. Keep tokens out of URLs. Follow the documented Range and ETag behavior for download resume. Refresh available options when a versioned URL becomes stale and handle expired access.

## Responsive implementation and acceptance criteria

- Plan responsive behavior for every page and component across mobile, tablet, laptop, and desktop where applicable. Use approved Figma responsive variants and measurements, and reuse existing project breakpoints. Ask for approval when an important layout decision is missing. Do not introduce fixed breakpoints where Figma or project conventions already define them.
- Adapt navigation, grids, forms, tables, dialogs, media players, and overall page layout to the available space. A scaled-down desktop layout is insufficient. Check for broken or clipped content and unintended horizontal page overflow. Keep any intentional scrolling within the relevant component.
- Include responsive acceptance criteria in the page proposal. Test each implemented page at representative mobile, tablet, and desktop widths, plus laptop widths when they have distinct behavior. Record the viewports and results for review. The page is complete only when the responsive criteria pass.

## Verify and hand off

Use existing approved checks. Exercise the page with representative data, each relevant UI state, keyboard and responsive layouts, and real API behavior where the environment supports it. For media, check edition switching, auto and manual quality, protected playback, and download behavior. Report any unverified environment or integration limits. Keep chat updates brief and explain important decisions in plain language. Report changed files, actual check results, and remaining work for page review.
