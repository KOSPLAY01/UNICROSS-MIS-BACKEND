# Implementation Plan: UNICROSS MIS Portal Backend (Render Hosting)

This plan covers all five phases defined in `docs/BRIEF.md` and `docs/phases/phase-1-foundation.md` through `docs/phases/phase-5-hardening.md`. No application code will be written until this plan is approved.

---

## 1. Architecture & Module Design

The application is a modular **NestJS** REST API (`TypeScript` strict mode, `pnpm`, base path `/api/v1`) running as a single **Render Node web service** (`node dist/main.js`, listening on `0.0.0.0` and `PORT`), backed by **Prisma ORM** on **Neon Postgres**, **S3-compatible object storage** (presigned URLs), an **in-process Postgres-backed `JobWorker`** + **`@nestjs/schedule`**, and **optional external Upstash QStash** schedules for keep-awake pings and nightly wake-up triggers.

### Planned Directory Layout
```text
prisma/
  schema.prisma             # Full schema across all 5 phases (created in Phase 1)
  migrations/               # Immutable Prisma migrations
  seed.ts                   # Idempotent seed script (admin, entry modes, states/LGAs, settings, categories)
  seed-data/                # Static reference JSON (states, LGAs)
scripts/
  export-openapi.ts         # pnpm openapi:export -> openapi.json
  qstash-setup.ts           # pnpm qstash:setup -> idempotent keep-awake & nightly schedules (--dry-run)
  backfill-cards.ts         # Phase 4 card backfill CLI
  create-admin.ts           # Phase 5 ops script for additional admins
  seed-scale.ts             # Phase 5 dev-only 50k students / 5k staff generator
  smoke-deploy.ts           # Phase 5 end-to-end deployed smoke test
src/
  main.ts                   # Nest bootstrap (0.0.0.0:PORT, rawBody: true, shutdown hooks, trust proxy, Swagger)
  app.module.ts             # Root module (ScheduleModule, ThrottlerModule, EventEmitterModule, feature modules)
  app.setup.ts              # Shared app pipeline (pipes, filters, helmet, CORS, cookie-parser, Swagger) for app + e2e tests
  config/                   # Env validation (class-validator) & typed configuration
  common/                   # ClockService, AllExceptionsFilter, PaginationDto, @Roles, PII-redacted Pino logger
  prisma/                   # Singleton PrismaService with graceful shutdown disconnect
  storage/                  # StorageService interface, S3StorageService (AWS SDK v3), InMemoryStorageService (tests)
  mail/                     # MailService interface, ConsoleMailService, centralized email templates
  jobs/                     # JobQueue interface, PostgresJobQueue, JobWorker (SKIP LOCKED, SIGTERM, chunking), QStash nightly endpoint
  auth/                     # JWT access + httpOnly refresh token rotation/reuse detection, verification codes, RolesGuard
  lists/                    # Reference lists CRUD, programme entry rules, sessions, rank aliases
  settings/                 # Progression settings (maxExtraYears, undoWindowDays)
  audit/                    # Global AuditInterceptor, AuditService, GET /audit-logs, GET /records/:entity/:id/history
  health/                   # GET /health (zero DB calls) and GET /health/ready (DB + storage)
  signup/                   # Phase 2: GET /signup/options, GET /signup/check-id
  records/                  # Phase 2: /me/* profile, photo pipeline, claim, admin /students & /staff CRUD, approvals, export
  imports/                  # Phase 3: templates, upload-url, streaming parse/clean/preview, batch commit, report
  progression/              # Phase 3: manual level controls, hold-back, level history, automatic yearly progression & undo
  id-cards/                 # Phase 4: card issuing listener, backfill, virtual card, QR, PDF, print batches, revoke/reissue, /verify/:token
  dashboard/                # Phase 5: GET /dashboard/summary
test/
  fixtures/                 # Test assets & SAMPLE_DATA.xlsx (or generated equivalent)
  unit/                     # Pure business logic, cleaning, card PDF/QR, and worker unit tests
  e2e/                      # Supertest suites against throwaway Postgres
render.yaml                 # Render web service blueprint
docker-compose.yml          # Throwaway local/CI Postgres service for tests
```

