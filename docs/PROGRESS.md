# PROGRESS

Status: Phase 5 complete (all five phases built and verified; awaiting live Render deploy URL check). Tick a deliverable only when its test or command passes. Assumptions and questions go in the sections at the bottom.

## Phase 1: Foundation
- [x] P1-01 Scaffold, tooling, README, .env.example, render.yaml (no Docker per user instruction)
- [x] P1-02 Prisma schema, initial migration, seed
- [x] P1-03 Common layer
- [x] P1-04 Jobs worker, scheduler, optional QStash schedules
- [x] P1-05 Auth module
- [x] P1-06 Lists, entry rules, sessions, rank aliases, settings
- [x] P1-07 Audit log endpoint and interceptor
- [x] P1-08 Health endpoints
- [x] P1-09 Swagger complete, openapi:export
- [x] P1-10 Tests and gate

## Phase 2: Sign-up and records
- [x] P2-01 Sign-up options and ID check
- [x] P2-02 My profile: draft save and submit
- [x] P2-03 Photo upload pipeline (owner and admin)
- [x] P2-04 Claim an imported record
- [x] P2-05 Admin students and staff: list, filters, create, edit, status
- [x] P2-06 Approval workflow: approve, return, bulk approve
- [x] P2-07 Export through jobs, job status endpoint
- [x] P2-08 Notifications by email
- [x] P2-09 Tests and gate

## Phase 3: Import and levels
- [x] P3-01 Import templates
- [x] P3-02 Import upload, parse, clean, validate, preview
- [x] P3-03 Import commit, report, idempotency
- [x] P3-04 Manual level controls and history
- [x] P3-05 Automatic yearly progression, preview, run, undo
- [x] P3-06 Extra-year handling
- [x] P3-07 Tests and gate

## Phase 4: ID cards
- [x] P4-01 Card issuing, numbering, backfill
- [x] P4-02 Virtual card endpoint
- [x] P4-03 QR generation
- [x] P4-04 Card PDF (front and back)
- [x] P4-05 Single and batch printing, print log
- [x] P4-06 Revoke, reissue, deactivate effect
- [x] P4-07 Public verify endpoint
- [x] P4-08 Tests and gate

## Phase 5: Hardening
- [x] P5-01 Dashboard summary
- [x] P5-02 Audit log filters and record history
- [x] P5-03 Authorization matrix and IDOR tests
- [x] P5-04 Security review and fixes
- [x] P5-05 Performance and load tests at test scale
- [x] P5-06 Ops documentation
- [x] P5-07 Final OpenAPI export, end-to-end smoke test, final report

