import type { BallEvent } from '../../../../packages/contract/src/index.ts';
import type { EngineMatchState } from '../../../../packages/engine/src/index.ts';

export type MilestoneKind = 'wicket' | 'fifty' | 'hundred' | 'haul' | 'team' | 'innings_end';

export interface MilestoneEvent {
  dedupeKey: string;
  kind: MilestoneKind;
  title: string;
  body: string;
}

const TEAM_MILESTONES = [50, 100, 150, 200, 250] as const;

export function detectMilestones(
  prevState: EngineMatchState,
  nextState: EngineMatchState,
  ball: BallEvent,
): MilestoneEvent[] {
  const events: MilestoneEvent[] = [];
  const prevInn = ball.innings === 2 ? prevState.innings2 : prevState.innings1;
  const nextInn = ball.innings === 2 ? nextState.innings2 : nextState.innings1;
  if (!nextInn) return events;

  const prefix = `${nextState.cycle}:${ball.innings}`;

  // 1. Wicket (only when innings wickets actually increased, guarding free-hit non-dismissals)
  if (ball.wicket && nextInn.wickets > (prevInn?.wickets ?? 0)) {
    const outBatter = nextInn.batters[ball.wicket.batter];
    const runsText = outBatter ? ` (${outBatter.runs} off ${outBatter.balls}b)` : '';
    events.push({
      dedupeKey: `${prefix}:wicket:${ball.seq}`,
      kind: 'wicket',
      title: `WICKET · ${ball.wicket.batter}`,
      body: `${ball.wicket.type} off ${ball.bowler}${runsText} · ${nextInn.battingTeam.shortName} ${nextInn.runs}/${nextInn.wickets} (${nextInn.overs})`,
    });
  }

  // 2. Batter 50 / 100
  const prevBat = prevInn?.batters[ball.batter];
  const nextBat = nextInn.batters[ball.batter];
  if (nextBat) {
    const prevRuns = prevBat?.runs ?? 0;
    if (prevRuns < 100 && nextBat.runs >= 100) {
      events.push({
        dedupeKey: `${prefix}:hundred:${ball.batter}`,
        kind: 'hundred',
        title: `CENTURY · ${ball.batter}`,
        body: `${nextBat.runs} off ${nextBat.balls}b (${nextBat.fours}×4, ${nextBat.sixes}×6) · ${nextInn.battingTeam.shortName}`,
      });
    } else if (prevRuns < 50 && nextBat.runs >= 50) {
      events.push({
        dedupeKey: `${prefix}:fifty:${ball.batter}`,
        kind: 'fifty',
        title: `FIFTY · ${ball.batter}`,
        body: `${nextBat.runs} off ${nextBat.balls}b (${nextBat.fours}×4, ${nextBat.sixes}×6) · ${nextInn.battingTeam.shortName}`,
      });
    }
  }

  // 3. Bowler 3-wicket & 5-wicket hauls
  const prevBowl = prevInn?.bowlers[ball.bowler];
  const nextBowl = nextInn.bowlers[ball.bowler];
  if (nextBowl) {
    const prevW = prevBowl?.wickets ?? 0;
    if (prevW < 5 && nextBowl.wickets >= 5) {
      events.push({
        dedupeKey: `${prefix}:5fer:${ball.bowler}`,
        kind: 'haul',
        title: `5-WICKET HAUL · ${ball.bowler}`,
        body: `${nextBowl.wickets}/${nextBowl.runsConceded} in ${nextBowl.overs} overs`,
      });
    } else if (prevW < 3 && nextBowl.wickets >= 3) {
      events.push({
        dedupeKey: `${prefix}:3fer:${ball.bowler}`,
        kind: 'haul',
        title: `3-WICKET HAUL · ${ball.bowler}`,
        body: `${nextBowl.wickets}/${nextBowl.runsConceded} in ${nextBowl.overs} overs`,
      });
    }
  }

  // 4. Team score milestones (50, 100, 150, 200, 250)
  const prevTeamRuns = prevInn?.runs ?? 0;
  for (const m of TEAM_MILESTONES) {
    if (prevTeamRuns < m && nextInn.runs >= m) {
      events.push({
        dedupeKey: `${prefix}:team:${m}`,
        kind: 'team',
        title: `${nextInn.battingTeam.shortName} ${m} UP`,
        body: `${nextInn.battingTeam.name} reached ${nextInn.runs}/${nextInn.wickets} in ${nextInn.overs} overs`,
      });
    }
  }

  // 5. Innings end / Match result
  if (ball.innings === 1 && !prevState.innings1.completed && nextState.innings1.completed) {
    events.push({
      dedupeKey: `${nextState.cycle}:1:end`,
      kind: 'innings_end',
      title: `INNINGS BREAK · ${nextState.innings1.battingTeam.shortName}`,
      body: `${nextState.innings1.battingTeam.name} finished on ${nextState.innings1.runs}/${nextState.innings1.wickets} (${nextState.innings1.overs} ov). Target ${nextState.innings1.runs + 1}.`,
    });
  } else if (!prevState.completed && nextState.completed && nextState.resultText) {
    events.push({
      dedupeKey: `${nextState.cycle}:2:result`,
      kind: 'innings_end',
      title: 'MATCH COMPLETE',
      body: nextState.resultText,
    });
  }

  return events;
}
