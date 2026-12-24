# Krikbuzz Live: Product Requirements

## 1. Overview

A mobile-first, real-time cricket match centre. Every connected fan sees every ball within 1 second, a returning fan catches up with nothing missing, and fans predict, chat and question the match while it runs.

**Product promise:** the score is never wrong, never silent about being stale, and never waits for AI.

### Success criteria

| Metric | Target |
| --- | --- |
| Ball committed to client receipt (p95, 500 sockets) | < 1,000 ms |
| Missed or duplicated balls after reconnect | 0 |
| Scoreboard mismatch against a replay of stored balls | 0 |
| Numbers in Ask answers not taken from the database | 0 |
| Live feed delay caused by any LLM outage | 0 ms |

### Non-goals
Real match data, video, payments, betting or money of any kind, native apps.

## 2. Non-negotiable engineering rules

1. The score is a **pure function** of the ordered ball list. No counter is edited by hand anywhere.
2. A ball is **committed to the database before** it is broadcast.
3. The ball path never awaits an LLM.
4. The LLM never produces a number that reaches a user from Ask the match.
5. Roles are enforced on the server. The client only hides buttons.
6. The external contract in section 8 is frozen.

## 3. Users and permissions

| Action | Guest | Fan | Admin |
| --- | --- | --- | --- |
| View matches, score, balls, leaderboard, chat history | Yes | Yes | Yes |
| Predict, post chat, ask | No | Yes | Yes |
| Trigger `/simulate` | No | No (403) | Yes |

- Signup **always** creates a fan. A `role` field in the request body is ignored.
- One admin is seeded from `ADMIN_EMAIL` and `ADMIN_PASSWORD`.
- Passwords: argon2id or bcrypt (cost 12). JWT expiry 7 days.

## 4. Pages

| Route | Purpose |
| --- | --- |
| `/` | Landing page with a live mini-scoreboard of `demo` |
| `/matches` | Match list |
| `/m/:id` | Match centre: scoreboard, this over, and tabs for Feed, Predict, Table, Stands (chat), Ask |
| `/login`, `/signup` | Auth; returns the fan to where they were |

Guests can watch. Login is requested only when they try to predict, chat or ask.

## 5. Features and acceptance criteria

### M1 Auth and roles
- Duplicate email returns 409, bad credentials 401, invalid input 400.
- Missing or bad token returns 401; fan calling admin route returns 403.

### M2 Live feed and scoring

| Delivery | Legal ball? | Team runs | Batter runs | Bowler charged | Strike swaps when |
| --- | --- | --- | --- | --- | --- |
| Run off bat | Yes | runs | runs | runs | runs is odd |
| Wide | No | 1 + run | 0 | all | runs actually run is odd |
| No-ball | No | 1 + bat or run | bat runs | 1 + bat runs | runs actually run is odd |
| Bye / leg bye | Yes | runs | 0 | 0 | runs is odd |
| Wicket | Yes unless on wide/no-ball | any completed | as above | wicket credited except run out | new batter takes the dismissed end |

- Ends swap after 6 **legal** balls, in addition to the rules above.
- A no-ball makes the next legal delivery a free hit; only a run out can dismiss.
- Run rate = runs × 6 / legal balls; show 0.00 at zero balls.
- Overs display as `completed.balls` (for example `7.4`).
- Innings ends at 20 overs, 10 wickets, or the target being passed.
- Over numbers are **1-based** in the API.

### M3 Realtime
- `/ws?matchId=demo&since=N` sends all balls with `seq > N` in ascending order, then live ones.
- **Join algorithm (must be implemented exactly):**
  1. Register the socket in the room in `buffering` mode; live balls queue on the socket.
  2. Query balls with `seq > since`.
  3. Send them; remember `lastSent`.
  4. Flush queued balls with `seq > lastSent`; switch to `live`.
- Client keeps `lastSeq`, ignores `seq <= lastSeq`, and on a gap calls `GET /balls?since=lastSeq` before applying newer balls.
- Reconnect with exponential backoff and jitter (0.5 s to 8 s). Reconnect on `online` and `visibilitychange`.
- Ping every 25 s. Drop sockets whose `bufferedAmount` exceeds 1 MB; they resume via `since`.

### M4 Predictions
- Buckets: `0-5`, `6-10`, `11+`, counting all runs in the over including extras.
- Because balls never pause, fans predict the next over **while the current one is being bowled**.
- An over is locked once its first delivery (legal or not) is committed. Late attempts return 409. The lock check and insert run under the same per-match lock the simulator uses.
- Unique key `(match_id, cycle, innings, over, user_id)`; a second attempt returns 409.
- Score when the over ends (six legal balls, or innings end): exact 10, adjacent bucket 3, else 0. Settlement is idempotent.
- `cycle` is the demo loop number, added by the server. When the current over is the final one of a cycle, a request for innings 1 over 1 targets the next cycle.
- Leaderboard: top 50 by points, then exact hits, then earliest to reach the score. Also returns the caller's own rank when authenticated.

