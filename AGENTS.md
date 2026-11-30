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
