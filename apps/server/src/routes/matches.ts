import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  AdminSimulatorStatusSchema,
  AskRequestSchema,
  AskResponseSchema,
  BallsResponseSchema,
  ChatHistoryResponseSchema,
  ChatMessageSchema,
  ChatPostRequestSchema,
  ChatWsSchema,
  HistoricMatchesResponseSchema,
  LeaderboardResponseSchema,
  MatchesResponseSchema,
  PredictionRecordSchema,
  PredictionRequestSchema,
  SimulateRequestSchema,
  type MatchSummary,
} from '../../../../packages/contract/src/index.ts';
import { foldBalls } from '../../../../packages/engine/src/index.ts';
import { askTheMatch } from '../ai/ask.ts';
import type { AiTextClient } from '../ai/client.ts';
import { optionalAuth, requireAuth, requireRole } from '../auth/middleware.ts';
import type { TokenRevocationStore } from '../auth/service.ts';
import type { MessageBus } from '../bus/index.ts';
import type { MatchStore, StoredMatch } from '../db/index.ts';
import { ChatModerator, UserSlidingWindowLimiter } from '../moderation/index.ts';
import type { DemoSimulator } from '../simulator/demo.ts';
import {
  buildReplayArchivePayload,
  getReplayBySourceId,
  listHistoricSummaries,
} from '../simulator/matches.ts';
import { asyncHandler } from './async.ts';

const SinceQuerySchema = z.object({
  since: z.coerce.number().int().nonnegative().optional().default(0),
  cycle: z.coerce.number().int().positive().optional(),
});

function buildSummary(match: StoredMatch, state: ReturnType<typeof foldBalls>): MatchSummary {
  const activeInn =
    state.currentInnings === 2 && state.innings2 ? state.innings2 : state.innings1;
  const maxBalls = (match.config.maxOvers ?? 20) * 6;
  const inn2 = state.innings2;
  const inn2Started = Boolean(
    inn2 && (inn2.legalBalls > 0 || inn2.runs > 0 || inn2.wickets > 0 || inn2.completed),
  );
  const inInningsBreak = state.innings1.completed && !state.completed && !inn2Started;
  const runsNeeded =
    inn2 && inn2.target !== null && !state.completed
      ? Math.max(0, inn2.target - inn2.runs)
      : null;
  const ballsRemaining =
    inn2 && inn2.target !== null && !state.completed
      ? Math.max(0, maxBalls - inn2.legalBalls)
      : null;

  return {
    id: match.id,
    title: match.title,
    teams: match.teams,
    status: state.completed ? 'completed' : match.status,
    cycle: state.cycle,
    latestSeq: Math.max(match.nextSeq - 1, state.latestSeq),
    innings: activeInn.innings,
    runs: activeInn.runs,
    wickets: activeInn.wickets,
    overs: activeInn.overs,
    runRate: activeInn.runRate,
    target: activeInn.target,
    innings1Score: `${state.innings1.runs}/${state.innings1.wickets}`,
    innings1Overs: state.innings1.overs,
    innings2Score: inn2 ? `${inn2.runs}/${inn2.wickets}` : null,
    innings2Overs: inn2 ? inn2.overs : null,
    runsNeeded,
    ballsRemaining,
    inInningsBreak,
    resultText: state.resultText,
  };
}

export interface MatchesRouterOptions {
  store: MatchStore;
  simulator?: DemoSimulator;
  bus?: MessageBus;
  jwtSecret?: string;
  revokedTokens?: TokenRevocationStore;
  chatModerator?: ChatModerator;
  chatLimiter?: UserSlidingWindowLimiter;
  askLimiter?: UserSlidingWindowLimiter;
  aiClient?: AiTextClient;
  onActivity?: () => void;
}

