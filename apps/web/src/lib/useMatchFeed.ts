import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  BallsResponseSchema,
  ChatHistoryResponseSchema,
  ChatMessageSchema,
  LeaderboardResponseSchema,
  PredictionRecordSchema,
  WsMessageSchema,
  type BallEvent,
  type Bucket,
  type ChatMessage,
  type InningsSummaryWs,
  type LeaderboardResponse,
  type MatchSummary,
  type OverSettledWs,
  type PredictionRecord,
} from '../../../../packages/contract/src/index.ts';
import {
  applyBall,
  foldBalls,
  type EngineMatchState,
  type InningsState,
  type MatchConfig,
} from '../../../../packages/engine/src/index.ts';
import { apiUrl, wsUrl } from './api.ts';
import { detectMilestones, type MilestoneEvent } from './milestones.ts';

export type ConnectionState = 'live' | 'reconnecting' | 'catching_up' | 'offline' | 'archive';

const PredictionsListResponseSchema = z.object({
  predictions: z.array(PredictionRecordSchema),
});

function scorecardCacheKey(matchId: string): string {
  return `krikbuzz.scorecard.${matchId}`;
}

interface CachedScorecard {
  snap: SnapshotResponse;
  balls: BallEvent[];
  savedAt: string;
}

function readCachedScorecard(matchId: string): CachedScorecard | null {
  try {
    const raw = localStorage.getItem(scorecardCacheKey(matchId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedScorecard>;
    if (!parsed?.snap?.match || !Array.isArray(parsed.balls)) return null;
    return parsed as CachedScorecard;
  } catch {
    return null;
  }
}

function writeCachedScorecard(matchId: string, snap: SnapshotResponse, balls: BallEvent[]): void {
  try {
    const payload: CachedScorecard = {
      snap,
      balls: balls.slice(-320),
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(scorecardCacheKey(matchId), JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

interface SnapshotResponse {
  match: MatchSummary;
  state: {
    matchId: string;
    title: string;
    cycle: number;
    latestSeq: number;
    config?: MatchConfig;
    currentInnings: 1 | 2;
    innings1: InningsState;
    innings2: InningsState | null;
    completed: boolean;
    resultText: string | null;
    recentBalls: BallEvent[];
    inningsSummaries?: Partial<Record<1 | 2, InningsSummaryWs>>;
  };
}

function buildConfigFromSnapshot(snap: SnapshotResponse): MatchConfig {
  if (snap.state.config) {
    return snap.state.config;
  }
  const inn1 = snap.state.innings1;
  const inn2 = snap.state.innings2;
  return {
    matchId: snap.match.id,
    title: snap.match.title,
    maxOvers: 20,
    innings1: {
      team: snap.match.teams[0],
      battingOrder: Object.keys(inn1.batters),
      bowlingOrder: Object.keys(inn2?.bowlers ?? {}),
    },
    innings2: {
      team: snap.match.teams[1],
      battingOrder: Object.keys(inn2?.batters ?? {}),
      bowlingOrder: Object.keys(inn1.bowlers),
    },
  };
}

function fallbackLine(ball: BallEvent): string {
  if (ball.wicket) {
    return `${ball.wicket.batter} out (${ball.wicket.type}) off ${ball.bowler}.`;
  }
  if (ball.extraType === 'wide') {
    return `Wide ball from ${ball.bowler}${ball.extraRuns > 1 ? `, ${ball.extraRuns} extras` : ''}.`;
  }
  if (ball.extraType === 'noball') {
    return `No-ball by ${ball.bowler}${ball.runsBat > 0 ? `, ${ball.runsBat} off the bat` : ''}. Free hit next.`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return `${ball.extraRuns} ${ball.extraType === 'bye' ? 'bye' : 'leg bye'}${ball.extraRuns > 1 ? 's' : ''}.`;
  }
  if (ball.runsBat === 6) return `${ball.batter} launches ${ball.bowler} for six!`;
  if (ball.runsBat === 4) return `${ball.batter} drives ${ball.bowler} for four.`;
  if (ball.runsBat === 0) return `Dot ball from ${ball.bowler} to ${ball.batter}.`;
  return `${ball.batter} takes ${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'} off ${ball.bowler}.`;
}

export interface ArchiveMeta {
  date: string;
  venue: string;
  attribution: string;
}

export interface LiveFeedState {
  loading: boolean;
  error: string | null;
  isArchive: boolean;
  archiveMeta: ArchiveMeta | null;
  summary: MatchSummary | null;
  matchState: EngineMatchState | null;
  balls: BallEvent[];
  commentaryMap: Record<number, { text: string; source: 'ai' | 'template' }>;
  leaderboard: LeaderboardResponse;
  predictions: PredictionRecord[];
  chatMessages: ChatMessage[];
  lastSettled: OverSettledWs | null;
  inningsSummaries: Partial<Record<1 | 2, InningsSummaryWs>>;
  connection: ConnectionState;
  missedCount: number;
  viewers: number;
  lastUpdatedAt: string | null;
  lastBallOvers: string;
  flashEvent: { kind: 'four' | 'six' | 'wicket'; key: number } | null;
  milestones: MilestoneEvent[];
  announcement: string;
  reload: () => void;
  submitPrediction: (innings: 1 | 2, over: number, bucket: Bucket) => Promise<PredictionRecord>;
  sendChat: (text: string) => Promise<ChatMessage>;
}

export function useMatchFeed(matchId: string, token: string | null = null): LiveFeedState {
  const isArchive = matchId.startsWith('replay-');
  const archiveSourceId = isArchive ? matchId.slice('replay-'.length) : '';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [archiveMeta, setArchiveMeta] = useState<ArchiveMeta | null>(null);
  const [summary, setSummary] = useState<MatchSummary | null>(null);
  const [matchState, setMatchState] = useState<EngineMatchState | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [commentaryMap, setCommentaryMap] = useState<Record<number, { text: string; source: 'ai' | 'template' }>>({});
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse>({ rows: [], me: null });
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [lastSettled, setLastSettled] = useState<OverSettledWs | null>(null);
  const [inningsSummaries, setInningsSummaries] = useState<Partial<Record<1 | 2, InningsSummaryWs>>>({});
  const [connection, setConnection] = useState<ConnectionState>(
    isArchive
      ? 'archive'
      : typeof navigator !== 'undefined' && !navigator.onLine
        ? 'offline'
        : 'reconnecting',
  );
  const [missedCount, setMissedCount] = useState(0);
  const [viewers, setViewers] = useState(1);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [flashEvent, setFlashEvent] = useState<{ kind: 'four' | 'six' | 'wicket'; key: number } | null>(null);
  const [milestones, setMilestones] = useState<MilestoneEvent[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const [epoch, setEpoch] = useState(0);

  const lastSeqRef = useRef(0);
  const stateRef = useRef<EngineMatchState | null>(null);
  const configRef = useRef<MatchConfig | null>(null);
  const lastSnapRef = useRef<SnapshotResponse | null>(null);
  const cycleRef = useRef<number>(1);
  const gapFillingRef = useRef(false);
  const pendingGapBallsRef = useRef<BallEvent[]>([]);
  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;

  const reload = useCallback(() => {
    setEpoch((e) => e + 1);
  }, []);

  const refreshLeaderboardAndPredictions = useCallback(
    async (authToken: string | null) => {
      const headers: Record<string, string> = authToken
        ? { Authorization: `Bearer ${authToken}` }
        : {};

      const [lbRes, predRes] = await Promise.all([
        fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`), { headers }).catch(
          () => null,
        ),
        authToken
          ? fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/predictions`), { headers }).catch(
              () => null,
            )
          : Promise.resolve(null),
      ]);

      if (lbRes && lbRes.ok) {
        const parsedLb = LeaderboardResponseSchema.safeParse(await lbRes.json().catch(() => null));
        if (parsedLb.success) {
          setLeaderboard(parsedLb.data);
        }
      }

      if (!authToken) {
        setPredictions([]);
      } else if (predRes && predRes.ok) {
        const parsedPred = PredictionsListResponseSchema.safeParse(
          await predRes.json().catch(() => null),
        );
        if (parsedPred.success) {
          setPredictions(parsedPred.data.predictions);
        }
      }
    },
    [matchId],
  );

  useEffect(() => {
    if (!loading && !isArchive) {
      void refreshLeaderboardAndPredictions(token);
    }
  }, [token, matchId, isArchive, loading, refreshLeaderboardAndPredictions]);

  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    let cycleSyncPromise: Promise<void> | null = null;
    let bufferedCycleBalls: BallEvent[] = [];

    const syncCycleSnapshot = (expectedCycle: number) => {
      if (cycleSyncPromise || isArchive || disposed) return;
      cycleSyncPromise = (async () => {
        try {
          const snapRes = await fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}`));
          if (disposed || !snapRes.ok) return;
          const snap = (await snapRes.json()) as SnapshotResponse;
          if (disposed) return;

          const activeCycle = Math.max(expectedCycle, snap.match.cycle);
          const ballsRes = await fetch(
            apiUrl(`/api/matches/${encodeURIComponent(matchId)}/balls?since=0&cycle=${activeCycle}`),
          );
          if (disposed) return;

          const allStored = ballsRes.ok
            ? BallsResponseSchema.parse(await ballsRes.json()).balls
            : snap.state.recentBalls;
          const mergedMap = new Map<number, BallEvent>();
          for (const b of allStored) {
            if (b.cycle === activeCycle) mergedMap.set(b.seq, b);
          }
          for (const b of bufferedCycleBalls) {
            if (b.cycle === activeCycle) mergedMap.set(b.seq, b);
          }
          const mergedBalls = Array.from(mergedMap.values()).sort((a, b) => a.seq - b.seq);

          const cfg = buildConfigFromSnapshot(snap);
          configRef.current = cfg;
          lastSnapRef.current = snap;
          cycleRef.current = activeCycle;

          const folded = foldBalls(cfg, mergedBalls, activeCycle);
          stateRef.current = folded;
          lastSeqRef.current = mergedBalls.at(-1)?.seq ?? snap.match.latestSeq;

          setSummary(snap.match);
          setMatchState(folded);
          setBalls(mergedBalls.slice(-300));
          setInningsSummaries(snap.state.inningsSummaries ?? {});
          setLastUpdatedAt(mergedBalls.at(-1)?.ts ?? new Date().toISOString());
          writeCachedScorecard(matchId, snap, mergedBalls);

          const initComm: Record<number, { text: string; source: 'ai' | 'template' }> = {};
          for (const b of mergedBalls) {
            initComm[b.seq] = {
              text: b.commentary ?? fallbackLine(b),
              source: b.commentary ? 'ai' : 'template',
            };
          }
          setCommentaryMap(initComm);

          void refreshLeaderboardAndPredictions(tokenRef.current);
        } catch {
          // Will resync on next reconnect if transient failure
        } finally {
          bufferedCycleBalls = [];
          cycleSyncPromise = null;
        }
      })();
    };

    const applyIncomingBall = (ball: BallEvent, silentCatchup = false) => {
      if (ball.seq <= lastSeqRef.current) return;

      lastSeqRef.current = ball.seq;
      setLastUpdatedAt(ball.ts);

      // Cycle rollover or replay switch: resync full MatchConfig & snapshot instead of folding with stale teams
      if (ball.cycle !== cycleRef.current || !stateRef.current || !configRef.current || cycleSyncPromise) {
        if (ball.cycle !== cycleRef.current) {
          cycleRef.current = ball.cycle;
          stateRef.current = null;
          setBalls([]);
          setLastSettled(null);
          setInningsSummaries({});
          setMilestones([]);
        }
        bufferedCycleBalls.push(ball);
        syncCycleSnapshot(ball.cycle);
        setCommentaryMap((prev) => ({
          ...prev,
          [ball.seq]: {
            text: ball.commentary ?? fallbackLine(ball),
            source: ball.commentary ? 'ai' : 'template',
          },
        }));
        return;
      }

      if (stateRef.current) {
        const prevState = stateRef.current;
        const nextState = applyBall(prevState, ball);
        stateRef.current = nextState;
        setMatchState(nextState);
        if (!silentCatchup) {
          const hits = detectMilestones(prevState, nextState, ball);
          if (hits.length > 0) {
            setMilestones(hits);
          }
        }
        const activeInn =
          nextState.currentInnings === 2 && nextState.innings2
            ? nextState.innings2
            : nextState.innings1;
        const maxBalls = (configRef.current?.maxOvers ?? 20) * 6;
        const inn2 = nextState.innings2;
        const inn2Started = Boolean(
          inn2 && (inn2.legalBalls > 0 || inn2.runs > 0 || inn2.wickets > 0 || inn2.completed),
        );
        const inInningsBreak =
          nextState.innings1.completed && !nextState.completed && !inn2Started;
        setSummary((prev) => {
          if (!prev) return prev;
          const updatedSummary: MatchSummary = {
            ...prev,
            cycle: nextState.cycle,
            latestSeq: ball.seq,
            status: nextState.completed ? 'completed' : prev.status,
            innings: activeInn.innings,
            runs: activeInn.runs,
            wickets: activeInn.wickets,
            overs: activeInn.overs,
            runRate: activeInn.runRate,
            target: activeInn.target,
            innings1Score: `${nextState.innings1.runs}/${nextState.innings1.wickets}`,
            innings1Overs: nextState.innings1.overs,
            innings2Score: inn2 ? `${inn2.runs}/${inn2.wickets}` : null,
            innings2Overs: inn2 ? inn2.overs : null,
            runsNeeded:
              inn2 && inn2.target !== null && !nextState.completed
                ? Math.max(0, inn2.target - inn2.runs)
                : null,
            ballsRemaining:
              inn2 && inn2.target !== null && !nextState.completed
                ? Math.max(0, maxBalls - inn2.legalBalls)
                : null,
            inInningsBreak,
            resultText: nextState.resultText,
          };
          const nextSnap: SnapshotResponse = {
            match: updatedSummary,
            state: {
              matchId: nextState.matchId,
              title: nextState.title,
              cycle: nextState.cycle,
              latestSeq: ball.seq,
              config: configRef.current ?? undefined,
              currentInnings: nextState.currentInnings,
              innings1: nextState.innings1,
              innings2: nextState.innings2,
              completed: nextState.completed,
              resultText: nextState.resultText,
              recentBalls: nextState.balls.slice(-36),
            },
          };
          lastSnapRef.current = nextSnap;
          writeCachedScorecard(matchId, nextSnap, nextState.balls);
          return updatedSummary;
        });
      }

      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        return [...prev.slice(-299), ball];
      });

      setCommentaryMap((prev) => {
        if (prev[ball.seq]) return prev;
        return {
          ...prev,
          [ball.seq]: {
            text: ball.commentary ?? fallbackLine(ball),
            source: ball.commentary ? 'ai' : 'template',
          },
        };
      });

      if (!silentCatchup) {
        if (ball.wicket && stateRef.current && nextBallWasDismissal(ball, stateRef.current)) {
          setFlashEvent({ kind: 'wicket', key: ball.seq });
          setAnnouncement(
            `Wicket! ${ball.wicket.batter} out ${ball.wicket.type} in over ${ball.over}.${ball.ballInOver}.`,
          );
        } else if (ball.runsBat === 6) {
          setFlashEvent({ kind: 'six', key: ball.seq });
          setAnnouncement(`Six runs by ${ball.batter} in over ${ball.over}.${ball.ballInOver}.`);
        } else if (ball.runsBat === 4) {
          setFlashEvent({ kind: 'four', key: ball.seq });
          setAnnouncement(`Four runs by ${ball.batter} in over ${ball.over}.${ball.ballInOver}.`);
        } else if (ball.legal && ball.ballInOver === 6) {
          const active =
            stateRef.current?.currentInnings === 2
              ? stateRef.current?.innings2
              : stateRef.current?.innings1;
          if (active) {
            setAnnouncement(
              `End of over ${ball.over}. Score ${active.runs} for ${active.wickets}.`,
            );
          }
        }
      }
    };

    const nextBallWasDismissal = (ball: BallEvent, stateAfter: EngineMatchState): boolean => {
      if (!ball.wicket) return false;
      const inn = ball.innings === 2 ? stateAfter.innings2 : stateAfter.innings1;
      return Boolean(inn?.batters[ball.wicket.batter]?.out);
    };

    const fillGapAndApply = async (incomingBall: BallEvent) => {
      pendingGapBallsRef.current.push(incomingBall);
      if (gapFillingRef.current) return;
      gapFillingRef.current = true;
      setConnection('catching_up');
      try {
        while (!disposed && pendingGapBallsRef.current.length > 0) {
          const queued = pendingGapBallsRef.current
            .splice(0)
            .sort((a, b) => a.seq - b.seq);
          const nextExpected = lastSeqRef.current + 1;
          const firstPending = queued[0];
          if (firstPending && firstPending.seq > nextExpected) {
            const res = await fetch(
              apiUrl(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${lastSeqRef.current}`),
            );
            if (res.ok && !disposed) {
              const parsed = BallsResponseSchema.parse(await res.json());
              setMissedCount(parsed.balls.length);
              for (const b of parsed.balls) {
                applyIncomingBall(b, true);
              }
            }
          }
          if (disposed) break;
          for (let i = 0; i < queued.length; i += 1) {
            const b = queued[i]!;
            if (b.seq <= lastSeqRef.current) continue;
            if (lastSeqRef.current > 0 && b.seq > lastSeqRef.current + 1) {
              // Still a gap before b; re-queue remaining balls and fetch again
              pendingGapBallsRef.current.unshift(...queued.slice(i));
              break;
            }
            applyIncomingBall(b, i < queued.length - 1);
          }
        }
      } catch {
        // Re-sync will trigger on next delivery or reconnect
      } finally {
        gapFillingRef.current = false;
        if (!disposed) {
          setConnection(
            typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'live',
          );
          setMissedCount(0);
        }
      }
    };

    const connectSocket = () => {
      if (disposed) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setConnection('offline');
        return;
      }

      const since = lastSeqRef.current;
      const url = wsUrl(`/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`);
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setConnection(gapFillingRef.current ? 'catching_up' : 'live');
        setMissedCount(0);
      };

      ws.onmessage = (ev) => {
        if (disposed) return;
        let parsed: ReturnType<typeof WsMessageSchema.safeParse>;
        try {
          parsed = WsMessageSchema.safeParse(JSON.parse(String(ev.data)));
        } catch {
          return;
        }
        if (!parsed.success) return;
        const msg = parsed.data;

        if (msg.type === 'ball') {
          if (msg.seq <= lastSeqRef.current) return;
          if (gapFillingRef.current || (lastSeqRef.current > 0 && msg.seq > lastSeqRef.current + 1)) {
            void fillGapAndApply(msg);
          } else {
            applyIncomingBall(msg, false);
          }
        } else if (msg.type === 'commentary') {
          setCommentaryMap((prev) => ({
            ...prev,
            [msg.ballSeq]: { text: msg.text, source: msg.source },
          }));
        } else if (msg.type === 'presence') {
          setViewers(msg.viewers);
        } else if (msg.type === 'over_settled') {
          setLastSettled(msg);
          if (tokenRef.current) {
            void refreshLeaderboardAndPredictions(tokenRef.current);
          }
        } else if (msg.type === 'leaderboard') {
          setLeaderboard((prev) => ({ rows: msg.rows, me: prev.me }));
          if (tokenRef.current) {
            void refreshLeaderboardAndPredictions(tokenRef.current);
          }
        } else if (msg.type === 'chat') {
          const nextChat: ChatMessage = {
            id: msg.id,
            matchId: msg.matchId,
            userId: msg.userId,
            name: msg.name,
            text: msg.text,
            flags: [],
            createdAt: msg.createdAt,
          };
          setChatMessages((prev) =>
            prev.some((m) => m.id === nextChat.id) ? prev : [...prev.slice(-99), nextChat],
          );
        } else if (msg.type === 'innings_summary') {
          if (msg.cycle === cycleRef.current) {
            setInningsSummaries((prev) => ({
              ...prev,
              [msg.innings]: msg,
            }));
          }
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setConnection('offline');
          return;
        }
        setConnection('reconnecting');
        const base = Math.min(8000, 500 * 2 ** attempt);
        const jitter = Math.round(Math.random() * 400);
        attempt += 1;
        reconnectTimer = window.setTimeout(connectSocket, base + jitter);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const boot = async () => {
      setLoading(true);
      setError(null);
      setArchiveMeta(null);
      setLastSettled(null);
      setInningsSummaries({});
      setMilestones([]);
      try {
        if (isArchive) {
          const res = await fetch(apiUrl(`/api/replays/${encodeURIComponent(archiveSourceId)}`));
          if (!res.ok) {
            throw new Error("Couldn't load this historic match.");
          }
          const archive = (await res.json()) as SnapshotResponse & {
            balls: BallEvent[];
            date?: string;
            venue?: string;
            attribution?: string;
          };
          if (disposed) return;

          const cfg = buildConfigFromSnapshot(archive);
          configRef.current = cfg;
          cycleRef.current = 1;
          const allBalls = Array.isArray(archive.balls) ? archive.balls : archive.state.recentBalls;
          const folded = foldBalls(cfg, allBalls, 1);
          stateRef.current = folded;
          lastSeqRef.current = allBalls.at(-1)?.seq ?? archive.match.latestSeq;

          setArchiveMeta({
            date: archive.date ?? '',
            venue: archive.venue ?? '',
            attribution: archive.attribution ?? 'Cricsheet (CC BY 3.0)',
          });
          setSummary(archive.match);
          setMatchState(folded);
          setBalls(allBalls);
          setInningsSummaries(archive.state.inningsSummaries ?? {});
          setChatMessages([]);
          setLeaderboard({ rows: [], me: null });
          setPredictions([]);
          setLastUpdatedAt(allBalls.at(-1)?.ts ?? null);
          setConnection('archive');

          const initComm: Record<number, { text: string; source: 'ai' | 'template' }> = {};
          for (const b of allBalls) {
            initComm[b.seq] = {
              text: b.commentary ?? fallbackLine(b),
              source: b.commentary ? 'ai' : 'template',
            };
          }
          setCommentaryMap(initComm);
          setLoading(false);
          return;
        }

        const res = await fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}`));
        if (!res.ok) {
          throw new Error("Couldn't load the feed.");
        }
        const snap = (await res.json()) as SnapshotResponse;
        if (disposed) return;

        const authHeaders: Record<string, string> = tokenRef.current
          ? { Authorization: `Bearer ${tokenRef.current}` }
          : {};

        const [ballsRes, chatRes, lbRes, predRes] = await Promise.all([
          fetch(
            apiUrl(`/api/matches/${encodeURIComponent(matchId)}/balls?since=0&cycle=${snap.match.cycle}`),
          ),
          fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/chat`)).catch(() => null),
          fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`), {
            headers: authHeaders,
          }).catch(() => null),
          tokenRef.current
            ? fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/predictions`), {
                headers: authHeaders,
              }).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (disposed) return;

        const allStored = ballsRes.ok
          ? BallsResponseSchema.parse(await ballsRes.json()).balls
          : snap.state.recentBalls;
        const cycleBalls = allStored.filter((b) => b.cycle === snap.match.cycle);

        if (chatRes && chatRes.ok) {
          const parsedChat = ChatHistoryResponseSchema.safeParse(await chatRes.json().catch(() => null));
          if (parsedChat.success) {
            setChatMessages(parsedChat.data.messages);
          }
        }
        if (lbRes && lbRes.ok) {
          const parsedLb = LeaderboardResponseSchema.safeParse(await lbRes.json().catch(() => null));
          if (parsedLb.success) {
            setLeaderboard(parsedLb.data);
          }
        }
        if (predRes && predRes.ok) {
          const parsedPred = PredictionsListResponseSchema.safeParse(
            await predRes.json().catch(() => null),
          );
          if (parsedPred.success) {
            setPredictions(parsedPred.data.predictions);
          }
        } else if (!tokenRef.current) {
          setPredictions([]);
        }

        const cfg = buildConfigFromSnapshot(snap);
        configRef.current = cfg;
        lastSnapRef.current = snap;
        cycleRef.current = snap.match.cycle;

        const folded = foldBalls(cfg, cycleBalls, snap.match.cycle);
        stateRef.current = folded;
        lastSeqRef.current = cycleBalls.at(-1)?.seq ?? snap.match.latestSeq;

        setSummary(snap.match);
        setMatchState(folded);
        setBalls(cycleBalls.slice(-300));
        setInningsSummaries(snap.state.inningsSummaries ?? {});
        setLastUpdatedAt(cycleBalls.at(-1)?.ts ?? new Date().toISOString());
        writeCachedScorecard(matchId, snap, cycleBalls);

        const initComm: Record<number, { text: string; source: 'ai' | 'template' }> = {};
        for (const b of cycleBalls) {
          initComm[b.seq] = {
            text: b.commentary ?? fallbackLine(b),
            source: b.commentary ? 'ai' : 'template',
          };
        }
        setCommentaryMap(initComm);
        setLoading(false);

        connectSocket();
      } catch {
        if (!disposed) {
          const cached = readCachedScorecard(matchId);
          if (cached) {
            const cfg = buildConfigFromSnapshot(cached.snap);
            configRef.current = cfg;
            cycleRef.current = cached.snap.match.cycle;
            const folded = foldBalls(cfg, cached.balls, cached.snap.match.cycle);
            stateRef.current = folded;
            lastSeqRef.current = cached.balls.at(-1)?.seq ?? cached.snap.match.latestSeq;
            setSummary(cached.snap.match);
            setMatchState(folded);
            setBalls(cached.balls);
            setInningsSummaries(cached.snap.state.inningsSummaries ?? {});
            setLastUpdatedAt(cached.balls.at(-1)?.ts ?? cached.savedAt);
            const initComm: Record<number, { text: string; source: 'ai' | 'template' }> = {};
            for (const b of cached.balls) {
              initComm[b.seq] = {
                text: b.commentary ?? fallbackLine(b),
                source: b.commentary ? 'ai' : 'template',
              };
            }
            setCommentaryMap(initComm);
            setError(null);
            setLoading(false);
            setConnection('offline');
            return;
          }

          setLoading(false);
          setError("Couldn't load the feed.");
          setConnection(
            typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting',
          );
        }
      }
    };

    const handleOnline = () => {
      if (disposed || isArchive) return;
      if (!stateRef.current) {
        reload();
        return;
      }
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        connectSocket();
      }
    };

    const handleOffline = () => {
      if (!disposed && !isArchive) setConnection('offline');
    };

    const handleVisibility = () => {
      if (disposed || isArchive || document.visibilityState !== 'visible') return;
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        connectSocket();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    void boot();

    return () => {
      disposed = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [matchId, isArchive, archiveSourceId, epoch, refreshLeaderboardAndPredictions]);

  const submitPrediction = useCallback(
    async (innings: 1 | 2, over: number, bucket: Bucket): Promise<PredictionRecord> => {
      const authToken = tokenRef.current;
      if (!authToken) {
        throw new Error('Sign in to lock a prediction.');
      }
      const res = await fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/predictions`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ innings, over, bucket }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'Could not lock prediction.');
      }
      const record = PredictionRecordSchema.parse(json);
      setPredictions((prev) => (prev.some((p) => p.id === record.id) ? prev : [...prev, record]));
      void refreshLeaderboardAndPredictions(authToken);
      return record;
    },
    [matchId, refreshLeaderboardAndPredictions],
  );

  const sendChat = useCallback(
    async (text: string): Promise<ChatMessage> => {
      const authToken = tokenRef.current;
      if (!authToken) {
        throw new Error('Sign in to join the stands.');
      }
      const res = await fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/chat`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ text }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'Could not post message.');
      }
      const saved = ChatMessageSchema.parse(json);
      setChatMessages((prev) =>
        prev.some((m) => m.id === saved.id) ? prev : [...prev.slice(-99), saved],
      );
      return saved;
    },
    [matchId],
  );

  const activeInnings =
    matchState?.currentInnings === 2 && matchState.innings2
      ? matchState.innings2
      : matchState?.innings1;

  return {
    loading,
    error,
    isArchive,
    archiveMeta,
    summary,
    matchState,
    balls,
    commentaryMap,
    leaderboard,
    predictions,
    chatMessages,
    lastSettled,
    inningsSummaries,
    connection,
    missedCount,
    viewers,
    lastUpdatedAt,
    lastBallOvers: activeInnings?.overs ?? summary?.overs ?? '0.0',
    flashEvent,
    milestones,
    announcement,
    reload,
    submitPrediction,
    sendChat,
  };
}
