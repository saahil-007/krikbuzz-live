# Krikbuzz Live

A mobile-first, real-time T20 cricket match centre built around three guarantees: the score is never wrong, never silent about being stale, and never waits for AI.

## Tech choices (and why)

| Choice | Why we chose it |
| --- | --- |
| **Single-package layout (`packages/contract`, `packages/engine`, `server/`, `src/`)** | Preserves strict boundaries between pure scoring, frozen API schemas, backend, and UI while fitting Vite + Node single-origin serving on port 3000 with zero monorepo tooling friction. |
| **React 19 + Vite 8 + Tailwind CSS v4** | Fast SPA builds, clean component modularity, and Tailwind v4 `@theme` design tokens for our dark-only Night Match UI (`Barlow Condensed`, `DM Sans`, `Noto Sans Devanagari`). |
| **Express + `ws` on Node 22 (`server.ts`)** | Single-origin HTTP + Vite middleware/static server on port 3000 with `ws` (`noServer: true` on `/ws`) for exact buffering, ping heartbeats, and `bufferedAmount` backpressure drops. |
| **PostgreSQL 16 + Drizzle (`drizzle-orm`, `pg`)** | Transactional integrity for `next_seq` (`SELECT ... FOR UPDATE`), `pg_try_advisory_lock` so exactly one demo simulator writes at a time, and safe parameterized SQL for Ask the match. |
| **Motion (`motion`)** | Spring physics for the hero crowd jumps, score plates, and moment callouts while respecting `prefers-reduced-motion`. |
| **`bcryptjs` + `jsonwebtoken`** | Cost-12 password hashing without native addon build failures and stateless 7-day JWT auth enforcing `fan`/`admin` roles server-side per PRD §3. |
| **Vendored CC0 crowd SVGs (`public/peeps/`)** | Avoids third-party CDN flakiness, rate limits, and offline failures on the landing hero. |
| **Optional LLM chain with fallbacks (Phase 5)** | Keeps the ball path strictly AI-free so live scores work even when every LLM key is removed. |

## Local setup

```bash
npm install
cp .env.example .env
npm run dev
```

Health check:

```bash
curl http://localhost:3000/api/health
# {"status":"ok"}
```

Run tests:

```bash
npm test
```

Type-check and build:

```bash
npm run lint
npm run build
```

Docker Compose (for environments with Docker; includes Postgres 16 and an optional `scale` profile with Redis 7):

```bash
docker compose up --build
```

## Non-negotiable engineering rules

1. The score is a pure function of the ordered ball list.
2. Every ball commits to the database before broadcast.
3. The ball path never awaits an LLM.
4. Ask the match answers come from SQL—never LLM-generated numbers.
5. Roles are enforced on the server.
6. The PRD §8 contract is frozen.