### M5 Fan chat
- 1 to 280 characters, rendered as text only.
- Sliding window: 5 messages per 10 s per user, then 429 with `Retry-After`. Rejected messages count.
- Moderation, cheapest first:
  1. Normalise (NFKC, lowercase, strip zero-width characters, collapse repeats, undo common character swaps).
  2. Local blocklist covering English, Hindi and Hinglish.
  3. Cached verdict by hash of the normalised text.
  4. LLM classifier with a 1.5 s timeout, returning strict JSON. User text is passed as data, never as instructions.
- Blocked returns **422** with a plain reason; nothing is stored in the public feed.
- If the LLM is unavailable, the local list decides and the message is flagged `unreviewed` for admins.

### M6a Commentary
One line, at most 140 characters, per ball, generated from that ball's data only.

**Why the obvious approach fails:** at one ball every 2.5 s, one call per ball is up to 34,560 calls a day. Free tiers cannot carry it.

| Layer | When | Cost |
| --- | --- | --- |
| Commentary bank: AI lines pre-generated in batches of 30 for 3 scripted demo matches, committed as `seed/commentary.json` | Demo loop | About 25 calls, once |
| Live batch: one call per over | Admin-simulated or unscripted balls, only while viewers are connected and budget remains | 1 call per 6 balls |
| Deterministic template | Any failure or exhausted budget | 0 |

- The ball is broadcast first; a `commentary` message follows.
- Each line records its source (`ai` or `template`).
- Validate output: reject any line containing a number or player name not present in the ball data.

### M6b Ask the match
The model picks **what to look up**. SQL supplies the answer.

1. A rule-based router handles common questions with no LLM call.
2. Otherwise the LLM returns only `{ "intent": "...", "player": null, "over": null, "innings": null }`, validated against a schema.
3. The server runs a parameterised query and fills a sentence template.
4. `unsupported` returns HTTP 200 with a refusal such as "I can't answer that from this match's data. Try top scorer, best bowler, or runs in over 7."

Intents: `score`, `top_scorer`, `top_wicket_taker`, `batter_stats`, `bowler_stats`, `run_rate`, `required_rate`, `runs_in_over`, `last_wicket`, `boundaries`, `extras`, `partnership`, `unsupported`.

Questions cover the current cycle. Opinions, forecasts, other matches and history are unsupported.

### M7 Product quality
- Works from 320 px wide. No horizontal scroll.
- Every data panel has loading, empty, error and offline states.
- One polite live region announces over ends, wickets, fours and sixes (not every dot ball).
- Full keyboard use, visible focus, proper tab semantics, WCAG AA contrast, `prefers-reduced-motion` respected.
- Colour is never the only signal.

## 6. Demo simulator
- Match id `demo`, T20, two innings, loops forever.
- One delivery every **2.5 s**, with no longer gaps at over or innings breaks.
- Seeded random generator: 3 scripted matches rotate, so every run is reproducible.
- Includes wides, no-balls, free hits, byes, leg byes, run outs and at least one tight chase.
- Original fictional teams and players. No real names or logos.
- `seq` increases forever and never resets between cycles.
- Exactly one writer, held by a Postgres advisory lock.
- On restart, rebuild state from stored balls and continue.
- Keep the last 10 cycles of balls; prune older ones.
- `/simulate` accepts `{ "action": "step" | "pause" | "resume" | "wicket" }` for admins. Pause auto-resumes after 60 s.

## 7. Architecture

```mermaid
flowchart LR
  SIM[Simulator] -->|commit| DB[(Postgres)]
  SIM -->|publish| BUS{{Bus: in-memory or Redis}}
  BUS --> WS1[WS hub]
  WS1 --> FAN[Fans]
  BUS --> JOB[Commentary and settlement workers]
  JOB --> DB
  JOB --> BUS
  API[REST API] --> DB
  API --> LLM[LLM provider chain]
  JOB --> LLM
```

**Stack:** TypeScript monorepo; Node, Fastify, `ws`; Postgres with Drizzle; Zod shared between server and client; React, Vite, Tailwind; Vitest; Docker Compose.

```
apps/server   apps/web   packages/engine (pure scoring)   packages/contract (Zod types)
```

One service serves both the API and the built web app (single origin).

## 8. External contract

