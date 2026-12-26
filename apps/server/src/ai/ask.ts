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

const OFF_TOPIC_EXTERNAL_RE =
  /\b(weather|rain|forecast|humidity|temperature|stock|stocks|crypto|bitcoin|recipe|movie|movies|song|songs|president|prime minister|news|joke|jokes|homework|essay|code|javascript|python)\b/i;

const CRICKET_EXTERNAL_RE =
  /\b(toss|pitch report|umpire|stadium|crowd|world cup|ipl|yesterday|history|all.?time|career|ranking|rankings|ball speed|bowling speed|kmph|kph|mph|longest six|six distance|wagon wheel|pitch map|hawk.?eye|drs|ultra.?edge|snicko|auction|salary)\b/i;

const GREETING_RE =
  /^(hi+|hey+|heya+|hello+|yo+|sup|hola|namaste|howdy|good\s+(morning|afternoon|evening)|what'?s\s+up|whats\s+up|how\s+are\s+you|how\s+r\s+u)(\s+(there|mate|bro|bot|ai|coach|analyst|buddy|krikbuzz))?[\s!?.]*$/i;

const THANKS_RE =
  /^(thanks|thank\s+you|thx|ty|cheers|appreciate\s+it|nice|cool|awesome|great|good\s+job|well\s+done|sweet|perfect|ok|okay|got\s+it|bye|goodbye|see\s+ya|cya)[\s!?.]*$/i;

const HELP_RE =
  /\b(who\s+are\s+you|what\s+are\s+you|what\s+can\s+you\s+do|what\s+can\s+i\s+ask|help\s+me|^help$|^commands$|^menu$|how\s+does\s+this\s+work)\b/i;

const WIN_OUTLOOK_RE =
  /\b(who\s+won|winner|match\s+result|what\s+was\s+the\s+result|final\s+result|who\s+will\s+win|who'?s\s+winning|whos\s+winning|who\s+is\s+winning|who'?s\s+ahead|whos\s+ahead|who\s+is\s+ahead|who\s+has\s+the\s+edge|upper\s+hand|win\s*(%|percent|percentage|prob|probability|chance|chances|odds|predictor)?|chances?\s+of|chance\s+to\s+win|predict|prediction|forecast\s+the\s+match|likely\s+to\s+win|favor|favour|favourite|favorite|can\s+.+\s+(win|chase|defend)|will\s+.+\s+(win|chase|defend)|projected\s+score|par\s+score|what\s+total|final\s+score\s+prediction)\b/i;

const MOMENTUM_RE =
  /\b(momentum|pulse\s+check|how\s+is\s+the\s+match\s+going|how'?s\s+the\s+match|hows\s+the\s+match|how\s+is\s+.+\s+going|what'?s\s+happening|whats\s+happening|match\s+situation|situation|match\s+summary|give\s+me\s+a\s+summary|recap|overview|brief\s+me|update\s+me|quick\s+update|last\s+few\s+overs|recent\s+overs|recent\s+form|in\s+control|on\s+top)\b/i;

type ConversationalKind = 'greeting' | 'thanks' | 'help';

function getActiveInnings(state: EngineMatchState): InningsState {
  return state.currentInnings === 2 && state.innings2 ? state.innings2 : state.innings1;
}

function getTargetInnings(state: EngineMatchState, requested: 1 | 2 | null): InningsState | null {
  if (requested === 1) return state.innings1;
  if (requested === 2) return state.innings2;
  return getActiveInnings(state);
}

function getMaxOvers(state: EngineMatchState): number {
  return state.config.maxOvers ?? 20;
}

function matchPlayerName(query: string, names: string[]): string | null {
  const norm = query.trim().toLowerCase();
  if (!norm) return null;

  // 1. Exact case-insensitive match
  for (const name of names) {
    if (name.toLowerCase() === norm) return name;
  }

  // 2. Last-name or full-token match (guard against short greetings like "hi" matching "Rohit")
  if (norm.length >= 3) {
    for (const name of names) {
      const parts = name.toLowerCase().split(/[\s.]+/).filter((p) => p.length >= 2);
      if (parts.includes(norm) || name.toLowerCase().includes(norm)) {
        return name;
      }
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

function formatTeamShort(inn: InningsState): string {
  return `${inn.battingTeam.shortName} ${inn.runs}/${inn.wickets} (${inn.overs})`;
}

function getTopBatter(inn: InningsState): BatterStats | null {
  const list = Object.values(inn.batters);
  if (list.length === 0) return null;
  list.sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  return list[0].runs > 0 ? list[0] : null;
}

function getTopBowler(inn: InningsState): BowlerStats | null {
  const list = Object.values(inn.bowlers);
  if (list.length === 0) return null;
  list.sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);
  return list[0].wickets > 0 ? list[0] : null;
}

function getRecentForm(state: EngineMatchState, cycleBalls: BallEvent[]) {
  const active = getActiveInnings(state);
  const innBalls = cycleBalls
    .filter((b) => b.cycle === state.cycle && b.innings === active.innings)
    .sort((a, b) => a.seq - b.seq);

  const windowSize = 18; // last 3 overs of legal deliveries (or all recorded so far)
  let legalCount = 0;
  const recentBalls: BallEvent[] = [];
  for (let i = innBalls.length - 1; i >= 0 && legalCount < windowSize; i -= 1) {
    const b = innBalls[i];
    recentBalls.push(b);
    if (b.legal) legalCount += 1;
  }
  recentBalls.reverse();

  const runs = recentBalls.reduce((sum, b) => sum + b.runsBat + b.extraRuns, 0);
  const wickets = recentBalls.filter((b) => b.wicket !== null).length;
  const runRate = legalCount > 0 ? Number(((runs * 6) / legalCount).toFixed(2)) : 0;
  const oversSpan = legalCount > 0 ? `${Math.floor(legalCount / 6)}.${legalCount % 6}` : '0.0';

  let edge: 'batting' | 'bowling' | 'balanced' = 'balanced';
  if (legalCount >= 6) {
    if (runRate >= 11.0 && wickets <= 2) edge = 'batting';
    else if (runRate >= 9.2 && wickets <= 1) edge = 'batting';
    else if (wickets >= 3 || (wickets >= 2 && runRate < 8.5) || runRate < 6.0) edge = 'bowling';
  }

  return { runs, wickets, legalBalls: legalCount, oversSpan, runRate, edge };
}

function getMatchPhase(
  state: EngineMatchState,
): 'innings_1' | 'innings_break' | 'innings_2' | 'completed' {
  if (state.completed) return 'completed';
  if (state.currentInnings === 2 && state.innings2) return 'innings_2';
  if (state.innings1.completed) return 'innings_break';
  return 'innings_1';
}

function detectConversationalKind(question: string): ConversationalKind | null {
  const q = question.trim();
  if (GREETING_RE.test(q)) return 'greeting';
  if (THANKS_RE.test(q)) return 'thanks';
  if (HELP_RE.test(q)) return 'help';
  return null;
}

function formatCurrentScoreline(state: EngineMatchState): string {
  const phase = getMatchPhase(state);
  if (phase === 'completed' && state.innings2) {
    return `${formatTeamShort(state.innings1)} vs ${formatTeamShort(state.innings2)}`;
  }
  if (phase === 'innings_2' && state.innings2) {
    return `${formatTeamShort(state.innings2)} chasing ${state.innings2.target}`;
  }
  if (phase === 'innings_break') {
    return `${formatTeamShort(state.innings1)} at the break (target ${state.innings1.runs + 1})`;
  }
  return formatTeamShort(state.innings1);
}

function buildConversationalReply(
  kind: ConversationalKind,
  state: EngineMatchState,
): { answer: string; intent: AskIntent; asOfOvers: string; label: string } {
  const active = getActiveInnings(state);
  const phase = getMatchPhase(state);
  const teamA = state.innings1.battingTeam.shortName;
  const teamB = state.innings1.bowlingTeam.shortName;
  const scoreline = formatCurrentScoreline(state);

  if (kind === 'greeting') {
    if (phase === 'completed') {
      const outcome = state.resultText ? ` — ${state.resultText}` : '';
      return {
        answer: `Hey! We're looking at ${teamA} vs ${teamB} (${scoreline}${outcome}). Ask me anything about player stats, turning points, over breakdowns, or a quick recap.`,
        intent: 'score',
        asOfOvers: active.overs,
        label: 'Match analyst',
      };
    }
    return {
      answer: `Hey! ${teamA} vs ${teamB} is right here at ${scoreline}. Ask me about win chances, momentum, player stats, partnerships, or any over.`,
      intent: 'score',
      asOfOvers: active.overs,
      label: 'Match analyst',
    };
  }

  if (kind === 'thanks') {
    const tail =
      phase === 'completed'
        ? 'Jump back in anytime if you want to dig into another over or player.'
        : `Stick around — ${teamA} vs ${teamB} is at ${scoreline}.`;
    return {
      answer: `Anytime! ${tail}`,
      intent: 'score',
      asOfOvers: active.overs,
      label: 'Match analyst',
    };
  }

  return {
    answer: `I'm your live match analyst for ${teamA} vs ${teamB}, working strictly off the recorded ball-by-ball data. You can ask me for win chances, projected score, momentum, live or final scores, player stats, over-by-over runs, last wicket, boundaries, extras, or partnerships.`,
    intent: 'score',
    asOfOvers: active.overs,
    label: 'Match analyst',
  };
}

function buildPoliteOffTopicReply(
  question: string,
  state: EngineMatchState,
): { answer: string; intent: AskIntent; asOfOvers: string; label: string } {
  const active = getActiveInnings(state);
  const scoreline = formatCurrentScoreline(state);
  const isWeather = /\b(weather|rain|forecast|humidity|temperature)\b/i.test(question);
  const isCricketMeta = CRICKET_EXTERNAL_RE.test(question);

  if (isWeather) {
    return {
      answer: `I don't have live weather feeds for this ground, so I can't call rain or conditions reliably. From the match itself (${scoreline}), I can break down win chances, momentum, player stats, or any over instead.`,
      intent: 'unsupported',
      asOfOvers: active.overs,
      label: 'Match desk',
    };
  }

  if (isCricketMeta) {
    return {
      answer: `I don't have broadcast telemetry, toss, pitch, or outside tournament records in this ball-by-ball feed — only what's happened out in the middle (${scoreline}). Happy to check scoring trends, top performers, momentum, or win chances right now.`,
      intent: 'unsupported',
      asOfOvers: active.overs,
      label: 'Match desk',
    };
  }

  return {
    answer: `That one sits outside the match feed, so I'd rather not guess! I'm right here with ${scoreline} if you want to check win chances, momentum, player numbers, or a specific over.`,
    intent: 'unsupported',
    asOfOvers: active.overs,
    label: 'Match desk',
  };
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function computeWinAssessment(
  state: EngineMatchState,
  cycleBalls: BallEvent[],
): { answer: string; intent: AskIntent; asOfOvers: string; label: string } {
  const active = getActiveInnings(state);
  const phase = getMatchPhase(state);
  const maxOvers = getMaxOvers(state);
  const maxBalls = maxOvers * 6;
  const recent = getRecentForm(state, cycleBalls);

  // Completed match — state the exact recorded outcome
  if (phase === 'completed' && state.innings2) {
    const result = state.resultText || 'Match completed';
    const top1 = getTopBatter(state.innings1);
    const top2 = getTopBatter(state.innings2);
    const keyBatters = [
      top1 ? `${top1.name} (${top1.runs} off ${top1.balls})` : null,
      top2 ? `${top2.name} (${top2.runs} off ${top2.balls})` : null,
    ].filter(Boolean);
    const standouts = keyBatters.length > 0 ? ` Standouts with the bat: ${keyBatters.join(' and ')}.` : '';
    return {
      answer: `This one is already in the books — ${result}. Final scorelines: ${formatTeamShort(state.innings1)} vs ${formatTeamShort(state.innings2)}.${standouts}`,
      intent: 'score',
      asOfOvers: active.overs,
      label: 'Final result',
    };
  }

  // Innings break — compare target against T20 par
  if (phase === 'innings_break') {
    const inn1 = state.innings1;
    const target = inn1.runs + 1;
    const rrr = (target / maxOvers).toFixed(2);
    const basePar = 165 * (maxOvers / 20);
    const diff = basePar - target;
    const chaseProb = Math.min(82, Math.max(18, Math.round(sigmoid((diff / 28) * 1.15) * 100)));
    const defendProb = 100 - chaseProb;
    const fav =
      chaseProb > 54
        ? `${inn1.bowlingTeam.shortName} hold a slight edge chasing`
        : defendProb > 54
          ? `${inn1.battingTeam.shortName} hold the edge defending`
          : `it looks right in the balance`;
    return {
      answer: `Live estimate at the break: ${inn1.battingTeam.shortName} ${defendProb}% – ${inn1.bowlingTeam.shortName} ${chaseProb}%, so ${fav}. ${inn1.bowlingTeam.shortName} need ${target} in ${maxOvers} overs (RRR ${rrr}) against a typical par of ~${Math.round(basePar)}.`,
      intent: 'required_rate',
      asOfOvers: inn1.overs,
      label: 'Win outlook',
    };
  }

  // Innings 2 chase — calibrated resource-based estimate from recorded numbers
  if (phase === 'innings_2' && state.innings2 && state.innings2.target !== null) {
    const inn2 = state.innings2;
    const target = state.innings2.target;
    const runsNeeded = target - inn2.runs;
    const ballsRemaining = Math.max(0, maxBalls - inn2.legalBalls);
    const wicketsInHand = Math.max(0, 10 - inn2.wickets);
    const rrrNum = ballsRemaining > 0 ? (runsNeeded * 6) / ballsRemaining : 99;
    const rrrStr = inn2.requiredRate ?? (ballsRemaining > 0 ? rrrNum.toFixed(2) : '—');

    if (runsNeeded <= 0) {
      return {
        answer: `${inn2.battingTeam.name} have crossed the target of ${target} (${inn2.runs}/${inn2.wickets} in ${inn2.overs} ov).`,
        intent: 'required_rate',
        asOfOvers: inn2.overs,
        label: 'Final result',
      };
    }

    if (ballsRemaining === 0 || wicketsInHand === 0) {
      return {
        answer: `${inn2.bowlingTeam.name} have defended ${target} — ${inn2.battingTeam.shortName} finished on ${inn2.runs}/${inn2.wickets}.`,
        intent: 'required_rate',
        asOfOvers: inn2.overs,
        label: 'Final result',
      };
    }

    const basePar = 165 * (maxOvers / 20);
    const timeFactor = Math.pow(ballsRemaining / maxBalls, 0.78);
    const wicketFactor = 0.15 + 0.85 * Math.pow(wicketsInHand / 10, 0.65);
    let expectedRemaining = basePar * timeFactor * wicketFactor;

    // Gentle momentum adjustment from the last 3 overs once at least 6 legal balls are bowled
    if (recent.legalBalls >= 6) {
      const momentumBoost = (recent.runRate - 8.25) * 0.45 - recent.wickets * 1.6;
      const weight = Math.min(1, recent.legalBalls / 18) * Math.min(1, ballsRemaining / 30);
      expectedRemaining += momentumBoost * weight;
    }

    const diff = expectedRemaining - runsNeeded;
    const sigma = Math.max(4.5, 28 * Math.sqrt(ballsRemaining / maxBalls));
    const slope = ballsRemaining <= 12 ? 1.5 : 1.15;
    const battingProb = Math.min(95, Math.max(5, Math.round(sigmoid((diff / sigma) * slope) * 100)));
    const bowlingProb = 100 - battingProb;

    const leader =
      battingProb >= 60
        ? `${inn2.battingTeam.shortName} are in front`
        : bowlingProb >= 60
          ? `${inn2.bowlingTeam.shortName} have the edge`
          : `it's neck and neck`;

    const recentClause =
      recent.legalBalls >= 6
        ? ` Recent ${recent.oversSpan} ov: ${recent.runs}/${recent.wickets} (RR ${recent.runRate.toFixed(2)}).`
        : '';

    return {
      answer: `Live estimate from the chase: ${inn2.battingTeam.shortName} ${battingProb}% – ${inn2.bowlingTeam.shortName} ${bowlingProb}%, so ${leader}. They need ${runsNeeded} off ${ballsRemaining} legal balls with ${wicketsInHand} wicket${wicketsInHand === 1 ? '' : 's'} left (RRR ${rrrStr} vs current RR ${inn2.runRate}).${recentClause}`,
      intent: 'required_rate',
      asOfOvers: inn2.overs,
      label: 'Win outlook',
    };
  }

  // Innings 1 — projected score range + who currently holds momentum
  const inn1 = state.innings1;
  const ballsBowled = inn1.legalBalls;
  const ballsLeft = Math.max(0, maxBalls - ballsBowled);
  const crr = ballsBowled > 0 ? (inn1.runs * 6) / ballsBowled : 8.0;
  const wicketsInHand = Math.max(0, 10 - inn1.wickets);

  if (ballsBowled < 6) {
    return {
      answer: `Way too early to call win odds with ${inn1.runs}/${inn1.wickets} in ${inn1.overs} overs. Let the first couple of overs settle and I'll give you a live projected total and momentum read.`,
      intent: 'score',
      asOfOvers: inn1.overs,
      label: 'Projected score',
    };
  }

  const baseRate = ballsBowled >= 18 ? crr * 0.65 + (recent.legalBalls >= 6 ? recent.runRate * 0.35 : crr * 0.35) : crr * 0.45 + 8.0 * 0.55;
  const wicketMultiplier = 0.72 + Math.min(10, wicketsInHand) * 0.038; // 10w→1.10, 7w→0.99, 5w→0.91, 2w→0.80
  const projectedRate = Math.max(4.5, Math.min(13.5, baseRate * wicketMultiplier));
  const projected = Math.round(inn1.runs + (projectedRate * ballsLeft) / 6);
  const spread =
    ballsLeft <= 6
      ? Math.max(2, Math.min(6, Math.round(ballsLeft * 0.8)))
      : Math.max(8, Math.round(ballsLeft * 0.14));
  const projLow = Math.max(inn1.runs, projected - spread);
  const projHigh = projected + spread;

  const basePar = 165 * (maxOvers / 20);
  const diff = projected - basePar;
  const battingEdge = Math.min(72, Math.max(28, Math.round(sigmoid((diff / 30) * 1.1) * 100)));
  const bowlingEdge = 100 - battingEdge;
  const read =
    projected >= basePar + 12
      ? `${inn1.battingTeam.shortName} are pacing above par`
      : projected <= basePar - 12
        ? `${inn1.bowlingTeam.shortName} have pulled things back nicely`
        : `it's hovering right around par`;

  return {
    answer: `Projected ${maxOvers}-over score: ${projLow}–${projHigh} (around ${projected}). Based on ${inn1.runs}/${inn1.wickets} in ${inn1.overs} ov (RR ${inn1.runRate}) and ${wicketsInHand} wickets in hand, ${read} — roughly ${inn1.battingTeam.shortName} ${battingEdge}% – ${inn1.bowlingTeam.shortName} ${bowlingEdge}% as a live estimate before the chase starts.`,
    intent: 'score',
    asOfOvers: inn1.overs,
    label: 'Projected score',
  };
}

function buildMomentumReply(
  state: EngineMatchState,
  cycleBalls: BallEvent[],
): { answer: string; intent: AskIntent; asOfOvers: string; label: string } {
  const active = getActiveInnings(state);
  const phase = getMatchPhase(state);
  const recent = getRecentForm(state, cycleBalls);

  if (phase === 'completed') {
    return computeWinAssessment(state, cycleBalls);
  }

  if (active.legalBalls === 0 && active.runs === 0) {
    return {
      answer: `${active.battingTeam.name} are just getting underway in innings ${active.innings}. Ask again after a few balls for momentum and scoring trends.`,
      intent: 'score',
      asOfOvers: active.overs,
      label: 'Momentum',
    };
  }

  const parts: string[] = [];
  if (phase === 'innings_2' && active.target !== null) {
    const runsNeeded = Math.max(0, active.target - active.runs);
    const ballsLeft = Math.max(0, getMaxOvers(state) * 6 - active.legalBalls);
    parts.push(
      `${active.battingTeam.shortName} are ${active.runs}/${active.wickets} (${active.overs} ov), needing ${runsNeeded} off ${ballsLeft} balls (RRR ${active.requiredRate ?? '—'}).`,
    );
  } else {
    parts.push(
      `${active.battingTeam.shortName} are ${active.runs}/${active.wickets} after ${active.overs} overs (RR ${active.runRate}).`,
    );
  }

  if (recent.legalBalls >= 6) {
    const tone =
      recent.edge === 'batting'
        ? `${active.battingTeam.shortName} have the momentum right now`
        : recent.edge === 'bowling'
          ? `${active.bowlingTeam.shortName} have swung momentum their way`
          : 'neither side has pulled fully clear in the last spell';
    parts.push(
      `Last ${recent.oversSpan} overs went for ${recent.runs} with ${recent.wickets} wicket${recent.wickets === 1 ? '' : 's'} (RR ${recent.runRate.toFixed(2)}) — ${tone}.`,
    );
  }

  const strikerStats = active.batters[active.striker];
  const bowlerStats = active.bowlers[active.currentBowler];
  if (strikerStats && bowlerStats) {
    parts.push(
      `At the crease: ${active.striker} (${strikerStats.runs} off ${strikerStats.balls}) and ${active.nonStriker}, facing ${active.currentBowler} (${bowlerStats.wickets}/${bowlerStats.runsConceded}).`,
    );
  }

  return {
    answer: parts.join(' '),
    intent: phase === 'innings_2' ? 'required_rate' : 'score',
    asOfOvers: active.overs,
    label: 'Momentum',
  };
}

function buildMatchContextSnapshot(state: EngineMatchState, cycleBalls: BallEvent[]) {
  const summarizeInnings = (inn: InningsState | null) => {
    if (!inn) return null;
    const topBatters = Object.values(inn.batters)
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
      .slice(0, 4)
      .map((b) => ({
        name: b.name,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        out: b.out,
        dismissal: b.dismissal,
      }));
    const topBowlers = Object.values(inn.bowlers)
      .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
      .slice(0, 4)
      .map((b) => ({
        name: b.name,
        wickets: b.wickets,
        runsConceded: b.runsConceded,
        overs: b.overs,
        economy: formatEconomy(b.runsConceded, b.balls),
      }));
    return {
      innings: inn.innings,
      batting: inn.battingTeam.name,
      bowling: inn.bowlingTeam.name,
      score: `${inn.runs}/${inn.wickets}`,
      overs: inn.overs,
      runRate: inn.runRate,
      target: inn.target,
      requiredRate: inn.requiredRate,
      striker: inn.striker,
      nonStriker: inn.nonStriker,
      currentBowler: inn.currentBowler,
      partnership: { runs: inn.partnershipRuns, balls: inn.partnershipBalls },
      extras: inn.extras,
      lastWicket: inn.lastWicket,
      topBatters,
      topBowlers,
    };
  };

  const recentBalls = cycleBalls
    .filter((b) => b.cycle === state.cycle)
    .sort((a, b) => a.seq - b.seq)
    .slice(-6)
    .map((b) => {
      const outcome = b.wicket
        ? `WICKET (${b.wicket.type})`
        : b.extraType
          ? `${b.runsBat + b.extraRuns} (${b.extraType})`
          : `${b.runsBat} run${b.runsBat === 1 ? '' : 's'}`;
      return `Inn ${b.innings} ${b.over}.${b.ballInOver}: ${b.bowler} to ${b.batter} — ${outcome}`;
    });

  return {
    phase: getMatchPhase(state),
    maxOvers: getMaxOvers(state),
    resultText: state.resultText,
    recentForm: getRecentForm(state, cycleBalls),
    innings1: summarizeInnings(state.innings1),
    innings2: summarizeInnings(state.innings2),
    last6Balls: recentBalls,
  };
}

export function answerAskFromState(
  routerOutput: AskRouterOutput,
  state: EngineMatchState,
  cycleBalls: BallEvent[],
): { answer: string; intent: AskIntent; asOfOvers: string; label?: string } {
  const active = getActiveInnings(state);
  const asOfOvers = active.overs;
  const inn = getTargetInnings(state, routerOutput.innings);

  if (routerOutput.intent === 'unsupported') {
    return buildPoliteOffTopicReply('', state);
  }

  if (!inn) {
    return {
      answer: `Innings ${routerOutput.innings} hasn't started yet — we're currently at ${formatTeamShort(active)}.`,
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
      if (batters.length === 0 || (inn.legalBalls === 0 && inn.runs === 0)) {
        const inn1Leader = inn.innings === 2 ? getTopBatter(state.innings1) : null;
        const inn1Hint = inn1Leader
          ? ` So far, ${state.innings1.battingTeam.shortName}'s top scorer from innings 1 was ${inn1Leader.name} (${inn1Leader.runs} off ${inn1Leader.balls}b).`
          : '';
        return {
          answer: `No batting scores recorded yet in innings ${inn.innings}.${inn1Hint}`,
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
          answer: `Name any batter from this match and I'll pull up their exact numbers.`,
          intent: 'batter_stats',
          asOfOvers,
        };
      }
      const hit = findBatter(state, routerOutput.innings, routerOutput.player);
      if (!hit) {
        return {
          answer: `I don't have batting stats for "${routerOutput.player}" in this match's recorded balls.`,
          intent: 'unsupported',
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
          answer: `Name any bowler from this match and I'll pull up their spell.`,
          intent: 'bowler_stats',
          asOfOvers,
        };
      }
      const hit = findBowler(state, routerOutput.innings, routerOutput.player);
      if (!hit) {
        return {
          answer: `I don't have bowling figures for "${routerOutput.player}" in this match's recorded balls.`,
          intent: 'unsupported',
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
      const maxOvers = getMaxOvers(state);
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

  // Reject clearly unrelated external/non-cricket queries
  if (OFF_TOPIC_EXTERNAL_RE.test(q)) {
    return { intent: 'unsupported', player: null, over: null, innings };
  }

  // Friendly/conversational & win-outlook queries map to valid in-scope intents
  if (detectConversationalKind(q)) {
    return { intent: 'score', player: null, over: null, innings };
  }
  if (WIN_OUTLOOK_RE.test(q)) {
    return {
      intent: state.currentInnings === 2 && !state.completed ? 'required_rate' : 'score',
      player: null,
      over: null,
      innings,
    };
  }

  const maxOvers = getMaxOvers(state);

  // Extract over number if mentioned (e.g. "over 12", "12th over")
  const overMatch =
    q.match(/\bover\s*(?:#|no\.?)?\s*(\d{1,3})\b/) ??
    q.match(/\b(\d{1,3})(?:st|nd|rd|th)\s+over\b/);
  const overNum = overMatch ? Number(overMatch[1]) : null;
  if (overNum !== null && (overNum < 1 || overNum > maxOvers)) {
    return { intent: 'unsupported', player: null, over: null, innings };
  }
  const over = overNum !== null && overNum >= 1 && overNum <= maxOvers ? overNum : null;

  if (
    over !== null &&
    /\b(run|runs|score|scored|wicket|wickets|went|happen|happened|how many|tell|what|summary|detail|ball|balls|bowl|over)\b/.test(
      q,
    )
  ) {
    return { intent: 'runs_in_over', player: null, over, innings };
  }
  if (/\b(this over|current over|last over)\b/.test(q) && /\b(run|runs|score|scored|wicket|happen|how many|what)\b/.test(q)) {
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

  // Unknown player stat lookup pattern (so we refuse honestly instead of falling back to score/momentum)
  const unknownPlayerMatch =
    q.match(/\b(?:how many runs (?:did|has)|what did|stats for|figures for)\s+([a-z][a-z\s.]{1,30})/i) ??
    q.match(/\b(?:how did|did)\s+([a-z][a-z\s.]{1,30}?)\s+(?:bat|bowl|play|score|do|perform)\b/i);
  if (unknownPlayerMatch) {
    const rawName = unknownPlayerMatch[1]
      .replace(/\b(score|scored|have|has|in|this|match|today|take|took|bat|bowl|play|do|perform)\b/gi, '')
      .trim();
    const teamTokens = new Set([
      state.innings1.battingTeam.name.toLowerCase(),
      state.innings1.battingTeam.shortName.toLowerCase(),
      state.innings1.bowlingTeam.name.toLowerCase(),
      state.innings1.bowlingTeam.shortName.toLowerCase(),
    ]);
    if (
      rawName.length >= 2 &&
      !teamTokens.has(rawName.toLowerCase()) &&
      !/^(they|he|she|we|india|pakistan|england|australia|south africa|team|everyone)$/i.test(rawName)
    ) {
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

function addNumberTokensFromText(target: Set<string>, text: string): void {
  const matches = text.match(/\b\d+(?:\.\d+)?\b/g);
  if (!matches) return;
  for (const token of matches) {
    target.add(token);
    if (token.includes('.')) {
      const [whole, frac] = token.split('.');
      if (whole) target.add(whole);
      if (frac) target.add(frac);
    }
    const n = Number(token);
    if (Number.isFinite(n)) {
      target.add(String(n));
    }
  }
}

export function hasOnlyGroundedNumbers(
  reply: string,
  state: EngineMatchState,
  snapshot: unknown,
): boolean {
  const allowed = new Set<string>(['0', '1', '2', '3', '4', '6']);
  addNumberTokensFromText(allowed, JSON.stringify(snapshot));
  addNumberTokensFromText(
    allowed,
    JSON.stringify({
      maxOvers: getMaxOvers(state),
      innings1: state.innings1,
      innings2: state.innings2,
    }),
  );

  const inn2 = state.innings2;
  if (inn2 && inn2.target !== null) {
    allowed.add(String(Math.max(0, inn2.target - inn2.runs)));
    allowed.add(String(Math.max(0, getMaxOvers(state) * 6 - inn2.legalBalls)));
  }

  const replyNumbers = reply.match(/\b\d+(?:\.\d+)?\b/g);
  if (!replyNumbers) return true;
  for (const num of replyNumbers) {
    const normalized = Number.isFinite(Number(num)) ? String(Number(num)) : num;
    if (!allowed.has(num) && !allowed.has(normalized)) {
      return false;
    }
  }
  return true;
}

export async function askTheMatch(
  question: string,
  state: EngineMatchState,
  cycleBalls: BallEvent[],
  aiClient?: AiTextClient,
): Promise<AskResponse> {
  const trimmed = question.trim();

  // 1. Natural conversational turns (greetings, thanks, capabilities) — instant & warm
  const conversational = detectConversationalKind(trimmed);
  if (conversational) {
    return buildConversationalReply(conversational, state);
  }

  // 2. Clearly unrelated non-cricket requests — brief, polite, honest
  if (OFF_TOPIC_EXTERNAL_RE.test(trimmed)) {
    return buildPoliteOffTopicReply(trimmed, state);
  }

  // 3. Win chances / predictions / projected score — instant transparent estimate from recorded balls
  if (WIN_OUTLOOK_RE.test(trimmed)) {
    return computeWinAssessment(state, cycleBalls);
  }

  // 4. Out-of-range over numbers (e.g. "over 25") — refuse explicitly without guessing
  const maxOvers = getMaxOvers(state);
  const rawOverCheck =
    trimmed.toLowerCase().match(/\bover\s*(?:#|no\.?)?\s*(\d{1,3})\b/) ??
    trimmed.toLowerCase().match(/\b(\d{1,3})(?:st|nd|rd|th)\s+over\b/);
  if (rawOverCheck) {
    const overNum = Number(rawOverCheck[1]);
    if (overNum < 1 || overNum > maxOvers) {
      return {
        answer: `This is a ${maxOvers}-over T20 match (overs 1 to ${maxOvers}), so there is no over ${overNum}.`,
        intent: 'unsupported',
        asOfOvers: getActiveInnings(state).overs,
        label: 'Match desk',
      };
    }
  }

  // 5. Deterministic stat fast path (scores, player stats, rates, overs, wickets, extras, partnerships)
  const isPureMomentum = MOMENTUM_RE.test(trimmed);
  if (!isPureMomentum) {
    const localRoute = routeQuestionLocal(trimmed, state);
    if (localRoute.intent !== 'unsupported') {
      return answerAskFromState(localRoute, state, cycleBalls);
    }
  }

  // 6. Polite cricket-adjacent / unrecorded telemetry metadata (ball speed, toss, pitch report, umpires)
  if (CRICKET_EXTERNAL_RE.test(trimmed)) {
    return buildPoliteOffTopicReply(trimmed, state);
  }

  // 6. Open-ended natural-language match questions -> grounded LLM analyst response
  if (aiClient?.hasProvider()) {
    const snapshot = buildMatchContextSnapshot(state, cycleBalls);
    const analystReply = await aiClient.generateText({
      systemInstruction:
        'You are a sharp, friendly T20 cricket broadcast analyst chatting with a fan inside a live match centre. ' +
        'Answer naturally in 2 to 3 crisp sentences using ONLY the recorded match snapshot JSON provided. ' +
        'Never invent runs, wickets, overs, past career stats, weather, toss, or pitch facts not in the snapshot. ' +
        'If the fan asks something not in the snapshot, acknowledge it warmly in half a sentence and pivot straight to a sharp insight from the match data.',
      prompt: JSON.stringify({ question: trimmed, match: snapshot }),
      timeoutMs: 3500,
      maxChars: 520,
    });

    if (
      analystReply &&
      analystReply.trim().length > 0 &&
      hasOnlyGroundedNumbers(analystReply, state, snapshot)
    ) {
      return {
        answer: analystReply.trim(),
        intent: state.currentInnings === 2 && !state.completed ? 'required_rate' : 'score',
        asOfOvers: getActiveInnings(state).overs,
        label: 'Match analyst',
      };
    }

    // Fallback: route via JSON classifier for creatively phrased stat lookups
    const knownPlayers = collectAllPlayers(state);
    const json = await aiClient.generateJson({
      systemInstruction:
        'Route a cricket fan question into one of the exact intents. Do NOT answer the question. Set intent to "unsupported" only for non-match topics like weather, recipes, or unrelated trivia. Copy player names cleanly if mentioned.',
      prompt: JSON.stringify({ question: trimmed, knownPlayers, currentInnings: state.currentInnings }),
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
    if (parsed.success && parsed.data.intent !== 'unsupported') {
      return answerAskFromState(parsed.data, state, cycleBalls);
    }
  }

  // 7. Graceful fallback when no LLM provider is configured or freeform question misses patterns
  if (CRICKET_EXTERNAL_RE.test(trimmed)) {
    return buildPoliteOffTopicReply(trimmed, state);
  }
  return buildMomentumReply(state, cycleBalls);
}
