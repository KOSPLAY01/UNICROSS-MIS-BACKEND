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
