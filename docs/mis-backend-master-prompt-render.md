# University MIS portal: backend master prompt (all phases, Render hosting)

Paste this whole file into Antigravity as the first message of a new workspace. It replaces the earlier Vercel version.

---

# INSTRUCTIONS TO THE AGENT (read first)

You are building the backend API of a university MIS portal. Students and staff sign up and fill in their own details, an admin approves them, bulk imports from Excel, and prints ID cards with a QR code. Students and staff can only view a virtual ID card, never print it.

This message contains the full specification, split into files. Do the following, in order.

## Step 1. Create the spec files
Create these files in the repository, copying the content of each FILE block below exactly (fix formatting only; do not reword, shorten or "improve" requirements):

- AGENTS.md
- docs/BRIEF.md
- docs/PROGRESS.md
- docs/phases/phase-1-foundation.md
- docs/phases/phase-2-signup-and-records.md
- docs/phases/phase-3-import-and-levels.md
- docs/phases/phase-4-id-cards.md
- docs/phases/phase-5-hardening.md

## Step 2. Write the plan, then stop
Write docs/PLAN.md: your implementation plan for all five phases (modules, order of work, risks), plus every assumption you are making that is not already settled in the BRIEF. Then stop and wait for my approval of the plan. Do not write application code before I approve.

## Step 3. Work phase by phase
After I approve the plan, work through the phases in order, one phase file at a time. For each phase:

1. Re-read AGENTS.md, docs/BRIEF.md and that phase's file.
2. Build every deliverable in the phase file. Do not build things from later phases and do not add features that are not in the specification.
3. Write the tests listed in the phase file. A deliverable only counts as done when a test or a command proves it.
4. Run the phase gate (defined in docs/BRIEF.md, "Definition of done for every phase").
5. Tick the deliverables in docs/PROGRESS.md, log decisions and assumptions there, and write a short phase report: what was built, test results (counts and any skipped tests with the reason), the deployed URL if there is one, open issues.
6. STOP_AFTER_EACH_PHASE = yes. Stop after the report and wait for me to reply "continue". (If I change this line to "no", continue straight into the next phase when the gate passes.)

If the gate fails, fix it before reporting. If you are blocked by something only I can provide (see "Things I will provide" in docs/BRIEF.md), say exactly what you need, finish everything that does not depend on it, and stop.

---

<<<FILE: AGENTS.md>>>
# Working rules (read before every task)

- This repo is the backend API for the University MIS portal. Source of truth: docs/BRIEF.md, then the current file in docs/phases/, then docs/PROGRESS.md.
- pnpm only. Never use npm or yarn.
- Prisma is the only database access layer (raw SQL only where the brief says so, and always parameterised).
- Never edit a migration after it has been created. Add a new migration.
- Never commit secrets. Keep .env.example complete and current.
- Build only what the current phase file lists. No extra features, endpoints or roles. If something seems missing, log it in docs/PROGRESS.md under "Questions" instead of building it.
- Where the specification is silent, choose the simplest reasonable default, log it under "Assumptions" in docs/PROGRESS.md, and continue.
- Every change to a route updates its Swagger documentation in the same commit.
- Every change comes with tests. A feature is not done until its tests pass.
- Before closing any phase run: pnpm lint && pnpm typecheck && pnpm test && pnpm build.
- Small commits with conventional commit messages (feat:, fix:, test:, docs:, chore:).
- Do not log personal data (names, phone numbers, emails, ID numbers) at info level.
- The server runs on a small Render instance: keep memory use low (stream, chunk, never load whole files or whole tables into memory).
<<<END FILE>>>

<<<FILE: docs/BRIEF.md>>>
# BRIEF: University MIS portal backend

## 1. Product in one paragraph
Students and staff sign up on the portal, verify their email, fill in their details (most fields are picked from predefined lists), upload a passport photo and submit. An admin approves every sign-up. The admin can also bulk import students and staff from Excel, filter records by campus and other fields, move students up a level (automatically each academic session, or by hand), and print ID cards. After approval, students and staff log in to see their details and a virtual ID card that they can view but not print. Every ID card has a QR code that opens a public verification page.

Not in scope: results, fees, course registration, payroll, hostel allocation, SMS, extra roles.

## 2. Roles
- ADMIN: everything, including printing ID cards. The first admin is created by the seed script from env vars.
- STUDENT and STAFF: own record only.
No other roles.

## 3. Record lifecycle (students and staff)
DRAFT (form auto-saves, partial data allowed) -> PENDING (submitted: all required fields and photo validated) -> APPROVED (admin approves; ID card is created) or RETURNED (admin returns with a reason; the person fixes and resubmits, which makes it PENDING again). INACTIVE = deactivated by admin (hidden, card shows Revoked on the verify page); admin can reactivate to APPROVED.
- Records created by admin by hand, and records created by import, start as APPROVED.
- After approval the owner can edit only phone and address.
- The owner can change the photo only while the record is DRAFT or RETURNED, or while an approved record has no photo yet (for example an imported record that was claimed).

## 4. Stack
- Node LTS, pnpm, NestJS, TypeScript strict mode.
- Prisma on Neon Postgres. Env vars: DATABASE_URL (pooled, used at runtime) and DIRECT_URL (non-pooled, used by prisma migrate). Follow the current Prisma and Neon documentation for the exact configuration of the versions installed.
- Auth: JWT access token (15 min) plus refresh token in an httpOnly cookie with rotation. Passwords hashed with argon2.
- Validation: class-validator and class-transformer. Validate env vars at boot.
- Logging: pino. Tests: Jest and supertest.
- File storage: S3-compatible client (AWS SDK v3, presigned URLs). Endpoint, region, bucket and keys come from env, so any provider works.
- Email: a MailService interface with a console implementation for dev and tests. The real provider is chosen later.
- Background jobs: a Postgres jobs table with a worker inside the API process. Scheduled tasks: @nestjs/schedule. No Redis, no BullMQ. Upstash QStash is used only as an external scheduler and keep-awake pinger (section 5).
- Images: sharp. Excel: exceljs. QR: qrcode. IDs and tokens: nanoid. Card PDFs: pdf-lib with embedded fonts (no headless browser).
- Base path /api/v1. Lists return { data, meta: { page, limit, total } } (limit default 25, max 100). Errors return { statusCode, error, message, details }.
- IDs are UUIDs. Dates are ISO (YYYY-MM-DD). Never hard delete; use status.

