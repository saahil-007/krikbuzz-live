# Krikbuzz Live — Progress

## Done
- **Phase 0 (Repo, tooling, contract types, health):**
  - Updated `metadata.json`, `apps/web/index.html`, `.env.example`, and `apps/web/src/index.css` (Night Match tokens).
  - Installed `zod`, `motion`, `drizzle-orm`, `pg`, `@types/pg`, `ws`, `@types/ws`.
  - Added frozen PRD §8 schemas in `packages/contract/src/` (`contract.test.ts`).
  - Added `apps/server/src/config.ts`, `apps/server/src/app.ts` (`GET /api/health`), `server.ts`, `Dockerfile`, `docker-compose.yml`, and `README.md`.
- **Phase 1 (Pure scoring engine & Hero landing):**
  - Wrote `packages/engine/src/score.test.ts` before `score.ts` covering all PRD §5 M2 rules, free hits, innings end, ties, property folding, and DESIGN.md §7 `BallMark` descriptors.
  - Implemented `packages/engine/src/` (`types.ts`, `score.ts`, `marks.ts`, `index.ts`).
  - Vendored 12 CC0 crowd SVGs into `apps/web/public/peeps/` and mounted viewport-fit `CricketCrowdHero`.
- **Phase 2 (DB schema, simulator, balls API, WebSocket resume):**
  - Defined Drizzle PostgreSQL schema (`apps/server/src/db/schema.ts`) for all 6 PRD §9 tables (`users`, `matches`, `balls`, `commentary`, `predictions`, `chat_messages`).
  - Implemented `PgMatchStore` (`apps/server/src/db/pg-store.ts`) with transactional `next_seq` (`SELECT ... FOR UPDATE`), `pg_try_advisory_lock`, idempotent schema initialization, and cycle pruning, plus `MemoryMatchStore` when `DATABASE_URL` is unset.
  - Built 3-match seeded T20 `DemoSimulator` (`apps/server/src/simulator/`) generating a delivery every 2.5 s with restart replay, tight chases, extras, and 10-cycle pruning.
  - Added `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`, and `/ws` hub implementing the exact 4-step PRD §5 M3 join algorithm, 25 s heartbeat, and 1 MB slow-socket drop.
  - Passed `apps/server/src/phase2.test.ts` covering advisory lock, restart replay, cycle pruning, REST `since`, and WS kill/reconnect.
- **Phase 3 (Auth, roles, admin `/simulate`, Match Centre UI & pages):**
  - Implemented cost-12 `bcryptjs` hashing, 7-day `jsonwebtoken` auth, `POST /api/auth/signup` (always `fan`), `POST /api/auth/login`, `GET /api/auth/me`, rate limiting (10/min/IP), seeded admin login, and role-enforced `POST /api/matches/:id/simulate` (`step` | `pause` | `resume` | `wicket`).
  - Updated Hero layout per user design requests (live scoreboard under headline/lead, scroll-triggered sticky CTAs, dynamic tall-not-big crowd anchored flush to hero bottom).
  - Built Night Match UI components (`Scorebox`, `PlateDigit`, `OverRail`, `BallMark`, `ReadTheMarksKey`, `Shutter`, `TopNav`, `PredictSlots`, `StandsList`, `AskSheet`) and pages (`/`, `/matches`, `/m/:id`, `/login`, `/signup`).
  - Added `apps/server/src/phase3.test.ts` covering signup, login, JWT verification, role checks, simulator actions, and auth rate limiting.
- **Monorepo & Cloudflare frontend readiness:**
  - Organized into npm workspaces: `apps/web`, `apps/server`, `packages/contract`, `packages/engine`.
  - Added `apps/web/vite.config.ts`, `wrangler.jsonc`, `apps/web/public/_redirects`, `apps/web/public/_headers`, `apps/web/src/lib/api.ts` (`VITE_API_URL` / `VITE_WS_URL`), and strict `CORS_ORIGINS` allowlist on Express API + WebSocket upgrades.
  - Cleaned `.gitignore` and untracked temporary screenshots so the repository is push-ready.

