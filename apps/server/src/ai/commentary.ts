import type { BallEvent, CommentarySource } from '../../../../packages/contract/src/index.ts';
import type { EngineMatchState, InningsState } from '../../../../packages/engine/src/index.ts';
import type { AiTextClient } from './client.ts';

function sanitizeLine(raw: string, maxLen: number): string {
  return raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function buildTemplateCommentary(ball: BallEvent): string {
  if (ball.wicket) {
    const fielderClause = ball.wicket.fielder ? ` (${ball.wicket.fielder})` : '';
    const line = `OUT! ${ball.wicket.batter} ${ball.wicket.type}${fielderClause} off ${ball.bowler}.`;
    return sanitizeLine(line, 140);
  }
  if (ball.extraType === 'wide') {
    const extraSuffix = ball.extraRuns > 1 ? `, ${ball.extraRuns} extras.` : '.';
    return sanitizeLine(`Wide from ${ball.bowler} to ${ball.batter}${extraSuffix}`, 140);
  }
  if (ball.extraType === 'noball') {
    const batSuffix = ball.runsBat > 0 ? ` and ${ball.runsBat} off the bat` : '';
    return sanitizeLine(`No-ball by ${ball.bowler}${batSuffix}. Free hit coming up!`, 140);
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    const label = ball.extraType === 'bye' ? 'bye' : 'leg bye';
    const plural = ball.extraRuns === 1 ? '' : 's';
    return sanitizeLine(`${ball.extraRuns} ${label}${plural} taken off ${ball.bowler}.`, 140);
  }
  if (ball.runsBat === 6) {
    return sanitizeLine(`SIX! ${ball.batter} launches ${ball.bowler} over the rope.`, 140);
  }
  if (ball.runsBat === 4) {
    return sanitizeLine(`FOUR! ${ball.batter} finds the boundary off ${ball.bowler}.`, 140);
  }
  if (ball.runsBat === 0) {
    return sanitizeLine(`Dot ball from ${ball.bowler} to ${ball.batter}.`, 140);
  }
  const plural = ball.runsBat === 1 ? '' : 's';
  return sanitizeLine(`${ball.batter} collects ${ball.runsBat} run${plural} off ${ball.bowler}.`, 140);
}

export async function generateBallCommentary(
  ball: BallEvent,
  stateAfterBall: EngineMatchState,
  aiClient?: AiTextClient,
): Promise<{ text: string; source: CommentarySource }> {
  if (aiClient?.hasProvider()) {
    const inn = ball.innings === 2 && stateAfterBall.innings2 ? stateAfterBall.innings2 : stateAfterBall.innings1;
    const facts = {
      over: `${ball.over}.${ball.ballInOver}`,
      batter: ball.batter,
      nonStriker: ball.nonStriker,
      bowler: ball.bowler,
      runsBat: ball.runsBat,
      extraType: ball.extraType,
      extraRuns: ball.extraRuns,
      wicket: ball.wicket,
      legal: ball.legal,
      battingTeam: inn.battingTeam.shortName,
      scoreAfterBall: `${inn.runs}/${inn.wickets}`,
    };

    const generated = await aiClient.generateText({
      systemInstruction:
        'You are a crisp T20 cricket commentator. Write exactly ONE vivid broadcast commentary line (max 115 characters) strictly from the provided JSON ball data. Never invent shot types, fielding positions, crowd reactions, speeds, or numbers not present in the JSON. Plain text only, no quotes.',
      prompt: JSON.stringify(facts),
      timeoutMs: 4000,
      maxChars: 140,
    });

    if (generated) {
      const cleaned = sanitizeLine(generated, 140);
      if (cleaned.length >= 8) {
        return { text: cleaned, source: 'ai' };
      }
    }
  }

  return {
    text: buildTemplateCommentary(ball),
    source: 'template',
  };
}

function getTopBatter(inn: InningsState) {
  return Object.values(inn.batters).sort((a, b) => {
    if (b.runs !== a.runs) return b.runs - a.runs;
    return a.balls - b.balls;
  })[0] ?? null;
}

function getTopBowler(inn: InningsState) {
  return Object.values(inn.bowlers).sort((a, b) => {
    if (b.wickets !== a.wickets) return b.wickets - a.wickets;
    return a.runsConceded - b.runsConceded;
  })[0] ?? null;
}

export function buildTemplateInningsSummary(inn: InningsState): string[] {
  const targetClause =
    inn.innings === 2 && inn.target !== null
      ? inn.runs >= inn.target
        ? ` to chase ${inn.target}`
        : ` chasing ${inn.target}`
      : '';
  const line1 = sanitizeLine(
    `${inn.battingTeam.name} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate})${targetClause}.`,
    160,
  );

  const topBatter = getTopBatter(inn);
  const line2 = topBatter
    ? sanitizeLine(
        `Top scorer: ${topBatter.name} with ${topBatter.runs} (${topBatter.balls}b, ${topBatter.fours}×4, ${topBatter.sixes}×6).`,
        160,
      )
    : sanitizeLine(`Total extras conceded: ${inn.extras.total}.`, 160);

  const topBowler = getTopBowler(inn);
  const totalFours = Object.values(inn.batters).reduce((sum, b) => sum + b.fours, 0);
  const totalSixes = Object.values(inn.batters).reduce((sum, b) => sum + b.sixes, 0);
  const line3 =
    topBowler && topBowler.wickets > 0
      ? sanitizeLine(
          `Best bowling: ${topBowler.name} ${topBowler.wickets}/${topBowler.runsConceded} (${topBowler.overs} ov) · ${totalFours} fours, ${totalSixes} sixes.`,
          160,
        )
      : sanitizeLine(
          `Boundaries: ${totalFours} fours and ${totalSixes} sixes · Extras: ${inn.extras.total}.`,
          160,
        );

  return [line1, line2, line3];
}

export async function generateInningsSummary(
  inn: InningsState,
  aiClient?: AiTextClient,
): Promise<{ highlights: string[]; source: CommentarySource }> {
  const fallback = buildTemplateInningsSummary(inn);

  if (!aiClient?.hasProvider()) {
    return { highlights: fallback, source: 'template' };
  }

  const topBatter = getTopBatter(inn);
  const topBowler = getTopBowler(inn);
  const totalFours = Object.values(inn.batters).reduce((sum, b) => sum + b.fours, 0);
  const totalSixes = Object.values(inn.batters).reduce((sum, b) => sum + b.sixes, 0);

  const facts = {
    innings: inn.innings,
    battingTeam: inn.battingTeam.name,
    bowlingTeam: inn.bowlingTeam.name,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: inn.overs,
    runRate: inn.runRate,
    target: inn.target,
    topBatter: topBatter
      ? {
          name: topBatter.name,
          runs: topBatter.runs,
          balls: topBatter.balls,
          fours: topBatter.fours,
          sixes: topBatter.sixes,
        }
      : null,
    topBowler: topBowler
      ? {
          name: topBowler.name,
          wickets: topBowler.wickets,
          runsConceded: topBowler.runsConceded,
          overs: topBowler.overs,
        }
      : null,
    boundaries: { fours: totalFours, sixes: totalSixes },
    extras: inn.extras,
  };

  const result = await aiClient.generateJson({
    systemInstruction:
      'Summarize the completed T20 innings in exactly 3 crisp highlights (each max 140 characters). Use ONLY numbers and player names present in the JSON. Never invent facts. Return JSON only.',
    prompt: JSON.stringify(facts),
    schema: {
      type: 'object',
      properties: {
        highlights: {
          type: 'array',
          items: { type: 'string' },
          minItems: 3,
          maxItems: 3,
        },
      },
      required: ['highlights'],
    },
    timeoutMs: 4000,
  });

  if (
    result &&
    typeof result === 'object' &&
    'highlights' in result &&
    Array.isArray((result as { highlights: unknown }).highlights)
  ) {
    const cleaned = (result as { highlights: unknown[] }).highlights
      .filter((item): item is string => typeof item === 'string')
      .map((item) => sanitizeLine(item, 160))
      .filter((item) => item.length >= 6)
      .slice(0, 3);

    if (cleaned.length === 3) {
      return { highlights: cleaned, source: 'ai' };
    }
  }

  return { highlights: fallback, source: 'template' };
}