## 5. Deployment: Render (Node web service)
- One Render web service running the compiled app. Listen on 0.0.0.0 and the PORT env var. Build command: corepack enable, pnpm install --frozen-lockfile, prisma generate, pnpm build. Start command: prisma migrate deploy, then node dist/main.js (Prisma locks migrations, so a second start is safe). Health check path: /api/v1/health. Put a render.yaml blueprint in the repo.
- The filesystem is ephemeral and wiped on every deploy and restart. Nothing is stored on disk except scratch files in /tmp. All files live in the bucket.
- Set trust proxy so the real client IP is read from X-Forwarded-For. Enable shutdown hooks: on SIGTERM stop taking new job chunks, checkpoint or finish the current chunk, release the job lock, then exit.
- Memory discipline (small instances): stream Excel parsing, render PDFs and exports in chunks, cap a bulk print at 500 cards per batch, never load whole files or whole tables into memory.
- Large files: uploads (photos, Excel) go straight to the bucket with presigned URLs; large downloads (card PDFs, exports, import reports) are short-lived signed links. This keeps the API light.
- Jobs (imports, bulk card PDFs, exports, level bulk actions):
  - Job model: type (IMPORT, CARD_BATCH, EXPORT, LEVEL_BULK, TEST), status (PENDING, RUNNING, DONE, FAILED), payload (json), cursor, progress counts, resultFileKey, error, attempts, lockedAt, createdBy.
  - A JobQueue interface with a PostgresJobQueue implementation, and a JobWorker inside the app. The worker polls every few seconds (and is woken immediately when a job is created in the same process), claims one job with SELECT ... FOR UPDATE SKIP LOCKED, processes one time-boxed chunk, saves cursor and progress, and loops. It runs at most one job at a time per instance.
  - On startup the worker reclaims jobs whose lock is stale (lockedAt older than a timeout) and resumes them. A failing chunk is retried up to an attempts limit and then the job is marked FAILED with the error.
  - Every chunk is idempotent and resumes from the saved cursor, so a restart in the middle of a job loses nothing.
- Scheduled tasks inside the app (@nestjs/schedule, timezone Africa/Lagos): nightly level progression at 02:00, plus a catch-up check on boot and every hour. All of them are idempotent (one ProgressionRun per session), so running more than once is harmless.
- QStash (optional, external): two schedules created by a script, pnpm qstash:setup, which is safe to run twice and builds URLs from APP_BASE_URL:
  - A keep-awake ping: GET /api/v1/health every 10 minutes. Needed only while the app is on Render's free instance type, which sleeps after 15 minutes without traffic. The health endpoint must NOT touch the database, so the Neon database can still sleep.
  - A nightly trigger: POST /api/v1/internal/progression/nightly at 0 1 * * * (UTC, which is 02:00 in Lagos). It also wakes a sleeping instance. The endpoint verifies the QStash signature with the Receiver, using the raw body (create the Nest app with rawBody enabled) and the current and next signing keys. If the signing keys are not configured the endpoint is disabled and the in-app scheduler does the work.
  - Env vars: QSTASH_TOKEN (setup script only), QSTASH_CURRENT_SIGNING_KEY, QSTASH_NEXT_SIGNING_KEY, APP_BASE_URL.
  - The app must work completely without QStash.
- Rate limiting: @nestjs/throttler with in-memory counters is fine for a single instance. Apply it to login, register, email-code endpoints and /verify/:token. Login lockout and code attempts are counted in the database.
- Cookies: the refresh cookie is httpOnly and Secure. The API and the Next.js frontend are served under the same parent domain (for example api.example.edu.ng and portal.example.edu.ng), with COOKIE_DOMAIN and SameSite=Lax from env. CORS origins come from env, with credentials enabled.

## 6. API docs: Swagger (complete, not a stub)
- Swagger UI at /api/docs and the raw spec at /api/docs-json, using @nestjs/swagger with the Nest CLI plugin so DTOs are documented automatically.
- Every controller has @ApiTags. Every route has a summary, request DTOs with examples, typed success responses and the standard error responses (400, 401, 403, 404, 409, 429), through a reusable decorator, plus a generic paginated response schema.
- Bearer auth documented on protected routes. The refresh cookie documented on /auth/refresh. Each route's role in its description (Public, Me, Admin).
- SWAGGER_ENABLED env flag. In production put it behind basic auth (SWAGGER_USER, SWAGGER_PASSWORD) unless I turn it fully on.
- A script, pnpm openapi:export, writes openapi.json so the Next.js frontend can generate a typed client.
- Internal endpoints (nightly trigger) are excluded.
- A test fails if any non-internal route lacks a summary, a tag, or its role note.

## 7. Data model (write the full Prisma schema in Phase 1)
Fields that are required only at submit time are nullable in the database for DRAFT records and enforced by submit validation.

Enums: Role, RecordStatus (DRAFT, PENDING, APPROVED, RETURNED, INACTIVE), Sex, MaritalStatus (SINGLE, MARRIED, DIVORCED, WIDOWED), BloodGroup (A+, A-, B+, B-, AB+, AB-, O+, O-), GuardianRelationship (FATHER, MOTHER, GUARDIAN, OTHER), StaffType (ACADEMIC, LIBRARY, NON_TEACHING), OrgUnitType (FACULTY, DEPARTMENT), RankTrack (ACADEMIC, LIBRARY, NON_TEACHING), Degree (ND, HND, BSC, BA, BED, BENG, BTECH, PGD, MSC, MA, MED, MENG, MTECH, MBA, PHD, OTHER), LevelChangeSource (AUTO, MANUAL, UNDO, IMPORT), CardStatus (ACTIVE, REVOKED, EXPIRED, REPLACED), RunStatus (PENDING, RUNNING, COMPLETED, FAILED, UNDONE), JobType, JobStatus, ImportStage (PARSING, PREVIEW_READY, COMMITTING, DONE), ImportRowStatus (READY, WARNING, ERROR, SKIPPED, CREATED, UPDATED).