- **Phase 4 (Predictions, Leaderboard & Stands Fan Chat):**
  - Implemented pure bucket/scoring/target helpers (`packages/engine/src/predictions.ts`) with full unit coverage (`packages/engine/src/predictions.test.ts`).
  - Added prediction locking under `withMatchLock`, cycle rollover `{ innings: 1, over: 1 } -> cycle + 1`, idempotent over-end settlement emitting `over_settled` + `leaderboard` WS events, and top-50 + pinned `me` leaderboard queries across `MemoryMatchStore` and `PgMatchStore`.
  - Built normalized local English/Hindi/Hinglish abuse moderation + cached hash verdicts + unreviewed fallback and 5/10 s per-user sliding-window rate limiter counting rejected attempts (`POST`/`GET /api/matches/:id/chat` + live WS `chat`).
  - Wired `PredictSlots`, `Leaderboard`, and `StandsList` cleanly in `MatchCentre` and `Landing` with Night Match empty/locked/error/settled states.
  - Added `apps/server/src/phase4.test.ts` covering lock races, double settlement, cycle rollover, leaderboard tie-breakers/pinning, moderation, and rate limits.

- **Phase 5 (AI commentary, LLM moderation, Ask the match, and G2 innings summary):**
  - Added server-side Gemini Interactions API client (`apps/server/src/ai/client.ts`) defaulting to `gemini-helium` (`@google/genai`), with daily per-provider budget cap (`AiBudgetTracker`), timeout guards, optional Groq/OpenRouter OpenAI-compatible fallbacks, and `createLlmModerationClassifier` wired into `ChatModerator`.
  - Added idempotent `krikbuzz.commentary` persistence (`saveCommentary` + LEFT JOIN reads on `getBallsSince`/`getCycleBalls`) across `MemoryMatchStore` and `PgMatchStore`.
  - Built non-blocking per-ball commentary and 3-highlight innings summaries (`apps/server/src/ai/commentary.ts`) wired into `DemoSimulator` without awaiting LLMs on the live ball path; broadcasts `commentary` (`ballSeq`, no `seq`) and `innings_summary` WS events with instant template fallbacks.
  - Built grounded 13-intent "Ask the match" router and deterministic stats engine (`apps/server/src/ai/ask.ts`) exposed via auth-protected `POST /api/matches/:id/ask`, never inventing numbers and cleanly refusing unsupported or unknown queries.
  - Wired `AskSheet.tsx`, `useMatchFeed.ts`, and `MatchCentre.tsx` to live API/WS events, plus Escape-key close and `innings_summary` highlight cards.
  - Added `apps/server/src/phase5.test.ts` (42/42 tests passing) and verified live end-to-end on Neon PostgreSQL and headless Chromium (`Errors: 0, Warnings: 0`).

- **G1 & Bonus features (Redis pub/sub, Offline PWA scorecard, Wicket alerts, Voice Ask):**
  - Added `RedisBus` (`apps/server/src/bus/redis.ts`) using `ioredis` pub/sub and `createMessageBus(config.REDIS_URL)` automatic switching (`InMemoryBus` fallback when unset); wired in `server.ts` with 2-instance fan-out unit tests (`apps/server/src/bonus.test.ts`).
  - Configured `vite-plugin-pwa` (both `vite.config.ts` and `apps/web/vite.config.ts`) with Web App Manifest, Workbox `NetworkFirst` scorecard caching, crisp generated PNG icons (`192`, `512`, `maskable`, `180` apple-touch-icon), in-app `PWAInstallButton`, and `localStorage` offline scorecard hydration in `useMatchFeed.ts`.
  - Upgraded Scorebox alerts toggle to trigger browser/ServiceWorker wicket notifications (`Notification` API) with opt-in persistence.
  - Added Web Speech API voice input microphone button to `AskSheet.tsx` with auto-submit and progressive fallback.
  - 44/44 tests passing, build & lint clean, and live Chromium check verified (`Errors: 0, Warnings: 0`).

