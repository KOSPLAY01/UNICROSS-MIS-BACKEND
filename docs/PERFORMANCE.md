# Performance & Load Test Report (`P5-05`)

Date: 2026-12-01  
Test-scale dataset (`pnpm seed:scale`, [seed-scale.ts](file:///c:/Users/USER/Documents/UNICROSS-MIS-BACKEND/scripts/seed-scale.ts)):
- **Students:** `50,000` (`unicross_mis_scale`, local PostgreSQL 18 on port `5433`)
- **Staff:** `5,000`
- **ID Cards:** `33,000` (`ACTIVE` student & staff cards)
- **Server under test:** Compiled production build (`node dist/main.js`) with `pg.Pool` (`max: 10`), `LOG_LEVEL=silent`

---

## 1. Query Plan Analysis (`EXPLAIN (ANALYZE, BUFFERS)`) & Index Tuning

After seeding 50,000 students, 5,000 staff, and 33,000 ID cards and running `ANALYZE`, query plans were inspected on the hot paths:

| Query | Plan Before | Plan After (`20261201113134_add_trgm_search_indexes`) | Execution Time |
| --- | --- | --- | --- |
| **Filtered Student List** (`status='APPROVED' AND level=200 ORDER BY createdAt DESC LIMIT 25`) | `Index Scan Backward` using `Student_createdAt_idx` (11 buffer hits) | Same (`0.151 ms`) | **`0.151 ms`** |
| **Filtered Student Count** (`COUNT(*) WHERE status='APPROVED' AND campusId=... AND level=200`) | `Index Only Scan` using `Student_status_campusId_programmeId_level_idx` (`Heap Fetches: 0`, 21 buffer hits) | Same (`1.265 ms`) | **`1.265 ms`** |
| **Rare Substring Search Count** (`ILIKE '%ScaleStu49999%'` across 6 columns) | **`Seq Scan` on `"Student"` (`49,999` rows removed by filter, `1,828` shared buffer hits)** | **`Bitmap Heap Scan` + `BitmapOr` across `pg_trgm` GIN indexes (`211` buffer hits)** | **`97.846 ms` -> `3.224 ms` (~30x faster)** |
| **Rare Substring Search Page** (`ILIKE '%ScaleStu49999%' ORDER BY createdAt DESC LIMIT 25`) | Full table sequential scan | `BitmapOr` GIN trigram scan + top-25 `quicksort` (25 KB) | **`4.224 ms`** |
| **Public QR Verify Lookup** (`WHERE token = $1`) | `Index Scan` using `IdCard_token_key` (3 buffer hits) | Same (`0.035 ms`) | **`0.035 ms`** |

### Index Migration Added
Migration `prisma/migrations/20261201113134_add_trgm_search_indexes/migration.sql` enables the PostgreSQL `pg_trgm` extension and adds `GIN (... gin_trgm_ops)` indexes on:
- `Student`: `firstName`, `middleName`, `lastName`, `matricNumber`, `phone`, `email`
- `Staff`: `firstName`, `otherNames`, `surname`, `computerNumber`, `phone`, `email`
- `IdCard`: `cardNumber`

---

## 2. Full-Scale `autocannon` Load Test (`pnpm load:test`)

Executed against the 50,000-student / 5,000-staff database (`8s` sustained per endpoint; `15` concurrent connections for reads, `4` concurrent connections for `argon2` login; `0` HTTP errors, `0` timeouts, `0` non-2xx):

| Endpoint | Req/sec | p50 (ms) | p95 (ms) | p99 (ms) | Target | Status |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| `POST /api/v1/auth/login` | `7.8` | `456` | `936` | `989` | Interactive Argon2 auth | Pass |
| `GET /api/v1/students?campusId=...&status=APPROVED&level=200&limit=25` | `69.5` | `181` | **`495`** | `581` | `< 500 ms` p95 | **Pass** |
| `GET /api/v1/students?q=ScaleStu49999&limit=25` | `94.6` | `155` | **`224`** | `334` | `< 500 ms` p95 | **Pass** |
| `GET /api/v1/verify/:token` | `208.1` | `59` | **`152`** | `265` | `< 300 ms` p95 | **Pass** |
| `GET /api/v1/me/id-card` | `159.9` | `85` | **`172`** | `227` | Low-latency virtual card | **Pass** |

A short CI smoke version of this suite runs automatically inside `pnpm test:e2e` via `test/e2e/load-smoke.e2e-spec.ts` (`runLoadSuite({ smoke: true })`).

---

## 3. Peak Memory Benchmarks (Small Render Instance Discipline)

Measured against compiled production modules (`dist/`) on local PostgreSQL with `25 ms` RSS polling (`JOB_POLL_INTERVAL_MS=50`):

| Workload | Chunk Size | Baseline RSS | Peak RSS | Final RSS | Peak RSS Delta | Duration |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **5,000-row Student CSV Import + Commit** | 250 parse / 100 commit | `340.4 MB` | `632.1 MB` | `620.1 MB` | `+291.7 MB` | `63.96 s` |
| **200-card Batch PDF Print & Merge** | 25 cards/chunk -> `/tmp` -> S3 | `624.6 MB` | `714.6 MB` | `683.1 MB` | `+90.0 MB` | `8.14 s` |

### Observations & Production Tuning Notes
1. The measurement harness ran inside `@nestjs/testing` + `tsx` + `InMemoryStorageService` (holding the full CSV, `.xlsx` report, and merged PDF buffers in process RAM); standalone `node dist/main.js` starts near `~100 MB` RSS and streams downloads/uploads directly against S3 and `/tmp`.
2. On a `512 MB` Render Free/Starter web service, set `NODE_OPTIONS=--max-old-space-size=384` so V8 triggers compacting GC well before the container cgroup ceiling while still leaving headroom for `sharp` (`libvips`) native buffers and `pdf-lib` chunk rendering.