Models:
- User: email (unique), passwordHash, role, emailVerifiedAt, failed-login counters and lock time, link to one Student or Staff (unique).
- VerificationCode: user, purpose (EMAIL_VERIFY, PASSWORD_RESET, CLAIM), codeHash, expiresAt, attempts, verifiedAt.
- Campus. OrgUnit (name, type, parentId, campusId). Programme (name, departmentId). EntryMode (UTME, DIRECT_ENTRY). ProgrammeEntryRule (programme, entryMode, startLevel, durationYears; unique on programme + entryMode).
- Rank (name, track, salaryStructure, gradeLevel). RankAlias (alias -> rank). StaffCategory.
- AcademicSession (label like 2026/2027 unique, startYear, startDate, isCurrent: only one true).
- State and Lga (lga belongs to state).
- Student: matricNumber (unique), jambRegNo (unique), firstName, middleName, lastName, phone, email, address, sex, maritalStatus, bloodGroup (required to submit), campus, programme, entryMode, entrySession, level (Int: 100, 200...), holdBack, extraYears, deferredYears, state, lga, status, photoKey, returnReason, submittedAt, approvedAt, approvedBy.
- Guardian: student, title, name, phone, address, relationship.
- Staff: computerNumber (unique), firstName, otherNames, surname, phone, email, sex, bloodGroup (required to submit), dateOfBirth, staffType, category, campus, orgUnit (faculty or department), rank, salaryStructure and gradeLevel (default from rank, admin can adjust), firstAppointmentDate, confirmationDate, presentRankDate, areaOfSpecialization, state, lga, status, photoKey, returnReason, submittedAt, approvedAt, approvedBy.
- StaffQualification: staff, degree, field, institution, year.
- LevelHistory: student, fromLevel, toLevel, session, run, source, reason, changedBy, changedAt.
- ProgressionRun: session (unique), status, trigger (SCHEDULE or USER), counts, skipped (json), startedAt, finishedAt, undoneAt.
- Setting: key, value (maxExtraYears, undoWindowDays default 7).
- IdCard: holder (student or staff), cardNumber (unique), token (unique), status, issuedAt, expiryYear (students only, null for staff). IdCardPrint: card, printedBy, printedAt. IdCardBatch: filter (json), job, status, fileKey, requestedBy, createdAt.
- Job (see section 5). ImportJob: job, type (STUDENTS or STAFF), duplicatePolicy (SKIP or UPDATE), fileKey, stage, counts, reportFileKey. ImportRow: importJob, sheet, rowNumber, raw (json), normalized (json), status, messages (json).
- AuditLog: user, action, entity, entityId, before, after, ip, createdAt.
Add indexes for search and filters (names, campus, programme, level, status, createdAt).

## 8. Business rules
1. Dependent lists are validated on the server: department belongs to faculty, programme belongs to department, LGA belongs to state, rank track matches staff type. Dates are sanity-checked: first appointment at least 18 years after birth, confirmation after first appointment, present rank date between first appointment and today.
2. Level: a new student gets the rule's startLevel. A continuing student picks a level between startLevel and finalLevel, where finalLevel = startLevel + 100 x (durationYears - 1).
3. Extra year: yearsInProgramme = currentSession.startYear - entrySession.startYear + 1 - deferredYears; extraYears = max(0, yearsInProgramme - durationYears). The student stays at the final level. Past Setting maxExtraYears they are flagged by a filter, never withdrawn.
4. Yearly progression: runs from the in-app scheduler (and the optional QStash trigger). If the current session's startDate is today or earlier and no ProgressionRun exists for it, move every APPROVED student who is not held back, has a rule, and is below the final level up by 100. Write LevelHistory in the same transaction, in chunks of 1000, resumable. Record skip reasons (held back, not active, final level, no rule). Clear holdBack afterwards and recompute extraYears. Undo within undoWindowDays, reverting only students whose latest history row belongs to that run.
5. ID card: created automatically on approval (and for every APPROVED record that has no card, in a backfill), with a sequential cardNumber (UCS-000001 for students, UCT-000001 for staff; generated safely under concurrency) and a URL-safe nanoid(21) token. The QR holds only VERIFY_BASE_URL/token, kept short, no personal data. Student expiryYear = entrySession.startYear + durationYears (a student who entered in 2023 on a 4-year programme gets 2027); the card is valid through 31 December of that year. Staff cards have no expiry and stay valid until the admin deactivates the record. Extra-year students keep the same card; the live expiry on the verify page is enough. Only ADMIN can print (PDF, front and back, single or bulk, returned as signed links); every print is logged. A card cannot be printed when the record has no photo. Revoke and reissue create a new number and token, and the old card becomes REPLACED. The virtual card endpoint returns data only: no PDF, no download.
6. Verify (public, rate limited, never cached): GET /verify/:token returns { status: VALID | EXPIRED | REVOKED | NOT_FOUND }. Only when VALID it also returns a short-lived signed photo URL, name, programme or department, campus, ID number, and the expiry year (students only). Never phone, blood group, address or date of birth. A deactivated record shows REVOKED.
7. Photos: presigned upload, JPEG/PNG/WebP, max 2 MB, at least 600 x 750 px, type checked by content, EXIF stripped, private bucket, short-lived signed GET links. A photo is required to submit.
8. Claim: if someone registers with a matric or computer number that belongs to an imported record with no linked user, the email code goes to the email on that record, and after verification the user is linked to that record (their empty draft is discarded).
9. Email code only (10 minutes, 5 attempts, stored hashed). No SMS.
10. Import cleaning: Excel serial dates and day/month/year text; phones lose the leading 0 (store as +234); state abbreviations (AKS = Akwa Ibom); rank alias mapping; strip trailing punctuation and padding spaces from names and values; split SURNAME, FIRSTNAME; never guess the department from the matric number; preview, then confirm, then transactional commit; idempotent by unique numbers.
11. Every mutation is written to AuditLog by an interceptor, with before and after values.

## 9. Defaults already chosen (do not ask me about these)
- Card number format and placeholders as in rule 5. Card valid through 31 December of the expiry year.
- Admin-created and imported records start APPROVED.
- Back of the card: placeholder text (university address and return-if-found line) from config until I supply the real text. Staff card layout: same design as the student card with STAFF ID CARD, showing department, computer number, phone, blood group and campus, with no expiry line.
- Marital status and degree lists as in the enums above.
- Test scale assumption: 50,000 students and 5,000 staff (used only for performance tests).
- Tests run against a throwaway Postgres (docker-compose service), never against Neon.

