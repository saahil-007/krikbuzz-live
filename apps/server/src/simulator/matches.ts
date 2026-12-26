import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BallEvent,
  ExtraType,
  HistoricMatchSummary,
  InningsSummaryWs,
  MatchSummary,
  Wicket,
} from '../../../../packages/contract/src/index.ts';
import { foldBalls, type MatchConfig } from '../../../../packages/engine/src/index.ts';
import { buildTemplateInningsSummary } from '../ai/commentary.ts';

export interface ReplayDelivery {
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  legal: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extraType: ExtraType | null;
  extraRuns: number;
  wicket: Wicket | null;
}

export interface ReplayMatch {
  sourceId: string;
  date: string;
  venue: string;
  attribution: string;
  config: MatchConfig;
  deliveries: ReplayDelivery[];
}

const REPLAY_ORDER = [
  'ind-vs-pak-2022.json',
  'ind-vs-sa-2024-final.json',
  'pak-vs-eng-2022-final.json',
  'ind-vs-aus-2024.json',
] as const;

function loadHistoricReplays(): readonly ReplayMatch[] {
  const replaysDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'replays');
  if (!fs.existsSync(replaysDir)) return [];

  const loaded: ReplayMatch[] = [];
  for (const filename of REPLAY_ORDER) {
    const filePath = path.join(replaysDir, filename);
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ReplayMatch;
      if (parsed?.config && Array.isArray(parsed.deliveries) && parsed.deliveries.length > 0) {
        loaded.push(parsed);
      }
    } catch (err) {
      console.error(`[replays] Failed to load ${filename}:`, err);
    }
  }
  return loaded;
}

export const HISTORIC_REPLAYS: readonly ReplayMatch[] = loadHistoricReplays();

export const SCRIPTED_MATCHES: readonly MatchConfig[] = [
  {
    matchId: 'demo',
    title: 'Mariners vs Kites',
    maxOvers: 20,
    innings1: {
      team: { id: 'mar', name: 'Mariners', shortName: 'MAR' },
      battingOrder: [
        'A. Rane',
        'K. Iyer',
        'V. Nair',
        'R. Kulkarni',
        'M. Joshi',
        'T. Rao',
        'P. Sen',
        'N. Verma',
        'D. Shah',
        'H. Patel',
        'G. Bose',
      ],
      bowlingOrder: ['S. Dutt', 'L. Menon', 'B. Singh', 'C. Das', 'E. Gill'],
    },
    innings2: {
      team: { id: 'kit', name: 'Kites', shortName: 'KIT' },
      battingOrder: [
        'S. Rao',
        'P. Desai',
        'A. Gill',
        'K. Bhat',
        'R. Kapoor',
        'M. Khan',
        'N. Hegde',
        'V. Roy',
        'D. Jain',
        'T. Sinha',
        'L. Menon',
      ],
      bowlingOrder: ['D. Shah', 'H. Patel', 'G. Bose', 'P. Sen', 'N. Verma'],
    },
  },
  {
    matchId: 'demo',
    title: 'Vanguard vs Comets',
    maxOvers: 20,
    innings1: {
      team: { id: 'van', name: 'Vanguard', shortName: 'VAN' },
      battingOrder: [
        'R. Shetty',
        'I. Bansal',
        'Y. Malhotra',
        'S. Gokhale',
        'K. Chawla',
        'D. Tiwari',
        'P. Kulkarni',
        'A. Bedi',
        'V. Saxena',
        'M. Solanki',
        'J. Thomas',
      ],
      bowlingOrder: ['N. Qureshi', 'R. Chauhan', 'T. Dhillon', 'S. Rawat', 'K. Pillai'],
    },
    innings2: {
      team: { id: 'com', name: 'Comets', shortName: 'COM' },
      battingOrder: [
        'Z. Merchant',
        'A. Krishnan',
        'P. Deshmukh',
        'R. Ahluwalia',
        'S. Nambiar',
        'T. Dhillon',
        'H. Kothari',
        'V. Pawar',
        'N. Qureshi',
        'R. Chauhan',
        'K. Pillai',
      ],
      bowlingOrder: ['M. Solanki', 'J. Thomas', 'V. Saxena', 'A. Bedi', 'P. Kulkarni'],
    },
  },
  {
    matchId: 'demo',
    title: 'Timberwolves vs Harbor',
    maxOvers: 20,
    innings1: {
      team: { id: 'tim', name: 'Timberwolves', shortName: 'TIM' },
      battingOrder: [
        'K. Sawant',
        'D. Bhardwaj',
        'S. Salvi',
        'R. Parekh',
        'A. Vyas',
        'N. Kadam',
        'P. Bhandari',
        'H. Sood',
        'T. Chatterjee',
        'V. Negi',
        'M. Kamath',
      ],
      bowlingOrder: ['A. Rathi', 'S. Barua', 'G. Shenoy', 'R. Mahajan', 'P. Acharya'],
    },
    innings2: {
      team: { id: 'har', name: 'Harbor', shortName: 'HAR' },
      battingOrder: [
        'M. Dubey',
        'C. Venkatesh',
        'R. Mahajan',
        'S. Barua',
        'K. Menon',
        'A. Rathi',
        'P. Acharya',
        'N. Talwar',
        'D. Sengupta',
        'G. Shenoy',
        'B. Narayanan',
      ],
      bowlingOrder: ['T. Chatterjee', 'V. Negi', 'M. Kamath', 'H. Sood', 'P. Bhandari'],
    },
  },
];

