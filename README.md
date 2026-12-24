# Krikbuzz Live

A mobile-first, real-time T20 cricket match centre built around three guarantees: the score is never wrong, never silent about being stale, and never waits for AI.

## Monorepo structure

```text
apps/
  web/              # React 19 + Vite 8 + Tailwind CSS v4 frontend (Cloudflare-ready)
    public/         # Vendored CC0 peeps SVGs, _redirects, _headers
    src/            # Pages, Night Match UI components, API/WS client
  server/           # Express + ws API, DemoSimulator, Drizzle Postgres store, auth
packages/
  contract/         # Frozen PRD §8 Zod schemas shared across server and web
  engine/           # Pure deterministic T20 scoring engine & BallMark descriptors
server.ts           # Root runtime entrypoint (serves API/WS + Vite dev or dist/)
wrangler.jsonc      # Cloudflare Workers Static Assets config for ./dist
```

## Tech choices (and why)

| Choice | Why we chose it |
| --- | --- |
| **npm workspaces monorepo (`apps/web`, `apps/server`, `packages/contract`, `packages/engine`)** | Matches PRD §6 boundaries, keeps pure scoring & frozen Zod contracts cleanly isolated, and lets `apps/web` deploy independently to Cloudflare while `apps/server` runs on any Node 22 host or Docker. |
| **React 19 + Vite 8 + Tailwind CSS v4** | Fast SPA builds, clean component modularity, and Tailwind v4 `@theme` design tokens for our dark-only Night Match UI (`Barlow Condensed`, `DM Sans`, `Noto Sans Devanagari`). |
| **Express + `ws` on Node 22 (`server.ts`)** | Works both single-origin (AI Studio / Docker) and API-only (behind a Cloudflare frontend via `CORS_ORIGINS`), with `ws` (`noServer: true` on `/ws`) for exact buffering, ping heartbeats, and `bufferedAmount` backpressure drops. |
| **PostgreSQL 16 + Drizzle (`drizzle-orm`, `pg`)** | Transactional integrity for `next_seq` (`SELECT ... FOR UPDATE`), `pg_try_advisory_lock` so exactly one demo simulator writes at a time, and safe parameterized SQL for Ask the match. |
| **Motion (`motion`)** | Spring physics for the hero crowd jumps, score plates, and moment callouts while respecting `prefers-reduced-motion`. |
| **`bcryptjs` + `jsonwebtoken`** | Cost-12 password hashing without native addon build failures and stateless 7-day JWT auth enforcing `fan`/`admin` roles server-side per PRD §3. |
| **Vendored CC0 crowd SVGs (`apps/web/public/peeps/`)** | Avoids third-party CDN flakiness, rate limits, and offline failures on the landing hero. |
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

Run tests, type-check, and builds:

```bash
npm test
npm run lint
npm run build       # builds apps/web -> ./dist
npm run build:web   # same build via apps/web/vite.config.ts
```

Docker Compose (runs Postgres 16 + full-stack app; optional `scale` profile adds Redis 7):

```bash
docker compose up --build
```

## Deploying the frontend on Cloudflare

`apps/web` builds to `./dist` with SPA fallback routing (`_redirects` + `wrangler.jsonc`) and cache/security headers (`_headers`).

### Option A — Cloudflare Pages (Git integration)

- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Root directory:** `/` (repo root)
- **Environment variables:**
  - `VITE_API_URL` = `https://<your-api-host>` (no trailing slash)
  - `VITE_WS_URL` = `wss://<your-api-host>` (optional; derived from `VITE_API_URL` if omitted)

### Option B — Cloudflare Workers (Static Assets via Wrangler)

```bash
VITE_API_URL=https://<your-api-host> npm run build
npx wrangler deploy
```

### Backend CORS configuration

When hosting the frontend on Cloudflare separately from `apps/server`, set this environment variable on your backend host (Render, Railway, Fly.io, Cloud Run, etc.):

```env
CORS_ORIGINS=https://your-project.pages.dev,https://your-custom-domain.com
```

Both REST (`/api/*`) and WebSocket (`/ws`) upgrades allow only exact origins listed in `CORS_ORIGINS`. When `VITE_API_URL` and `CORS_ORIGINS` are blank, the app runs single-origin with relative `/api` and `/ws` URLs.

## Non-negotiable engineering rules

1. The score is a pure function of the ordered ball list.
2. Every ball commits to the database before broadcast.
3. The ball path never awaits an LLM.
4. Ask the match answers come from SQL—never LLM-generated numbers.
5. Roles are enforced on the server.
6. The PRD §8 contract is frozen.
