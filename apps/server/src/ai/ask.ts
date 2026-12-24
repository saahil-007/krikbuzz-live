import {
  AskRouterOutputSchema,
  type AskIntent,
  type AskResponse,
  type AskRouterOutput,
  type BallEvent,
} from '../../../../packages/contract/src/index.ts';
import {
  computeOverRuns,
  type BatterStats,
  type BowlerStats,
  type EngineMatchState,
  type InningsState,
} from '../../../../packages/engine/src/index.ts';
import type { AiTextClient } from './client.ts';

const UNSUPPORTED_MESSAGE =
  "I can only answer questions from this match's recorded balls (score, top scorer, wickets, player stats, run rate, required rate, runs in an over, last wicket, boundaries, extras, and partnership).";

function getActiveInnings(state: EngineMatchState): InningsState {
  return state.currentInnings === 2 && state.innings2 ? state.innings2 : state.innings1;
}

function getTargetInnings(state: EngineMatchState, requested: 1 | 2 | null): InningsState | null {
  if (requested === 1) return state.innings1;
  if (requested === 2) return state.innings2;
  return getActiveInnings(state);
}

function matchPlayerName(query: string, names: string[]): string | null {
  const norm = query.trim().toLowerCase();
  if (!norm) return null;

  // 1. Exact case-insensitive match
  for (const name of names) {
    if (name.toLowerCase() === norm) return name;
  }

  // 2. Last-name or full-token match
  for (const name of names) {
    const parts = name.toLowerCase().split(/[\s.]+/).filter((p) => p.length >= 2);
    if (parts.includes(norm) || name.toLowerCase().includes(norm)) {
      return name;
    }
  }

  // 3. Query contains a player's full name or distinct surname (>= 3 chars)
  for (const name of names) {
    const fullLower = name.toLowerCase();
    if (norm.includes(fullLower)) return name;
    const parts = fullLower.split(/[\s.]+/).filter((p) => p.length >= 3);
    if (parts.some((p) => new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(norm))) {
      return name;
    }
  }

  return null;
}

function collectAllPlayers(state: EngineMatchState): string[] {
  const set = new Set<string>();
  const addInnings = (inn: InningsState | null) => {
    if (!inn) return;
    for (const n of Object.keys(inn.batters)) set.add(n);
    for (const n of Object.keys(inn.bowlers)) set.add(n);
  };
  addInnings(state.innings1);
  addInnings(state.innings2);
  return Array.from(set);
}

function findBatter(
  state: EngineMatchState,
  requestedInnings: 1 | 2 | null,
  player: string,
): { batter: BatterStats; inn: InningsState } | null {
  const candidates: InningsState[] = requestedInnings
    ? ([getTargetInnings(state, requestedInnings)].filter(Boolean) as InningsState[])
    : [getActiveInnings(state), state.currentInnings === 2 ? state.innings1 : state.innings2].filter(
        Boolean,
      ) as InningsState[];

  for (const inn of candidates) {
    const matched = matchPlayerName(player, Object.keys(inn.batters));
    if (matched) return { batter: inn.batters[matched], inn };
  }
  return null;
}

function findBowler(
  state: EngineMatchState,
  requestedInnings: 1 | 2 | null,
  player: string,
): { bowler: BowlerStats; inn: InningsState } | null {
  const candidates: InningsState[] = requestedInnings
    ? ([getTargetInnings(state, requestedInnings)].filter(Boolean) as InningsState[])
    : [getActiveInnings(state), state.currentInnings === 2 ? state.innings1 : state.innings2].filter(
        Boolean,
      ) as InningsState[];

  for (const inn of candidates) {
    const matched = matchPlayerName(player, Object.keys(inn.bowlers));
    if (matched) return { bowler: inn.bowlers[matched], inn };
  }
  return null;
}

function formatStrikeRate(runs: number, balls: number): string {
  if (balls <= 0) return '0.0';
  return ((runs * 100) / balls).toFixed(1);
}

function formatEconomy(runsConceded: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return ((runsConceded * 6) / legalBalls).toFixed(2);
}