## 10. Things I will provide (ask me only for these)
- An LGA dataset (do not invent LGAs; if you cannot find a reliable one, ask).
- The card artwork (crest and checker background) in /assets, the real back-of-card text, and a copy of the sample workbook at test/fixtures/SAMPLE_DATA.xlsx (if the workbook is missing, generate a fixture that reproduces the problems listed in rule 10).
- Credentials and URLs: Neon, bucket, Render service URL, QStash keys. Until I add them, use the local Postgres and fakes.

## 11. Definition of done for every phase (the gate)
1. Every deliverable in the phase file is built and ticked in docs/PROGRESS.md.
2. Tests: unit tests for every business rule; end-to-end tests (supertest, real Postgres) for every endpoint covering success, validation error, 401 without a token, 403 for a wrong role, and 404 where relevant.
3. pnpm lint, pnpm typecheck, pnpm build and pnpm test all pass.
4. A fresh database reset (prisma migrate reset) plus seed works, and a clean clone follows the README to a running server.
5. Swagger is complete for every new route, and the Swagger completeness test passes.
6. Mutations are covered by the audit log (verified by a test).
7. Deployment check: render.yaml and the README deploy steps are complete and current. If I have given you the Render URL, run the smoke test (health, docs page, and one real flow from the phase) against it. Otherwise run the same smoke test against pnpm build and the production start command locally with a production-like env, and write "deployed check pending" in the report.
8. docs/PROGRESS.md is updated and the phase report is written.
<<<END FILE>>>

<<<FILE: docs/PROGRESS.md>>>
# PROGRESS

Status: not started. Tick a deliverable only when its test or command passes. Assumptions and questions go in the sections at the bottom.

## Phase 1: Foundation
- [ ] P1-01 Scaffold, tooling, README, .env.example, docker-compose (test Postgres), render.yaml
- [ ] P1-02 Prisma schema, initial migration, seed
- [ ] P1-03 Common layer
- [ ] P1-04 Jobs worker, scheduler, optional QStash schedules
- [ ] P1-05 Auth module
- [ ] P1-06 Lists, entry rules, sessions, rank aliases, settings
- [ ] P1-07 Audit log endpoint and interceptor
- [ ] P1-08 Health endpoints
- [ ] P1-09 Swagger complete, openapi:export
- [ ] P1-10 Tests and gate

## Phase 2: Sign-up and records
- [ ] P2-01 Sign-up options and ID check
- [ ] P2-02 My profile: draft save and submit
- [ ] P2-03 Photo upload pipeline (owner and admin)
- [ ] P2-04 Claim an imported record
- [ ] P2-05 Admin students and staff: list, filters, create, edit, status
- [ ] P2-06 Approval workflow: approve, return, bulk approve
- [ ] P2-07 Export through jobs, job status endpoint
- [ ] P2-08 Notifications by email
- [ ] P2-09 Tests and gate

## Phase 3: Import and levels
- [ ] P3-01 Import templates
- [ ] P3-02 Import upload, parse, clean, validate, preview
- [ ] P3-03 Import commit, report, idempotency
- [ ] P3-04 Manual level controls and history
- [ ] P3-05 Automatic yearly progression, preview, run, undo
- [ ] P3-06 Extra-year handling
- [ ] P3-07 Tests and gate

## Phase 4: ID cards
- [ ] P4-01 Card issuing, numbering, backfill
- [ ] P4-02 Virtual card endpoint
- [ ] P4-03 QR generation
- [ ] P4-04 Card PDF (front and back)
- [ ] P4-05 Single and batch printing, print log
- [ ] P4-06 Revoke, reissue, deactivate effect
- [ ] P4-07 Public verify endpoint
- [ ] P4-08 Tests and gate

## Phase 5: Hardening
- [ ] P5-01 Dashboard summary
- [ ] P5-02 Audit log filters and record history
- [ ] P5-03 Authorization matrix and IDOR tests
- [ ] P5-04 Security review and fixes
- [ ] P5-05 Performance and load tests at test scale
- [ ] P5-06 Ops documentation
- [ ] P5-07 Final OpenAPI export, end-to-end smoke test, final report

## Assumptions
(add here)

## Questions
(add here)

## Decisions log
(add here)
<<<END FILE>>>

<<<FILE: docs/phases/phase-1-foundation.md>>>
# Phase 1: Foundation

Goal: a runnable, deployable API with login, roles, all reference lists, the full database schema, the jobs worker and scheduler, and complete Swagger docs.

## Deliverables
P1-01 Scaffold
- NestJS project with pnpm, strict TypeScript, ESLint, Prettier, Jest, supertest.
- README with setup, test, migrate, seed and Render deploy steps. .env.example listing every env var in docs/BRIEF.md.
- docker-compose.yml with Postgres for tests and local work only.
- render.yaml (web service, build and start commands, health check path /api/v1/health, env var list without values), listening on 0.0.0.0 and PORT.

P1-02 Prisma
- The full schema from BRIEF section 7, an initial migration, and a seed script that is safe to run twice. Seed: first admin from SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD, entry modes (UTME, DIRECT_ENTRY), the 36 states and the FCT, LGAs from a JSON file in prisma/seed-data (ask me if you cannot source a reliable dataset), default Settings (maxExtraYears placeholder 2, undoWindowDays 7), staff categories (PERMANENT and placeholders).

P1-03 Common layer
- Config with env validation, PrismaService, global exception filter (error shape from the BRIEF), pagination helper, audit interceptor, helmet, in-memory throttler on the sensitive routes, CORS and cookie config from env, trust proxy, rawBody enabled, shutdown hooks.

P1-04 Jobs worker, scheduler, QStash schedules
- Job table, JobQueue interface, PostgresJobQueue, JobWorker (polling, SKIP LOCKED claim, time-boxed chunks, cursor, stale lock reclaim on startup, attempts limit, graceful SIGTERM), and a TEST job type that runs in two chunks.
- @nestjs/schedule tasks in the Africa/Lagos timezone: nightly progression at 02:00 plus catch-up on boot and hourly. The progression logic itself arrives in Phase 3, so in this phase it is a stub that records that it was called, with the idempotency check in place.
- POST /internal/progression/nightly (hidden from Swagger), verifying the QStash signature, disabled when the signing keys are absent.
- The pnpm qstash:setup script that creates the keep-awake ping (GET /api/v1/health every 10 minutes) and the nightly trigger, safe to run twice, with a dry-run flag that prints what it would create.

