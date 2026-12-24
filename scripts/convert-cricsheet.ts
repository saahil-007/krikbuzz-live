import fs from 'node:fs';
import path from 'node:path';
import type {
  BallEvent,
  ExtraType,
  Wicket,
  WicketType,
} from '../packages/contract/src/index.ts';
import { foldBalls, type MatchConfig } from '../packages/engine/src/index.ts';

interface CricsheetDelivery {
  batter: string;
  bowler: string;
  non_striker: string;
  runs: {
    batter: number;
    extras: number;
    total: number;
  };
  extras?: {
    wides?: number;
    noballs?: number;
    byes?: number;
    legbyes?: number;
    penalty?: number;
  };
  wickets?: Array<{
    kind: string;
    player_out: string;
    fielders?: Array<{ name?: string; substitute?: boolean }>;
  }>;
}

interface CricsheetInnings {
  team: string;
  overs: Array<{
    over: number; // 0-based
    deliveries: CricsheetDelivery[];
  }>;
}

interface CricsheetMatch {
  info: {
    teams: [string, string];
    players: Record<string, string[]>;
    dates?: string[];
    venue?: string;
    city?: string;
    event?: { name?: string; stage?: string };
    outcome?: {
      winner?: string;
      by?: { runs?: number; wickets?: number };
      method?: string;
    };
  };
  innings: CricsheetInnings[];
}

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

export interface ReplayMatchFile {
  sourceId: string;
  date: string;
  venue: string;
  attribution: string;
  config: MatchConfig;
  deliveries: ReplayDelivery[];
}

const TEAM_SHORT_CODES: Record<string, string> = {
  India: 'IND',
  Pakistan: 'PAK',
  Australia: 'AUS',
  England: 'ENG',
  'South Africa': 'RSA',
  'New Zealand': 'NZL',
  'Sri Lanka': 'SL',
  'West Indies': 'WI',
  Bangladesh: 'BAN',
  Afghanistan: 'AFG',
  Netherlands: 'NED',
  Ireland: 'IRE',
  Namibia: 'NAM',
  'United Arab Emirates': 'UAE',
  Scotland: 'SCO',
  Zimbabwe: 'ZIM',
};

function teamCode(name: string): string {
  if (TEAM_SHORT_CODES[name]) return TEAM_SHORT_CODES[name];
  return name
    .replace(/[^a-zA-Z\s]/g, '')
    .split(/\s+/)
    .map((p) => p[0] ?? '')
    .join('')
    .toUpperCase()
    .slice(0, 3) || name.slice(0, 3).toUpperCase();
}

function mapWicket(w: NonNullable<CricsheetDelivery['wickets']>[number]): Wicket | null {
  let type: WicketType | null = null;
  let fielder: string | null = w.fielders?.[0]?.name ?? null;

  switch (w.kind) {
    case 'bowled':
      type = 'bowled';
      fielder = null;
      break;
    case 'caught':
      type = 'caught';
      break;
    case 'caught and bowled':
      type = 'caught';
      fielder = null;
      break;
    case 'lbw':
      type = 'lbw';
      fielder = null;
      break;
    case 'stumped':
      type = 'stumped';
      break;
    case 'hit wicket':
      type = 'hitwicket';
      fielder = null;
      break;
    case 'run out':
      type = 'runout';
      break;
    default:
      return null;
  }

  return {
    type,
    batter: w.player_out,
    fielder,
  };
}

function buildOrderedList(firstAppearances: string[], squad: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of [...firstAppearances, ...squad]) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