export function answerAskFromState(
  routerOutput: AskRouterOutput,
  state: EngineMatchState,
  cycleBalls: BallEvent[],
): { answer: string; intent: AskIntent; asOfOvers: string } {
  const active = getActiveInnings(state);
  const asOfOvers = active.overs;
  const inn = getTargetInnings(state, routerOutput.innings);

  if (routerOutput.intent === 'unsupported') {
    return { answer: UNSUPPORTED_MESSAGE, intent: 'unsupported', asOfOvers };
  }

  if (!inn) {
    return {
      answer: `Innings ${routerOutput.innings} has not started yet.`,
      intent: routerOutput.intent,
      asOfOvers,
    };
  }

  switch (routerOutput.intent) {
    case 'score': {
      const targetClause =
        inn.innings === 2 && inn.target !== null
          ? ` Target is ${inn.target}${inn.runs >= inn.target ? ' (achieved)' : ` (${inn.target - inn.runs} needed)`}.`
          : '';
      const resultClause = state.completed && state.resultText ? ` ${state.resultText}.` : '';
      return {
        answer: `${inn.battingTeam.name}: ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}).${targetClause}${resultClause}`,
        intent: 'score',
        asOfOvers,
      };
    }

    case 'top_scorer': {
      const batters = Object.values(inn.batters);
      if (batters.length === 0 || inn.legalBalls === 0 && inn.runs === 0) {
        return {
          answer: `No batting scores recorded yet in innings ${inn.innings}.`,
          intent: 'top_scorer',
          asOfOvers,
        };
      }
      const maxRuns = Math.max(...batters.map((b) => b.runs));
      if (maxRuns === 0) {
        return {
          answer: `No batter has scored off the bat yet in innings ${inn.innings} (score ${inn.runs}/${inn.wickets} in ${inn.overs} overs).`,
          intent: 'top_scorer',
          asOfOvers,
        };
      }
      const leaders = batters.filter((b) => b.runs === maxRuns);
      const formatted = leaders
        .map((b) => `${b.name} (${b.runs} off ${b.balls}b, ${b.fours}×4, ${b.sixes}×6)`)
        .join(', ');
      return {
        answer: `Top scorer in innings ${inn.innings}: ${formatted}.`,
        intent: 'top_scorer',
        asOfOvers,
      };
    }

    case 'top_wicket_taker': {
      const bowlers = Object.values(inn.bowlers);
      const maxWickets = bowlers.length > 0 ? Math.max(...bowlers.map((b) => b.wickets)) : 0;
      if (maxWickets === 0) {
        return {
          answer: `No bowler has taken a wicket yet in innings ${inn.innings}.`,
          intent: 'top_wicket_taker',
          asOfOvers,
        };
      }
      const leaders = bowlers
        .filter((b) => b.wickets === maxWickets)
        .sort((a, b) => a.runsConceded - b.runsConceded);
      const formatted = leaders
        .map((b) => `${b.name} (${b.wickets}/${b.runsConceded} in ${b.overs} ov)`)
        .join(', ');
      return {
        answer: `Top wicket-taker in innings ${inn.innings}: ${formatted}.`,
        intent: 'top_wicket_taker',
        asOfOvers,
      };
    }

    case 'batter_stats': {
      if (!routerOutput.player) {
        return {
          answer: `Please name a batter from this match so I can look up their stats.`,
          intent: 'batter_stats',
          asOfOvers,
        };
      }
      const hit = findBatter(state, routerOutput.innings, routerOutput.player);
      if (!hit) {
        return {
          answer: `I don't have batting stats for "${routerOutput.player}" in this match's recorded balls.`,
          intent: 'batter_stats',
          asOfOvers,
        };
      }
      const { batter, inn: batterInn } = hit;
      const status = batter.out && batter.dismissal ? batter.dismissal : 'not out';
      const sr = formatStrikeRate(batter.runs, batter.balls);
      return {
        answer: `${batter.name} (${batterInn.battingTeam.shortName}, innings ${batterInn.innings}): ${batter.runs} off ${batter.balls} balls (SR ${sr}, ${batter.fours}×4, ${batter.sixes}×6) — ${status}.`,
        intent: 'batter_stats',
        asOfOvers,
      };
    }

    case 'bowler_stats': {
      if (!routerOutput.player) {
        return {
          answer: `Please name a bowler from this match so I can look up their figures.`,
          intent: 'bowler_stats',
          asOfOvers,
        };
      }
      const hit = findBowler(state, routerOutput.innings, routerOutput.player);
      if (!hit) {
        return {
          answer: `I don't have bowling figures for "${routerOutput.player}" in this match's recorded balls.`,
          intent: 'bowler_stats',
          asOfOvers,
        };
      }
      const { bowler, inn: bowlInn } = hit;
      const econ = formatEconomy(bowler.runsConceded, bowler.balls);
      return {
        answer: `${bowler.name} (${bowlInn.bowlingTeam.shortName}, innings ${bowlInn.innings}): ${bowler.wickets}/${bowler.runsConceded} in ${bowler.overs} overs (econ ${econ}, ${bowler.wides}w, ${bowler.noBalls}nb).`,
        intent: 'bowler_stats',
        asOfOvers,
      };
    }

    case 'run_rate': {
      return {
        answer: `${inn.battingTeam.name} run rate in innings ${inn.innings}: ${inn.runRate} (${inn.runs}/${inn.wickets} in ${inn.overs} overs).`,
        intent: 'run_rate',
        asOfOvers,
      };
    }

    case 'required_rate': {
      const chaseInn = routerOutput.innings === 1 ? null : state.innings2;
      if (!chaseInn || chaseInn.target === null) {
        return {
          answer: 'Required run rate is only available during the second innings chase.',
          intent: 'required_rate',
          asOfOvers,
        };
      }
      if (chaseInn.runs >= chaseInn.target) {
        return {
          answer: `${chaseInn.battingTeam.name} has already reached the target of ${chaseInn.target} (${chaseInn.runs}/${chaseInn.wickets}).`,
          intent: 'required_rate',
          asOfOvers,
        };
      }
      const maxOvers = state.config.maxOvers ?? 20;
      const ballsLeft = Math.max(0, maxOvers * 6 - chaseInn.legalBalls);
      const runsNeeded = chaseInn.target - chaseInn.runs;
      return {
        answer: `Required run rate for ${chaseInn.battingTeam.name}: ${chaseInn.requiredRate ?? '—'} (${runsNeeded} runs needed from ${ballsLeft} legal balls, target ${chaseInn.target}).`,
        intent: 'required_rate',
        asOfOvers,
      };
    }

    case 'runs_in_over': {
      const overNum = routerOutput.over ?? inn.currentOverNumber;
      const overBalls = cycleBalls.filter(
        (b) => b.cycle === state.cycle && b.innings === inn.innings && b.over === overNum,
      );
      if (overBalls.length === 0) {
        return {
          answer: `Over ${overNum} of innings ${inn.innings} has not started yet.`,
          intent: 'runs_in_over',
          asOfOvers,
        };
      }
      const runs = computeOverRuns(cycleBalls, state.cycle, inn.innings, overNum);
      const wickets = overBalls.filter((b) => b.wicket !== null).length;
      const summary = inn.overSummaries[overNum];
      const status = summary?.completed ? 'completed' : 'in progress';
      const wktLabel = wickets === 1 ? '1 wicket' : `${wickets} wickets`;
      return {
        answer: `Over ${overNum} (innings ${inn.innings}, ${status}): ${runs} run${runs === 1 ? '' : 's'} and ${wktLabel}.`,
        intent: 'runs_in_over',
        asOfOvers,
      };
    }

    case 'last_wicket': {
      if (!inn.lastWicket) {
        return {
          answer: `No wickets have fallen yet in innings ${inn.innings}.`,
          intent: 'last_wicket',
          asOfOvers,
        };
      }
      const lw = inn.lastWicket;
      return {
        answer: `Last wicket (innings ${inn.innings}): ${lw.batter} (${lw.runs} off ${lw.balls}b), ${lw.type} off ${lw.bowler} at ${lw.over} overs.`,
        intent: 'last_wicket',
        asOfOvers,
      };
    }

    case 'boundaries': {
      const batters = Object.values(inn.batters);
      const fours = batters.reduce((sum, b) => sum + b.fours, 0);
      const sixes = batters.reduce((sum, b) => sum + b.sixes, 0);
      const totalBoundaryRuns = fours * 4 + sixes * 6;
      return {
        answer: `Boundaries in innings ${inn.innings}: ${fours} four${fours === 1 ? '' : 's'} and ${sixes} six${sixes === 1 ? '' : 'es'} (${totalBoundaryRuns} runs).`,
        intent: 'boundaries',
        asOfOvers,
      };
    }

    case 'extras': {
      const e = inn.extras;
      return {
        answer: `Extras in innings ${inn.innings}: ${e.total} total (${e.wides}w, ${e.noBalls}nb, ${e.byes}b, ${e.legByes}lb).`,
        intent: 'extras',
        asOfOvers,
      };
    }

    case 'partnership': {
      const status = inn.completed ? 'final' : 'current';
      return {
        answer: `${status[0].toUpperCase()}${status.slice(1)} partnership (${inn.striker} & ${inn.nonStriker}, innings ${inn.innings}): ${inn.partnershipRuns} run${inn.partnershipRuns === 1 ? '' : 's'} off ${inn.partnershipBalls} legal ball${inn.partnershipBalls === 1 ? '' : 's'}.`,
        intent: 'partnership',
        asOfOvers,
      };
    }
  }
}