P1-05 Auth module
- Roles guard and @Roles decorator (Public, Me, Admin).
- POST /auth/register: body type (student or staff), email, phone, password, consent. Creates the User (role STUDENT or STAFF) and an empty DRAFT Student or Staff record linked to it, and sends an email code. Password rules: minimum length, not a common password.
- POST /auth/verify-email, POST /auth/login (refuses unverified email), POST /auth/refresh (rotation; a reused old refresh token revokes the chain), POST /auth/logout, POST /auth/forgot-password, POST /auth/reset-password, POST /auth/change-password, GET /auth/me (user, role, record id and status).
- Codes: 10 minutes, 5 attempts, stored hashed. Login lockout after repeated failures. Same response for unknown and known emails on forgot-password and duplicate-registration checks where leaking would help an attacker.

P1-06 Lists and settings
- GET /lists/:type (any logged-in user), POST /lists/:type and PATCH /lists/:type/:id (Admin). Types: campuses, faculties, departments, programmes, ranks, staff-categories, entry-modes, sessions. Validation of parents (department needs a faculty, programme needs a department). Soft retire, never delete; retired items stay on old records but cannot be chosen for new ones.
- GET /programmes/:id/entry-rules and PUT /programmes/:id/entry-rules/:entryModeId (Admin): startLevel and durationYears, validated (startLevel multiple of 100, duration at least 1).
- POST /sessions/:id/set-current (Admin): exactly one current session at all times, done in a transaction.
- GET and POST /ranks/:id/aliases (Admin); aliases are unique, case-insensitive and whitespace-trimmed.
- GET and PUT /settings/progression (Admin): maxExtraYears and undoWindowDays, validated.

P1-07 Audit
- Interceptor writing AuditLog for every mutation with before and after (sensitive fields such as password hashes and codes are never stored). GET /audit-logs (Admin) with filters: userId, action, entity, entityId, from, to, plus pagination.

P1-08 Health
- GET /health (liveness; no database call, as fast as possible) and GET /health/ready (database and storage checks).

P1-09 Swagger
- Everything in BRIEF section 6, including basic auth in production, openapi:export and the completeness test.

## Endpoints in this phase
Auth: POST /auth/register, /auth/verify-email, /auth/login, /auth/refresh, /auth/logout, /auth/forgot-password, /auth/reset-password, /auth/change-password; GET /auth/me.
Lists: GET, POST, PATCH /lists/:type; GET /programmes/:id/entry-rules; PUT /programmes/:id/entry-rules/:entryModeId; POST /sessions/:id/set-current; GET, POST /ranks/:id/aliases; GET, PUT /settings/progression.
Other: GET /audit-logs; GET /health; GET /health/ready.
Internal (hidden from Swagger): POST /internal/progression/nightly.

## Tests required
- Auth end to end: register, wrong code, expired code, 5-attempt lockout of a code, verify, login, refresh rotation and reuse detection, logout, forgot and reset, change password, lockout after repeated failed logins, unverified user cannot log in.
- Roles guard: every non-public route returns 401 without a token; every Admin route returns 403 for STUDENT and STAFF.
- Lists: create, edit, retire, parent validation, list filtering; entry rules validation; set-current keeps exactly one current session (including under two simultaneous calls); alias uniqueness; settings validation.
- Audit: a mutation creates a row with correct before and after and never stores secrets; filters work.
- Jobs: the claim is atomic (two workers cannot take one job); chunk and resume; the TEST job finishes in two chunks; a simulated crash in the middle of a job followed by a worker restart resumes from the saved cursor and ends with the same result; stale locks are reclaimed; attempts limit then FAILED; SIGTERM checkpoints and releases the lock.
- Scheduler: the nightly task and the catch-up can both fire and the stub records exactly one effective run per session.
- QStash endpoint: a missing or wrong signature is rejected with 401; a valid signature is accepted; with no signing keys configured the endpoint is disabled. The setup script dry run prints the two schedules with the right URLs and cron expressions.
- Rate limiting: the limit triggers 429 on login and resets after the window.
- Health: /health makes no database call (assert with a Prisma spy); /health/ready reports database and storage.
- Swagger completeness test and openapi:export test.
- Seed: running it twice changes nothing; states, LGAs, entry modes and the admin exist.

## Done when
The gate in BRIEF section 11 passes, the README explains the Render setup step by step, and (with the Render URL if I have supplied it) /api/v1/health/ready, /api/docs and a login for the seeded admin work.
<<<END FILE>>>

<<<FILE: docs/phases/phase-2-signup-and-records.md>>>
# Phase 2: Sign-up and records

Goal: students and staff can fill in and submit their details with photo; the admin can see, filter, edit, approve or return records; exports work.

## Deliverables
P2-01 Sign-up options and ID check
- GET /signup/options (STUDENT or STAFF): everything the form needs in one response, filtered to the caller's type: campuses, faculties, departments (with facultyId), programmes (with departmentId and their entry rules: entry mode, startLevel, durationYears, finalLevel), entry modes, sessions, states with their LGAs, ranks (with track, salaryStructure, gradeLevel), staff categories, and the enum lists (sex, marital status, blood group, guardian relationship, degrees, staff types). Retired items are excluded. Cache headers allow short caching.
- GET /signup/check-id?type=&value= : tells whether a matric number, JAMB number or computer number is free, taken by another registration, or belongs to an imported record that can be claimed. Rate limited. Never returns any personal data about the existing record.