- **Milestone Alerts, Full Scorecard, Slidable Overs, Bottom Bar & Real-Time Ask:**
  - Added pure `detectMilestones` helper (`apps/web/src/lib/milestones.ts` + `milestones.test.ts`) for wickets, batter 50/100, bowler 3-fer/5-fer, team milestones (50–250), and innings end / match result, deduplicated strictly once via `sessionStorage`-backed `Set` in `Scorebox.tsx` (non-sticky instance only) with in-app toast + OS/ServiceWorker notifications.
  - Added full responsive `Scorecard.tsx` (batting R/B/4s/6s/SR/dismissal, extras breakdown, total, bowling O/R/W/Econ, partnership, last wicket, Innings 1/2 switcher) accessible via desktop `Live feed | Scorecard` tabs and mobile `Card` bottom bar tab.
  - Upgraded `OverRail.tsx` to a horizontal `snap-x snap-mandatory` over-by-over ball carousel with `‹`/`›` controls, `Live` jump button, and scroll preservation when inspecting past overs.
  - Added fixed mobile `BottomNav.tsx` (`Feed`, `Card`, `Predict`, `Table`, `Stands`, `Ask`) with safe-area padding.
  - Switched `apps/server/src/ai/ask.ts` to local-first deterministic routing + immediate off-topic refusal (LLM router only for ambiguous queries, 2.5 s timeout), and upgraded `AskSheet.tsx` into a multi-turn Q&A thread with intent badges, Clear button, expanded chips, and auto-scroll.
  - 47/47 tests passing, build & lint clean, and desktop/mobile Playwright checks clean (`scrollWidth: 390 === innerWidth: 390`, `Errors: 0, Warnings: 0`).

- **Authentic Cricsheet Historic T20 World Cup Replays:**
  - Added `scripts/convert-cricsheet.ts` converter with strict `foldBalls()` self-validation for runs, wickets, legal balls, and final match results.
  - Bundled 4 validated T20 World Cup classics (~180 KB total) in `apps/server/src/simulator/replays/` (CC BY 3.0 via Cricsheet): Pakistan vs India 2022 MCG (`159/8` vs `160/6`), India vs South Africa 2024 Final (`176/7` vs `169/8`), Pakistan vs England 2022 Final (`137/8` vs `138/5`), and India vs Australia 2024 (`205/5` vs `181/7`).
  - Wired `HISTORIC_REPLAYS` & `getReplayForCycle` in `apps/server/src/simulator/matches.ts` (`node:fs` loader safe for Node native type-stripping) and upgraded `DemoSimulator` to replay real deliveries ball-by-ball with 12 s innings-break pause, automatic rollover off stale synthetic cycles on restart, and clean `forceWicket` divergence fallback.
  - Added `apps/server/src/replay.test.ts` (49/49 tests passing), verified live replay (`Pakistan vs England`, `BA Stokes` opening over to `Mohammad Rizwan` & `Babar Azam`) in Chromium (`Errors: 0, Warnings: 0`).

- **Live & Historic `/matches` Browser, Archive View & Expanded Admin Controls:**
  - Extended `packages/contract/src/match.ts` (`SimulateActionSchema`, `HistoricMatchSummarySchema`, `AdminSimulatorStatusSchema`) and added `GET /api/replays`, `GET /api/replays/:sourceId`, archive `POST /api/matches/replay-:sourceId/ask`, and admin-only `GET /api/admin/simulator` plus expanded `POST /api/matches/:id/simulate` actions (`step`, `step_over`, `wicket`, `pause`, `resume`, `jump_innings_2`, `next_match`, `restart`, `switch_replay`, `set_speed`).
  - Upgraded `/apps/web/src/pages/Matches.tsx` with `All` / `Live` / `Historic` filter tabs, Live Now card, 4 Cricsheet T20WC classic archive cards with final two-innings scores and `View scorecard →` links, cleaned venue strings, and admin-only `Play live` + `AdminControlBar`.
  - Added read-only historic archive support in `useMatchFeed.ts`, `Shutter.tsx` (`Final · Archive`), `Scorebox.tsx`, and `MatchCentre.tsx` (defaulting to Scorecard with both innings, slidable `OverRail`, ball-by-ball feed, and grounded Ask the match) plus shared `AdminControlBar` on `/m/demo`.
  - Verified with 50/50 tests (`npm test`), clean `compile_applet` + `lint_applet`, and desktop/mobile Chromium checks (`scrollWidth: 390 === innerWidth: 390`, `Errors: 0, Warnings: 0`).