### Core Render, Neon & Low-Memory Architecture Principles
1. **Single Render Web Service**: Listens on `0.0.0.0:${PORT}`, built via `corepack enable && pnpm install --frozen-lockfile && prisma generate && pnpm build` and started via `prisma migrate deploy && node dist/main.js`, with `render.yaml` health check path `/api/v1/health`.
2. **Graceful Shutdown (`SIGTERM`)**: Nest `enableShutdownHooks()` is enabled. On `SIGTERM`, `JobWorker` stops claiming new jobs/chunks, finishes or checkpoints the active chunk, releases `lockedAt` (`null`) while preserving `cursor` and progress, and exits cleanly.
3. **Ephemeral Filesystem & Streaming Memory Discipline**: Nothing persists on disk (only transient `/tmp` scratch files cleaned up in `finally` blocks). Uploads/downloads go directly via presigned S3 URLs. Large Excel imports (`WorkbookReader`), exports (`WorkbookWriter`), and bulk ID card PDFs (`<= 500` cards/batch, rendered in ~25-card chunks to partial bucket files and merged) stream/chunk so memory stays flat on small Render instances.
4. **Database Pooling vs Direct Migrations**: Runtime uses `DATABASE_URL` (Neon `-pooler`); `prisma migrate` exclusively uses `DIRECT_URL` (non-pooled). Follow current Prisma + Neon documentation for the exact installed version setup.
5. **Database-Backed Worker + In-App Scheduler + Optional QStash**:
   - `PostgresJobQueue` persists jobs in Postgres and notifies the in-process `JobWorker`.
   - `JobWorker` runs at most one job at a time per instance, polls on a short interval, claims via parameterized `SELECT ... FOR UPDATE SKIP LOCKED`, reclaims stale locks on startup, retries failing chunks up to `attempts` limit before marking `FAILED`, and executes idempotent chunks resumable from `cursor`.
   - `@nestjs/schedule` (`Africa/Lagos`) runs nightly progression at `02:00`, plus a boot catch-up and hourly check — all backed by the idempotent `ProgressionRun` per session.
   - Optional external QStash (`pnpm qstash:setup`, supporting `--dry-run`) creates a 10-minute keep-awake ping to `GET /api/v1/health` (which touches **zero** DB connections so Neon can still sleep) and a `0 1 * * *` UTC (`02:00` Lagos) `POST /api/v1/internal/progression/nightly` webhook verified via `Receiver` + `rawBody`. If signing keys are omitted, the endpoint returns `503` (disabled) and the app works completely standalone.

---

## 2. Order of Work (Phase by Phase)

Every phase implements strictly that phase's deliverables, passes all unit and E2E tests plus the gate in `docs/BRIEF.md` Section 11, updates `docs/PROGRESS.md`, verifies production build/start smoke tests (against the supplied Render URL or locally if pending), and pauses (`STOP_AFTER_EACH_PHASE = yes`).