P2-02 My profile
- GET /me/profile returns the caller's record (including guardians, and qualifications for staff) and status.
- PUT /me/profile saves the form as a draft: partial data allowed, but any field that is provided is validated (formats, enums, dependent lists, uniqueness of matric, JAMB and computer numbers, dates). Student guardian and staff qualification rows are replaced as a set. Only allowed while the record is DRAFT or RETURNED.
- POST /me/profile/submit: full validation of every required field for the type, including blood group, a photo, dependent lists, date sanity, and the level rule (new students get the rule's startLevel automatically; continuing students must pick a level inside the allowed range). Sets PENDING and submittedAt. Returns the list of problems if validation fails.
- PATCH /me/contact: phone and address only, only when APPROVED.

P2-03 Photo pipeline
- POST /me/photo/upload-url (body contentType, sizeBytes) returns a presigned upload URL and key, rejecting wrong types and sizes over 2 MB before issuing the URL.
- POST /me/photo/confirm (body key): verifies the object belongs to the caller, checks the real file type by content, checks at least 600 x 750 px, strips EXIF, re-encodes, stores the processed image under a stable key, deletes the temporary upload, and saves photoKey.
- DELETE /me/photo. The owner rules from BRIEF section 3 apply.
- Admin versions: POST /students/:id/photo/upload-url, POST /students/:id/photo/confirm, and the same for /staff/:id. Admin can replace a photo at any status.
- Photo URLs in responses are short-lived signed URLs.

P2-04 Claim an imported record
- POST /me/claim (body idNumber): if the number belongs to an imported record with no linked user, sends a CLAIM code to the email on that record; otherwise returns a generic response.
- POST /me/claim/verify (body idNumber, code): links the user to the record and discards the empty draft. The record keeps its APPROVED status.

P2-05 Admin records
- GET /students with filters: q (name, matric number, phone), campusId, facultyId, departmentId, programmeId, level, entrySessionId, entryMode, sex, state, status, extraYear. GET /staff with filters: q, campusId, facultyId, departmentId, staffType, rankId, category, sex, state, status. Sorting and pagination. Faculty and department filters work through the programme or org unit hierarchy.
- POST /students and POST /staff (create by hand, status APPROVED), GET /students/:id and /staff/:id, PATCH /students/:id and /staff/:id (all fields, with the same validation as the form), PATCH /students/:id/status and /staff/:id/status (INACTIVE or back to APPROVED, with a reason).

P2-06 Approval workflow
- POST /students/:id/approve and /staff/:id/approve (only PENDING; sets approvedAt and approvedBy; emits a record.approved event that Phase 4 listens to), POST /students/:id/return and /staff/:id/return (only PENDING; reason required; sets RETURNED), POST /students/bulk-approve and /staff/bulk-approve (body ids; returns a result per id; only PENDING ones change).

P2-07 Export and job status
- GET /students/export and GET /staff/export take the same filters as the lists, create an EXPORT job, and return the job id. The worker writes an XLSX to the bucket in chunks.
- GET /jobs/:id (Admin, or the creator) returns status, progress and, when done, a short-lived signed result URL.

P2-08 Email notifications
- Through MailService: approval notice, return notice with the reason, claim code. Templates in one place.

## Endpoints in this phase
GET /signup/options, GET /signup/check-id, GET and PUT /me/profile, POST /me/profile/submit, PATCH /me/contact, POST /me/photo/upload-url, POST /me/photo/confirm, DELETE /me/photo, POST /me/claim, POST /me/claim/verify.
Admin: GET, POST /students and /staff; GET, PATCH /students/:id and /staff/:id; PATCH status; POST approve, return; POST bulk-approve; GET export; POST /students/:id/photo/upload-url and /confirm, and the same for /staff/:id; GET /jobs/:id.

## Tests required
- Options: response contents per type, retired items excluded, LGAs belong to their state.
- Draft: partial save, validation of provided fields only, replacing guardian and qualification sets, a draft cannot use another person's matric number, editing refused when PENDING or APPROVED.
- Submit: every required-field failure (including missing blood group and missing photo), dependent list mismatches (department not in faculty, programme not in department, LGA not in state, rank track mismatch), date sanity failures, level rules for new and continuing students, success sets PENDING.
- Photo: wrong type, over 2 MB, under 600 x 750, a non-image renamed .jpg is rejected, EXIF removed (assert on the stored file), only the owner can confirm their own key, owner rules for each status, admin replace.
- Claim: success, wrong code, already claimed, unknown number gives the generic response and the same timing class.
- Admin lists: each filter alone and combined, search, sort, pagination totals, 403 for STUDENT and STAFF, a student cannot read another student (404 or 403 as defined).
- Approval: only PENDING can be approved or returned, return needs a reason, RETURNED user can resubmit, bulk approve returns per-id results, the record.approved event is emitted, approvals write audit rows, emails are produced.
- Status: deactivate and reactivate.
- Export: the job runs through the worker with chunking, the file has the filtered rows only, the signed link works, a non-owner cannot read the job.
- /me/contact only when APPROVED and only phone and address.

## Done when
The gate passes and a student can register, verify email, fill the form with dropdown data, upload a photo and submit, and an admin can approve them (shown by an end-to-end test, and on the deployed URL if I have supplied it).
<<<END FILE>>>

<<<FILE: docs/phases/phase-3-import-and-levels.md>>>
# Phase 3: Import and levels

Goal: the admin can bulk import cleaned data, and levels move up automatically each session or by hand.

## Deliverables
P3-01 Templates
- GET /imports/templates/:type (students or staff): an XLSX with the exact column headers the importer reads, one header row, an instructions sheet, and data-validation dropdowns for enum columns. Generated with exceljs.

P3-02 Upload, parse, clean, validate, preview
- POST /imports/upload-url returns a presigned URL for an XLSX or CSV (max 10 MB, type checked).
- POST /imports (body fileKey, type, duplicatePolicy SKIP or UPDATE) creates an IMPORT job. The worker reads the file in chunks (streaming, no whole-file load), writes one ImportRow per source row with raw and normalized data, status and messages, and sets the stage to PREVIEW_READY.
- Cleaning follows BRIEF rule 10 exactly: Excel serial dates and day/month/year text with stray spaces; phone numbers that lost the leading 0 (store +234); state abbreviations (AKS and others, via a lookup table in code that is easy to extend); rank alias mapping; stripping trailing full stops and padding from names and values; splitting a single SURNAME, FIRSTNAME column; ignoring a sheet that duplicates people already on another sheet in the same file (the sample has a TECHNOOGIST sheet that repeats NON_TEACHING people); never deriving the department from a matric number; faculty, department, campus and programme matched against the lists (unmatched rows get an ERROR with the unmatched value); qualification cells kept as text.
- Row status: READY, WARNING (auto-fixed, with a message per fix), ERROR (cannot import, with reasons).
- GET /imports/:id (stage, counts), GET /imports/:id/rows (filter by status, paginated).

P3-03 Commit, report, idempotency
- POST /imports/:id/commit starts a commit job: inserts or updates in batches inside transactions, creates students and staff with status APPROVED, sets student level from the rule or from the row if valid, writes LevelHistory (source IMPORT), and never saves half a batch. Re-running the same file creates no duplicates (unique numbers decide). With UPDATE policy only the provided non-empty columns change.
- GET /imports/:id/report returns a signed link to a result XLSX listing created, updated, skipped and rejected rows with reasons.
- Imports only allowed for ADMIN. The commit refuses if there are unresolved ERROR rows unless the request sets skipErrors true.

P3-04 Manual level controls
- PATCH /students/:id/level (action increment, decrement or set; reason required): stays inside [startLevel, finalLevel], writes LevelHistory (source MANUAL).
- POST /students/level/bulk-increment (body filter or ids, action increment or decrement, reason, preview): with preview true returns counts, a sample, and who would be skipped and why; with preview false executes as a LEVEL_BULK job (chunked) and writes LevelHistory.
- POST and DELETE /students/:id/hold-back. GET /students/:id/level-history.

P3-05 Automatic yearly progression
- POST /progression/preview (dry run for the current session), GET /progression/runs, POST /progression/runs (run now for the current session), POST /progression/runs/:id/undo, and the nightly scheduler task and internal endpoint from Phase 1 (replace the stub), all implementing BRIEF rule 4 exactly, including chunking, resume, one run per session, skip reasons, holdBack reset, extraYears recompute and the undo rule.

P3-06 Extra year
- Compute extraYears per BRIEF rule 3 on progression, import and manual level changes. Filter extraYear on the student list works. Students past maxExtraYears are returned by a filter exceedsMax=true on GET /students. Nobody is withdrawn automatically.

## Endpoints in this phase
GET /imports/templates/:type, POST /imports/upload-url, POST /imports, GET /imports/:id, GET /imports/:id/rows, POST /imports/:id/commit, GET /imports/:id/report; PATCH /students/:id/level, POST /students/level/bulk-increment, POST and DELETE /students/:id/hold-back, GET /students/:id/level-history; POST /progression/preview, GET and POST /progression/runs, POST /progression/runs/:id/undo; internal nightly trigger.

## Tests required
- Cleaning unit tests, one per rule, using the sample problems: serial 34151 and 23195, text dates with spaces, 8064087437 becomes a +234 number, AKS becomes Akwa Ibom, padded values, SNR LECTURER and SNR. LECTURER map to SENIOR LECTURER, ABRAHAM. loses the dot, SURNAME, FIRSTNAME splits, duplicate sheet ignored.
- A fixture workbook test: test/fixtures/SAMPLE_DATA.xlsx (or a generated equivalent) imports end to end through the worker, producing the expected counts of READY, WARNING and ERROR rows.
- Idempotency: importing the same file twice creates no duplicates; SKIP and UPDATE policies behave as specified; a failure in the middle of a batch leaves no partial batch.
- Chunking and resume: a large generated file (for example 5,000 rows) completes across several chunks; stopping the worker midway (simulated crash) and restarting it gives the same final result; memory stays flat (the import streams).
- Validation: unmatched campus, faculty, department or programme gives ERROR with the value; a level outside the rule gives ERROR; only ADMIN can import (403 for others).
- Manual level: increment, decrement, set, bounds, reason required, history rows, bulk preview versus execute, skipped students reported.
- Progression with an injectable clock: runs only when the current session's start date has arrived; one run per session (second call changes nothing, including when the scheduler, the boot catch-up and the QStash endpoint all fire); held-back students skipped and flag cleared; final-level students skipped and counted; students without a rule skipped and listed; non-APPROVED students skipped; chunk boundary correctness with more than 1000 students; resume after interruption; undo reverts only students whose latest history row belongs to the run; undo refused after undoWindowDays.
- Extra year: formula cases (inside duration, exactly one year over, deferred years subtracted, held back mid-programme), exceedsMax filter, never withdrawn.

## Done when
The gate passes and an import of the sample workbook shows its preview, commits, and the same file imported again creates nothing new; a manual progression run moves a test cohort up one level.
<<<END FILE>>>

<<<FILE: docs/phases/phase-4-id-cards.md>>>
# Phase 4: ID cards

Goal: cards are created on approval, students and staff see a virtual card, the admin prints cards (single and bulk), and the QR code verifies a card publicly.

## Deliverables
P4-01 Issuing
- Listener for the record.approved event (Phase 2) that creates the IdCard: sequential cardNumber (UCS- or UCT- prefix, six digits, generated safely under concurrency), token = nanoid(21), status ACTIVE, expiryYear per BRIEF rule 5.
- A backfill (admin-only internal job or script) that creates cards for APPROVED records without one, including imported and admin-created records.

P4-02 Virtual card
- GET /me/id-card (STUDENT or STAFF, APPROVED only): returns the card data for display, laid out like the printed card: holder type, name, programme (students) or department (staff), ID number, phone, blood group, campus, expiry year (students only), card number, status, a QR as SVG, and a short-lived signed photo URL. There is no PDF and no download for these roles.

P4-03 QR
- QR as SVG from the qrcode library, error correction level Q, quiet zone of 4 modules, encoding only VERIFY_BASE_URL/token. The URL and token are kept short so the code stays simple (the printed QR is about 12 mm square).

P4-04 Card PDF
- pdf-lib with embedded fonts. Portrait card size 54 x 85.6 mm. Front: crest, "UNIVERSITY OF CROSS RIVER STATE", "STUDENT ID CARD" (or "STAFF ID CARD"), circular photo (cropped to a circle with sharp before embedding), full name, programme (staff: department), ID number (matric or computer number), phone number, blood group, "Expires: <year>" (students only), QR at the bottom right, campus name on a tag at the bottom, on the blue and white checker design. Back: placeholder university address and return-if-found text from config. All layout numbers live in one config file so they are easy to tune against the real artwork. If the artwork files are missing from /assets, use clearly marked placeholders and note it in the report.

P4-05 Printing (ADMIN only)
- GET /id-cards (filters: holderType, campusId, status, q), GET /id-cards/:id/pdf (signed link; logs a print), POST /id-cards/print (body filter or ids, at most 500 cards; creates an IdCardBatch and a CARD_BATCH job that renders cards in small chunks of about 25, writes partial files to the bucket, merges them into one PDF with front and back pages alternating, and logs a print per card), GET /id-cards/batches/:id (status and progress), GET /id-cards/batches/:id/download (signed link).
- A card whose record has no photo is not printed: single print returns 409 with the reason; batch print skips it and lists it in the batch result.

P4-06 Revoke, reissue, deactivation
- POST /id-cards/:id/revoke (reason), POST /id-cards/:id/reissue (revokes the old card, creates a new number and token, old card becomes REPLACED). Deactivating a record makes its card show REVOKED on the verify page; reactivating restores it.

P4-07 Public verify
- GET /verify/:token (Public, rate limited, never cached, security headers): returns status VALID, EXPIRED, REVOKED or NOT_FOUND. Only when VALID it also returns a signed photo URL (short-lived), name, programme or department, campus, ID number and expiryYear (students only). Never phone, blood group, address or date of birth. EXPIRED, REVOKED and NOT_FOUND return no personal data. Response shape and timing for NOT_FOUND do not reveal whether a token ever existed.

## Endpoints in this phase
GET /me/id-card; GET /id-cards; GET /id-cards/:id/pdf; POST /id-cards/print; GET /id-cards/batches/:id; GET /id-cards/batches/:id/download; POST /id-cards/:id/revoke; POST /id-cards/:id/reissue; GET /verify/:token (public).

## Tests required
- Issuing: card created on approval; backfill creates cards only where missing; card numbers are unique and sequential under 50 parallel approvals; expiryYear equals entrySession.startYear plus durationYears for a 2023 entrant on a 4-year rule (2027); staff cards have no expiry.
- Virtual card: only APPROVED holders get it; contains no print or download link; STUDENT cannot call any admin card route (403); a student cannot read another person's card.
- QR: decode the generated SVG or PNG in the test (for example with jsqr) and assert it equals VERIFY_BASE_URL/token and contains no personal data.
- PDF: page count and page size (parse with pdf-lib), front contains the expected fields for a student and for a staff member, expiry line present for students and absent for staff, missing artwork falls back to placeholders.
- Printing: ADMIN only (403 for STUDENT and STAFF); every print creates a log row; no photo gives 409 on single print and a listed skip in batch; a batch of 200 cards completes through the worker across several chunks with the right page order and flat memory; more than 500 is refused; the signed link works and expires.
- Revoke and reissue: the old token returns REVOKED after revoke and a replaced card never shows VALID after reissue; the new token returns VALID; deactivating a record flips VALID to REVOKED immediately and reactivating flips it back.
- Verify: VALID response contains exactly the allowed keys (assert the key list, so a future field cannot leak silently); EXPIRED after 31 December of the expiry year (use the injectable clock); NOT_FOUND for random tokens; rate limit returns 429; response has no-store cache headers.

## Done when
The gate passes and approving a student creates a card, the student sees the virtual card, the admin downloads a printable PDF, and scanning the QR in the PDF opens a Valid result (shown by tests, and on the deployed URL if I have supplied it).
<<<END FILE>>>

<<<FILE: docs/phases/phase-5-hardening.md>>>
# Phase 5: Hardening

Goal: the API is secure, fast at the expected size, documented and ready to hand over.

## Deliverables
P5-01 Dashboard
- GET /dashboard/summary (ADMIN): counts of students and staff by status, pending approvals, students by campus, faculty and level, staff by type and campus, extra-year students, cards by status. Computed with efficient grouped queries.

P5-02 Audit filters and record history
- Complete GET /audit-logs filters and add GET /records/:entity/:id/history (ADMIN) showing the change history of one record.

P5-03 Authorization matrix and IDOR tests
- An automated test that reads the OpenAPI spec and role metadata and, for every route, asserts 401 without a token and 403 for each role that is not allowed. A separate IDOR suite: a student or staff user trying every id-based route with another person's id gets 404 or 403, never data.

P5-04 Security review and fixes
- Checklist, with a written result for each item in docs/SECURITY.md: security headers, CORS, cookie flags (httpOnly, Secure, SameSite), password and token handling, refresh token reuse detection, rate limit coverage on every public route, request body size limits, file upload checks, signed URL lifetimes, SQL injection (any raw SQL parameterised), mass assignment (DTO whitelisting on), error messages without stack traces in production, no personal data in logs, dependency audit (pnpm audit) with results, secrets scan of the repo, Swagger protected in production, the internal endpoint reachable only with a valid QStash signature.
- Fix every finding or record it with the reason in docs/SECURITY.md.

P5-05 Performance and load tests at test scale
- A dev-only seed script generating 50,000 students and 5,000 staff (test scale assumption). Check query plans for the list, search and filter endpoints and add or adjust indexes. A load test script (k6 or autocannon) for login, student list with filters, search, GET /verify/:token and GET /me/id-card, with results and the p95 latency in docs/PERFORMANCE.md. Targets: list and search p95 under 500 ms at test scale; verify p95 under 300 ms. Also record peak memory during a 5,000-row import and a 200-card print, because the server instance is small.

P5-06 Ops documentation
- docs/OPERATIONS.md: environment variables; Render setup step by step (web service, build and start commands, health check path, free versus Starter instance and what sleeping does to the nightly job and background jobs); QStash setup, the two schedules and when the keep-awake ping is not needed; bucket setup (private, CORS for presigned uploads); backups and restore with Neon point-in-time recovery; how to rotate secrets and the QStash signing keys; how to run the card backfill; how to create more admins (a script, since there is no endpoint for it); troubleshooting.

P5-07 Finish
- Final openapi.json export committed, a smoke test script that runs against any deployed URL (register, verify, fill, submit, approve, card, verify page), and a final report covering all phases, all deliverables, test counts, known limitations and recommendations.

## Endpoints in this phase
GET /dashboard/summary; GET /records/:entity/:id/history; extra filters on GET /audit-logs.

## Tests required
- Dashboard counts match seeded data exactly, ADMIN only.
- Authorization matrix and IDOR suites (above) pass for the whole API.
- Record history returns the right sequence of changes.
- The security checklist items that can be automated are automated (headers, cookie flags, body size limit, rate limits on every public route, production error shape, Swagger protected).
- The load test runs in CI as a short smoke version; the full version is run once and recorded.

## Done when
The gate passes, docs/SECURITY.md, docs/PERFORMANCE.md and docs/OPERATIONS.md exist, the smoke test passes (against the deployed URL if I have supplied it), and the final report is written. Then stop and wait for my review.
<<<END FILE>>>