- **Always-Accessible `/matches` Navigation & Dual-Innings Flow Polish:**
  - Exposed `/matches` across every viewport: added `Matches` link in `Hero.tsx` header, removed `hidden sm:flex` in `TopNav.tsx` so mobile header always shows `Matches`, added `All matches` link on `Landing.tsx`, and rendered `← All matches` + live innings phase bar on both live `/m/demo` and archive `/m/replay-*` inside `MatchCentre.tsx`.
  - Extended `MatchSummarySchema` (`innings1Score`/`Overs`, `innings2Score`/`Overs`, `runsNeeded`, `ballsRemaining`, `inInningsBreak`, `resultText`) in contract, server `buildSummary`, archive payloads, and live `useMatchFeed` updates (storing up to 260 live balls).
  - Upgraded `Scorebox.tsx`, `Matches.tsx` Live Now card, `Scorecard.tsx`, and `MatchCentre.tsx` feed to display **both teams' scores** in all states (`Innings 1` / `Yet to bat`, `Innings break` banner, `Innings 2 · Chase` equation `need X runs from Y balls`, and `Final` result), plus `Inn 1` / `Inn 2` switchers for both `OverRail` and the ball-by-ball feed.
  - Verified with 50/50 tests, clean `compile_applet` + `lint_applet`, and desktop/mobile Chromium checks (`scrollWidth: 390 === innerWidth: 390`, `Errors: 0, Warnings: 0`).

- **Natural "Ask the match" Analyst & Grounded Win Outlook:**
  - Upgraded `apps/server/src/ai/ask.ts` (keeping the 13 frozen `AskIntent`/`AskRouterOutputSchema` intents untouched, adding optional `label` on `AskResponseSchema`) with warm conversational replies (`hi`, `hello`, `thanks`, `help`), calibrated data-backed win chances / projected score / innings-break outlook (`computeWinAssessment`), balanced 3-over momentum analysis (`buildMomentumReply` / `getRecentForm`), grounded `aiClient.generateText` analyst commentary for open-ended match questions (with automatic momentum fallback when no LLM provider is configured), and polite non-irritating replies for external/weather queries.
  - Updated `apps/web/src/components/AskSheet.tsx` with `Win chances?` & `Momentum?` chips, dynamic response labels, calmer `Match desk` badge styling, and friendlier analyst copy.
  - Added and updated tests in `apps/server/src/phase5.test.ts` (51/51 passing), verified live responses across both `/m/demo` and `/m/replay-1298150`, and checked the rendered `AskSheet` dialog in headless Chromium (`Errors: 0, Warnings: 0`).

- **Deep Audit Refinements & Hardening:**
  - Backend reliability & hardening: added `asyncHandler` + Express global JSON error middleware (`400` malformed JSON, `500` clean `/api` errors), attached `error` listeners on `PgMatchStore` pool & advisory lock client, capped in-memory moderation cache / rate-limiter buckets, added `20/min` per-user `/ask` limiter, bounded WS `'buffering'` client queue (`1000` msgs), cleared `inningsBreakUntil` reliably when advancing to innings 2, and routed completed-match `"who won?"` / `"result?"` Ask queries directly to `Final Result`.
  - Frontend feed, UX & safety: resynchronized live cycle rollovers (`syncCycleSnapshot`) cleanly with buffered WS events and refreshed offline scorecard cache at over ends / match completion; preserved `OverRail` scroll position when inspecting earlier overs; fixed free-hit non-dismissal milestone false alerts; sanitized `returnTo` redirects (`sanitizeReturnTo`); paused Hero `requestAnimationFrame` loop when hidden or offscreen; added 10s visible-tab refresh on `/matches`; auto-focused `#ask-input` on `AskSheet` open.
  - Added `apps/server/src/audit.test.ts` and expanded `apps/web/src/lib/milestones.test.ts` (56/56 tests passing), verified clean `compile_applet` + `lint_applet`, and inspected live desktop/mobile views & Ask Q&A in Chromium (`Errors: 0, Warnings: 0`).
