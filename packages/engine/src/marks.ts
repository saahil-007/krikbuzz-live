import type { BallEvent } from '../../contract/src/index.ts';
import type { BallMarkDescriptor } from './types.ts';

function runsWord(n: number): string {
  if (n === 0) return 'no run';
  if (n === 1) return 'one run';
  if (n === 2) return 'two runs';
  if (n === 3) return 'three runs';
  if (n === 4) return 'four runs';
  if (n === 6) return 'six runs';
  return `${n} runs`;
}

// Converts a BallEvent into DESIGN.md §7 real scorebook notation + spoken accessibility label.
export function describeBallMark(ball: BallEvent): BallMarkDescriptor {
  const ballPos = ball.ballInOver > 0 ? `Over ${ball.over}, ball ${ball.ballInOver}` : `Over ${ball.over}, extra delivery`;

  if (ball.wicket) {
    return {
      kind: 'wicket',
      label: 'W',
      runsText: ball.runsBat > 0 ? `${ball.runsBat}` : '',
      tone: 'leather',
      larger: false,
      spokenLabel: `${ballPos}, wicket, ${ball.wicket.batter} out ${ball.wicket.type}.`,
      extraType: ball.extraType,
    };
  }

  if (ball.extraType === 'wide') {
    const extra = Math.max(0, ball.extraRuns - 1);
    return {
      kind: 'wide',
      label: '+',
      runsText: extra > 0 ? `${extra}` : '',
      tone: 'outline',
      larger: false,
      spokenLabel: `${ballPos}, wide${extra > 0 ? ` plus ${runsWord(extra)}` : ''}.`,
      extraType: 'wide',
    };
  }

  if (ball.extraType === 'noball') {
    const total = ball.runsBat + ball.extraRuns;
    return {
      kind: 'noball',
      label: String(total),
      runsText: '',
      tone: ball.runsBat === 4 || ball.runsBat === 6 ? 'mint' : 'outline',
      larger: ball.runsBat === 6,
      spokenLabel: `${ballPos}, no-ball, ${runsWord(total)}.`,
      extraType: 'noball',
    };
  }

  if (ball.extraType === 'bye') {
    return {
      kind: 'bye',
      label: String(ball.extraRuns),
      runsText: '',
      tone: 'outline',
      larger: false,
      spokenLabel: `${ballPos}, ${ball.extraRuns} ${ball.extraRuns === 1 ? 'bye' : 'byes'}.`,
      extraType: 'bye',
    };
  }

  if (ball.extraType === 'legbye') {
    return {
      kind: 'legbye',
      label: String(ball.extraRuns),
      runsText: '',
      tone: 'outline',
      larger: false,
      spokenLabel: `${ballPos}, ${ball.extraRuns} ${ball.extraRuns === 1 ? 'leg bye' : 'leg byes'}.`,
      extraType: 'legbye',
    };
  }

  if (ball.runsBat === 6) {
    return {
      kind: 'six',
      label: '6',
      runsText: '',
      tone: 'mint',
      larger: true,
      spokenLabel: `${ballPos}, six runs.`,
      extraType: null,
    };
  }

  if (ball.runsBat === 4) {
    return {
      kind: 'four',
      label: '4',
      runsText: '',
      tone: 'mint',
      larger: false,
      spokenLabel: `${ballPos}, four runs.`,
      extraType: null,
    };
  }

  if (ball.runsBat === 0) {
    return {
      kind: 'dot',
      label: '•',
      runsText: '',
      tone: 'outline',
      larger: false,
      spokenLabel: `${ballPos}, dot ball.`,
      extraType: null,
    };
  }

  return {
    kind: 'run',
    label: String(ball.runsBat),
    runsText: '',
    tone: 'outline',
    larger: false,
    spokenLabel: `${ballPos}, ${runsWord(ball.runsBat)}.`,
    extraType: null,
  };
}
