import {
  CommentaryWsSchema,
  InningsSummaryWsSchema,
  LeaderboardWsSchema,
  OverSettledWsSchema,
  type BallEvent,
  type ExtraType,
  type Wicket,
  type WicketType,
} from '../../../../packages/contract/src/index.ts';
import {
  applyBall,
  computeOverRuns,
  createInitialMatchState,
  foldBalls,
  hasOverEnded,
  type EngineMatchState,
  type InningsState,
} from '../../../../packages/engine/src/index.ts';
import type { AiTextClient } from '../ai/client.ts';
import { generateBallCommentary, generateInningsSummary } from '../ai/commentary.ts';
import type { MessageBus } from '../bus/index.ts';
import type { CommitBallInput, MatchStore } from '../db/index.ts';
import {
  HISTORIC_REPLAYS,
  getMatchConfigForCycle,
  getReplayBySourceId,
  getReplayForCycle,
  getReplayIndexBySourceId,
  type ReplayMatch,
} from './matches.ts';

// Deterministic Mulberry32 PRNG keyed by cycle + ball step so every scripted run is reproducible.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DemoSimulatorOptions {
  matchId?: string;
  intervalMs?: number;
  idlePauseEnabled?: boolean;
  idleTimeoutMs?: number;
  pauseAutoResumeMs?: number;
  inningsBreakMs?: number;
  aiClient?: AiTextClient;
}

export class DemoSimulator {
  private readonly matchId: string;
  private intervalMs: number;
  private readonly idlePauseEnabled: boolean;
  private readonly idleTimeoutMs: number;
  private readonly pauseAutoResumeMs: number;
  private readonly inningsBreakMs: number;
  private readonly aiClient?: AiTextClient;

  private readonly store: MatchStore;
  private readonly bus: MessageBus;
  private state!: EngineMatchState;
  private timer: NodeJS.Timeout | null = null;
  private pauseResumeTimer: NodeJS.Timeout | null = null;
  private paused = false;
  private running = false;
  private activeViewers = 0;
  private lastActivityAt = Date.now();
  private stepCount = 0;
  private divergedFromReplay = false;
  private activeReplaySourceId: string | null = null;
  private inningsBreakUntil = 0;
  private syncedNextSeq = 1;
  private readonly settledOverKeys = new Set<string>();
  private readonly summarizedInningsKeys = new Set<string>();
  private readonly pendingBackground = new Set<Promise<void>>();

  constructor(
    store: MatchStore,
    bus: MessageBus,
    opts: DemoSimulatorOptions = {},
  ) {
    this.store = store;
    this.bus = bus;
    this.matchId = opts.matchId ?? 'demo';
    this.intervalMs = opts.intervalMs ?? 2500;
    this.idlePauseEnabled = opts.idlePauseEnabled ?? false;
    this.idleTimeoutMs = opts.idleTimeoutMs ?? 30 * 60 * 1000;
    this.pauseAutoResumeMs = opts.pauseAutoResumeMs ?? 60 * 1000;
    this.inningsBreakMs = opts.inningsBreakMs ?? 12 * 1000;
    this.aiClient = opts.aiClient;
  }

  async init(): Promise<void> {
    const initialCfg = getMatchConfigForCycle(1);
    const match = await this.store.ensureMatch({
      id: this.matchId,
      title: initialCfg.title,
      teams: [initialCfg.innings1.team, initialCfg.innings2.team],
      config: initialCfg,
      status: 'live',
      cycle: 1,
    });

    const cycleCfg = match.config ?? getMatchConfigForCycle(match.cycle);
    const existingBalls = await this.store.getCycleBalls(this.matchId, match.cycle);

    // Match persisted replay by title so admin-selected replays survive restarts seamlessly.
    const matchedReplay = HISTORIC_REPLAYS.find((r) => r.config.title === cycleCfg.title) ?? null;
    this.activeReplaySourceId = matchedReplay?.sourceId ?? null;

    // If persisted balls belong to an older synthetic lineup (pre-replay), roll cleanly to a fresh replay cycle.
    const knownBatters = new Set([
      ...cycleCfg.innings1.battingOrder,
      ...cycleCfg.innings2.battingOrder,
    ]);
    const isLegacySynthetic =
      !matchedReplay && HISTORIC_REPLAYS.length > 0 && existingBalls.length > 0;
    const mismatchedLineup =
      existingBalls.length > 0 && !knownBatters.has(existingBalls[0]!.batter);

    this.state = foldBalls(cycleCfg, existingBalls, match.cycle);
    this.syncedNextSeq = match.nextSeq;
    this.stepCount = existingBalls.length;
    this.divergedFromReplay = false;
    this.inningsBreakUntil = 0;

    if (isLegacySynthetic || mismatchedLineup || this.state.completed) {
      await this.startNextCycle();
    }
  }