- **Full Contract, M1–M7, G1–G2 & Edge-Case Audit (Complete):**
  - Persisted G2 3-highlight `innings_summary` rows across `MemoryMatchStore`, `PgMatchStore` (`krikbuzz.innings_summaries`), `DemoSimulator`, `/api/matches/:id`, and `/api/replays/:sourceId`, and displayed summary cards cleanly across both Feed and Scorecard views.
  - Hardened G1 multi-instance consistency (`DemoSimulator.syncFromStoreIfStale` + `MatchStore.advanceMatchCycle` + `syncedNextSeq`) and fixed `createInningsState` `requiredRate` calculation for non-20 `maxOvers` configs.
  - Hardened client gap-fill (`pendingGapBallsRef` sequential drain), `?cycle=` scoped boot/rollover fetching (keeping unfiltered `/balls?since=<seq>` contract intact), 320-ball offline `localStorage` scorecard caching + Workbox `runtimeCaching` regex across both Vite configs, and `OverRail` default innings during innings break.
  - Hardened `askTheMatch` strict grounding (out-of-range over bounds, unrecorded telemetry/broadcast metrics, and missing player `unsupported` consistency) plus model-aware Gemini `thinking_level` handling in `ai/client.ts`.
  - Passed 61/61 tests (`npm test`), clean `compile_applet` + `lint_applet`, and verified live desktop (`1440x900`) & mobile (`390x844`) views, Ask drawer, `/matches`, and `/m/replay-1298150` in headless Chromium (`Errors: 0, Warnings: 0`).
- **Max-Score Scale, Security, AI Guardrail & 50-Client Benchmark Hardening (Complete):**
  - Eliminated $O(N^2)$ WS presence storms via debounced per-room presence broadcasts (`presenceDebounceMs`) and eliminated $O(N)$ redundant `JSON.stringify` allocations per room broadcast (`sendRawSafe`).
  - Added Redis-backed sliding-window rate limiters (`UserSlidingWindowLimiter.checkAndRecordAsync` across chat `5/10s`, ask `20/min`, and auth `10/min/IP`), shared Redis moderation cache (`ChatModerator` 24h TTL), and `jti` JWT revocation (`POST /api/auth/logout` + `TokenRevocationStore` wired in frontend and backend).
  - Added post-LLM numeric grounding validation (`hasOnlyGroundedNumbers` in `apps/server/src/ai/ask.ts`) so open-ended LLM text can never leak unverified stats.
  - Added automated 50-client WS `<1s` fan-out + 15-client staggered reconnect catch-up benchmark, debounced presence test, AI hallucination filter test, and Redis revocation/limiter/moderation cache tests (`65/65` passing).

## Next
- Set `REDIS_URL` on your backend host if running 2+ horizontally scaled instances.

## Open Questions / Manual Needs
- Set `DATABASE_URL` in your backend secrets (e.g., Neon or Supabase Postgres URI) so data persists to PostgreSQL instead of the in-memory store.
- Set `JWT_SECRET` (min 16 chars), `ADMIN_EMAIL`, and `ADMIN_PASSWORD` on your backend host before deploying to production.
- On Cloudflare, set `VITE_API_URL` (and optionally `VITE_WS_URL`), and set matching `CORS_ORIGINS` on the backend host.
