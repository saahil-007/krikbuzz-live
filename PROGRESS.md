# Krikbuzz Live — Progress

## Done
- **Phase 0 (Repo, tooling, contract types, health):**
  - Updated `metadata.json`, `index.html`, `.env.example`, and `src/index.css` (slightly lightened Night Match tokens).
  - Installed `zod`, `motion`, `drizzle-orm`, `pg`, `@types/pg`, `ws`, `@types/ws`.
  - Added frozen PRD §8 schemas in `packages/contract/src/` (`contract.test.ts`).
  - Added `server/config.ts`, `server/app.ts` (`GET /api/health`), `server.ts`, `Dockerfile`, `docker-compose.yml`, and `README.md`.
- **Phase 1 (Pure scoring engine & Hero landing):**
  - Wrote `packages/engine/src/score.test.ts` before `score.ts` covering all PRD §5 M2 rules, free hits, innings end, ties, property folding, and DESIGN.md §7 `BallMark` descriptors.
  - Implemented `packages/engine/src/` (`types.ts`, `score.ts`, `marks.ts`, `index.ts`).
  - Vendored 12 CC0 crowd SVGs into `public/peeps/` and mounted viewport-fit `CricketCrowdHero`.
- **Phase 2 (DB schema, simulator, balls API, WebSocket resume):**
  - Defined Drizzle PostgreSQL schema (`server/db/schema.ts`) for all 6 PRD §9 tables (`users`, `matches`, `balls`, `commentary`, `predictions`, `chat_messages`).
  - Implemented `PgMatchStore` (`server/db/pg-store.ts`) with transactional `next_seq` (`SELECT ... FOR UPDATE`), `pg_try_advisory_lock`, idempotent schema initialization, and cycle pruning, plus `MemoryMatchStore` when `DATABASE_URL` is unset.
  - Built 3-match seeded T20 `DemoSimulator` (`server/simulator/`) generating a delivery every 2.5 s with restart replay, tight chases, extras, and 10-cycle pruning.
  - Added `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`, and `/ws` hub implementing the exact 4-step PRD §5 M3 join algorithm, 25 s heartbeat, and 1 MB slow-socket drop.
  - Passed `server/phase2.test.ts` covering advisory lock, restart replay, cycle pruning, REST `since`, and WS kill/reconnect.
- **Phase 3 (Auth, roles, admin `/simulate`, Match Centre UI & pages):**
  - Implemented cost-12 `bcryptjs` hashing, 7-day `jsonwebtoken` auth, `POST /api/auth/signup` (always `fan`), `POST /api/auth/login`, `GET /api/auth/me`, rate limiting (10/min/IP), seeded admin login, and role-enforced `POST /api/matches/:id/simulate` (`step` | `pause` | `resume` | `wicket`).
  - Updated Hero layout per user design request (live scoreboard moved above CTAs, CTAs cleanly beneath scoreboard, slightly taller walking crowd).
  - Built Night Match UI components (`Scorebox`, `PlateDigit`, `OverRail`, `BallMark`, `ReadTheMarksKey`, `Shutter`, `TopNav`, `PredictSlots`, `StandsList`, `AskSheet`) and pages (`/`, `/matches`, `/m/:id`, `/login`, `/signup`).
  - Added `server/phase3.test.ts` covering signup, login, JWT verification, role checks, simulator actions, and auth rate limiting.

## Next
- **Phase 4:** Predictions (`POST /api/matches/:id/predictions`, over lock under match lock, idempotent settlement on over end, `GET /api/matches/:id/leaderboard`) and Stands fan chat (`POST`/`GET /api/matches/:id/chat`, sliding-window 5/10s rate limit).

## Open Questions / Manual Needs
- Set `DATABASE_URL` in AI Studio **Secrets** (e.g., Neon or Supabase Postgres URI) so data persists to PostgreSQL instead of the in-memory store.
- Set `JWT_SECRET` (min 16 chars), `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in **Secrets** before deploying to production.
