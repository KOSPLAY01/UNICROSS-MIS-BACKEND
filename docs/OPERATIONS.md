# Operations & Deployment Runbook (`P5-06`)

Operational guide for deploying, running, securing, and maintaining the UNICROSS MIS Portal Backend on **Render**, **Neon Postgres**, **S3-compatible Object Storage**, and **Upstash QStash**.

---

## 1. Environment Variables

All runtime variables are validated at boot by `src/config/env.validation.ts`. Keep secrets in Render's environment group (never committed to git) and keep `.env.example` synchronized with every key.

| Group | Variables | Notes |
| --- | --- | --- |
| **Runtime & URLs** | `NODE_ENV`, `PORT`, `LOG_LEVEL`, `APP_BASE_URL`, `VERIFY_BASE_URL`, `NODE_OPTIONS` | Set `NODE_ENV=production`, `LOG_LEVEL=info`, `APP_BASE_URL` to public API URL, `VERIFY_BASE_URL` to the public QR target base URL (e.g. `https://portal.unicross.edu.ng/verify`), and `NODE_OPTIONS=--max-old-space-size=384` on `512 MB` instances. |
| **Database (Neon)** | `DATABASE_URL`, `DIRECT_URL` / `DATABASE_URL_UNPOOLED` | `DATABASE_URL` uses Neon's pooled `-pooler` endpoint at runtime; `DIRECT_URL` (or Neon-injected `DATABASE_URL_UNPOOLED`) uses the non-pooled endpoint for `prisma migrate deploy`. |
| **Auth & Cryptography** | `JWT_ACCESS_SECRET`, `JWT_ACCESS_TTL` (`15m`), `JWT_REFRESH_SECRET`, `JWT_REFRESH_TTL_DAYS` (`7`), `CODE_HMAC_SECRET` | `>= 32` random characters for every secret. Distinct secrets required per key. |
| **Cookies & CORS** | `COOKIE_DOMAIN`, `COOKIE_SAME_SITE` (`lax`), `COOKIE_SECURE` (`true` in prod), `CORS_ORIGINS` | Serve API and Next.js frontend under the same parent domain (e.g. `api.unicross.edu.ng` & `portal.unicross.edu.ng`, `COOKIE_DOMAIN=.unicross.edu.ng`). Comma-separate multiple origins in `CORS_ORIGINS`. |
| **Swagger Docs** | `SWAGGER_ENABLED` (`true`), `SWAGGER_PUBLIC` (`false`), `SWAGGER_USER`, `SWAGGER_PASSWORD` | In production, `/api/docs` and `/api/docs-json` require HTTP Basic Auth unless `SWAGGER_PUBLIC=true` or `SWAGGER_ENABLED=false`. |
| **Seed Admin** | `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Used once by `pnpm prisma db seed` to create the initial `ADMIN` user. |
| **Object Storage** | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` (or Neon `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`) | When Neon injects `AWS_*` without `S3_BUCKET`, the bucket defaults to `uploads` with path-style URLs forced. Keep the bucket private. |
| **Signed URL TTLs** | `PHOTO_SIGNED_URL_TTL_SECONDS` (`300`), `VERIFY_PHOTO_SIGNED_URL_TTL_SECONDS` (`120`), `DOWNLOAD_SIGNED_URL_TTL_SECONDS` (`900`) | Short-lived presigned S3 GET URLs. |
| **Job Worker** | `JOB_POLL_INTERVAL_MS` (`3000`), `JOB_STALE_LOCK_MS` (`120000`), `JOB_CHUNK_MS` (`15000`), `JOB_MAX_ATTEMPTS` (`3`) | Controls Postgres `SELECT ... FOR UPDATE SKIP LOCKED` worker polling, stale crash reclaim, chunk duration, and retries. |
| **Upstash QStash** | `QSTASH_TOKEN` (setup script only), `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | Optional external scheduler. Omit signing keys to disable `/api/v1/internal/progression/nightly` (`503`). |
| **Rate Limits** | `THROTTLE_LOGIN_LIMIT` (`10`), `THROTTLE_LOGIN_TTL_MS` (`60000`), `THROTTLE_AUTH_SENSITIVE_LIMIT` (`5`), `THROTTLE_AUTH_SENSITIVE_TTL_MS` (`900000`), `THROTTLE_ID_CHECK_LIMIT` (`15`), `THROTTLE_ID_CHECK_TTL_MS` (`60000`), `THROTTLE_VERIFY_LIMIT` (`30`), `THROTTLE_VERIFY_TTL_MS` (`60000`) | In-memory `@nestjs/throttler` windows behind `trust proxy = 1`. |
| **Card Back Text** | `CARD_BACK_ADDRESS`, `CARD_BACK_RETURN_TEXT` | Text rendered on printed PDF card backs. |

---

## 2. Render Setup Step-by-Step

The repository includes a complete [render.yaml](file:///c:/Users/USER/Documents/UNICROSS-MIS-BACKEND/render.yaml) blueprint:

1. **Create Web Service**: In Render, choose **New -> Blueprint** (pointing at this repo) or **New -> Web Service** with runtime **Node**.
2. **Build Command**:
   ```bash
   corepack enable && pnpm install --frozen-lockfile && pnpm prisma generate && pnpm build
   ```
3. **Start Command**:
   ```bash
   pnpm prisma migrate deploy && node dist/main.js
   ```
   Prisma holds a migration advisory lock in Postgres, so concurrent zero-downtime deploys do not race on schema migrations.
4. **Health Check Path**: `/api/v1/health` (DB-free liveness endpoint).
5. **Networking & Shutdown**:
   - The server binds to `0.0.0.0` on `PORT` and enables `trust proxy = 1` so `X-Forwarded-For` supplies real client IPs for rate limiting and audit logs.
   - `enableShutdownHooks()` handles `SIGTERM` on redeploys: `JobWorker` stops claiming new work, finishes or checkpoints its active chunk, releases its Postgres `lockedAt` lock, and exits cleanly.
   - Only `/tmp` is used for ephemeral scratch PDFs/workbooks and is unlinked immediately in `finally` blocks; all persistent files live in S3/Neon Object Storage.
6. **Initial Database Seed (one-time)**:
   From your workstation with production `DATABASE_URL` / `DIRECT_URL` (or via the Render shell):
   ```bash
   pnpm prisma db seed
   ```

### Free vs Starter Instance Trade-offs (Why Sleeping Matters)

| Instance Plan | Sleeping Behavior | Impact on Nightly Progression & Background Jobs | Recommendation |
| --- | --- | --- | --- |
| **Render Free** (`512 MB`) | Spins down after **15 minutes** without inbound HTTP traffic. | While asleep: **(1)** the in-process `@nestjs/schedule` `02:00 Africa/Lagos` cron will NOT fire, and **(2)** long-running `JobWorker` jobs (`IMPORT`, `CARD_BATCH`, `EXPORT`, `LEVEL_BULK`) stop mid-run if idle/spun down (they resume later via `JOB_STALE_LOCK_MS` stale-lock reclaim on next wake). | Configure **both** QStash schedules below: the 10-minute ping to `/api/v1/health` prevents spinning down (without waking Neon DB!), and the daily `0 1 * * *` trigger ensures progression runs at `02:00 WAT`. |
| **Render Starter+** (`512 MB+`, always-on) | Never sleeps. | `@nestjs/schedule` runs reliably every day at `02:00 Africa/Lagos` plus hourly/boot catch-up checks, and background jobs finish uninterrupted. | You **do not need** the 10-minute QStash keep-awake ping on Starter+. Keep only the `0 1 * * *` UTC QStash trigger as an optional external backup (idempotent via unique `ProgressionRun.sessionId`). |

---

## 3. Upstash QStash Setup

`pnpm qstash:setup` ([qstash-setup.ts](file:///c:/Users/USER/Documents/UNICROSS-MIS-BACKEND/scripts/qstash-setup.ts)) idempotently reconciles two QStash schedules against `APP_BASE_URL`:

1. **`unicross-keep-awake`** — `GET ${APP_BASE_URL}/api/v1/health` every `*/10 * * * *` (omit on Render Starter+ instances).
2. **`unicross-nightly-progression`** — `POST ${APP_BASE_URL}/api/v1/internal/progression/nightly` at `0 1 * * *` (UTC, matching `02:00 Africa/Lagos`), verified via `@upstash/qstash` `Receiver` using raw request body bytes + `upstash-signature`.

Run a dry-run preview first, then apply:
```bash
QSTASH_TOKEN=... APP_BASE_URL=https://api.unicross.edu.ng pnpm qstash:setup -- --dry-run
QSTASH_TOKEN=... APP_BASE_URL=https://api.unicross.edu.ng pnpm qstash:setup
```
Re-running `pnpm qstash:setup` skips existing identical schedules cleanly. If you upgrade to Render Starter and no longer want keep-awake pings, delete the `unicross-keep-awake` schedule in the Upstash QStash console.

---

## 4. Object Storage Bucket Setup (Private + CORS)

1. Keep the bucket **strictly private** (Block All Public Access enabled). Neither student/staff passport photos nor exported spreadsheets/card PDFs are publicly readable without short-lived S3 presigned URLs.
2. Configure **CORS** on your bucket so the browser frontend (`CORS_ORIGINS`, e.g. `https://portal.unicross.edu.ng`) can upload photos and Excel files directly via presigned `PUT` URLs:
   ```json
   [
     {
       "AllowedOrigins": ["https://portal.unicross.edu.ng", "http://localhost:3001"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["Content-Type", "Content-Length"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 300
     }
   ]
   ```

