import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExtraType, Wicket } from '../../../../packages/contract/src/index.ts';
import type { MatchConfig } from '../../../../packages/engine/src/index.ts';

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

export function getMatchConfigForCycle(cycle: number): MatchConfig {
  const replay = getReplayForCycle(cycle);
  if (replay) return replay.config;
  const idx = ((cycle - 1) % SCRIPTED_MATCHES.length + SCRIPTED_MATCHES.length) % SCRIPTED_MATCHES.length;
  return SCRIPTED_MATCHES[idx]!;
}
