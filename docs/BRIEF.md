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