### Phase 1: Foundation (`P1-01` – `P1-10`)
1. **P1-01 Scaffold & Render Blueprint**: NestJS + `pnpm`, strict `tsconfig.json`, ESLint, Prettier, Jest + supertest, `docker-compose.yml` (test Postgres), `.env.example`, `README.md` (with step-by-step Render setup), and `render.yaml` (`0.0.0.0:PORT`, build/start commands, health check path, env var keys).
2. **P1-02 Full Prisma Schema & Seed**: Write complete Prisma schema for Phases 1–5 (`User`, `RefreshToken`, `VerificationCode`, `Campus`, `OrgUnit`, `Programme`, `EntryMode`, `ProgrammeEntryRule`, `Rank`, `RankAlias`, `StaffCategory`, `AcademicSession`, `State`, `Lga`, `Student`, `Guardian`, `Staff`, `StaffQualification`, `LevelHistory`, `ProgressionRun`, `Setting`, `CardCounter`, `IdCard`, `IdCardPrint`, `IdCardBatch`, `Job`, `ImportJob`, `ImportRow`, `AuditLog`, plus search/filter indexes); initial migration (including partial unique index enforcing a single `AcademicSession.isCurrent = true`); idempotent `prisma/seed.ts`.
3. **P1-03 Common Layer**: Env validation at boot (`class-validator`); singleton `PrismaService`; `ClockService`; global exception filter (`{ statusCode, error, message, details }`); `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`); `PaginationDto` & `paginate()`; `helmet`, CORS, `cookie-parser`, `trust proxy`, `rawBody: true`, `enableShutdownHooks()`; `@nestjs/throttler` (in-memory) applied to auth/code/verify routes; Pino logger with PII redaction.
4. **P1-04 Jobs Worker, Scheduler & Optional QStash**: `StorageService` (S3 + test fake), `MailService` (console + test capture), `JobQueue` + `PostgresJobQueue`, `JobWorker` (`FOR UPDATE SKIP LOCKED`, stale lock reclaim, chunk loop, attempts limit, `SIGTERM` checkpoint/release), 2-chunk `TEST` job, `@nestjs/schedule` nightly `02:00` Lagos + boot + hourly catch-up stub (idempotent per session), `POST /internal/progression/nightly` (`@ApiExcludeEndpoint()`, QStash signature verification, disabled when signing keys absent), and `scripts/qstash-setup.ts` (`--dry-run` support).
5. **P1-05 Auth Module**: `@Roles` / `RolesGuard` (`Public`, `Me`, `Admin`, `Any`); `argon2` + password strength/common-password checks; `/auth/register` (creates `User` + empty `DRAFT` `Student`/`Staff`), `/auth/verify-email`, `/auth/login` (verified check + DB lockout), `/auth/refresh` (httpOnly cookie rotation + reuse family revocation), `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password`, `GET /auth/me`. Uniform responses on forgot-password and duplicate registration.
6. **P1-06 Lists, Entry Rules, Sessions, Rank Aliases & Settings**: `/lists/:type` (`campuses`, `faculties`, `departments`, `programmes`, `ranks`, `staff-categories`, `entry-modes`, `sessions`) with parent validation and soft retire; `/programmes/:id/entry-rules`; transactional `POST /sessions/:id/set-current`; `/ranks/:id/aliases` (case-insensitive trimmed unique); `/settings/progression`.
7. **P1-07 Audit Module**: Global `AuditInterceptor` (captures `before`/`after`, redacts secrets, captures client IP) + `GET /audit-logs` with filters and pagination.
8. **P1-08 Health Endpoints**: `GET /health` (fast liveness, verified zero Prisma queries) and `GET /health/ready` (DB + storage readiness checks).
9. **P1-09 Swagger & OpenAPI**: `@nestjs/swagger` + Nest CLI plugin, `@ApiTags`, summaries, role notes, `@ApiStandardErrors`, `@ApiPaginatedResponse`, production basic auth (`SWAGGER_USER`/`SWAGGER_PASSWORD`), `pnpm openapi:export`, and automated Swagger completeness test.
10. **P1-10 Phase 1 Gate**: Complete unit & E2E tests (auth, roles 401/403, lists, concurrent `set-current`, audit, jobs concurrency/crash-resume/stale-reclaim/attempts-fail/SIGTERM, scheduler stub, QStash signature/disabled/dry-run, throttler 429 + reset, `/health` no-DB spy, Swagger completeness, idempotent seed), fresh `prisma migrate reset` + seed, and local production/Render smoke test.

### Phase 2: Sign-up and Records (`P2-01` – `P2-09`)
1. **P2-01 Sign-up Options & ID Check**: `GET /signup/options` (type-filtered, retired excluded, cache headers) and throttled `GET /signup/check-id` (free / taken / claimable, zero personal data).
2. **P2-02 My Profile**: `GET /me/profile`, `PUT /me/profile` (partial validation, full set replacement for guardians/qualifications, blocked outside `DRAFT`/`RETURNED`), `POST /me/profile/submit` (full validation including blood group, photo, hierarchy, date sanity, level rule -> `PENDING`), `PATCH /me/contact` (`phone` & `address` only when `APPROVED`).
3. **P2-03 Photo Pipeline**: Presigned upload URL (`<= 2 MB`, MIME check), confirm (`sharp` content validation, `>= 600x750 px`, EXIF strip & re-encode, move to stable key, delete temp upload), `DELETE /me/photo`, admin photo endpoints, short-lived signed photo URLs.
4. **P2-04 Claim Imported Record**: `POST /me/claim` (constant-shape generic response, `CLAIM` code sent to record email) and `POST /me/claim/verify` (links `User`, discards empty `DRAFT`, preserves `APPROVED`).
5. **P2-05 Admin Records**: `GET /students` and `GET /staff` (search `q`, hierarchy filters via programme/orgUnit, status, `extraYear`, sorting, pagination); `POST`, `GET`, `PATCH`, `PATCH /status` (`INACTIVE`/`APPROVED` with reason).
6. **P2-06 Approval Workflow**: Single & bulk approve (`PENDING -> APPROVED`, awaits `record.approved` event) and return (`PENDING -> RETURNED` with reason).
7. **P2-07 Export & Job Status**: `GET /students/export` and `GET /staff/export` creating chunked streaming `EXPORT` jobs (`WorkbookWriter`); `GET /jobs/:id` (Admin or creator) returning progress and signed download URL.
8. **P2-08 Email Notifications**: Centralized templates in `MailService` for approval, return (with reason), and claim code.
9. **P2-09 Phase 2 Gate**: All Phase 2 unit & E2E tests, Swagger & audit checks, production smoke test.

