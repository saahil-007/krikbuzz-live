import { useEffect, useRef, useState } from 'react';

interface PlateDigitProps {
  char: string;
  size?: 'lg' | 'md';
}

export function PlateDigit({ char, size = 'lg' }: PlateDigitProps) {
  const prevRef = useRef(char);
  const [dropping, setDropping] = useState<string | null>(null);

  useEffect(() => {
    if (prevRef.current === char) return;
    const old = prevRef.current;
    prevRef.current = char;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDropping(null);
      return;
    }

    setDropping(old);
    const t = window.setTimeout(() => setDropping(null), 320);
    return () => window.clearTimeout(t);
  }, [char]);

  const isSeparator = char === '/';
  const boxDims =
    size === 'lg'
      ? isSeparator
        ? 'w-5 text-[64px] sm:text-[80px]'
        : 'min-w-[38px] sm:min-w-[46px] px-1.5 text-[68px] sm:text-[88px]'
      : isSeparator
        ? 'w-3 text-[34px]'
        : 'min-w-[24px] px-1 text-[38px]';

  if (isSeparator) {
    return (
      <span
        className={`inline-flex items-center justify-center font-display font-extrabold leading-[0.88] text-[var(--mist)] select-none ${boxDims}`}
      >
        /
      </span>
    );
  }

  return (
    <span
      className={`relative inline-flex items-center justify-center overflow-hidden rounded-[3px] border border-[var(--line)] bg-[var(--night)] font-display font-extrabold uppercase leading-[0.88] tabular-nums text-[var(--chalk)] select-none ${boxDims}`}
    >
      {dropping !== null && (
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-[var(--night)] text-[var(--mist)] animate-[kbzDrop_320ms_ease-in_forwards]"
        >
          {dropping}
        </span>
      )}
      <span
        key={char}
        className={
          dropping !== null
            ? 'inline-block animate-[kbzSwingIn_320ms_cubic-bezier(0.22,1,0.36,1)]'
            : 'inline-block'
        }
      >
        {char}
      </span>
    </span>
  );
}

interface ScorePlatesProps {
  runs: number;
  wickets: number;
  size?: 'lg' | 'md';
}

export function ScorePlates({ runs, wickets, size = 'lg' }: ScorePlatesProps) {
  const text = `${runs}/${wickets}`;
  return (
    <div className="inline-flex items-stretch gap-1" aria-hidden="true">
      {text.split('').map((ch, idx) => (
        <PlateDigit key={`pos-${text.length - idx}-${ch === '/' ? 'slash' : 'd'}`} char={ch} size={size} />
      ))}
    </div>
  );
}