---

## 5. Backups & Point-in-Time Recovery (Neon Postgres)

Neon continuously retains WAL history for Point-in-Time Recovery (PITR) across your project retention window:

1. **Before risky operations or migrations**: Create a named Neon snapshot or recovery branch (`neon branches create --name pre-migration-YYYYMMDD`) using the Neon Console or Neon CLI.
2. **Restoring to a timestamp / recovering deleted or corrupted data**:
   - Create a temporary restore branch from the target timestamp (`neon branches create --parent production --point-in-time <ISO-timestamp>`) — never overwrite live `production` blindly first.
   - Verify the recovered state on the restore branch, then either promote/restore using Neon PITR (`Restore branch` in Neon Console) or export targeted rows.
   - Note that the app never hard-deletes core records (uses `RecordStatus.INACTIVE` and `ProgressionRun` undo within `undoWindowDays`).

---

## 6. Secret & Key Rotation

| Secret | Rotation Procedure | Impact |
| --- | --- | --- |
| **QStash Signing Keys** (`QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`) | 1. Copy the new `Next` key from Upstash into Render's `QSTASH_NEXT_SIGNING_KEY` and redeploy (zero downtime — `Receiver` trusts both `Current` and `Next`).<br>2. Click **Rotate Keys** in Upstash Console.<br>3. Update `QSTASH_CURRENT_SIGNING_KEY` and new `QSTASH_NEXT_SIGNING_KEY` on Render and redeploy. | **Zero downtime**. |
| **`JWT_ACCESS_SECRET`** | Update on Render and redeploy. | Existing <=15m access tokens become invalid; clients automatically obtain new ones via `POST /auth/refresh`. |
| **`JWT_REFRESH_SECRET`** | Update on Render and redeploy. | Invalidates active refresh sessions; users log in again. |
| **`CODE_HMAC_SECRET`** | Rotate during low traffic. | Pending <=10m email OTP codes become invalid; users request a fresh code. |
| **`SWAGGER_PASSWORD`** | Update on Render and redeploy. | Immediate Basic Auth credential change on `/api/docs`. |
| **S3 Access Keys** | Create secondary access key pair, update `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` (or `AWS_*`) on Render, redeploy, verify `/api/v1/health/ready`, then revoke old key. | **Zero downtime**. |