  private resolveActiveReplay(cycle: number): ReplayMatch | null {
    if (this.activeReplaySourceId) {
      const override = getReplayBySourceId(this.activeReplaySourceId);
      if (override) return override;
    }
    return getReplayForCycle(cycle);
  }

  getState(): EngineMatchState {
    return this.state;
  }

  isPaused(): boolean {
    return this.paused;
  }

  getStatus() {
    const activeReplay = this.resolveActiveReplay(this.state.cycle);
    return {
      matchId: this.matchId,
      title: this.state.title,
      cycle: this.state.cycle,
      latestSeq: this.state.latestSeq,
      paused: this.paused,
      intervalMs: this.intervalMs,
      activeSourceId: activeReplay?.sourceId ?? null,
      divergedFromReplay: this.divergedFromReplay,
      inInningsBreak: Date.now() < this.inningsBreakUntil,
      activeViewers: this.activeViewers,
    };
  }

  async syncFromStoreIfStale(): Promise<void> {
    const match = await this.store.getMatch(this.matchId);
    if (!match) return;

    this.paused = match.status === 'paused';

    if (
      match.cycle === this.state.cycle &&
      match.nextSeq === this.syncedNextSeq &&
      match.title === this.state.title
    ) {
      return;
    }

    const cycleCfg = match.config ?? getMatchConfigForCycle(match.cycle);
    const cycleBalls = await this.store.getCycleBalls(this.matchId, match.cycle);
    const matchedReplay = HISTORIC_REPLAYS.find((r) => r.config.title === cycleCfg.title) ?? null;
    this.activeReplaySourceId = matchedReplay?.sourceId ?? null;
    this.state = foldBalls(cycleCfg, cycleBalls, match.cycle);
    this.syncedNextSeq = match.nextSeq;
    this.stepCount = cycleBalls.length;
    this.divergedFromReplay = false;
    this.settledOverKeys.clear();
    this.summarizedInningsKeys.clear();
    if (this.state.currentInnings === 2) {
      this.inningsBreakUntil = 0;
    }
  }

  setSpeed(intervalMs: number): number {
    this.intervalMs = Math.max(500, Math.min(10_000, Math.round(intervalMs)));
    if (this.running && this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      this.scheduleNextTick();
    }
    return this.intervalMs;
  }

  setViewerCount(viewers: number): void {
    this.activeViewers = viewers;
    if (viewers > 0) {
      this.noteActivity();
    }
  }

  noteActivity(): void {
    this.lastActivityAt = Date.now();
    if (this.paused && this.idlePauseEnabled && !this.pauseResumeTimer) {
      void this.resume();
    }
  }

