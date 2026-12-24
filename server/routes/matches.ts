import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  BallsResponseSchema,
  MatchesResponseSchema,
  SimulateRequestSchema,
  type MatchSummary,
} from '../../packages/contract/src/index.ts';
import { foldBalls } from '../../packages/engine/src/index.ts';
import { requireAuth, requireRole } from '../auth/middleware.ts';
import type { MatchStore, StoredMatch } from '../db/index.ts';
import type { DemoSimulator } from '../simulator/demo.ts';

const SinceQuerySchema = z.object({
  since: z.coerce.number().int().nonnegative().optional().default(0),
});

function buildSummary(match: StoredMatch, state: ReturnType<typeof foldBalls>): MatchSummary {
  const activeInn =
    state.currentInnings === 2 && state.innings2 ? state.innings2 : state.innings1;

  return {
    id: match.id,
    title: match.title,
    teams: match.teams,
    status: match.status,
    cycle: state.cycle,
    latestSeq: Math.max(match.nextSeq - 1, state.latestSeq),
    innings: activeInn.innings,
    runs: activeInn.runs,
    wickets: activeInn.wickets,
    overs: activeInn.overs,
    runRate: activeInn.runRate,
    target: activeInn.target,
  };
}

export interface MatchesRouterOptions {
  store: MatchStore;
  simulator?: DemoSimulator;
  jwtSecret?: string;
  onActivity?: () => void;
}

export function createMatchesRouter(opts: MatchesRouterOptions): Router {
  const { store, simulator, jwtSecret, onActivity } = opts;
  const router = Router();

  router.get('/matches', async (_req: Request, res: Response) => {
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
  });

  router.get('/matches/:id', async (req: Request, res: Response) => {
    onActivity?.();
    const matchId = String(req.params.id);
    const match = await store.getMatch(matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const cycleBalls = await store.getCycleBalls(match.id, match.cycle);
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
      },
    });
  });

  router.get('/matches/:id/balls', async (req: Request, res: Response) => {
    onActivity?.();
    const matchId = String(req.params.id);
    const match = await store.getMatch(matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const parsed = SinceQuerySchema.safeParse({ since: req.query.since });
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid since query parameter' });
      return;
    }

    const balls = await store.getBallsSince(matchId, parsed.data.since);
    res.status(200).json(BallsResponseSchema.parse({ balls }));
  });

  if (jwtSecret) {
    router.post(
      '/matches/:id/simulate',
      requireAuth(jwtSecret),
      requireRole('admin'),
      async (req: Request, res: Response) => {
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

        const { action } = parsed.data;
        if (action === 'pause') {
          await simulator.pause(true);
          res.status(200).json({ ok: true, action, paused: simulator.isPaused() });
          return;
        }
        if (action === 'resume') {
          await simulator.resume();
          res.status(200).json({ ok: true, action, paused: simulator.isPaused() });
          return;
        }
        if (action === 'wicket') {
          const ball = await simulator.step(true);
          res.status(200).json({ ok: true, action, paused: simulator.isPaused(), ball });
          return;
        }

        const ball = await simulator.step(false);
        res.status(200).json({ ok: true, action, paused: simulator.isPaused(), ball });
      },
    );
  }

  return router;
}
