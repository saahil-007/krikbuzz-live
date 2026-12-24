import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BallsResponseSchema,
  WsMessageSchema,
  type BallEvent,
  type MatchSummary,
} from '../../packages/contract/src/index.ts';
import {
  applyBall,
  createInitialMatchState,
  foldBalls,
  type EngineMatchState,
  type InningsState,
  type MatchConfig,
} from '../../packages/engine/src/index.ts';

export type ConnectionState = 'live' | 'reconnecting' | 'catching_up' | 'offline';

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

export interface LiveFeedState {
  loading: boolean;
  error: string | null;
  summary: MatchSummary | null;
  matchState: EngineMatchState | null;
  balls: BallEvent[];
  commentaryMap: Record<number, { text: string; source: 'ai' | 'template' }>;
  connection: ConnectionState;
  missedCount: number;
  viewers: number;
  lastUpdatedAt: string | null;
  lastBallOvers: string;
  flashEvent: { kind: 'four' | 'six' | 'wicket'; key: number } | null;
  announcement: string;
  reload: () => void;
}

export function useMatchFeed(matchId: string): LiveFeedState {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<MatchSummary | null>(null);
  const [matchState, setMatchState] = useState<EngineMatchState | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [commentaryMap, setCommentaryMap] = useState<Record<number, { text: string; source: 'ai' | 'template' }>>({});
  const [connection, setConnection] = useState<ConnectionState>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting',
  );
  const [missedCount, setMissedCount] = useState(0);
  const [viewers, setViewers] = useState(1);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [flashEvent, setFlashEvent] = useState<{ kind: 'four' | 'six' | 'wicket'; key: number } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [epoch, setEpoch] = useState(0);

  const lastSeqRef = useRef(0);
  const stateRef = useRef<EngineMatchState | null>(null);
  const configRef = useRef<MatchConfig | null>(null);
  const cycleRef = useRef<number>(1);
  const gapFillingRef = useRef(false);

  const reload = useCallback(() => {
    setEpoch((e) => e + 1);
  }, []);

  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const applyIncomingBall = (ball: BallEvent, silentCatchup = false) => {
      if (ball.seq <= lastSeqRef.current) return;

      lastSeqRef.current = ball.seq;
      setLastUpdatedAt(ball.ts);

      // Cycle rollover resets current match state cleanly
      if (ball.cycle !== cycleRef.current || !stateRef.current || !configRef.current) {
        cycleRef.current = ball.cycle;
        if (configRef.current) {
          stateRef.current = createInitialMatchState(configRef.current, ball.cycle);
        }
        setBalls([]);
      }

      if (stateRef.current) {
        stateRef.current = applyBall(stateRef.current, ball);
        const nextState = stateRef.current;
        setMatchState(nextState);
        const activeInn =
          nextState.currentInnings === 2 && nextState.innings2
            ? nextState.innings2
            : nextState.innings1;
        setSummary((prev) =>
          prev
            ? {
                ...prev,
                cycle: nextState.cycle,
                latestSeq: ball.seq,
                innings: activeInn.innings,
                runs: activeInn.runs,
                wickets: activeInn.wickets,
                overs: activeInn.overs,
                runRate: activeInn.runRate,
                target: activeInn.target,
              }
            : prev,
        );
      }

      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        return [...prev.slice(-119), ball];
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
        if (ball.wicket) {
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
          const active = stateRef.current?.currentInnings === 2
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

    const fillGapAndApply = async (incomingBall: BallEvent) => {
      if (gapFillingRef.current) return;
      gapFillingRef.current = true;
      setConnection('catching_up');
      try {
        const res = await fetch(
          `/api/matches/${encodeURIComponent(matchId)}/balls?since=${lastSeqRef.current}`,
        );
        if (res.ok) {
          const parsed = BallsResponseSchema.parse(await res.json());
          setMissedCount(parsed.balls.length);
          for (const b of parsed.balls) {
            applyIncomingBall(b, true);
          }
        }
        applyIncomingBall(incomingBall, false);
      } finally {
        gapFillingRef.current = false;
        setConnection('live');
        setMissedCount(0);
      }
    };

    const connectSocket = () => {
      if (disposed) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setConnection('offline');
        return;
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const since = lastSeqRef.current;
      const url = `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setConnection('live');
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
          if (lastSeqRef.current > 0 && msg.seq > lastSeqRef.current + 1) {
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
      try {
        const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}`);
        if (!res.ok) {
          throw new Error("Couldn't load the feed.");
        }
        const snap = (await res.json()) as SnapshotResponse;
        if (disposed) return;

        // Also fetch full current-cycle balls so replay/stats are 100% exact
        const ballsRes = await fetch(`/api/matches/${encodeURIComponent(matchId)}/balls?since=0`);
        const allStored = ballsRes.ok
          ? BallsResponseSchema.parse(await ballsRes.json()).balls
          : snap.state.recentBalls;
        const cycleBalls = allStored.filter((b) => b.cycle === snap.match.cycle);

        const cfg = buildConfigFromSnapshot(snap);
        configRef.current = cfg;
        cycleRef.current = snap.match.cycle;

        const folded = foldBalls(cfg, cycleBalls, snap.match.cycle);
        stateRef.current = folded;
        lastSeqRef.current = Math.max(snap.match.latestSeq, cycleBalls.at(-1)?.seq ?? 0);

        setSummary(snap.match);
        setMatchState(folded);
        setBalls(cycleBalls.slice(-120));
        setLastUpdatedAt(cycleBalls.at(-1)?.ts ?? new Date().toISOString());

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
          setLoading(false);
          setError("Couldn't load the feed.");
          setConnection(
            typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting',
          );
        }
      }
    };

    const handleOnline = () => {
      if (disposed) return;
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        connectSocket();
      }
    };

    const handleOffline = () => {
      if (!disposed) setConnection('offline');
    };

    const handleVisibility = () => {
      if (disposed || document.visibilityState !== 'visible') return;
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
  }, [matchId, epoch]);

  const activeInnings =
    matchState?.currentInnings === 2 && matchState.innings2
      ? matchState.innings2
      : matchState?.innings1;

  return {
    loading,
    error,
    summary,
    matchState,
    balls,
    commentaryMap,
    connection,
    missedCount,
    viewers,
    lastUpdatedAt,
    lastBallOvers: activeInnings?.overs ?? summary?.overs ?? '0.0',
    flashEvent,
    announcement,
    reload,
  };
}