  async start(): Promise<boolean> {
    if (this.running) return true;
    const acquired = await this.store.tryAcquireSimulatorLock();
    if (!acquired) {
      console.log('[simulator] Another writer holds the advisory lock; staying passive.');
      return false;
    }
    this.running = true;
    this.scheduleNextTick();
    return true;
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.pauseResumeTimer) {
      clearTimeout(this.pauseResumeTimer);
      this.pauseResumeTimer = null;
    }
    await this.flushBackgroundTasks();
    await this.store.releaseSimulatorLock();
  }

  async flushBackgroundTasks(): Promise<void> {
    while (this.pendingBackground.size > 0) {
      await Promise.allSettled(Array.from(this.pendingBackground));
    }
  }

  async pause(autoResume = true): Promise<void> {
    this.paused = true;
    await this.store.updateMatchStatus(this.matchId, 'paused');
    if (this.pauseResumeTimer) {
      clearTimeout(this.pauseResumeTimer);
      this.pauseResumeTimer = null;
    }
    if (autoResume) {
      this.pauseResumeTimer = setTimeout(() => {
        this.pauseResumeTimer = null;
        void this.resume();
      }, this.pauseAutoResumeMs);
      this.pauseResumeTimer.unref?.();
    }
  }

  async resume(): Promise<void> {
    this.paused = false;
    if (this.pauseResumeTimer) {
      clearTimeout(this.pauseResumeTimer);
      this.pauseResumeTimer = null;
    }
    this.lastActivityAt = Date.now();
    await this.store.updateMatchStatus(this.matchId, 'live');
  }

  async step(forceWicket = false): Promise<BallEvent> {
    return this.store.withMatchLock(this.matchId, async () => {
      return this.stepLocked(forceWicket);
    });
  }

  async stepOver(): Promise<BallEvent | null> {
    return this.store.withMatchLock(this.matchId, async () => {
      await this.syncFromStoreIfStale();
      if (this.state.completed) {
        await this.startNextCycle();
      }
      const startInn = this.state.currentInnings;
      const startOver = (startInn === 2 && this.state.innings2 ? this.state.innings2 : this.state.innings1)
        .currentOverNumber;
      let last: BallEvent | null = null;
      for (let i = 0; i < 18; i++) {
        last = await this.stepLocked(false);
        const curInn = this.state.currentInnings === 2 && this.state.innings2 ? this.state.innings2 : this.state.innings1;
        if (this.state.completed || curInn.innings !== startInn || curInn.currentOverNumber !== startOver) {
          break;
        }
      }
      return last;
    });
  }

  async jumpToInnings2(): Promise<BallEvent | null> {
    return this.store.withMatchLock(this.matchId, async () => {
      await this.syncFromStoreIfStale();
      if (this.state.currentInnings === 2 && !this.state.completed) {
        return null;
      }
      if (this.state.completed) {
        await this.startNextCycle();
      }
      let last: BallEvent | null = null;
      for (let i = 0; i < 180; i++) {
        last = await this.stepLocked(false, { skipBreak: true, silentBackground: true });
        if (this.state.currentInnings === 2) {
          break;
        }
      }
      // Step ball 1 of innings 2 so scoreboard & commentary immediately reflect the chase.
      if (this.state.currentInnings === 2 && !this.state.completed) {
        last = await this.stepLocked(false, { skipBreak: true });
      }
      return last;
    });
  }

  async restartCycle(): Promise<BallEvent> {
    return this.store.withMatchLock(this.matchId, async () => {
      await this.syncFromStoreIfStale();
      const current = this.resolveActiveReplay(this.state.cycle);
      await this.startNextCycle(current?.sourceId ?? null);
      return this.stepLocked(false);
    });
  }

  async nextMatch(): Promise<BallEvent> {
    return this.store.withMatchLock(this.matchId, async () => {
      await this.syncFromStoreIfStale();
      const current = this.resolveActiveReplay(this.state.cycle);
      let nextSourceId: string | null = null;
      if (HISTORIC_REPLAYS.length > 0) {
        const curIdx = current ? getReplayIndexBySourceId(current.sourceId) : -1;
        nextSourceId = HISTORIC_REPLAYS[(curIdx + 1) % HISTORIC_REPLAYS.length]!.sourceId;
      }
      await this.startNextCycle(nextSourceId);
      return this.stepLocked(false);
    });
  }

  async switchToReplay(sourceId: string): Promise<BallEvent | null> {
    const replay = getReplayBySourceId(sourceId);
    if (!replay) return null;
    return this.store.withMatchLock(this.matchId, async () => {
      await this.syncFromStoreIfStale();
      await this.startNextCycle(replay.sourceId);
      return this.stepLocked(false);
    });
  }

  private async stepLocked(
    forceWicket = false,
    opts?: { skipBreak?: boolean; silentBackground?: boolean },
  ): Promise<BallEvent> {
    await this.syncFromStoreIfStale();
    if (this.state.completed) {
      await this.startNextCycle();
    }

    const cycle = this.state.cycle;
    const activeReplay = this.resolveActiveReplay(cycle);
    const cfg = activeReplay?.config ?? getMatchConfigForCycle(cycle);
    const innState =
      this.state.currentInnings === 1
        ? this.state.innings1
        : (this.state.innings2 ?? this.state.innings1);

    const input = this.generateNextDelivery(cfg.matchId, cycle, innState, forceWicket);

    // PRD Rule 2: Commit to database BEFORE broadcasting.
    const committed = await this.store.commitBall({
      ...input,
      title: cfg.title,
      teams: [cfg.innings1.team, cfg.innings2.team],
      config: cfg,
    });

    this.state = applyBall(this.state, committed);
    this.syncedNextSeq = committed.seq + 1;
    this.stepCount += 1;
    if (committed.innings === 2 || opts?.skipBreak) {
      this.inningsBreakUntil = 0;
    }

    // PRD Rule 3: Never await an LLM on the ball path.
    await this.bus.publish(this.matchId, committed);

    if (!opts?.silentBackground) {
      // Schedule non-blocking commentary generation & persistence
      const stateSnapshot = this.state;
      this.trackBackground(this.emitBallCommentary(committed, stateSnapshot));

      // Schedule non-blocking 3-highlight innings summary when an innings ends
      const finishedInnings =
        committed.innings === 1 && stateSnapshot.innings1.completed
          ? stateSnapshot.innings1
          : committed.innings === 2 && stateSnapshot.innings2?.completed
            ? stateSnapshot.innings2
            : null;
      if (finishedInnings) {
        const sumKey = `${cycle}:${finishedInnings.innings}`;
        if (!this.summarizedInningsKeys.has(sumKey)) {
          this.summarizedInningsKeys.add(sumKey);
          this.trackBackground(this.emitInningsSummary(cycle, finishedInnings));
          if (finishedInnings.innings === 1 && this.inningsBreakMs > 0 && !opts?.skipBreak) {
            this.inningsBreakUntil = Date.now() + this.inningsBreakMs;
          }
        }
      }
    } else if (committed.innings === 1 && this.state.innings1.completed) {
      const sumKey = `${cycle}:1`;
      if (!this.summarizedInningsKeys.has(sumKey)) {
        this.summarizedInningsKeys.add(sumKey);
        this.trackBackground(this.emitInningsSummary(cycle, this.state.innings1));
      }
    }

    // Settle any completed over idempotently after committing and broadcasting the ball.
    await this.settleOverIfEnded(cycle, committed.innings, committed.over);

    return committed;
  }

  private trackBackground(task: Promise<void>): void {
    this.pendingBackground.add(task);
    task.finally(() => {
      this.pendingBackground.delete(task);
    });
  }

  private async emitBallCommentary(ball: BallEvent, stateAfterBall: EngineMatchState): Promise<void> {
    try {
      const { text, source } = await generateBallCommentary(ball, stateAfterBall, this.aiClient);
      await this.store.saveCommentary(this.matchId, ball.seq, text, source);
      const msg = CommentaryWsSchema.parse({
        type: 'commentary',
        matchId: this.matchId,
        ballSeq: ball.seq,
        text,
        source,
        ts: new Date().toISOString(),
      });
      await this.bus.publish(this.matchId, msg);
    } catch (err) {
      console.error('[simulator] commentary error:', err);
    }
  }

  private async emitInningsSummary(cycle: number, inn: InningsState): Promise<void> {
    try {
      const { highlights, source } = await generateInningsSummary(inn, this.aiClient);
      const msg = InningsSummaryWsSchema.parse({
        type: 'innings_summary',
        matchId: this.matchId,
        cycle,
        innings: inn.innings,
        highlights,
        source,
        ts: new Date().toISOString(),
      });
      await this.store.saveInningsSummary(msg);
      await this.bus.publish(this.matchId, msg);
    } catch (err) {
      console.error('[simulator] innings summary error:', err);
    }
  }

  private async settleOverIfEnded(cycle: number, innings: 1 | 2, over: number): Promise<void> {
    const innState = innings === 1 ? this.state.innings1 : this.state.innings2;
    const mayHaveEnded = Boolean(
      innState && (innState.overSummaries[over]?.completed || innState.completed),
    );
    if (!mayHaveEnded) return;

    const key = `${cycle}:${innings}:${over}`;
    if (this.settledOverKeys.has(key)) return;

    const cycleBalls = await this.store.getCycleBalls(this.matchId, cycle);
    if (!hasOverEnded(cycleBalls, this.state, cycle, innings, over)) {
      return;
    }

    const actualRuns = computeOverRuns(cycleBalls, cycle, innings, over);
    const result = await this.store.settleOverPredictions({
      matchId: this.matchId,
      cycle,
      innings,
      over,
      actualRuns,
    });
    this.settledOverKeys.add(key);

    const ts = new Date().toISOString();
    const settledMsg = OverSettledWsSchema.parse({
      type: 'over_settled',
      matchId: this.matchId,
      cycle,
      innings,
      over,
      runsInOver: actualRuns,
      winningBucket: result.winningBucket,
      ts,
    });
    await this.bus.publish(this.matchId, settledMsg);

    const leaderboard = await this.store.getLeaderboard(this.matchId, cycle);
    const leaderboardMsg = LeaderboardWsSchema.parse({
      type: 'leaderboard',
      matchId: this.matchId,
      rows: leaderboard.rows,
      ts,
    });
    await this.bus.publish(this.matchId, leaderboardMsg);
  }

  private scheduleNextTick(): void {
    if (!this.running) return;
    this.timer = setTimeout(async () => {
      try {
        const persisted = await this.store.getMatch(this.matchId);
        if (persisted) {
          this.paused = persisted.status === 'paused';
        }

        if (
          this.idlePauseEnabled &&
          !this.paused &&
          this.activeViewers === 0 &&
          Date.now() - this.lastActivityAt >= this.idleTimeoutMs
        ) {
          await this.pause(false);
        }

        if (!this.paused && Date.now() >= this.inningsBreakUntil) {
          await this.step(false);
        }
      } catch (err) {
        console.error('[simulator] tick error:', err);
      } finally {
        this.scheduleNextTick();
      }
    }, this.intervalMs);
    this.timer.unref?.();
  }

  private async startNextCycle(explicitSourceId?: string | null): Promise<void> {
    const nextCycle = this.state.cycle + 1;
    if (explicitSourceId !== undefined) {
      this.activeReplaySourceId = explicitSourceId;
    } else if (HISTORIC_REPLAYS.length > 0 && this.activeReplaySourceId) {
      const curIdx = getReplayIndexBySourceId(this.activeReplaySourceId);
      this.activeReplaySourceId =
        HISTORIC_REPLAYS[(curIdx + 1) % HISTORIC_REPLAYS.length]!.sourceId;
    }
    const activeReplay = this.resolveActiveReplay(nextCycle);
    const nextCfg = activeReplay?.config ?? getMatchConfigForCycle(nextCycle);
    this.state = createInitialMatchState(nextCfg, nextCycle);
    this.stepCount = 0;
    this.divergedFromReplay = false;
    this.inningsBreakUntil = 0;
    this.settledOverKeys.clear();
    this.summarizedInningsKeys.clear();
    await this.store.advanceMatchCycle(
      this.matchId,
      nextCycle,
      nextCfg.title,
      [nextCfg.innings1.team, nextCfg.innings2.team],
      nextCfg,
    );
    await this.store.pruneOldCycles(this.matchId, nextCycle, 10);
  }

  private generateNextDelivery(
    matchId: string,
    cycle: number,
    inn: InningsState,
    forceWicket: boolean,
  ): CommitBallInput {
    const matchFlavor = ((cycle - 1) % 3 + 3) % 3;
    const rng = mulberry32(cycle * 104729 + (this.stepCount + 1) * 7919);
    const over = Math.floor(inn.legalBalls / 6) + 1; // 1-based
    const bowlerList =
      inn.innings === 1
        ? this.state.config.innings2.bowlingOrder
        : this.state.config.innings1.bowlingOrder;
    const bowler = bowlerList[(over - 1) % bowlerList.length] ?? inn.currentBowler;
    const fielder = bowlerList[(over + 1) % bowlerList.length] ?? 'S. Dutt';

    if (forceWicket) {
      this.divergedFromReplay = true;
      const wicketType: WicketType = inn.freeHit
        ? 'runout'
        : rng() < 0.55
          ? 'caught'
          : 'bowled';
      return {
        matchId,
        cycle,
        innings: inn.innings,
        over,
        ballInOver: (inn.legalBalls % 6) + 1,
        legal: true,
        batter: inn.striker,
        nonStriker: inn.nonStriker,
        bowler,
        runsBat: 0,
        extraType: null,
        extraRuns: 0,
        wicket: {
          type: wicketType,
          batter: inn.striker,
          fielder: wicketType === 'caught' || wicketType === 'runout' ? fielder : null,
        },
      };
    }

    // Authentic historic Cricsheet ball-by-ball replay when available and not diverged by admin forceWicket
    if (!this.divergedFromReplay) {
      const replay = this.resolveActiveReplay(cycle);
      const next = replay?.deliveries[this.stepCount];
      if (next) {
        return {
          matchId,
          cycle,
          innings: next.innings,
          over: next.over,
          ballInOver: next.ballInOver,
          legal: next.legal,
          batter: next.batter,
          nonStriker: next.nonStriker,
          bowler: next.bowler,
          runsBat: next.runsBat,
          extraType: next.extraType,
          extraRuns: next.extraRuns,
          wicket: next.wicket,
        };
      }
    }

    // Tight-chase pacing fallback for synthetic/diverged cycles.
    const chaseBias =
      matchFlavor === 0 && inn.innings === 2 && inn.target !== null
        ? (inn.target - inn.runs) / Math.max(1, 120 - inn.legalBalls)
        : null;

    const r = rng();
    const extraRoll = rng();

    // Guaranteed variety across scripted runs: wides, no-balls (free hits), byes, leg byes, and run outs.
    if (r < 0.045) {
      const extraRunAdded = extraRoll < 0.2 ? 1 : 0;
      return {
        matchId,
        cycle,
        innings: inn.innings,
        over,
        ballInOver: inn.legalBalls % 6,
        legal: false,
        batter: inn.striker,
        nonStriker: inn.nonStriker,
        bowler,
        runsBat: 0,
        extraType: 'wide',
        extraRuns: 1 + extraRunAdded,
        wicket: null,
      };
    }

    if (r < 0.075) {
      const batOnNoBall = extraRoll < 0.25 ? 4 : extraRoll < 0.5 ? 1 : 0;
      return {
        matchId,
        cycle,
        innings: inn.innings,
        over,
        ballInOver: inn.legalBalls % 6,
        legal: false,
        batter: inn.striker,
        nonStriker: inn.nonStriker,
        bowler,
        runsBat: batOnNoBall,
        extraType: 'noball',
        extraRuns: 1,
        wicket: null,
      };
    }

    const ballInOver = (inn.legalBalls % 6) + 1;

    if (r < 0.11) {
      const extraType: ExtraType = extraRoll < 0.45 ? 'bye' : 'legbye';
      const extraRuns = rng() < 0.25 ? 2 : 1;
      return {
        matchId,
        cycle,
        innings: inn.innings,
        over,
        ballInOver,
        legal: true,
        batter: inn.striker,
        nonStriker: inn.nonStriker,
        bowler,
        runsBat: 0,
        extraType,
        extraRuns,
        wicket: null,
      };
    }

    // Wicket probability (only runout allowed if on free hit)
    const wicketThreshold = inn.freeHit ? 0.125 : 0.165;
    if (r < wicketThreshold) {
      const wRoll = rng();
      const wicketType: WicketType = inn.freeHit
        ? 'runout'
        : wRoll < 0.46
          ? 'caught'
          : wRoll < 0.7
            ? 'bowled'
            : wRoll < 0.84
              ? 'lbw'
              : wRoll < 0.92
                ? 'stumped'
                : 'runout';
      const runBeforeOut = wicketType === 'runout' && rng() < 0.5 ? 1 : 0;
      const outBatter =
        wicketType === 'runout' && rng() < 0.35 ? inn.nonStriker : inn.striker;
      const wicket: Wicket = {
        type: wicketType,
        batter: outBatter,
        fielder:
          wicketType === 'caught' || wicketType === 'stumped' || wicketType === 'runout'
            ? fielder
            : null,
      };
      return {
        matchId,
        cycle,
        innings: inn.innings,
        over,
        ballInOver,
        legal: true,
        batter: inn.striker,
        nonStriker: inn.nonStriker,
        bowler,
        runsBat: runBeforeOut,
        extraType: null,
        extraRuns: 0,
        wicket,
      };
    }

    // Scoring shots, nudged slightly in tight chases for dramatic finishes.
    const shot = rng();
    const boost = chaseBias !== null && chaseBias > 1.55 ? 0.12 : chaseBias !== null && chaseBias < 1.1 ? -0.1 : 0;
    const adj = Math.max(0, Math.min(0.999, shot + boost));

    let runsBat = 0;
    if (adj < 0.32) runsBat = 0;
    else if (adj < 0.67) runsBat = 1;
    else if (adj < 0.78) runsBat = 2;
    else if (adj < 0.81) runsBat = 3;
    else if (adj < 0.93) runsBat = 4;
    else runsBat = 6;

    return {
      matchId,
      cycle,
      innings: inn.innings,
      over,
      ballInOver,
      legal: true,
      batter: inn.striker,
      nonStriker: inn.nonStriker,
      bowler,
      runsBat,
      extraType: null,
      extraRuns: 0,
      wicket: null,
    };
  }
}