export function createMatchesRouter(opts: MatchesRouterOptions): Router {
  const { store, simulator, bus, jwtSecret, revokedTokens, aiClient, onActivity } = opts;
  const moderator = opts.chatModerator ?? new ChatModerator();
  const chatLimiter = opts.chatLimiter ?? new UserSlidingWindowLimiter(5, 10_000);
  const askLimiter = opts.askLimiter ?? new UserSlidingWindowLimiter(20, 60_000);
  const router = Router();

  router.get(
    '/matches',
    asyncHandler(async (_req: Request, res: Response) => {
      onActivity?.();
      const list = await store.listMatches();
      const matches = await Promise.all(
        list.map(async (m) => {
          const cycleBalls = await store.getCycleBalls(m.id, m.cycle);
          const state = foldBalls(m.config, cycleBalls, m.cycle);
          return buildSummary(m, state);
        }),
      );
      res.status(200).json(MatchesResponseSchema.parse({ matches }));
    }),
  );

  router.get('/replays', (_req: Request, res: Response) => {
    onActivity?.();
    const replays = listHistoricSummaries();
    res.status(200).json(HistoricMatchesResponseSchema.parse({ replays }));
  });

  router.get('/replays/:sourceId', (req: Request, res: Response) => {
    onActivity?.();
    const sourceId = String(req.params.sourceId);
    const replay = getReplayBySourceId(sourceId);
    if (!replay) {
      res.status(404).json({ error: 'Historic match not found' });
      return;
    }
    res.status(200).json(buildReplayArchivePayload(replay));
  });

  router.get(
    '/matches/:id',
    asyncHandler(async (req: Request, res: Response) => {
      onActivity?.();
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const [cycleBalls, inningsSummaries] = await Promise.all([
        store.getCycleBalls(match.id, match.cycle),
        store.getInningsSummaries(match.id, match.cycle),
      ]);
      const state = foldBalls(match.config, cycleBalls, match.cycle);
      const summary = buildSummary(match, state);

      res.status(200).json({
        match: summary,
        state: {
          matchId: state.matchId,
          title: state.title,
          cycle: state.cycle,
          latestSeq: summary.latestSeq,
          config: match.config,
          currentInnings: state.currentInnings,
          innings1: state.innings1,
          innings2: state.innings2,
          completed: state.completed,
          resultText: state.resultText,
          recentBalls: cycleBalls.slice(-36),
          inningsSummaries,
        },
      });
    }),
  );

  router.get(
    '/matches/:id/balls',
    asyncHandler(async (req: Request, res: Response) => {
      onActivity?.();
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const parsed = SinceQuerySchema.safeParse({
        since: req.query.since,
        cycle: req.query.cycle,
      });
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid query parameters' });
        return;
      }

      const balls = await store.getBallsSince(matchId, parsed.data.since, parsed.data.cycle);
      res.status(200).json(BallsResponseSchema.parse({ balls }));
    }),
  );

  router.get(
    '/matches/:id/leaderboard',
    ...(jwtSecret ? [optionalAuth(jwtSecret, revokedTokens)] : []),
    asyncHandler(async (req: Request, res: Response) => {
      onActivity?.();
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const leaderboard = await store.getLeaderboard(matchId, match.cycle, req.user?.id ?? null);
      res.status(200).json(LeaderboardResponseSchema.parse(leaderboard));
    }),
  );

  router.get(
    '/matches/:id/chat',
    asyncHandler(async (req: Request, res: Response) => {
      onActivity?.();
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const messages = await store.listChatMessages(matchId, 50);
      res.status(200).json(ChatHistoryResponseSchema.parse({ messages }));
    }),
  );

  if (jwtSecret) {
    router.get(
      '/matches/:id/predictions',
      optionalAuth(jwtSecret, revokedTokens),
      asyncHandler(async (req: Request, res: Response) => {
        onActivity?.();
        const matchId = String(req.params.id);
        const match = await store.getMatch(matchId);
        if (!match) {
          res.status(404).json({ error: 'Match not found' });
          return;
        }
        if (!req.user) {
          res.status(200).json({ predictions: [] });
          return;
        }

        const predictions = await store.listUserPredictions(matchId, req.user.id, [
          match.cycle,
          match.cycle + 1,
        ]);
        res.status(200).json({ predictions });
      }),
    );

    router.post(
      '/matches/:id/predictions',
      requireAuth(jwtSecret, revokedTokens),
      asyncHandler(async (req: Request, res: Response) => {
        onActivity?.();
        const matchId = String(req.params.id);
        const parsed = PredictionRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid prediction payload' });
          return;
        }

        const user = req.user!;
        const { innings, over, bucket } = parsed.data;

        const outcome = await store.withMatchLock(matchId, async () => {
          const match = await store.getMatch(matchId);
          if (!match) {
            return { status: 404 as const, error: 'Match not found' };
          }

          const cycleBalls = await store.getCycleBalls(matchId, match.cycle);
          const state = foldBalls(match.config, cycleBalls, match.cycle);
          const maxOvers = match.config.maxOvers ?? 20;

          // PRD §5 M4: When the current over is the final one of a cycle (or cycle ended),
          // a request for innings 1 over 1 targets the next cycle.
          const isFinalOverOfCycle =
            state.completed ||
            (state.currentInnings === 2 &&
              Boolean(state.innings2) &&
              (state.innings2?.currentOverNumber ?? 0) >= maxOvers);

          const targetCycle =
            innings === 1 && over === 1 && isFinalOverOfCycle ? match.cycle + 1 : match.cycle;

          const started = await store.hasBallInOver(matchId, targetCycle, innings, over);
          if (started) {
            return { status: 409 as const, error: 'Over has already started and is locked.' };
          }

          if (targetCycle === match.cycle) {
            if (innings === 1 && state.innings1.completed) {
              return { status: 409 as const, error: 'Innings 1 has already finished.' };
            }
            if (innings === 2 && state.innings2?.completed) {
              return { status: 409 as const, error: 'Innings 2 has already finished.' };
            }
          }

          try {
            const record = await store.createPrediction({
              id: crypto.randomUUID(),
              userId: user.id,
              matchId,
              cycle: targetCycle,
              innings,
              over,
              bucket,
            });
            return { status: 201 as const, record };
          } catch (err) {
            if ((err as Error).message === 'PREDICTION_DUPLICATE') {
              return { status: 409 as const, error: 'You already predicted this over.' };
            }
            throw err;
          }
        });

        if (outcome.status !== 201) {
          res.status(outcome.status).json({ error: outcome.error });
          return;
        }

        res.status(201).json(PredictionRecordSchema.parse(outcome.record));
      }),
    );

    router.post(
      '/matches/:id/chat',
      requireAuth(jwtSecret, revokedTokens),
      asyncHandler(async (req: Request, res: Response) => {
        onActivity?.();
        const matchId = String(req.params.id);
        const match = await store.getMatch(matchId);
        if (!match) {
          res.status(404).json({ error: 'Match not found' });
          return;
        }

        const parsed = ChatPostRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({ error: 'Message must be between 1 and 280 characters.' });
          return;
        }

        const user = req.user!;
        // PRD §5 M5: Sliding window 5/10s per user; rejected attempts count toward limit.
        const rate = await chatLimiter.checkAndRecordAsync(user.id);
        if (!rate.allowed) {
          res.setHeader('Retry-After', String(rate.retryAfterSeconds));
          res.status(429).json({
            error: `You can post again in ${rate.retryAfterSeconds} s.`,
            retryAfterSeconds: rate.retryAfterSeconds,
          });
          return;
        }

        const verdict = await moderator.moderate(parsed.data.text);
        if (!verdict.allowed) {
          res.status(422).json({
            error: verdict.reason ?? 'Not posted: that reads as abuse. Edit and try again.',
          });
          return;
        }

        const saved = await store.createChatMessage({
          id: crypto.randomUUID(),
          matchId,
          userId: user.id,
          name: user.name,
          text: parsed.data.text,
          flags: verdict.flags,
        });

        const wsMsg = ChatWsSchema.parse({
          type: 'chat',
          matchId,
          id: saved.id,
          userId: saved.userId,
          name: saved.name,
          text: saved.text,
          createdAt: saved.createdAt,
        });
        await bus?.publish(matchId, wsMsg);

        res.status(201).json(ChatMessageSchema.parse(saved));
      }),
    );

    router.post(
      '/matches/:id/ask',
      requireAuth(jwtSecret, revokedTokens),
      asyncHandler(async (req: Request, res: Response) => {
        onActivity?.();
        const matchId = String(req.params.id);
        const parsed = AskRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({ error: 'Question must be between 1 and 280 characters.' });
          return;
        }

        const user = req.user!;
        const rate = await askLimiter.checkAndRecordAsync(user.id);
        if (!rate.allowed) {
          res.setHeader('Retry-After', String(rate.retryAfterSeconds));
          res.status(429).json({
            error: `Too many questions right now. Try again in ${rate.retryAfterSeconds} s.`,
            retryAfterSeconds: rate.retryAfterSeconds,
          });
          return;
        }

        if (matchId.startsWith('replay-')) {
          const replay = getReplayBySourceId(matchId.slice('replay-'.length));
          if (!replay) {
            res.status(404).json({ error: 'Historic match not found' });
            return;
          }
          const archive = buildReplayArchivePayload(replay);
          const state = foldBalls(archive.state.config, archive.balls, 1);
          const answer = await askTheMatch(parsed.data.question, state, archive.balls, aiClient);
          res.status(200).json(AskResponseSchema.parse(answer));
          return;
        }

        const match = await store.getMatch(matchId);
        if (!match) {
          res.status(404).json({ error: 'Match not found' });
          return;
        }

        const cycleBalls = await store.getCycleBalls(matchId, match.cycle);
        const state = foldBalls(match.config, cycleBalls, match.cycle);
        const answer = await askTheMatch(parsed.data.question, state, cycleBalls, aiClient);
        res.status(200).json(AskResponseSchema.parse(answer));
      }),
    );

    router.get(
      '/admin/simulator',
      requireAuth(jwtSecret, revokedTokens),
      requireRole('admin'),
      asyncHandler(async (_req: Request, res: Response) => {
        if (!simulator) {
          res.status(404).json({ error: 'Match simulator not found' });
          return;
        }
        await simulator.syncFromStoreIfStale();
        res.status(200).json(AdminSimulatorStatusSchema.parse(simulator.getStatus()));
      }),
    );

    router.post(
      '/matches/:id/simulate',
      requireAuth(jwtSecret, revokedTokens),
      requireRole('admin'),
      asyncHandler(async (req: Request, res: Response) => {
        const matchId = String(req.params.id);
        if (!simulator || matchId !== 'demo') {
          res.status(404).json({ error: 'Match simulator not found' });
          return;
        }

        const parsed = SimulateRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid simulate action' });
          return;
        }

        const { action, replayId, intervalMs } = parsed.data;
        if (action === 'pause') {
          await simulator.pause(true);
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), status: simulator.getStatus() });
          return;
        }
        if (action === 'resume') {
          await simulator.resume();
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), status: simulator.getStatus() });
          return;
        }
        if (action === 'set_speed') {
          if (typeof intervalMs !== 'number') {
            res.status(400).json({ error: 'intervalMs is required for set_speed' });
            return;
          }
          simulator.setSpeed(intervalMs);
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), status: simulator.getStatus() });
          return;
        }
        if (action === 'switch_replay') {
          if (!replayId) {
            res.status(400).json({ error: 'replayId is required for switch_replay' });
            return;
          }
          const ball = await simulator.switchToReplay(replayId);
          if (!ball) {
            res.status(404).json({ error: 'Historic match not found' });
            return;
          }
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), ball, status: simulator.getStatus() });
          return;
        }
        if (action === 'step_over') {
          const ball = await simulator.stepOver();
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), ball, status: simulator.getStatus() });
          return;
        }
        if (action === 'jump_innings_2') {
          const ball = await simulator.jumpToInnings2();
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), ball, status: simulator.getStatus() });
          return;
        }
        if (action === 'restart') {
          const ball = await simulator.restartCycle();
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), ball, status: simulator.getStatus() });
          return;
        }
        if (action === 'next_match') {
          const ball = await simulator.nextMatch();
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), ball, status: simulator.getStatus() });
          return;
        }
        if (action === 'wicket') {
          const ball = await simulator.step(true);
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), ball, status: simulator.getStatus() });
          return;
        }

        const ball = await simulator.step(false);
        res.status(200).json({ ok: true, action, paused: simulator.isPaused(), ball, status: simulator.getStatus() });
      }),
    );
  }

  return router;
}
