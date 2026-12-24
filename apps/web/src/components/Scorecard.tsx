import { useEffect, useState } from 'react';
import type { EngineMatchState, InningsState } from '../../../../packages/engine/src/index.ts';

interface ScorecardProps {
  matchState: EngineMatchState;
}

function formatSR(runs: number, balls: number): string {
  if (balls <= 0) return '0.0';
  return ((runs * 100) / balls).toFixed(1);
}

function formatEcon(runsConceded: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return ((runsConceded * 6) / legalBalls).toFixed(2);
}

function InningsCard({ inn }: { inn: InningsState }) {
  const batters = Object.values(inn.batters);
  const bowlers = Object.values(inn.bowlers).filter((b) => b.balls > 0 || b.wides > 0 || b.noBalls > 0);
  const e = inn.extras;

  return (
    <div className="space-y-5">
      {/* Batting table */}
      <div className="overflow-x-auto rounded-[3px] border border-[var(--line)] bg-[var(--turf)]">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
          <h3 className="font-display text-xl font-extrabold uppercase leading-none text-[var(--chalk)]">
            {inn.battingTeam.name} batting
          </h3>
          <span className="font-display text-lg font-extrabold tabular-nums text-[var(--mint)]">
            {inn.runs}/{inn.wickets} ({inn.overs} ov)
          </span>
        </div>

        <table className="w-full min-w-[340px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--line)] text-[11px] uppercase tracking-wide text-[var(--mist)]">
              <th className="py-2 pl-4 pr-2 font-medium">Batter</th>
              <th className="px-2 py-2 text-right font-medium">R</th>
              <th className="px-2 py-2 text-right font-medium">B</th>
              <th className="px-2 py-2 text-right font-medium">4s</th>
              <th className="px-2 py-2 text-right font-medium">6s</th>
              <th className="py-2 pl-2 pr-4 text-right font-medium">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]/70">
            {batters.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-4 text-sm text-[var(--mist)]">
                  No balls faced yet.
                </td>
              </tr>
            ) : (
              batters.map((b) => {
                const atCrease = !inn.completed && !b.out && (b.name === inn.striker || b.name === inn.nonStriker);
                const isStriker = !inn.completed && !b.out && b.name === inn.striker;
                return (
                  <tr key={b.name} className={atCrease ? 'bg-[var(--night)]/40' : ''}>
                    <td className="py-2.5 pl-4 pr-2 align-top">
                      <div className="font-medium text-[var(--chalk)]">
                        {b.name}
                        {isStriker && (
                          <span className="ml-0.5 text-[var(--mint)]" aria-label="on strike">
                            *
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--mist)]">
                        {b.out && b.dismissal ? b.dismissal : atCrease ? 'batting' : 'not out'}
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-bold tabular-nums text-[var(--chalk)]">
                      {b.runs}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-[var(--mist)]">
                      {b.balls}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-[var(--mist)]">
                      {b.fours}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-[var(--mist)]">
                      {b.sixes}
                    </td>
                    <td className="py-2.5 pl-2 pr-4 text-right tabular-nums text-[var(--mist)]">
                      {formatSR(b.runs, b.balls)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-[var(--line)] bg-[var(--night)]/40 text-xs">
              <td className="py-2.5 pl-4 pr-2 text-[var(--mist)]" colSpan={2}>
                Extras
              </td>
              <td className="py-2.5 pl-2 pr-4 text-right tabular-nums text-[var(--chalk)]" colSpan={4}>
                <strong>{e.total}</strong>{' '}
                <span className="text-[var(--mist)]">
                  (w {e.wides}, nb {e.noBalls}, b {e.byes}, lb {e.legByes})
                </span>
              </td>
            </tr>
            <tr className="border-t border-[var(--line)] text-sm">
              <td className="py-2.5 pl-4 pr-2 font-bold text-[var(--chalk)]" colSpan={2}>
                Total
              </td>
              <td className="py-2.5 pl-2 pr-4 text-right tabular-nums text-[var(--chalk)]" colSpan={4}>
                <strong>
                  {inn.runs}/{inn.wickets}
                </strong>{' '}
                <span className="text-xs text-[var(--mist)]">
                  ({inn.overs} ov · RR {inn.runRate})
                </span>
              </td>
            </tr>
          </tfoot>
        </table>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] px-4 py-2.5 text-xs text-[var(--mist)]">
          <span>
            Partnership: <strong className="text-[var(--chalk)]">{inn.partnershipRuns}</strong> ({inn.partnershipBalls}b)
          </span>
          {inn.lastWicket && (
            <span>
              Last wicket:{' '}
              <strong className="text-[var(--chalk)]">{inn.lastWicket.batter}</strong>{' '}
              {inn.lastWicket.runs} ({inn.lastWicket.balls}b) · {inn.lastWicket.over} ov
            </span>
          )}
        </div>
      </div>

      {/* Bowling table */}
      <div className="overflow-x-auto rounded-[3px] border border-[var(--line)] bg-[var(--turf)]">
        <div className="border-b border-[var(--line)] px-4 py-3">
          <h3 className="font-display text-xl font-extrabold uppercase leading-none text-[var(--chalk)]">
            {inn.bowlingTeam.name} bowling
          </h3>
        </div>

        <table className="w-full min-w-[320px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--line)] text-[11px] uppercase tracking-wide text-[var(--mist)]">
              <th className="py-2 pl-4 pr-2 font-medium">Bowler</th>
              <th className="px-2 py-2 text-right font-medium">O</th>
              <th className="px-2 py-2 text-right font-medium">R</th>
              <th className="px-2 py-2 text-right font-medium">W</th>
              <th className="py-2 pl-2 pr-4 text-right font-medium">Econ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]/70">
            {bowlers.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-4 text-sm text-[var(--mist)]">
                  No overs bowled yet.
                </td>
              </tr>
            ) : (
              bowlers.map((b) => {
                const isCurrent = !inn.completed && b.name === inn.currentBowler;
                return (
                  <tr key={b.name} className={isCurrent ? 'bg-[var(--night)]/40' : ''}>
                    <td className="py-2.5 pl-4 pr-2 font-medium text-[var(--chalk)]">
                      {b.name}
                      {isCurrent && (
                        <span className="ml-1.5 text-[10px] font-bold uppercase text-[var(--mint)]">
                          now
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-[var(--mist)]">
                      {b.overs}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-[var(--mist)]">
                      {b.runsConceded}
                    </td>
                    <td className="px-2 py-2.5 text-right font-bold tabular-nums text-[var(--chalk)]">
                      {b.wickets}
                    </td>
                    <td className="py-2.5 pl-2 pr-4 text-right tabular-nums text-[var(--mist)]">
                      {formatEcon(b.runsConceded, b.balls)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Scorecard({ matchState }: ScorecardProps) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(matchState.currentInnings);

  useEffect(() => {
    setSelectedInnings(matchState.currentInnings);
  }, [matchState.cycle, matchState.currentInnings]);

  const activeInn =
    selectedInnings === 2 && matchState.innings2 ? matchState.innings2 : matchState.innings1;

  return (
    <div className="space-y-4 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-[28px] font-extrabold uppercase leading-none text-[var(--chalk)]">
          Scorecard
        </h2>
        {matchState.innings2 && (
          <div role="tablist" aria-label="Innings selector" className="flex gap-1.5">
            {([1, 2] as const).map((innNum) => {
              const team =
                innNum === 1
                  ? matchState.innings1.battingTeam
                  : matchState.innings2!.battingTeam;
              const active = selectedInnings === innNum;
              return (
                <button
                  key={innNum}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => setSelectedInnings(innNum)}
                  className={`min-h-10 rounded-[3px] border px-3 text-xs font-bold uppercase transition-colors ${
                    active
                      ? 'border-[var(--mint)] bg-[var(--mint)] text-[var(--on-light)]'
                      : 'border-[var(--line)] bg-[var(--turf)] text-[var(--mist)] hover:text-[var(--chalk)]'
                  }`}
                >
                  Inn {innNum} · {team.shortName}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <InningsCard inn={activeInn} />
    </div>
  );
}
