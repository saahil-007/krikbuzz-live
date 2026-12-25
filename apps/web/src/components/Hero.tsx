import { useEffect, useRef } from 'react';
import { animate } from 'motion';

const PEEPS = Array.from({ length: 12 }, (_, i) => `/peeps/peep-${String(i + 1).padStart(2, '0')}.svg`);

type Tone = 'mint' | 'out' | 'plain';

export type Moment = {
  tag: string;
  tone: Tone;
  text: string;
  replyTag: string;
  reply: string;
  board?: { score: string; overs: string; rail: string[]; line: string };
};

const DEFAULT_DATA: Moment[] = [
  {
    tag: 'Four',
    tone: 'mint',
    text: '146/3 after 16.4',
    replyTag: 'Commentary',
    reply: 'Rane leans in and it races away.',
    board: { score: '146/3', overs: '16.4', rail: ['•', '1', '+', '4'], line: 'Rane leans in and it races away.' },
  },
  {
    tag: 'Predict',
    tone: 'plain',
    text: 'You called 6–10 for over 18',
    replyTag: '+10',
    reply: 'Locked in. Results after the over.',
  },
  {
    tag: 'Wicket',
    tone: 'out',
    text: '146/4 after 16.5',
    replyTag: 'Commentary',
    reply: 'Dutt goes full and the stumps are gone.',
    board: {
      score: '146/4',
      overs: '16.5',
      rail: ['•', '1', '+', '4', 'W'],
      line: 'Dutt goes full and the stumps are gone.',
    },
  },
  { tag: 'Ask', tone: 'plain', text: 'Who’s top scoring?', replyTag: 'Answer', reply: 'Rane, 58 off 34.' },
  {
    tag: 'Six',
    tone: 'mint',
    text: '152/4 after 17.0',
    replyTag: 'Commentary',
    reply: 'Iyer sends it over long-on.',
    board: {
      score: '152/4',
      overs: '17.0',
      rail: ['•', '1', '+', '4', 'W', '6'],
      line: 'Iyer sends it over long-on.',
    },
  },
  { tag: 'Stands', tone: 'plain', text: 'What a finish this is!', replyTag: 'Table', reply: 'You’re up to 4th.' },
];

interface Person {
  el: HTMLDivElement;
  pe: HTMLDivElement;
  img: HTMLImageElement;
  t: number;
  depth: number;
  w: number;
  h: number;
  dir: 1 | -1;
  speed: number;
  x: number;
  busy: boolean;
  ph: number;
  bob: number;
  jump: number;
  px: number;
  peepIdx: number;
}

interface Spot {
  tip: HTMLDivElement;
  box: HTMLDivElement;
  p: Person | null;
  d: Moment | null;
  t0: number;
  st: number;
}

// Natural horizontal facing direction for each SVG (/peeps/peep-01.svg..peep-12.svg):
// +1 = naturally faces right, -1 = naturally faces left (only peep-03 faces left)
const PEEP_FACING: readonly (1 | -1)[] = [1, 1, -1, 1, 1, 1, 1, 1, 1, 1, 1, 1];

export function computeTierCounts(width: number, height = 360): [number, number, number, number] {
  const safeW = Math.max(320, width);
  const safeH = Math.max(200, height);
  // Compute dynamic density from both viewport width and rendered character footprint
  const spanPx = safeW * 1.24;
  const frontH = Math.min(340, Math.max(165, safeH * 0.74), safeW * 0.62);
  const frontW = frontH / (324 / 240);
  const byWidth = Math.round(safeW / 96);
  const byFootprint = Math.round(spanPx / (frontW * 0.66));
  const front = Math.max(7, Math.min(20, Math.max(byWidth, Math.round(byFootprint * 0.85))));
  return [
    Math.min(22, front + 1), // far back row (fills horizon gaps)
    Math.min(23, front + 2), // upper-mid row
    Math.min(23, front + 2), // lower-mid row
    front,                   // front row (clear faces + overlapping shoulders)
  ];
}

function getActiveSpotLimit(width: number): number {
  if (width < 700) return 1;
  if (width < 1050) return 2;
  return 3;
}