export function routeQuestionLocal(question: string, state: EngineMatchState): AskRouterOutput {
  const q = question.trim().toLowerCase();

  // Extract explicit innings mention
  let innings: 1 | 2 | null = null;
  if (/\b(1st|first)\s+innings\b|\binnings\s*1\b/.test(q)) innings = 1;
  else if (/\b(2nd|second)\s+innings\b|\binnings\s*2\b/.test(q)) innings = 2;

  // Reject clear off-topic / predictive / weather / historical queries
  if (
    /\b(weather|rain|forecast|humidity|temperature|pitch report|who will win|predict|win probability|toss|stadium|umpire|world cup|ipl|yesterday|history|joke|recipe|news|stock)\b/.test(
      q,
    )
  ) {
    return { intent: 'unsupported', player: null, over: null, innings };
  }

  // Extract over number if mentioned
  const overMatch =
    q.match(/\bover\s*(?:#|no\.?)?\s*(\d{1,2})\b/) ??
    q.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+over\b/);
  const overNum = overMatch ? Number(overMatch[1]) : null;
  const over = overNum !== null && overNum >= 1 && overNum <= 20 ? overNum : null;

  if (over !== null && /\b(run|runs|score|scored|wicket|went|happen|how many)\b/.test(q)) {
    return { intent: 'runs_in_over', player: null, over, innings };
  }
  if (/\b(this over|current over|last over)\b/.test(q) && /\b(run|runs|score|scored|how many)\b/.test(q)) {
    const active = getActiveInnings(state);
    const targetOver = q.includes('last over')
      ? Math.max(1, active.currentOverNumber - 1)
      : active.currentOverNumber;
    return { intent: 'runs_in_over', player: null, over: targetOver, innings };
  }

  if (/\b(top\s+scor|highest\s+scor|leading\s+scor|most\s+runs|who.*leading.*run|orange\s+cap)/.test(q)) {
    return { intent: 'top_scorer', player: null, over: null, innings };
  }

  if (/\b(top\s+wicket|most\s+wicket|highest\s+wicket|leading\s+wicket|best\s+bowler|purple\s+cap)/.test(q)) {
    return { intent: 'top_wicket_taker', player: null, over: null, innings };
  }

  if (/\b(required|rrr|chase rate|need per over|run rate needed|runs needed|how many.*needed|need to win|chase)\b/.test(q)) {
    return { intent: 'required_rate', player: null, over: null, innings };
  }

  if (/\b(run rate|crr|scoring rate)\b/.test(q)) {
    return { intent: 'run_rate', player: null, over: null, innings };
  }

  if (/\b(last wicket|recent wicket|who got out|latest dismissal|last out)\b/.test(q)) {
    return { intent: 'last_wicket', player: null, over: null, innings };
  }

  if (/\b(boundar|how many six|how many four)|\b(fours?|sixes?|4s|6s)\b/.test(q)) {
    return { intent: 'boundaries', player: null, over: null, innings };
  }

  if (/\b(extras?|wides?|no.?balls?|noballs?|byes?|leg.?byes?)\b/.test(q)) {
    return { intent: 'extras', player: null, over: null, innings };
  }

  if (/\b(partnerships?|stand|together|who is batting|current batters|at the crease|batting pair|on strike)\b/.test(q)) {
    return { intent: 'partnership', player: null, over: null, innings };
  }

  // Match known players from match state for batter/bowler stats
  const allPlayers = collectAllPlayers(state);
  const matchedPlayer = matchPlayerName(q, allPlayers);
  if (matchedPlayer) {
    const looksLikeBowling = /\b(bowl|wicket|econom|conced|figure|over|spell)/.test(q);
    return {
      intent: looksLikeBowling ? 'bowler_stats' : 'batter_stats',
      player: matchedPlayer,
      over: null,
      innings,
    };
  }

  // Unknown player stat lookup pattern (so we refuse honestly instead of falling back to score)
  const unknownPlayerMatch = q.match(/\b(?:how many runs (?:did|has)|stats for|figures for)\s+([a-z][a-z\s.]{1,30})/i);
  if (unknownPlayerMatch) {
    const rawName = unknownPlayerMatch[1].replace(/\b(score|scored|have|has|in|this|match|today|take|took)\b/gi, '').trim();
    if (rawName.length >= 2) {
      return {
        intent: /\bwicket|bowl|figure/.test(q) ? 'bowler_stats' : 'batter_stats',
        player: rawName,
        over: null,
        innings,
      };
    }
  }

  if (/\b(who is bowling|current bowler|bowling)\b/.test(q)) {
    const active = getTargetInnings(state, innings) ?? getActiveInnings(state);
    return {
      intent: 'bowler_stats',
      player: active.currentBowler,
      over: null,
      innings,
    };
  }

  if (/\b(score|scorecard|total|overs?|wickets?|how many wickets|powerplay|target|status|batting|what is the match|winning)\b/.test(q)) {
    return { intent: 'score', player: null, over: null, innings };
  }

  return { intent: 'unsupported', player: null, over: null, innings };
}

const CLEARLY_OFF_TOPIC_RE =
  /\b(weather|rain|forecast|humidity|temperature|pitch report|who will win|predict|win probability|toss|stadium|umpire|world cup|ipl|yesterday|history|joke|recipe|news|stock|crypto|bitcoin|movie|song|president)\b/i;

export async function askTheMatch(
  question: string,
  state: EngineMatchState,
  cycleBalls: BallEvent[],
  aiClient?: AiTextClient,
): Promise<AskResponse> {
  // Fast path: deterministic local routing answers instantly with zero LLM wait
  const localRoute = routeQuestionLocal(question, state);
  if (localRoute.intent !== 'unsupported') {
    return answerAskFromState(localRoute, state, cycleBalls);
  }

  // Immediate refusal for blatantly off-topic questions without waiting on LLM
  if (CLEARLY_OFF_TOPIC_RE.test(question)) {
    return answerAskFromState(localRoute, state, cycleBalls);
  }

  // Ambiguous natural-language match question -> consult Gemini JSON router
  if (aiClient?.hasProvider()) {
    const knownPlayers = collectAllPlayers(state);
    const json = await aiClient.generateJson({
      systemInstruction:
        'Route a cricket fan question into one of the exact intents. Do NOT answer the question. Set intent to "unsupported" for predictions, weather, opinions, history, or anything not answerable from recorded ball-by-ball stats. Copy player names cleanly if mentioned.',
      prompt: JSON.stringify({ question, knownPlayers, currentInnings: state.currentInnings }),
      schema: {
        type: 'object',
        properties: {
          intent: {
            type: 'string',
            enum: [
              'score',
              'top_scorer',
              'top_wicket_taker',
              'batter_stats',
              'bowler_stats',
              'run_rate',
              'required_rate',
              'runs_in_over',
              'last_wicket',
              'boundaries',
              'extras',
              'partnership',
              'unsupported',
            ],
          },
          player: { type: ['string', 'null'] },
          over: { type: ['integer', 'null'] },
          innings: { type: ['integer', 'null'], enum: [1, 2, null] },
        },
        required: ['intent', 'player', 'over', 'innings'],
      },
      timeoutMs: 2500,
    });

    const parsed = AskRouterOutputSchema.safeParse(json);
    if (parsed.success) {
      return answerAskFromState(parsed.data, state, cycleBalls);
    }
  }

  return answerAskFromState(localRoute, state, cycleBalls);
}