### Phase 3: Import and Levels (`P3-01` – `P3-07`)
1. **P3-01 Import Templates**: `GET /imports/templates/:type` (`exceljs` with exact column headers, instructions sheet, enum data-validation dropdowns).
2. **P3-02 Import Upload, Parse, Clean, Validate & Preview**: `POST /imports/upload-url` (`<= 10 MB` XLSX/CSV), `POST /imports` (`IMPORT` job using streaming `WorkbookReader`/CSV stream -> chunked `ImportRow` writes -> `PREVIEW_READY`), pure cleaning module covering all BRIEF Rule 10 problems, `GET /imports/:id` and `GET /imports/:id/rows`.
3. **P3-03 Import Commit & Report**: `POST /imports/:id/commit` (refuses unresolved `ERROR` rows unless `skipErrors=true`, transactional batches, `APPROVED` initial status, `LevelHistory` `IMPORT` rows, `extraYears`, idempotent `SKIP`/`UPDATE`), `GET /imports/:id/report` (signed XLSX summary).
4. **P3-04 Manual Level Controls**: `PATCH /students/:id/level`, `POST /students/level/bulk-increment` (preview vs `LEVEL_BULK` chunked job), `POST/DELETE /students/:id/hold-back`, `GET /students/:id/level-history`.
5. **P3-05 Automatic Yearly Progression**: Replace Phase 1 stub with real logic in `@nestjs/schedule` + `/internal/progression/nightly` + `POST /progression/preview`, `GET/POST /progression/runs`, `POST /progression/runs/:id/undo`: 1000-row resumable transactional chunks, single run per session, skip reasons, `holdBack` reset, `extraYears` recompute, `undoWindowDays` enforcement reverting only students whose latest `LevelHistory` row belongs to that run.
6. **P3-06 Extra-Year Handling**: `extraYears` computation everywhere levels change, `extraYear` and `exceedsMax=true` filters on `GET /students` (never auto-withdrawn).
7. **P3-07 Phase 3 Gate**: Cleaning unit tests, `SAMPLE_DATA.xlsx` fixture E2E test, 5,000-row chunk/resume/flat-memory test, clock-driven progression & undo tests, production smoke test.

### Phase 4: ID Cards (`P4-01` – `P4-08`)
1. **P4-01 Issuing & Backfill**: `record.approved` listener creating `IdCard` (`CardCounter` concurrency-safe `UCS-`/`UCT-` six-digit numbers, `nanoid(21)` token, `expiryYear` rule); idempotent admin backfill script/job.
2. **P4-02 Virtual Card**: `GET /me/id-card` (APPROVED holders only, structured display data + SVG QR + short-lived photo URL, no PDF/download link).
3. **P4-03 QR Generation**: `qrcode` SVG (level `Q`, quiet zone `4`, `VERIFY_BASE_URL/token` only).
4. **P4-04 Card PDF Engine**: `pdf-lib` with embedded fonts, 54 x 85.6 mm portrait geometry in one config file, `sharp` circular photo crop, front & back pages for student and staff, placeholder artwork fallback when `/assets` files are absent.
5. **P4-05 Printing (Admin Only)**: `GET /id-cards`, `GET /id-cards/:id/pdf` (signed URL + `IdCardPrint` log, `409` if no photo), `POST /id-cards/print` (enforces `<= 500` card cap, `IdCardBatch` + `CARD_BATCH` job rendering ~25 cards per chunk to partial bucket files, merging alternating front/back pages, skipping/reporting no-photo cards, logging prints), `GET /id-cards/batches/:id`, `GET /id-cards/batches/:id/download`.
6. **P4-06 Revoke, Reissue & Deactivation**: `POST /id-cards/:id/revoke`, `POST /id-cards/:id/reissue` (`REPLACED` + new number/token), live deactivation/reactivation effect on verify.
7. **P4-07 Public Verify**: `GET /verify/:token` (throttled, `Cache-Control: no-store`, strict allowlisted keys on `VALID`, constant-shape/timing on `NOT_FOUND`, expired check after Dec 31 of `expiryYear`).
8. **P4-08 Phase 4 Gate**: 50-parallel-approval numbering test, `jsqr` QR decode test, `pdf-lib` size/page-order tests, 200-card flat-memory batch test + `> 500` rejection test, verify key-allowlist & clock expiry tests, production smoke test.