const HERO_CSS = `
.kbz, .kbz * { box-sizing: border-box; }
.kbz {
  --night: #17201a;
  --turf: #202c25;
  --line: #414e46;
  --chalk: #f3f4f6;
  --mint: #b9e4d1;
  --mist: #b2bdb7;
  --leather: #f0787f;
  position: relative;
  width: 100%;
  height: 100dvh;
  min-height: 540px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background:
    radial-gradient(48% 54% at 96% 18%, rgba(32, 44, 37, 0.95), transparent 72%),
    var(--night);
  color: var(--chalk);
  font-family: "DM Sans", system-ui, -apple-system, sans-serif;
  text-align: center;
}
.kbz a:focus-visible,
.kbz button:focus-visible {
  outline: 2px solid var(--chalk);
  outline-offset: 2px;
}
.kbz .disp,
.kbz h1,
.kbz .score {
  font-family: "Barlow Condensed", Impact, sans-serif;
  font-weight: 800;
  text-transform: uppercase;
}
.kbz .nav {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
  padding: clamp(8px, 1.4dvh, 16px) 24px;
}
.kbz .brand {
  font-size: clamp(22px, 3vw, 28px);
  line-height: 1;
  letter-spacing: 0.01em;
}
.kbz .signin {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 6px;
  font-weight: 500;
  font-size: 15px;
  color: var(--mist);
  white-space: nowrap;
}
.kbz .nav-actions {
  display: flex;
  align-items: center;
  gap: clamp(8px, 2vw, 18px);
}
.kbz .nav-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 6px;
  font-weight: 700;
  font-size: 14px;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--mint);
  white-space: nowrap;
}
.kbz .nav-link:hover {
  text-decoration: underline;
}
.kbz .user-box {
  display: flex;
  align-items: center;
  gap: 10px;
}
.kbz .user-name {
  padding: 0;
}
.kbz .signout-btn {
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 3px;
  padding: 0 12px;
  cursor: pointer;
  color: var(--chalk);
}
.kbz .signout-btn:hover {
  border-color: var(--chalk);
}
.kbz .hero-copy {
  position: relative;
  z-index: 8;
  flex: 0 0 auto;
  padding: clamp(2px, 0.6dvh, 10px) 24px 0;
}
.kbz h1 {
  margin: 0;
  font-size: clamp(38px, min(12.2vw, 8.2dvh), 112px);
  line-height: 0.9;
  letter-spacing: -0.01em;
}
@media (min-width: 900px) {
  .kbz h1 {
    font-size: clamp(60px, min(7vw, 11.2dvh), 132px);
  }
}
.kbz h1 span {
  display: block;
  color: var(--mint);
}
.kbz h1 b {
  display: block;
  font-weight: 800;
}
.kbz .lead {
  width: 100%;
  max-width: min(680px, 92vw);
  margin: clamp(10px, 1.6dvh, 20px) auto 0;
  font-size: clamp(14px, min(3.4vw, 2dvh), 20px);
  font-weight: 500;
  line-height: 1.4;
  letter-spacing: 0.005em;
  text-align: center;
  text-wrap: balance;
  color: var(--mist);
}
.kbz .board {
  position: relative;
  z-index: 8;
  margin: clamp(10px, 1.6dvh, 18px) auto 0;
  width: min(352px, 100%);
  padding: clamp(7px, 1.1dvh, 11px) 14px;
  background: var(--turf);
  border: 1px solid var(--line);
  border-radius: 3px;
}
.kbz .meta {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--mist);
}
.kbz .score {
  font-size: clamp(36px, 5.4dvh, 52px);
  line-height: 0.96;
  font-variant-numeric: tabular-nums;
  margin: 2px 0;
}
.kbz .rail {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  min-height: 25px;
}
.kbz .rail i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 3px;
  border: 1px solid var(--line);
  font-style: normal;
  font-family: "DM Sans", sans-serif;
  font-weight: 700;
  font-size: 12px;
  line-height: 1;
  color: var(--chalk);
}
.kbz .rail i.mint {
  background: var(--mint);
  border-color: var(--mint);
  color: var(--night);
}
.kbz .rail i.six {
  width: 26px;
  height: 26px;
  font-size: 14px;
}
.kbz .rail i.out {
  background: var(--leather);
  border-color: var(--leather);
  color: var(--night);
}
.kbz .say {
  margin: 5px 0 0;
  min-height: 18px;
  font-size: clamp(12px, 1.45dvh, 14px);
  color: var(--mist);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kbz .stage {
  position: relative;
  flex: 1 1 0;
  min-height: 210px;
  margin-top: clamp(6px, 1.2dvh, 14px);
  background: radial-gradient(78% 76% at 50% 82%, rgba(185, 228, 209, 0.18), rgba(185, 228, 209, 0.04) 55%, transparent 78%);
}
.kbz .crowd {
  position: absolute;
  z-index: 2;
  left: 0;
  right: 0;
  bottom: 0;
  pointer-events: none;
}
.kbz .tier-back {
  position: absolute;
  inset: 0;
  opacity: 0.72;
  pointer-events: none;
}
.kbz .pw {
  position: absolute;
  left: 0;
}
.kbz .pe {
  display: block;
  width: 100%;
  height: 100%;
  will-change: transform;
}
.kbz .pw img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  transition: filter 0.35s ease;
  user-select: none;
}
.kbz .fx {
  position: absolute;
  z-index: 4;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.kbz .tip {
  position: absolute;
  z-index: 5;
  left: 0;
  top: 0;
  pointer-events: none;
}
.kbz .cen {
  position: absolute;
  left: 0;
  bottom: 0;
  transform: translateX(-50%);
  width: max-content;
}
.kbz .tbox {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: min(252px, 74vw);
  min-height: 36px;
  padding: 6px 11px 6px 6px;
  border-radius: 3px;
  border: 1px solid var(--night);
  background: var(--chalk);
  color: var(--night);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
  text-align: left;
  opacity: 0;
  visibility: hidden;
  transform: scale(0);
  transform-origin: 50% 100%;
}
.kbz .tg {
  flex: none;
  padding: 2px 7px;
  border-radius: 2px;
  border: 1px solid var(--night);
  font-family: "Barlow Condensed", Impact, sans-serif;
  font-weight: 800;
  font-size: 15px;
  line-height: 1;
  text-transform: uppercase;
}
.kbz .tg.mint {
  background: var(--mint);
}
.kbz .tg.out {
  background: var(--leather);
}
`;

