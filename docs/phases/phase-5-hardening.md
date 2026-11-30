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