---

## 7. Operational Scripts

### Card Backfill (`pnpm card:backfill`)
Issues `IdCard` records (with concurrency-safe `CardCounter` numbering and `nanoid(21)` tokens) in 200-row cursor chunks for any `APPROVED` students or staff who do not yet have any `IdCard` row:
```bash
pnpm card:backfill
```
Safe to run multiple times; skips records that already have at least one card (including `REVOKED`/`REPLACED`).

### Creating Additional Admins (`pnpm admin:create`)
There is intentionally no HTTP endpoint to register or promote `ADMIN` users. Run:
```bash
pnpm admin:create -- --email registrar@unicross.edu.ng --password "StrongUniquePassword#2026"
```
Enforces `validatePasswordStrength` (`8–128` chars, rejects weak/common passwords and email local-part) and hashes with `argon2`.

---

## 8. Troubleshooting

- **`/api/v1/health/ready` returns `503` (`database: down`)**: Check `DATABASE_URL` points to Neon's `-pooler` URL with `sslmode=require` and that Neon compute is not blocked by IP allowlist.
- **`pnpm prisma migrate deploy` hangs or fails against `-pooler`**: Ensure `DIRECT_URL` or `DATABASE_URL_UNPOOLED` is set to the **non-pooled** Neon host (Prisma advisory locks require a direct connection).
- **Direct browser photo upload fails (`403` / CORS preflight error)**: Verify bucket CORS allows `PUT` from the exact frontend origin (`CORS_ORIGINS`) and `Content-Type` header.
- **Jobs remain `RUNNING` after a deploy/restart**: `JobWorker` automatically reclaims `RUNNING` rows whose `lockedAt` exceeds `JOB_STALE_LOCK_MS` (`120s` default) on boot and next poll cycle. Verify logs contain `Reclaimed stale job locks`.
- **`POST /api/v1/id-cards/:id/pdf` returns `409 Conflict`**: Either the card status is not `ACTIVE` or the holder has no `photoKey` uploaded yet.
- **`POST /api/v1/internal/progression/nightly` returns `503` or `401`**: `503` means `QSTASH_CURRENT_SIGNING_KEY`/`NEXT` are unset; `401` means an invalid or missing `upstash-signature` header or rotated signing key mismatch.
- **`/api/docs` returns `401` in production**: Expected when `SWAGGER_PUBLIC=false`. Authenticate with Basic Auth (`SWAGGER_USER` / `SWAGGER_PASSWORD`).