export function CricketCrowdHero({
  data = DEFAULT_DATA,
  onNavigate,
  user = null,
  onLogout,
}: {
  data?: Moment[];
  onNavigate?: (path: string) => void;
  user?: { name: string; role: string } | null;
  onLogout?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;

    const q = (s: string) => root.querySelector(s) as HTMLElement;
    const stage = q('.stage');
    const crowd = q('.crowd');
    const board = q('.board');
    const fx = q('.fx') as HTMLCanvasElement;
    const g = fx.getContext('2d')!;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const rnd = Math.random;
    const MINT = '#b9e4d1';

    let W = 0;
    let H = 0;
    let BH = 340;
    let scale = 1.18;

    const SVG_ASPECT = 324 / 240; // Natural Open Peeps viewBox proportions (1.35)
    const SPAN_MIN = -12;
    const SPAN_MAX = 112;
    const SPAN = SPAN_MAX - SPAN_MIN;

    const dims = (depth: number) => {
      const k = 0.72 + 0.28 * depth;
      const frontH = Math.min(340, Math.max(165, H * 0.74), W * 0.62);
      const h = frontH * k;
      const w = h / SVG_ASPECT;
      return { w, h };
    };

    const P: Person[] = [];
    let currentTierCounts: [number, number, number, number] = [0, 0, 0, 0];

    const fade = (p: Person) => `brightness(${(0.46 + 0.52 * p.depth).toFixed(2)})`;

    const applyFacing = (p: Person, peepIdx: number) => {
      p.peepIdx = peepIdx;
      p.img.src = PEEPS[peepIdx];
      const scaleX = p.dir * PEEP_FACING[peepIdx];
      p.img.style.transform = scaleX === 1 ? 'scaleX(1)' : 'scaleX(-1)';
    };

    // 4 overlapping stadium tiers; uniform tier speed keeps neighbors in lockstep (no ghost overtaking)
    const BANDS: Array<{ tMin: number; tMax: number; dir: 1 | -1; speed: number }> = [
      { tMin: 57, tMax: 61, dir: 1, speed: 1.4 },       // far back row (walks right, facing right)
      { tMin: 71, tMax: 75, dir: -1, speed: 1.9 },      // upper-mid row (walks left, facing left)
      { tMin: 87, tMax: 92, dir: 1, speed: 2.4 },       // lower-mid row (walks right, facing right)
      { tMin: 104.5, tMax: 108, dir: -1, speed: 2.9 },  // front row (walks left, facing left, flush at bottom even mid-jump)
    ];

    function assignTier(p: Person, bandIdx: number, slot: number, tierSize: number) {
      const band = BANDS[bandIdx];
      p.t = band.tMin + rnd() * (band.tMax - band.tMin);
      p.depth = Math.max(0, Math.min(1, (p.t - 57) / 51));
      const d = dims(p.depth);
      p.w = d.w;
      p.h = d.h;
      p.dir = band.dir;
      p.speed = band.speed;
      // Mild stagger keeps organic crowd feel without leaving accidental gaps in a tier
      const jitterX = 0.32 + rnd() * 0.36;
      p.x = SPAN_MIN + ((slot + jitterX) / tierSize) * SPAN;
      p.busy = false;
      p.ph = rnd() * 6.283;
      p.bob = 0;
      p.jump = 0;
      p.px = (p.x / 100) * W;
      p.el.style.cssText = `top:${p.t}%;width:${p.w}px;height:${p.h}px;z-index:${Math.round(p.t * 2)}`;
      p.img.style.filter = fade(p);
      // 5 and 12 are coprime so adjacent characters in a tier are always distinct
      applyFacing(p, (slot * 5 + bandIdx * 3) % PEEPS.length);
    }

    const S: Spot[] = Array.from({ length: 3 }, () => {
      const tip = document.createElement('div');
      tip.className = 'tip';
      const cen = document.createElement('div');
      cen.className = 'cen';
      const box = document.createElement('div');
      box.className = 'tbox';
      cen.appendChild(box);
      tip.appendChild(cen);
      stage.appendChild(tip);
      return { tip, box, p: null, d: null, t0: 0, st: 0 };
    });

    function clearSpot(s: Spot) {
      if (s.p) {
        s.p.busy = false;
        s.p.jump = 0;
        s.p.el.style.zIndex = String(Math.round(s.p.t * 2));
        s.p.img.style.filter = fade(s.p);
        s.p = null;
      }
      s.d = null;
      s.box.style.opacity = '0';
      s.box.style.visibility = 'hidden';
      s.box.style.transform = 'scale(0)';
    }

    function buildCrowd(counts: [number, number, number, number]) {
      S.forEach(clearSpot);
      P.length = 0;
      crowd.innerHTML = '';
      const backLayer = document.createElement('div');
      backLayer.className = 'tier-back';
      crowd.appendChild(backLayer);

      counts.forEach((tierSize, bandIdx) => {
        const parent = bandIdx === 0 ? backLayer : crowd;
        for (let slot = 0; slot < tierSize; slot++) {
          const el = document.createElement('div');
          el.className = 'pw';
          const pe = document.createElement('div');
          pe.className = 'pe';
          const img = document.createElement('img');
          img.alt = '';
          img.draggable = false;
          img.decoding = 'async';
          pe.appendChild(img);
          el.appendChild(pe);
          parent.appendChild(el);
          const p: Person = {
            el,
            pe,
            img,
            t: 95,
            depth: 0.65,
            w: 170,
            h: 230,
            dir: 1,
            speed: 2.4,
            x: 50,
            busy: false,
            ph: 0,
            bob: 0,
            jump: 0,
            px: W / 2,
            peepIdx: 0,
          };
          assignTier(p, bandIdx, slot, tierSize);
          P.push(p);
        }
      });
      currentTierCounts = counts;
    }

    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = stage.clientWidth;
      H = stage.clientHeight;
      BH = Math.max(200, H);
      scale = Math.max(0.6, Math.min(1.04, BH / 350));
      crowd.style.height = `${BH}px`;
      fx.width = W * dpr;
      fx.height = H * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const nextCounts = computeTierCounts(W, H);
      if (nextCounts.some((c, i) => c !== currentTierCounts[i])) {
        buildCrowd(nextCounts);
      } else {
        for (let i = 0; i < P.length; i++) {
          const p = P[i];
          const d = dims(p.depth);
          p.w = d.w;
          p.h = d.h;
          p.el.style.width = `${p.w}px`;
          p.el.style.height = `${p.h}px`;
        }
      }
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(stage);

    const span = (cls: string, text: string) => {
      const e = document.createElement('span');
      e.className = cls;
      e.textContent = text;
      return e;
    };

    const fill = (s: Spot, tag: string, tone: Tone, text: string) => {
      s.box.replaceChildren(span(`tg ${tone}`, tag), span('', text));
    };

    const pop = (el: HTMLElement, on: boolean) => {
      if (on) el.style.visibility = 'visible';
      if (still) {
        el.style.opacity = on ? '1' : '0';
        el.style.transform = `scale(${on ? 1 : 0})`;
        if (!on) el.style.visibility = 'hidden';
      } else {
        animate(
          el,
          on ? { scale: [0.65, 1], opacity: [0, 1] } : { scale: [1, 0.85], opacity: [1, 0] },
          on ? { type: 'spring', stiffness: 420, damping: 24 } : { duration: 0.16 },
        );
      }
    };

    let comp: { line: string; t0: number } | null = null;
    function post(b: NonNullable<Moment['board']>, now: number) {
      q('.score').textContent = b.score;
      q('.ov').textContent = `Overs ${b.overs}`;
      board.setAttribute('aria-label', `Mariners ${b.score.replace('/', ' for ')} after ${b.overs} overs.`);
      q('.rail').replaceChildren(
        ...b.rail.map((m) => {
          const i = document.createElement('i');
          i.textContent = m;
          i.className = m === 'W' ? 'out' : m === '6' ? 'mint six' : m === '4' ? 'mint' : '';
          return i;
        }),
      );
      comp = { line: b.line, t0: now };
      if (!still) {
        animate(q('.score'), { y: [-10, 0] }, { type: 'spring', stiffness: 500, damping: 18 });
      }
    }

    q('.rail').replaceChildren(
      ...['•', '1', '+'].map((m) => {
        const i = document.createElement('i');
        i.textContent = m;
        return i;
      }),
    );

    let di = 0;
    let nextAt = 0.5;
    let side = 1;
    function start(now: number) {
      nextAt = now + 0.3;
      const activeLimit = getActiveSpotLimit(W);
      if (S.filter((x) => x.p).length >= activeLimit) return;
      const s = S.find((spot) => !spot.p);
      if (!s) return;
      const gap = Math.min(340, W * 0.28);
      let c = P.filter(
        (p) =>
          !p.busy &&
          p.t >= 104 &&
          p.px > W * 0.16 &&
          p.px < W * 0.84 &&
          S.every((o) => !o.p || Math.abs(o.p.px - p.px) > gap),
      );
      const pref = c.filter((p) => (p.px - W / 2) * side > 0);
      if (pref.length) c = pref;
      if (!c.length) return;
      const p = c[(rnd() * c.length) | 0];
      side = -side;
      s.p = p;
      s.d = data[di++ % data.length];
      s.t0 = now;
      s.st = 0;
      p.busy = true;
      nextAt = now + 2.3;
      p.el.style.zIndex = '250';
      p.img.style.filter = 'brightness(1.04)';
    }

    const cricketBall = (x: number, y: number, spin: number) => {
      g.save();
      g.translate(x, y);
      g.rotate(spin);
      g.fillStyle = '#c8313c';
      g.beginPath();
      g.arc(0, 0, 8.5, 0, 6.283);
      g.fill();
      g.strokeStyle = '#f3f4f6';
      g.lineWidth = 1.2;
      g.setLineDash([2, 2]);
      g.beginPath();
      g.moveTo(-7.5, -2);
      g.quadraticCurveTo(0, 2, 7.5, -2);
      g.stroke();
      g.restore();
    };

    function draw(s: Spot, a: number, hx: number, hy: number) {
      if (!s.p) return;
      // Launch the ball cleanly from the top center of the stage (right beneath the scoreboard)
      const x0 = W / 2;
      const y0 = 6;
      const cx = (x0 + hx) / 2;
      const cy = Math.max(4, Math.min(y0, hy) - 32);
      const B = (u: number) => {
        const v = 1 - u;
        return [v * v * x0 + 2 * v * u * cx + u * u * hx, v * v * y0 + 2 * v * u * cy + u * u * hy];
      };
      g.save();
      g.strokeStyle = MINT;
      g.lineWidth = 1.75;
      if (a < 2.5) {
        g.globalAlpha = 0.88;
        g.setLineDash([8, 6]);
        g.beginPath();
        g.arc(hx, hy, s.p.w * 0.28, a, a + 6.283);
        g.stroke();
      }
      if (a < 2.5) {
        g.globalAlpha = 0.38;
        g.setLineDash([3, 6]);
        g.beginPath();
        g.moveTo(x0, y0);
        g.quadraticCurveTo(cx, cy, hx, hy);
        g.stroke();
      }
      if (a >= 2.5 && a < 3.2) {
        g.globalAlpha = (3.2 - a) / 0.7;
        g.lineWidth = 2.5;
        g.beginPath();
        g.arc(hx, hy, s.p.w * (0.26 + (a - 2.5) * 0.45), 0, 6.283);
        g.stroke();
      }
      g.restore();
      if (a >= 1.6 && a < 2.5) {
        const [x, y] = B((a - 1.6) / 0.9);
        const dirSign = hx >= x0 ? 1 : -1;
        cricketBall(x, y, a * 12 * dirSign);
      }
    }

    function tick(now: number, dt: number) {
      for (let i = 0; i < P.length; i++) {
        const p = P[i];
        p.x += p.dir * p.speed * dt;
        if (!p.busy) {
          if (p.dir > 0 && p.x > SPAN_MAX) {
            p.x -= SPAN;
            applyFacing(p, (rnd() * PEEPS.length) | 0);
          } else if (p.dir < 0 && p.x < SPAN_MIN) {
            p.x += SPAN;
            applyFacing(p, (rnd() * PEEPS.length) | 0);
          }
        }
        p.bob = -Math.pow(Math.sin(now * (3.6 + p.speed * 0.45) + p.ph), 2) * (1.2 + 1.4 * p.depth);
        p.jump = 0;
        p.px = (p.x / 100) * W;
      }

      if (now >= nextAt) start(now);
      g.clearRect(0, 0, W, H);

      const activeLimit = getActiveSpotLimit(W);
      for (const s of S) {
        if (!s.p || !s.d) continue;
        if (S.indexOf(s) >= activeLimit) {
          clearSpot(s);
          continue;
        }
        const a = now - s.t0;
        const p = s.p;
        const d = s.d;
        // Parabolic gravity jump (never overwrites p.img scaleX facing transform)
        if (!still && a >= 2.5 && a < 3.02) {
          const u = (a - 2.5) / 0.52;
          p.jump = -14 * scale * 4 * u * (1 - u);
        }
        const hx = p.px;
        const baseBottom = H - BH + (BH * p.t) / 100 + p.bob + p.jump;
        const hy = baseBottom - p.h * 0.56;
        if (s.st < 1 && a >= 0.5) {
          s.st = 1;
          fill(s, d.tag, d.tone, d.text);
          pop(s.box, true);
        }
        if (s.st < 2 && a >= 2.5) {
          s.st = 2;
          if (d.board) post(d.board, now);
        }
        if (s.st < 3 && a >= 3.6) {
          s.st = 3;
          fill(s, d.replyTag, 'mint', d.reply);
          pop(s.box, true);
        }
        if (s.st < 4 && a >= 6.4) {
          s.st = 4;
          pop(s.box, false);
        }
        if (a >= 6.8) {
          s.p = null;
          p.busy = false;
          p.jump = 0;
          p.el.style.zIndex = String(Math.round(p.t * 2));
          p.img.style.filter = fade(p);
          s.box.style.opacity = '0';
          s.box.style.visibility = 'hidden';
          s.box.style.transform = 'scale(0)';
          continue;
        }
        const boxHalf = (s.box.offsetWidth || 236) / 2;
        const pad = Math.min(W / 2 - 8, boxHalf + 12);
        const x = Math.max(pad, Math.min(W - pad, hx));
        const tipY = Math.max(46, Math.min(H - 12, baseBottom - p.h * 0.78));
        s.tip.style.transform = `translate(${x}px,${tipY}px)`;
        draw(s, a, hx, hy);
      }

      for (let i = 0; i < P.length; i++) {
        const p = P[i];
        p.pe.style.transform = `translate3d(${p.px - p.w / 2}px,${-p.h * 0.885 + p.bob + p.jump}px,0)`;
      }

      if (comp) {
        q('.say').textContent = still
          ? comp.line
          : comp.line.slice(0, Math.ceil(Math.min(1, (now - comp.t0) / 0.9) * comp.line.length));
      }
    }

    let raf = 0;
    let last = performance.now();
    let now = 0;
    let isIntersecting = true;
    let isVisible = typeof document !== 'undefined' ? !document.hidden : true;

    const loop = (ms: number) => {
      raf = 0;
      if (!isIntersecting || !isVisible) return;
      const dt = Math.min(0.25, Math.max(0, (ms - last) / 1000));
      last = ms;
      now += dt;
      tick(now, dt);
      raf = requestAnimationFrame(loop);
    };

    const syncLoop = () => {
      if (still) return;
      if (isIntersecting && isVisible) {
        if (!raf) {
          last = performance.now();
          raf = requestAnimationFrame(loop);
        }
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const onVisibility = () => {
      isVisible = !document.hidden;
      syncLoop();
    };
    document.addEventListener('visibilitychange', onVisibility);

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        ([entry]) => {
          isIntersecting = entry ? entry.isIntersecting : true;
          syncLoop();
        },
        { threshold: 0.05 },
      );
      io.observe(root);
    }

    if (still) {
      tick(0.6, 0);
      tick(4.3, 0);
    } else {
      syncLoop();
    }

    return () => {
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
      io?.disconnect();
      ro.disconnect();
      S.forEach((s) => s.tip.remove());
      crowd.innerHTML = '';
    };
  }, [data]);

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (onNavigate && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onNavigate(path);
    }
  };

  return (
    <section ref={ref} className="kbz" data-testid="hero-section">
      <style>{HERO_CSS}</style>
      <header className="nav">
        <a className="brand disp" href="/" onClick={(e) => handleLink(e, '/')}>
          Krikbuzz Live
        </a>
        <div className="nav-actions">
          <a className="nav-link" href="/matches" onClick={(e) => handleLink(e, '/matches')}>
            Matches
          </a>
          {user ? (
            <div className="user-box">
              <span className="signin user-name">{user.name}</span>
              <button type="button" onClick={onLogout} className="signin signout-btn">
                Sign out
              </button>
            </div>
          ) : (
            <a className="signin" href="/login" onClick={(e) => handleLink(e, '/login')}>
              Sign in
            </a>
          )}
        </div>
      </header>
      <div className="hero-copy">
        <h1>
          <b>Feel the game.</b>
          <span>Live the moment.</span>
        </h1>
        <p className="lead">
          Every delivery has a story. Every player has a moment.
        </p>
        <div className="board" aria-label="Mariners 142 for 3 after 16.3 overs.">
          <div className="meta">
            <span>Mariners, demo</span>
            <span className="ov">Overs 16.3</span>
          </div>
          <div className="score">142/3</div>
          <div className="rail" aria-hidden="true" />
          <p className="say">Waiting for the next ball.</p>
        </div>
      </div>
      <div className="stage" id="hero-stage">
        <div className="crowd" aria-hidden="true" data-testid="hero-crowd" />
        <canvas className="fx" aria-hidden="true" />
      </div>
    </section>
  );
}

export default CricketCrowdHero;