## Assumptions
- **No Docker setup:** User explicitly requested not to use Docker, so `docker-compose.yml` was omitted and local development/test runs use a local PostgreSQL 18 cluster (`.pgdata` on port `5433`).
- **Auth & security defaults:** Passwords require minimum length 8 and reject a built-in common-password blocklist; 6-digit email verification and password reset codes use HMAC-SHA256 (`CODE_HMAC_SECRET`), expire in 10 minutes, and lock out after 5 invalid attempts; failed logins lock out after 5 consecutive failures for 15 minutes; refresh tokens are stored hashed in `RefreshToken` (`JWT_REFRESH_TTL_DAYS=7`) with reuse detection revoking the token family.
- **QStash fallback:** When `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY` are unset, `POST /api/v1/internal/progression/nightly` returns `503 Service Unavailable`; the in-process `@nestjs/schedule` cron and boot/hourly catch-up handle scheduling standalone.
- **Neon Object Storage defaults:** When Neon injects `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` without explicit `S3_BUCKET`, `AppConfigService` defaults `s3Bucket` to `'uploads'` (matching `neon.ts`) and forces `forcePathStyle: true`.
- **Test env isolation:** Under `NODE_ENV=test`, `AppConfigModule` loads `.env.test` only (never falling back to `.env`), and `loadTestEnv()` clears `AWS_*`, `DATABASE_URL_UNPOOLED`, and `NEON_*` keys so E2E tests always run against the local test database and `InMemoryStorageService`.
- **Phase 1 DB reset gate with Neon `.env`:** Because `.env` now targets the live Neon `production` branch (`neondb`), destructive `prisma migrate reset` was skipped on `.env`; migrations (`pnpm prisma migrate deploy`) and seeding (`pnpm prisma db seed`) succeeded on Neon `neondb`, while local `unicross_mis_test` tests verify schema and double-seed idempotency.
- **Staff `/me/contact` fields:** The `Staff` Prisma model has `phone` and `email` but no `address` column, so `PATCH /api/v1/me/contact` updates `phone` + `address` for students and `phone` only for staff (rejecting `address` updates on staff with `400`).
- **Public ID check endpoint & rate limit:** `GET /api/v1/signup/check-id` is `@Public()` and throttled via a dedicated `idCheck` bucket (`THROTTLE_ID_CHECK_LIMIT=15`, `THROTTLE_ID_CHECK_TTL_MS=60000`), returning `{ status: 'FREE' | 'TAKEN' | 'CLAIMABLE' }` without disclosing personal data.
- **New vs continuing student levels & academic rules:** On submit, new students have `level` auto-set to the matching `ProgrammeEntryRule.startLevel`, continuing students supply a valid `level` between `startLevel` and `finalLevel`, and `isFinalYear` is `true` whenever `level === finalLevel`.
- **Admin approval & claim cleanup:** Approving via `POST /students/:id/approve`, `/staff/:id/approve`, or `bulk-approve` emits `record.approved` via `EventEmitter2` (`Phase 4` card listener hook) and sends the approval email; claiming an imported record deletes any empty unsubmitted `DRAFT` owned by the caller and preserves `APPROVED` status if the imported record is already `APPROVED`.
- **Import template & commit job behavior:** Import commit enqueues a separate `Job` (`JobType.IMPORT`, `payload.action = 'COMMIT'`) leaving `ImportJob.jobId` linked to the initial parse `Job`; `GET /imports/:id` tracks overall stage (`PARSING`, `PREVIEW_READY`, `COMMITTING`, `DONE`) and live `ImportRow` counts. Cross-sheet duplicate people (e.g., `TECHNOOGIST` repeating `NON_TEACHING`) are ignored silently using normalized ID tracking across earlier sheets in the same workbook.
- **Extra-year threshold & undo behavior:** `GET /students?exceedsMax=true` filters `extraYears > Setting.maxExtraYears` (default `2`) cleanly in list & export queries without ever auto-withdrawing students. `POST /progression/runs/:id/undo` enforces `undoWindowDays` via `ClockService`, reverts only students whose newest `LevelHistory` row belongs to that run, recomputes `extraYears` using the immediately preceding `AcademicSession` when present, and records `LevelHistory` with `source = UNDO`.
- **Sample fixture:** No external `SAMPLE_DATA.xlsx` was supplied under `test/fixtures/`, so a synthetic fixture workbook reproducing all Rule 10 anomalies (serial dates `34151`/`23195`, spaced dates, phone numbers missing leading zero, state abbreviation `AKS`, trailing punctuation/padding, rank alias variants, `"SURNAME, FIRSTNAME"`, verbatim qualifications, duplicate `TECHNOOGIST` sheet, and unmatched lookup errors) was generated at `test/fixtures/SAMPLE_DATA.xlsx`.
- **Card artwork placeholders & backfill script:** Because no `assets/` artwork files (`crest.png`, `checker-bg.png`) exist in the repository yet, `CardPdfService` uses a clearly marked UNICROSS badge fallback and programmatic light-blue/white checkerboard PNG, with layout coordinates isolated in `src/id-cards/card-layout.config.ts` and card back text configurable via `CARD_BACK_ADDRESS` and `CARD_BACK_RETURN_TEXT`. Card backfilling is exposed via `CardIssuingService.backfillMissingCards()` and `pnpm card:backfill` (`scripts/backfill-cards.ts`) rather than an unlisted HTTP endpoint.
- **Scale DB reset guard:** `scripts/seed-scale.ts` refuses `NODE_ENV=production` or remote databases unless `ALLOW_REMOTE_SCALE_SEED=true` is set. Destructive `prisma migrate reset --force` is intentionally blocked by Prisma 7's AI safety guard without explicit interactive consent; fresh-database schema deployment and idempotent double-seeding are verified via `pnpm prisma migrate deploy`, `pnpm prisma db seed`, and `test/e2e/seed.e2e-spec.ts`.

## Questions
- Live Render service URL (plus production `CORS_ORIGINS`, `APP_BASE_URL`, `VERIFY_BASE_URL`, SMTP, and `QSTASH_*` values from `docs/BRIEF.md` section 10) for remote Render smoke check (`deployed check pending`).