export function getReplayForCycle(cycle: number): ReplayMatch | null {
  if (HISTORIC_REPLAYS.length === 0) return null;
  const idx = ((cycle - 1) % HISTORIC_REPLAYS.length + HISTORIC_REPLAYS.length) % HISTORIC_REPLAYS.length;
  return HISTORIC_REPLAYS[idx] ?? null;
}

export function getReplayBySourceId(sourceId: string): ReplayMatch | null {
  return HISTORIC_REPLAYS.find((r) => r.sourceId === sourceId) ?? null;
}

export function getReplayIndexBySourceId(sourceId: string): number {
  return HISTORIC_REPLAYS.findIndex((r) => r.sourceId === sourceId);
}

export function buildReplayBalls(replay: ReplayMatch): BallEvent[] {
  const baseTs = replay.date ? Date.parse(`${replay.date}T14:00:00.000Z`) : Date.now();
  return replay.deliveries.map((d, idx) => ({
    type: 'ball' as const,
    seq: idx + 1,
    matchId: `replay-${replay.sourceId}`,
    cycle: 1,
    innings: d.innings,
    over: d.over,
    ballInOver: d.ballInOver,
    legal: d.legal,
    batter: d.batter,
    nonStriker: d.nonStriker,
    bowler: d.bowler,
    runsBat: d.runsBat,
    extraType: d.extraType,
    extraRuns: d.extraRuns,
    wicket: d.wicket,
    commentary: null,
    ts: new Date(baseTs + idx * 45_000).toISOString(),
  }));
}

let cachedSummaries: HistoricMatchSummary[] | null = null;

export function listHistoricSummaries(): HistoricMatchSummary[] {
  if (cachedSummaries) return cachedSummaries;
  cachedSummaries = HISTORIC_REPLAYS.map((replay) => {
    const balls = buildReplayBalls(replay);
    const state = foldBalls(replay.config, balls, 1);
    return {
      id: `replay-${replay.sourceId}`,
      sourceId: replay.sourceId,
      title: replay.config.title,
      date: replay.date,
      venue: replay.venue,
      attribution: replay.attribution,
      teams: [replay.config.innings1.team, replay.config.innings2.team],
      innings1Score: `${state.innings1.runs}/${state.innings1.wickets}`,
      innings1Overs: state.innings1.overs,
      innings2Score: state.innings2 ? `${state.innings2.runs}/${state.innings2.wickets}` : '0/0',
      innings2Overs: state.innings2?.overs ?? '0.0',
      resultText: state.resultText,
      totalDeliveries: replay.deliveries.length,
    };
  });
  return cachedSummaries;
}

export function buildReplayArchivePayload(replay: ReplayMatch) {
  const balls = buildReplayBalls(replay);
  const archiveConfig: MatchConfig = {
    ...replay.config,
    matchId: `replay-${replay.sourceId}`,
  };
  const state = foldBalls(archiveConfig, balls, 1);
  const activeInn = state.innings2 ?? state.innings1;
  const match: MatchSummary = {
    id: `replay-${replay.sourceId}`,
    title: replay.config.title,
    teams: [replay.config.innings1.team, replay.config.innings2.team],
    status: 'completed',
    cycle: 1,
    latestSeq: balls.length,
    innings: activeInn.innings,
    runs: activeInn.runs,
    wickets: activeInn.wickets,
    overs: activeInn.overs,
    runRate: activeInn.runRate,
    target: activeInn.target,
    innings1Score: `${state.innings1.runs}/${state.innings1.wickets}`,
    innings1Overs: state.innings1.overs,
    innings2Score: state.innings2 ? `${state.innings2.runs}/${state.innings2.wickets}` : null,
    innings2Overs: state.innings2 ? state.innings2.overs : null,
    runsNeeded: null,
    ballsRemaining: null,
    inInningsBreak: false,
    resultText: state.resultText,
  };
  const archiveTs = balls.at(-1)?.ts ?? new Date().toISOString();
  const inningsSummaries: Partial<Record<1 | 2, InningsSummaryWs>> = {
    1: {
      type: 'innings_summary',
      matchId: `replay-${replay.sourceId}`,
      cycle: 1,
      innings: 1,
      highlights: buildTemplateInningsSummary(state.innings1),
      source: 'template',
      ts: archiveTs,
    },
    ...(state.innings2
      ? {
          2: {
            type: 'innings_summary' as const,
            matchId: `replay-${replay.sourceId}`,
            cycle: 1,
            innings: 2 as const,
            highlights: buildTemplateInningsSummary(state.innings2),
            source: 'template' as const,
            ts: archiveTs,
          },
        }
      : {}),
  };
  return {
    match,
    attribution: replay.attribution,
    date: replay.date,
    venue: replay.venue,
    balls,
    state: {
      matchId: state.matchId,
      title: state.title,
      cycle: 1,
      latestSeq: balls.length,
      config: archiveConfig,
      currentInnings: state.currentInnings,
      innings1: state.innings1,
      innings2: state.innings2,
      completed: state.completed,
      resultText: state.resultText,
      recentBalls: balls.slice(-36),
      inningsSummaries,
    },
  };
}

export function getMatchConfigForCycle(cycle: number): MatchConfig {
  const replay = getReplayForCycle(cycle);
  if (replay) return replay.config;
  const idx = ((cycle - 1) % SCRIPTED_MATCHES.length + SCRIPTED_MATCHES.length) % SCRIPTED_MATCHES.length;
  return SCRIPTED_MATCHES[idx]!;
}