### Phase 5: Hardening (`P5-01` – `P5-07`)
1. **P5-01 Dashboard Summary**: `GET /dashboard/summary` using efficient grouped Postgres queries.
2. **P5-02 Audit Filters & Record History**: Complete `GET /audit-logs` filters + `GET /records/:entity/:id/history`.
3. **P5-03 Authorization Matrix & IDOR Suites**: Automated OpenAPI-driven 401/403 matrix test + complete IDOR suite across all ID-based routes.
4. **P5-04 Security Review & Fixes**: Full checklist written to `docs/SECURITY.md` with automated checks (`pnpm audit`, secret scan, headers, cookies, rate limits, body limits, PII log redaction, QStash auth, Swagger prod basic auth).
5. **P5-05 Performance & Memory Benchmarks**: Dev-only 50k student / 5k staff seed script, `EXPLAIN ANALYZE` query plan checks + index tuning, `autocannon`/`k6` benchmarks documented in `docs/PERFORMANCE.md` (list/search p95 `< 500 ms`, verify p95 `< 300 ms`), plus **peak memory measurements** during 5,000-row import and 200-card batch print, plus CI smoke load test.
6. **P5-06 Ops Documentation**: `docs/OPERATIONS.md` covering env vars, Render setup (free vs Starter instance trade-offs and sleeping impact on jobs/nightly scheduler), QStash schedules (and when keep-awake ping isn't needed), S3 CORS, Neon PITR restore, secret & QStash key rotation, card backfill, `create-admin` script, troubleshooting.
7. **P5-07 Final Release**: Commit final `openapi.json`, run deployed/production smoke test (`scripts/smoke-deploy.ts`), write final report, and stop for review.

---

## 3. Risks & Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **Small Render instance RAM limits (512 MB on Free/Starter)** | OOM crashes during 5,000-row Excel imports, large exports, or 200–500 card PDF batches. | Stream Excel reading (`WorkbookReader`) and writing (`WorkbookWriter` to `/tmp` then S3); render card batches in ~25-card chunks to partial S3 PDFs before merging; cap bulk print at 500 cards; benchmark peak RSS in Phase 5. |
| **Render free instance sleeping after 15 min idle** | Delays or interrupts background `JobWorker` jobs and misses `02:00` in-app cron trigger. | Optional QStash 10-min keep-awake ping to `/api/v1/health` (zero DB calls so Neon still sleeps) + `0 1 * * *` UTC QStash trigger; `@nestjs/schedule` boot catch-up + hourly check resumes missed progression; stale lock reclaim resumes interrupted jobs. |
| **Container restart / SIGTERM during an active job** | Job remains stuck in `RUNNING` or loses progress. | `enableShutdownHooks()` + `SIGTERM` handler finishes/checkpoints current chunk, updates `cursor`, and clears `lockedAt` before exit; startup stale-lock reclaim recovers crashed jobs automatically. |
| **QStash & in-app scheduler firing the same nightly progression** | Double promotion of students. | Single `ProgressionRun` unique constraint on `sessionId` plus transactional `SELECT ... FOR UPDATE` / run guard guarantees only one effective run per session. |
| **Prisma + Neon pooling issues** | `prepared statement already exists` or migration failures over `-pooler`. | Runtime uses pooled `DATABASE_URL` with singleton `PrismaService`; `prisma migrate` exclusively uses `DIRECT_URL`. Follow current Prisma/Neon integration docs in P1-01/P1-02. |
| **Concurrent ID card number collisions** | Duplicate `UCS-`/`UCT-` numbers under bulk/parallel approvals. | Row-locked `CardCounter` atomic increment inside issuing transaction, tested under 50 parallel approvals. |
| **PII leakage in logs, public verify, or error payloads** | NDPA 2023 non-compliance. | Pino log redaction rules, production exception filter sanitization, strict allowlist assertions on `/verify/:token`, non-revealing `/signup/check-id`. |
| **Missing external inputs & local tooling gaps** | Workstation currently has PostgreSQL 18 locally (`psql`/`postgres`) but no `docker` CLI; LGA dataset, `/assets` artwork, `SAMPLE_DATA.xlsx`, and Render/Neon/S3/QStash credentials may be pending. | Provide `docker-compose.yml` for standard containerized tests while supporting a throwaway local Postgres DB in `.env.test` (never Neon); use `InMemoryStorageService` / `ConsoleMailService` until real keys are added; ask only for Section 10 items when needed. |

---

## 4. Assumptions (Not Already Settled in `docs/BRIEF.md`)

1. **Refresh Token Persistence Model**: `BRIEF` Section 7 omits a refresh token table, while Phase 1 requires refresh token rotation and reuse detection across restarts/deploys. `prisma/schema.prisma` will include `RefreshToken` (`id`, `userId`, `familyId`, `tokenHash`, `expiresAt`, `revokedAt`, `replacedById`, `ip`, `userAgent`, `createdAt`). Default refresh TTL is `7` days (`JWT_REFRESH_TTL_DAYS=7`).
2. **CardCounter Model**: `prisma/schema.prisma` will include `CardCounter` (`prefix` PK, `lastValue`) to generate `UCS-000001` / `UCT-000001` safely under concurrency without raw sequence DDL management.
3. **BloodGroup Enum Mapping**: Prisma enum identifiers cannot contain `+` or `-`. Schema defines `A_POS`, `A_NEG`, `B_POS`, `B_NEG`, `AB_POS`, `AB_NEG`, `O_POS`, `O_NEG`, mapped seamlessly to `"A+"`..`"O-"` in API DTOs/serializers.
4. **No `RateLimitHit` Table Needed**: Per `BRIEF` Section 5 & Section 7 (Render hosting), rate limiting uses `@nestjs/throttler` with in-memory storage on the single Render instance, while failed-login lockouts (`User`) and verification code attempts (`VerificationCode`) remain persisted in Postgres.
5. **Soft Retirement Representation**: Reference models (`Campus`, `OrgUnit`, `Programme`, `Rank`, `StaffCategory`, `EntryMode`, `AcademicSession`) use `isActive: Boolean @default(true)` and `retiredAt: DateTime?`.
6. **OrgUnit & Staff Hierarchy**: `OrgUnit.campusId` is nullable (supporting both campus-specific and shared units). `Staff.orgUnitId` may point to a `FACULTY` or `DEPARTMENT`; `GET /staff?facultyId=...` matches staff assigned directly to the faculty or to any department under that faculty.
7. **Submit-Required vs Optional Fields**:
   - **Students (required at submit)**: `matricNumber`, `firstName`, `lastName`, `phone`, `email`, `address`, `sex`, `maritalStatus`, `bloodGroup`, `campusId`, `programmeId`, `entryModeId`, `entrySessionId`, `level`, `stateId`, `lgaId`, `photoKey`, plus `>= 1` `Guardian` (`name`, `phone`, `address`, `relationship`). Optional: `middleName`, `jambRegNo` (validated unique if provided, nullable so DE/imported students aren't blocked), `guardian.title`.
   - **Staff (required at submit)**: `computerNumber`, `firstName`, `surname`, `phone`, `email`, `sex`, `bloodGroup`, `dateOfBirth`, `staffType`, `categoryId`, `campusId`, `orgUnitId`, `rankId`, `salaryStructure`, `gradeLevel`, `firstAppointmentDate`, `stateId`, `lgaId`, `photoKey`, plus `areaOfSpecialization` for `ACADEMIC` and `LIBRARY` staff. Optional: `otherNames`, `confirmationDate`, `presentRankDate` (validated if provided), `qualifications` (validated per entry if provided).
8. **StaffQualification Raw Import Support**: `StaffQualification` has nullable structured fields (`degree`, `field`, `institution`, `year`) plus `rawText String?` to store single-cell import strings (`"Ph.D Parasitology 1999"`) losslessly.
9. **Auth & Security Defaults**:
   - Passwords: 8–128 characters, checked against a curated common-password deny-list and user email local-part.
   - Verification codes: CSPRNG 6-digit numeric codes, hashed with SHA-256 + server secret, 10-minute TTL, max 5 attempts; issuing a new code invalidates prior active codes for the same `(userId, purpose)`. `VerificationCode` includes nullable `targetIdNumber` for `CLAIM`.
   - Login lockout: 5 consecutive failed logins lock the account for 15 minutes (`429` standard error response).
   - Duplicate `/auth/register` emails return the exact same generic response as fresh registrations to prevent email enumeration.
   - `/auth/register` enforces `consent: true` and stores `consentAcceptedAt` on `User`.
10. **Claim Flow Support**: `POST /me/claim` & `POST /me/claim/verify` (Phase 2) handle post-signup claiming; Phase 2 will also allow optional `idNumber` on `POST /auth/register` to initiate claiming directly from sign-up.
11. **Job Worker & QStash Defaults**:
    - `JobWorker` polls every `3000ms` (`JOB_POLL_INTERVAL_MS`), wakes immediately on local `enqueue()`, uses `JOB_STALE_LOCK_MS = 120000` (configurable for tests), max `3` attempts (`JOB_MAX_ATTEMPTS`), and time-boxed chunks (`JOB_CHUNK_MS = 15000`).
    - When `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY` are unset, `POST /api/v1/internal/progression/nightly` responds with `503 Service Unavailable` (`QStash endpoint disabled`).
12. **Signed URL Lifetimes, Photo Rules & Card Expiry Cutoff**:
    - Presigned `PUT` upload URLs: `300s`. Signed `GET` photo URLs: `300s` (profile/virtual card) and `120s` (public `/verify/:token`). Signed `GET` downloads (exports, reports, card PDFs): `900s`.
    - Confirmed photos (`JPEG`/`PNG`/`WebP`, `<= 2 MB`, `>= 600x750 px`) are stripped of EXIF and re-encoded as clean JPEG (`quality: 90`) under `photos/{holderType}/{recordId}/{nanoid}.jpg`.
    - Student `expiryYear` remains valid through `YYYY-12-31 23:59:59.999` in `Africa/Lagos` (`ClockService`), becoming `EXPIRED` on Jan 1 of `expiryYear + 1`.
13. **Throttler Windows (In-Memory)**:
    - `POST /auth/login`: 10 req/min
    - `POST /auth/register`, `/auth/verify-email`, `/auth/forgot-password`, `/auth/reset-password`: 5 req/15 min
    - `GET /signup/check-id`, `POST /me/claim`, `POST /me/claim/verify`: 15 req/min
    - `GET /verify/:token`: 30 req/min
    - Limits configurable via env/test overrides so automated E2E rate-limit tests execute deterministically without waiting 15 minutes.
14. **Audit Log Coverage**:
    - Global `AuditInterceptor` logs every HTTP mutation (`POST`, `PUT`, `PATCH`, `DELETE`) except internal QStash endpoints, recursively redacting secrets (`password`, `passwordHash`, `code`, `codeHash`, `refreshToken`, `tokenHash`).

---

## 5. External Inputs Required From User (Per `docs/BRIEF.md` Section 10)

Only the items listed in `docs/BRIEF.md` Section 10 will be requested, and only when needed:
1. **LGA dataset** (for `prisma/seed-data/`, Phase 1 `P1-02`): if a reliable public dataset cannot be sourced or verified, I will ask before inventing any LGAs.
2. **Credentials and URLs** (Neon `DATABASE_URL`/`DIRECT_URL`, S3-compatible bucket keys, Render service URL, QStash keys): local Postgres and fakes will be used until supplied; if no Render URL is supplied at a phase gate, the gate smoke test runs locally against `pnpm build` + production start (`node dist/main.js`) with `"deployed check pending"` noted in the report.
3. **Sample workbook & card artwork** (Phases 3 & 4): `test/fixtures/SAMPLE_DATA.xlsx` (or generated equivalent reproducing Rule 10 issues if absent), `/assets` crest & checker background (placeholders used until supplied), and real back-of-card text (config placeholders used until supplied).