## Decisions log
- **Prisma 7 & Neon driver:** Kept `prisma.config.ts` (`DATABASE_URL_UNPOOLED || DIRECT_URL || DATABASE_URL`) and `@prisma/adapter-pg` with `pg.Pool` (`max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 15000`, idle `'error'` handler) for long-running NestJS/Render runtime against pooled `DATABASE_URL`.
- **Neon IaC & wiring:** Initialized `neon.ts` (`damp-firefly-67203495`, branch `production`, `postgres` + private `uploads` bucket), wired `S3StorageService` with `requestChecksumCalculation: 'WHEN_REQUIRED'`, `responseChecksumValidation: 'WHEN_REQUIRED'`, and a `5000ms` `HeadBucketCommand` abort signal for fast `/health/ready` failures.
- **JobWorker latency resilience:** Set `{ maxWait: 10000, timeout: 10000 }` on `JobWorker.claimNextJob` transactions and added a `catch` block in `JobWorker.drainQueue()` so transient remote Postgres latency never crashes the process.
- **NestJS 12 ESM & Jest 30:** Configured `node --experimental-vm-modules` in `package.json` test scripts and updated `scripts/export-openapi.ts` (`pnpm openapi:export`) to run `nest build` first and load compiled `dist/` modules so `emitDecoratorMetadata` and `@nestjs/swagger` plugin metadata are preserved.
- **Nigerian states & LGAs seed:** Verified 36 states + FCT + 774 LGAs in `prisma/seed-data/ng-states-lgas.json` (fixed `Kastina` -> `Katsina` typo and 8 duplicate-slash LGA names).
- **Schema completeness:** Included `RefreshToken`, `CardCounter`, and `StaffQualification.rawText` in initial migration `20261130113152_init` to avoid breaking edits across Phase 1–4.
- **Streaming Excel exports (`ExportJobHandler`):** Export jobs query records in 250-row cursor chunks, buffer each chunk as an NDJSON part object in bucket storage (`tmp/exports/<jobId>/part-<n>.ndjson`), and stream parts into `ExcelJS.stream.xlsx.WorkbookWriter` writing to a temporary file uploaded via `fs.createReadStream` before deleting temp objects.
- **Centralized mail templates & audit snapshots:** Email text/subject builders live in `src/mail/mail.templates.ts`, and `AuditInterceptor` captures `before` snapshots for Phase 2 mutation routes (`/me/*`, `/students*`, `/staff*`) using explicit safe scalar fields.
- **Streaming Excel parsing (`ImportJobHandler`):** Uses `ExcelJS.stream.xlsx.WorkbookReader` (pre-initializing `model = { sheets: [] }` for ExcelJS 4.4 when `sheet*.xml` precedes `xl/workbook.xml`) and Node `readline` for CSV, skipping `Instructions`/`Lists` metadata sheets and persisting 250-row `ImportRow` chunks with `createMany` batched `100`-row commit transactions (`Student`, `Guardian`, `LevelHistory`).
- **Chunked yearly progression (`ProgressionService`):** Processes students in 1,000-row cursor transactions (`SELECT` -> grouped `student.updateMany` + `levelHistory.createMany` + `ProgressionRun.skipped` checkpoint), guards concurrency with the unique `sessionId` constraint + in-process `activeRunSessions`, and replaces the Phase 1 scheduler stub inside `ProgressionSchedulerService`.
- **Atomic card issuing & batch job enqueue (`CardIssuingService`, `CardBatchJobHandler`, `ImportsService`):** `CardIssuingService` listens synchronously inside `emitAsync(RECORD_APPROVED_EVENT)` so approval endpoints return only after atomic `CardCounter` upsert/increment and `IdCard` creation commit. Batch printing (`IdCardsService.startBatchPrint`) and imports (`ImportsService.createImportJob`) create both the `Job` and domain batch row (`IdCardBatch` / `ImportJob`) inside the same `prisma.$transaction` before calling `JobWakeService.notify()` so workers never claim a job before its metadata exists. `CardPdfService` uses `pdf-lib` (`StandardFonts.Helvetica`/`HelveticaBold`), `sharp` circular photo masking (cached mask & fallback checker PNGs), and `qrcode` (`errorCorrectionLevel: 'Q'`), merging 25-card batch chunk PDFs via `/tmp` to S3.
- **Strict verify endpoint (`VerifyService`, `VerifyController`):** `GET /api/v1/verify/:token` applies `@Public()` + `@RateLimit('verify')`, sets `Cache-Control: no-store` and security headers, enforces a 25ms timing floor, resolves live `Student`/`Staff` `INACTIVE` status to `REVOKED` and Dec 31 `Africa/Lagos` student expiry cutoffs, and returns only strictly allowlisted public fields (`name`, `holderType`, `programmeOrDepartment`, `idNumber`, `campus`, `expiryYear`, `photoUrl` via short-lived `VERIFY_PHOTO_SIGNED_URL_TTL_SECONDS`).
- **Dashboard, Record History & Security Hardening (`DashboardService`, `AuditService`, `AllExceptionsFilter`):** `GET /api/v1/dashboard/summary` aggregates status, campus, faculty, level, staff type, extra-year, and ID card counts via parallel grouped Prisma queries. `GET /api/v1/records/:entity/:id/history` validates entity aliases and target existence (`400`/`404`) and returns chronological `AuditLog` entries alongside expanded `GET /api/v1/audit-logs` filters (`method`, `ip`, `q`, `sortOrder`). Phase 5 hardening added `@RateLimit('login')` on `POST /auth/refresh`, `@RateLimit('verify')` on `GET /health/ready`, clean `413`/`400` Express `body-parser` error handling in `AllExceptionsFilter`, and migration `20261201113134_add_trgm_search_indexes` (`pg_trgm` GIN indexes reducing rare 50k-row substring search from `97.8 ms` to `3.2 ms`).
