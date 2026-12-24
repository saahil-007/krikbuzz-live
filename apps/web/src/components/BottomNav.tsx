import { ListOrdered, MessageSquare, Radio, Sparkles, Target, Trophy } from 'lucide-react';

export type MatchTab = 'feed' | 'scorecard' | 'predict' | 'table' | 'stands';

interface BottomNavProps {
  activeTab: MatchTab;
  onSelectTab: (tab: MatchTab) => void;
  onOpenAsk: () => void;
}

const ITEMS: Array<{
  id: MatchTab | 'ask';
  label: string;
  Icon: typeof Radio;
}> = [
  { id: 'feed', label: 'Feed', Icon: Radio },
  { id: 'scorecard', label: 'Card', Icon: ListOrdered },
  { id: 'predict', label: 'Predict', Icon: Target },
  { id: 'table', label: 'Table', Icon: Trophy },
  { id: 'stands', label: 'Stands', Icon: MessageSquare },
  { id: 'ask', label: 'Ask', Icon: Sparkles },
];

export function BottomNav({ activeTab, onSelectTab, onOpenAsk }: BottomNavProps) {
  return (
    <nav
      aria-label="Match quick navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--line)] bg-[var(--night)]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm min-[900px]:hidden"
    >
      <div className="grid grid-cols-6">
        {ITEMS.map(({ id, label, Icon }) => {
          const isAsk = id === 'ask';
          const selected = !isAsk && activeTab === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={selected ? 'page' : undefined}
              onClick={() => {
                if (isAsk) {
                  onOpenAsk();
                } else {
                  onSelectTab(id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
              className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                selected
                  ? 'text-[var(--mint)]'
                  : isAsk
                    ? 'text-[var(--chalk)] hover:text-[var(--mint)]'
                    : 'text-[var(--mist)] hover:text-[var(--chalk)]'
              }`}
            >
              {selected && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 top-0 h-0.5 rounded-full bg-[var(--mint)]"
                />
              )}
              <Icon className="h-4.5 w-4.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
