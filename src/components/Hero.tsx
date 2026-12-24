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
  px: number;
}

interface Spot {
  tip: HTMLDivElement;
  box: HTMLDivElement;
  p: Person | null;
  d: Moment | null;
  t0: number;
  st: number;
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
  max-width: 460px;
  margin: clamp(6px, 1.2dvh, 16px) auto 0;
  font-size: clamp(13px, 1.65dvh, 16.5px);
  line-height: 1.45;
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
  margin-top: clamp(8px, 1.5dvh, 18px);
  background: radial-gradient(72% 72% at 50% 94%, rgba(185, 228, 209, 0.14), transparent 76%);
}
.kbz .crowd {
  position: absolute;
  z-index: 2;
  left: 0;
  right: 0;
  bottom: 0;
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
  transition: filter 0.45s ease;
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
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
  text-align: left;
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

    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = stage.clientWidth;
      H = stage.clientHeight;
      BH = Math.max(200, H);
      // Original Open Peeps scale; crowd spans full stage height down to bottom edge
      scale = Math.max(0.6, Math.min(1.04, BH / 350));
      crowd.style.height = `${BH}px`;
      fx.width = W * dpr;
      fx.height = H * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(stage);

    const fade = (p: Person) => `brightness(${(0.58 + 0.4 * p.depth).toFixed(2)})`;

    // Stratified depth bands so the front row always fills flush past the bottom edge of the hero
    const BANDS: Array<[number, number]> = [
      [84, 91],   // back row
      [95, 102],  // middle row
      [106, 110], // front row: clips bottom SVG border cleanly against hero bottom
    ];

    function place(p: Person, anywhere: boolean, bandIdx?: number) {
      const band = BANDS[bandIdx ?? ((rnd() * BANDS.length) | 0)];
      p.t = band[0] + rnd() * (band[1] - band[0]);
      p.depth = (p.t - 84) / 26;
      p.w = (132 + p.depth * 62) * scale;
      p.h = p.w * 1.35;
      p.dir = rnd() < 0.5 ? 1 : -1;
      p.speed = 108 / (12 + rnd() * 26);
      p.x = anywhere ? rnd() * 104 - 2 : p.dir > 0 ? -10 : 110;
      p.busy = false;
      p.ph = rnd() * 6.283;
      p.bob = 0;
      p.px = (p.x / 100) * W;
      p.el.style.cssText = `top:${p.t}%;width:${p.w}px;height:${p.h}px;z-index:${p.t | 0}`;
      p.img.src = PEEPS[(rnd() * PEEPS.length) | 0];
      p.img.style.filter = fade(p);
      p.img.style.transform = `scaleX(${p.dir})`;
    }

    crowd.innerHTML = '';
    const count = W < 700 ? 15 : 27;
    const P: Person[] = Array.from({ length: count }, (_, idx) => {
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
      crowd.appendChild(el);
      const p: Person = {
        el,
        pe,
        img,
        t: 95,
        depth: 0.65,
        w: 170,
        h: 230,
        dir: 1,
        speed: 4,
        x: 50,
        busy: false,
        ph: 0,
        bob: 0,
        px: W / 2,
      };
      place(p, true, idx % BANDS.length);
      return p;
    });

    const maxSpots = W < 700 ? 1 : 3;
    const S: Spot[] = Array.from({ length: maxSpots }, () => {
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
      if (still) {
        el.style.transform = `scale(${on ? 1 : 0})`;
      } else {
        animate(
          el,
          { scale: on ? [0, 1] : [1, 0] },
          on ? { type: 'spring', stiffness: 420, damping: 22 } : { duration: 0.2 },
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
      const activeLimit = W < 700 ? 1 : S.length;
      if (S.filter((x) => x.p).length >= activeLimit) return;
      const s = S.find((spot) => !spot.p);
      if (!s) return;
      const gap = Math.min(380, W * 0.3);
      let c = P.filter(
        (p) =>
          !p.busy &&
          p.t >= 90 &&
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
      p.el.style.zIndex = '200';
      p.img.style.filter = 'brightness(1)';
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
      // Launch the ball cleanly from the top center of the stage (right beneath the scoreboard & CTAs)
      const x0 = W / 2;
      const y0 = 6;
      const cx = (x0 + hx) / 2;
      const cy = Math.max(4, Math.min(y0, hy) - 18);
      const B = (u: number) => {
        const v = 1 - u;
        return [v * v * x0 + 2 * v * u * cx + u * u * hx, v * v * y0 + 2 * v * u * cy + u * u * hy];
      };
      g.save();
      g.strokeStyle = MINT;
      g.lineWidth = 1.5;
      if (a < 2.5) {
        g.globalAlpha = 0.85;
        g.setLineDash([8, 6]);
        g.beginPath();
        g.arc(hx, hy, s.p.w * 0.22, a, a + 6.283);
        g.stroke();
      }
      if (a < 2.5) {
        g.globalAlpha = 0.35;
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
        g.arc(hx, hy, s.p.w * (0.2 + (a - 2.5) * 0.45), 0, 6.283);
        g.stroke();
      }
      g.restore();
      if (a >= 1.6 && a < 2.5) {
        const [x, y] = B((a - 1.6) / 0.9);
        cricketBall(x, y, a * 14);
      }
    }

    function tick(now: number, dt: number) {
      for (let i = 0; i < P.length; i++) {
        const p = P[i];
        p.x += p.dir * p.speed * (p.busy ? 0.3 : 1) * dt;
        if ((p.x > 111 || p.x < -11) && !p.busy) place(p, false, i % BANDS.length);
        p.w = (132 + p.depth * 62) * scale;
        p.h = p.w * 1.35;
        p.el.style.width = `${p.w}px`;
        p.el.style.height = `${p.h}px`;
        p.bob = -Math.abs(Math.sin(now * (5 + p.speed * 0.7) + p.ph)) * (1.5 + 2.2 * p.depth);
        p.px = (p.x / 100) * W;
        // Anchor bottom edge at p.t% so lower body fills cleanly down to the bottom of the hero section
        p.pe.style.transform = `translate3d(${p.px - p.w / 2}px,${-p.h + p.bob}px,0)`;
      }

      if (now >= nextAt) start(now);
      g.clearRect(0, 0, W, H);

      for (const s of S) {
        if (!s.p || !s.d) continue;
        if (W < 700 && S.indexOf(s) > 0) {
          s.p.busy = false;
          s.p.el.style.zIndex = String(s.p.t | 0);
          s.p.img.style.filter = fade(s.p);
          s.p = null;
          s.box.style.transform = 'scale(0)';
          continue;
        }
        const a = now - s.t0;
        const p = s.p;
        const d = s.d;
        const hx = p.px;
        const baseBottom = H - BH + (BH * p.t) / 100 + p.bob;
        const hy = baseBottom - p.h * 0.72;
        if (s.st < 1 && a >= 0.5) {
          s.st = 1;
          fill(s, d.tag, d.tone, d.text);
          pop(s.box, true);
        }
        if (s.st < 2 && a >= 2.5) {
          s.st = 2;
          if (d.board) post(d.board, now);
          if (!still) animate(p.img, { y: [0, -22 * scale, 0] }, { duration: 0.6 });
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
          p.el.style.zIndex = String(p.t | 0);
          p.img.style.filter = fade(p);
          continue;
        }
        const boxHalf = (s.box.offsetWidth || 236) / 2;
        const pad = Math.min(W / 2 - 8, boxHalf + 12);
        const x = Math.max(pad, Math.min(W - pad, hx));
        const tipY = Math.max(58, Math.min(H - 12, baseBottom - p.h * 0.96));
        s.tip.style.transform = `translate(${x}px,${tipY}px)`;
        draw(s, a, hx, hy);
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
    if (still) {
      tick(0.6, 0);
      tick(4.3, 0);
    } else {
      const loop = (ms: number) => {
        const dt = Math.min(0.25, Math.max(0, (ms - last) / 1000));
        last = ms;
        now += dt;
        tick(now, dt);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(raf);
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
        {user ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span className="signin" style={{ padding: 0 }}>
              {user.name}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="signin"
              style={{
                background: 'transparent',
                border: '1px solid var(--line)',
                borderRadius: '3px',
                padding: '0 12px',
                cursor: 'pointer',
                color: 'var(--chalk)',
              }}
            >
              Sign out
            </button>
          </div>
        ) : (
          <a className="signin" href="/login" onClick={(e) => handleLink(e, '/login')}>
            Sign in
          </a>
        )}
      </header>
      <div className="hero-copy">
        <h1>
          <b>Feel the game.</b>
          <span>Live the moment.</span>
        </h1>
        <p className="lead">
          Every delivery has a story. Every player has a moment. Experience cricket through a whole new lens.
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