| Method and path | Auth | Body | Success |
| --- | --- | --- | --- |
| `GET /api/health` | None | | `{ "status": "ok" }` |
| `POST /api/auth/signup` | None | `{email,password,name}` | `{ token, user }` |
| `POST /api/auth/login` | None | `{email,password}` | `{ token, user }` |
| `GET /api/matches` | None | | match list including `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | None | | `{ "balls": [...] }` |
| `WS /ws?matchId=&since=` | None | | JSON messages |
| `POST /api/matches/:id/predictions` | Fan | `{innings, over, bucket}` | 201 |
| `GET /api/matches/:id/leaderboard` | Optional | | ranked rows |
| `POST /api/matches/:id/chat` | Fan | `{text}` | 201; 422 abuse; 429 rate |
| `POST /api/matches/:id/ask` | Fan | `{question}` | `{ "answer": "..." }` |
| `POST /api/matches/:id/simulate` | Admin | `{action}` optional | 200 |

Additional: `GET /api/matches/:id` (state snapshot), `GET /api/matches/:id/chat`.

### WebSocket messages

```json
{ "type": "ball", "seq": 1042, "matchId": "demo", "cycle": 4, "innings": 1, "over": 7, "ballInOver": 3, "legal": true, "batter": "A. Rane", "nonStriker": "K. Iyer", "bowler": "S. Dutt", "runsBat": 4, "extraType": null, "extraRuns": 0, "wicket": null, "commentary": null, "ts": "..." }
```

Other types: `commentary` (uses `ballSeq`, never `seq`), `over_settled`, `leaderboard`, `chat`, `presence`, `innings_summary`.

## 9. Data model

| Table | Key fields | Constraints and indexes |
| --- | --- | --- |
| users | id, email, password_hash, name, role | unique lower(email) |
| matches | id, teams, status, cycle, next_seq | |
| balls | match_id, seq, cycle, innings, over, ball_in_over, delivery fields | PK (match_id, seq); index (match_id, cycle, innings, over) |
| commentary | match_id, ball_seq, text, source | PK (match_id, ball_seq) |
| predictions | user_id, match_id, cycle, innings, over, bucket, points | unique (match_id, cycle, innings, over, user_id) |
| chat_messages | id, match_id, user_id, text, flags, created_at | index (match_id, created_at) |

`next_seq` is incremented in the same transaction that inserts the ball, with the match row locked.

## 10. AI provider layer
One interface, `complete({task, schema, timeoutMs})`, with an ordered chain from environment variables (Gemini, Groq, OpenRouter, then local fallback). Model ids are configuration, never hard-coded. Each provider has a daily budget counter and a circuit breaker that opens on 429. Priority when budget is low: moderation, then Ask, then commentary.

## 11. Security
Zod validation on every input, parameterised queries, auth rate limit (10 per minute per IP), WebSocket message size limit, secrets only in environment variables, no user text in LLM system prompts, security headers.

## 12. Testing

| Level | Must cover |
| --- | --- |
| Engine unit | Every row of the M2 table, over end, free hit, all out, chase end |
| Property | Folding balls one at a time equals folding all at once |
| Integration | Contract endpoints, role checks, prediction lock race, double settlement, rate limit |
| Realtime | Kill and resume sockets under load; assert contiguous seq |
| Load | 500 sockets, p95 under 1 s |
| AI | Provider down; prompt injection in chat and Ask; unanswerable questions |

## 13. Delivery phases

| Phase | Output | Exit check |
| --- | --- | --- |
| 0 | Repo, tooling, contract types, health | Health returns ok in Docker |
| 1 | Engine and tests | All scoring tests pass |
| 2 | DB, simulator, balls API, WebSocket resume | Reconnect test passes |
| 3 | Auth, roles, match centre UI, landing | Usable on a phone |
| 4 | Predictions and chat | Lock and rate tests pass |
| 5 | Commentary, Ask, moderation | Works with all LLM keys removed |
| 6 | States, accessibility, load test, deploy, README | All section 1 targets met |
| 7 | Redis two-instance, innings summary | Ball on instance A reaches fan on B |
| 8 | PWA offline scorecard, wicket push, voice | Only after phases 0 to 6 pass |

## 14. Stretch features
- **G1:** Redis pub/sub bus, Redis rate limiter, advisory lock keeps one simulator. Demo with local Redis in Compose; a looping demo would exceed a small hosted free allowance.
- **G2:** At innings end, compute 3 highlights in SQL; the LLM only phrases them.
- **PWA:** cache app shell and last scorecard, clearly stamped with its time.
- **Push:** opt-in wicket alerts, at most one per 5 minutes on the demo. On iPhone, web push needs the app added to the home screen.
- **Voice:** browser speech recognition, feature-detected; the text box always remains.

## 15. Deployment and risks

| Risk | Mitigation |
| --- | --- |
| Render free web services sleep after 15 idle minutes and take about a minute to wake | Use a health ping during the evaluation window, or a paid instance |
| Neon free gives 100 CU-hours a month; a simulator writing nonstop uses about 182 at 0.25 CU | Keep it awake only for the evaluation window, pause the simulator after 30 idle minutes (resume on any request), or run Postgres on your own VM |
| Free LLM limits are small and change often | Commentary bank, rule router, caches, fallbacks |
| Spec says "always-live" but idle pause exists | Make it a flag, `DEMO_IDLE_PAUSE=false` for judging |

## 16. Assumptions to confirm with the spec owner
1. Overs in the prediction body are 1-based.
2. "3 for the next one" means either adjacent bucket.
3. Ask and chat require a token.
4. Pre-generated AI commentary for the scripted demo is acceptable.

## 17. Definition of done
All mandatory criteria pass automated tests; the app works with every LLM key removed; README covers setup, architecture, decisions and limits; a public URL and seeded admin instructions are provided.