function convertMatch(sourceId: string, labelTitle: string, raw: CricsheetMatch): ReplayMatchFile {
  if (raw.innings.length < 2) {
    throw new Error(`${sourceId}: expected at least 2 innings, got ${raw.innings.length}`);
  }
  if (raw.info.outcome?.method) {
    throw new Error(`${sourceId}: skipping rain/adjusted match (${raw.info.outcome.method})`);
  }

  const inn1 = raw.innings[0]!;
  const inn2 = raw.innings[1]!;

  const inn1BatOrderSeed: string[] = [];
  const inn1BowlOrderSeed: string[] = [];
  const inn2BatOrderSeed: string[] = [];
  const inn2BowlOrderSeed: string[] = [];

  const deliveries: ReplayDelivery[] = [];
  const expectedRuns: Record<1 | 2, number> = { 1: 0, 2: 0 };
  const expectedWickets: Record<1 | 2, number> = { 1: 0, 2: 0 };
  const expectedLegalBalls: Record<1 | 2, number> = { 1: 0, 2: 0 };

  const inningsPairs: Array<{ num: 1 | 2; data: CricsheetInnings }> = [
    { num: 1, data: inn1 },
    { num: 2, data: inn2 },
  ];

  for (const { num, data } of inningsPairs) {
    for (const overObj of data.overs) {
      const overNum = overObj.over + 1;
      let legalInOver = 0;

      for (const d of overObj.deliveries) {
        if (num === 1) {
          inn1BatOrderSeed.push(d.batter, d.non_striker);
          inn2BowlOrderSeed.push(d.bowler);
        } else {
          inn2BatOrderSeed.push(d.batter, d.non_striker);
          inn1BowlOrderSeed.push(d.bowler);
        }

        const ex = d.extras ?? {};
        let extraType: ExtraType | null = null;
        let extraRuns = 0;
        let legal = true;

        if (ex.wides) {
          extraType = 'wide';
          extraRuns = ex.wides + (ex.byes ?? 0) + (ex.legbyes ?? 0) + (ex.penalty ?? 0);
          legal = false;
        } else if (ex.noballs) {
          extraType = 'noball';
          extraRuns = ex.noballs + (ex.byes ?? 0) + (ex.legbyes ?? 0) + (ex.penalty ?? 0);
          legal = false;
        } else if (ex.byes) {
          extraType = 'bye';
          extraRuns = ex.byes + (ex.penalty ?? 0);
          legal = true;
        } else if (ex.legbyes) {
          extraType = 'legbye';
          extraRuns = ex.legbyes + (ex.penalty ?? 0);
          legal = true;
        } else if (ex.penalty) {
          extraType = 'bye';
          extraRuns = ex.penalty;
          legal = true;
        }

        if (legal) {
          legalInOver += 1;
          expectedLegalBalls[num] += 1;
        }

        const mappedWicket = d.wickets?.[0] ? mapWicket(d.wickets[0]) : null;
        if (d.wickets?.[0] && !mappedWicket) {
          throw new Error(`${sourceId}: unsupported wicket kind "${d.wickets[0].kind}"`);
        }

        expectedRuns[num] += d.runs.total;
        if (mappedWicket) {
          expectedWickets[num] += 1;
        }

        deliveries.push({
          innings: num,
          over: overNum,
          ballInOver: legalInOver,
          legal,
          batter: d.batter,
          nonStriker: d.non_striker,
          bowler: d.bowler,
          runsBat: d.runs.batter,
          extraType,
          extraRuns,
          wicket: mappedWicket,
        });
      }
    }
  }

  const team1Name = inn1.team;
  const team2Name = inn2.team;
  const team1Code = teamCode(team1Name);
  const team2Code = teamCode(team2Name);

  const config: MatchConfig = {
    matchId: 'demo',
    title: labelTitle,
    maxOvers: 20,
    innings1: {
      team: { id: team1Code.toLowerCase(), name: team1Name, shortName: team1Code },
      battingOrder: buildOrderedList(inn1BatOrderSeed, raw.info.players[team1Name] ?? []),
      bowlingOrder: buildOrderedList(inn1BowlOrderSeed, raw.info.players[team1Name] ?? []),
    },
    innings2: {
      team: { id: team2Code.toLowerCase(), name: team2Name, shortName: team2Code },
      battingOrder: buildOrderedList(inn2BatOrderSeed, raw.info.players[team2Name] ?? []),
      bowlingOrder: buildOrderedList(inn2BowlOrderSeed, raw.info.players[team2Name] ?? []),
    },
  };

  // Self-validate strictly against Krikbuzz's pure scoring engine!
  const ballEvents: BallEvent[] = deliveries.map((d, idx) => ({
    type: 'ball',
    seq: idx + 1,
    matchId: 'demo',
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
    ts: new Date().toISOString(),
  }));

  const finalState = foldBalls(config, ballEvents, 1);

  if (finalState.innings1.runs !== expectedRuns[1]) {
    throw new Error(
      `${sourceId}: inn1 runs mismatch (engine=${finalState.innings1.runs}, raw=${expectedRuns[1]})`,
    );
  }
  if (finalState.innings2?.runs !== expectedRuns[2]) {
    throw new Error(
      `${sourceId}: inn2 runs mismatch (engine=${finalState.innings2?.runs}, raw=${expectedRuns[2]})`,
    );
  }
  if (finalState.innings1.wickets !== expectedWickets[1]) {
    throw new Error(
      `${sourceId}: inn1 wickets mismatch (engine=${finalState.innings1.wickets}, raw=${expectedWickets[1]})`,
    );
  }
  if (finalState.innings2?.wickets !== expectedWickets[2]) {
    throw new Error(
      `${sourceId}: inn2 wickets mismatch (engine=${finalState.innings2?.wickets}, raw=${expectedWickets[2]})`,
    );
  }
  if (finalState.innings1.legalBalls !== expectedLegalBalls[1]) {
    throw new Error(
      `${sourceId}: inn1 legal balls mismatch (engine=${finalState.innings1.legalBalls}, raw=${expectedLegalBalls[1]})`,
    );
  }
  if (finalState.innings2?.legalBalls !== expectedLegalBalls[2]) {
    throw new Error(
      `${sourceId}: inn2 legal balls mismatch (engine=${finalState.innings2?.legalBalls}, raw=${expectedLegalBalls[2]})`,
    );
  }
  if (!finalState.completed || !finalState.resultText) {
    throw new Error(`${sourceId}: match did not complete cleanly in foldBalls`);
  }

  console.log(
    `OK ${sourceId} | ${labelTitle} | ${finalState.innings1.battingTeam.shortName} ${finalState.innings1.runs}/${finalState.innings1.wickets} (${finalState.innings1.overs}) vs ${finalState.innings2!.battingTeam.shortName} ${finalState.innings2!.runs}/${finalState.innings2!.wickets} (${finalState.innings2!.overs}) -> ${finalState.resultText} (${deliveries.length} balls)`,
  );

  return {
    sourceId,
    date: raw.info.dates?.[0] ?? '',
    venue: [raw.info.venue, raw.info.city].filter(Boolean).join(', '),
    attribution: 'Match data © Cricsheet (CC BY 3.0)',
    config,
    deliveries,
  };
}

const SELECTED: Array<{ id: string; outName: string; title: string }> = [
  {
    id: '1298150',
    outName: 'ind-vs-pak-2022.json',
    title: 'Pakistan vs India · T20WC 2022 Replay',
  },
  {
    id: '1415755',
    outName: 'ind-vs-sa-2024-final.json',
    title: 'India vs South Africa · T20WC 2024 Final Replay',
  },
  {
    id: '1298179',
    outName: 'pak-vs-eng-2022-final.json',
    title: 'Pakistan vs England · T20WC 2022 Final Replay',
  },
  {
    id: '1415751',
    outName: 'ind-vs-aus-2024.json',
    title: 'India vs Australia · T20WC 2024 Replay',
  },
];

const rawDir = process.argv[2] ?? '/tmp/cricsheet/raw';
const outDir = path.resolve(process.cwd(), 'apps/server/src/simulator/replays');
fs.mkdirSync(outDir, { recursive: true });

for (const item of SELECTED) {
  const rawPath = path.join(rawDir, `${item.id}.json`);
  const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8')) as CricsheetMatch;
  const converted = convertMatch(item.id, item.title, raw);
  fs.writeFileSync(path.join(outDir, item.outName), JSON.stringify(converted));
}
