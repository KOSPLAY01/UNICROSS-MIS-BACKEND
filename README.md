# UNICROSS MIS Portal Backend

Backend REST API for the University Management Information System (MIS) portal, built with **NestJS**, **TypeScript** (strict mode), **Prisma ORM**, **Neon Postgres**, **S3-compatible object storage**, and **Render** hosting.

## Stack Overview
- **Runtime**: Node.js LTS, `pnpm`, NestJS (`@nestjs/core`, `@nestjs/swagger`, `@nestjs/schedule`, `@nestjs/throttler`)
- **Database**: PostgreSQL / Neon Postgres via Prisma (`DATABASE_URL` pooled runtime, `DATABASE_URL_UNPOOLED` or `DIRECT_URL` direct migrations)
- **Auth**: JWT access tokens (15m) + rotating `httpOnly` refresh token cookies + `argon2` password hashing + DB-backed email codes & login lockout
- **Jobs & Scheduling**: Postgres-backed `JobWorker` (`SELECT ... FOR UPDATE SKIP LOCKED`, chunked/resumable, graceful `SIGTERM`) + `@nestjs/schedule` (`Africa/Lagos` 02:00 + boot/hourly catch-up) + optional external Upstash QStash triggers
- **Storage**: AWS SDK v3 S3-compatible / Neon Object Storage (`S3_*` or Neon `AWS_*` env vars, path-style presigned URLs; defaults to Neon `uploads` bucket from `neon.ts` when `AWS_ENDPOINT_URL_S3` is set)

---

## Local Setup (No Docker Required)

### 1. Prerequisites
- **Node.js 22+** (`node -v`)
- **pnpm** (`corepack enable && pnpm -v`)
- **PostgreSQL 15+** running locally (installed natively or via a local cluster) — **never run tests against Neon**.

### 2. Install Dependencies
```bash
pnpm install
```
`postinstall` automatically runs `prisma generate`.

### 3. Configure Environment
Copy `.env.example` to `.env` (for local development) and `.env.test` (for automated tests):
```bash
cp .env.example .env
cp .env.example .env.test
```
Point `.env` at your local development database (for example `unicross_mis`) and `.env.test` at a throwaway test database (for example `unicross_mis_test`).

> **Local Postgres Tip (Portable Postgres 18 on Windows)**:
> If you do not have a system Postgres service running, you can initialize and run a local cluster with `initdb` and `pg_ctl`:
> ```powershell
> initdb -D .pgdata -U postgres --auth=trust --encoding=UTF8
> pg_ctl -D .pgdata -l .pgdata/postgres.log -o "-p 5433" start
> createdb -h localhost -p 5433 -U postgres unicross_mis
> createdb -h localhost -p 5433 -U postgres unicross_mis_test
> ```

### 4. Run Migrations & Seed
```bash
pnpm prisma migrate deploy
pnpm prisma db seed
```
To reset the database cleanly and re-seed from scratch:
```bash
pnpm prisma migrate reset --force
pnpm prisma db seed
```
> Note: Prisma 7 does not execute the seed script automatically during `migrate reset`; run `pnpm prisma db seed` (or `pnpm prisma:reset`) afterwards.

### 5. Run the API
```bash
# Development (watch mode)
pnpm start:dev

# Production build & start
pnpm build
pnpm start:prod
```
- API base URL: `http://localhost:3000/api/v1`
- Swagger UI: `http://localhost:3000/api/docs`
- OpenAPI JSON: `http://localhost:3000/api/docs-json`
- Export OpenAPI spec to `openapi.json`:
  ```bash
  pnpm openapi:export
  ```

---

## Testing & Quality Checks
```bash
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm test:e2e
pnpm test        # runs both unit and e2e suites
pnpm build
```

---

## Optional QStash Schedules
The API works completely standalone using its in-process `@nestjs/schedule` cron and `JobWorker`. If hosting on Render's free tier (which spins down after 15 minutes of inactivity), you can optionally create two QStash schedules:
1. Keep-awake ping: `GET /api/v1/health` every 10 minutes (`*/10 * * * *`) — makes zero database queries so Neon stays suspended when idle.
2. Nightly trigger: `POST /api/v1/internal/progression/nightly` at `0 1 * * *` UTC (`02:00` Lagos).

Preview or create the schedules safely (idempotent):
```bash
pnpm qstash:setup -- --dry-run
pnpm qstash:setup
```

---

## Deploying to Render

1. **Provision Neon Postgres & Object Storage** via `neon.ts` (`neon init` / `neon deploy` pulls `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, and `AWS_ENDPOINT_URL_S3` / `AWS_REGION` / `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` for the `uploads` bucket) or create a Neon Postgres database + S3-compatible bucket manually.
2. **Deploy via `render.yaml` Blueprint or Render Web Service**:
   - **Runtime**: Node
   - **Build Command**: `corepack enable && pnpm install --frozen-lockfile && pnpm prisma generate && pnpm build`
   - **Start Command**: `pnpm prisma migrate deploy && node dist/main.js`
   - **Health Check Path**: `/api/v1/health`
3. **Configure Environment Variables** on Render matching `.env.example` (set `NODE_ENV=production`, `COOKIE_SECURE=true`, strong 32+ char secrets, `CORS_ORIGINS`, `SWAGGER_USER`, `SWAGGER_PASSWORD`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, and S3 keys).
4. **Run the initial seed once** from the Render shell or against your target DB:
   ```bash
   pnpm prisma db seed
   ```
5. **Verify live deployment**:
   - `GET https://<your-service>.onrender.com/api/v1/health/ready` returns `200`.
   - `GET https://<your-service>.onrender.com/api/docs` prompts for Basic Auth in production and loads Swagger UI.
   - `POST https://<your-service>.onrender.com/api/v1/auth/login` authenticates the seeded admin.

---

## Further Documentation
- [Operations & Deployment Runbook](docs/OPERATIONS.md) (environment variables, Render Free vs Starter, QStash, bucket CORS, Neon PITR backups, secret rotation, `pnpm card:backfill`, `pnpm admin:create`, troubleshooting)
- [Security Review & Checklist](docs/SECURITY.md)
- [Performance & Load Test Report](docs/PERFORMANCE.md)
