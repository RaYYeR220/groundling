// The yard: a ring of viewers around the live Core Siege arena.
// Real gifts from the arena's WebSocket become threads from a viewer dot into the arena:
// open gold ring while the payment is held, solid disc + returning preimage when it settles,
// slack dashed thread when it is refunded. When the arena is quiet, demo viewers fill in (labelled).

import type { GameEvent, GameSnapshot, GiftPublic } from '@groundling/protocol';
import { ARENA, REFUND_COPY } from '@groundling/protocol';

type Kind = 'Shield' | 'Repair' | 'Airstrike' | 'Overclock' | 'Swarm' | 'Meteor' | 'Brute' | 'Blackout' | string;
const HELP = new Set(['Shield', 'Repair', 'Airstrike', 'Overclock']);
const PRICE: Record<string, number> = { Shield: 5, Repair: 3, Airstrike: 10, Overclock: 5, Swarm: 3, Meteor: 5, Brute: 10, Blackout: 25 };
const DEMO_SEQ: Kind[] = ['Meteor', 'Shield', 'Swarm', 'Shield', 'Repair', 'Meteor', 'Brute', 'Overclock', 'Swarm', 'Airstrike'];
const DEMO_NAMES = ['mira', 'tomasz', 'ines', 'kenji', 'ade', 'lou', 'sana', 'rafa', 'olu', 'yuki', 'bram', 'noor'];
const TAU = Math.PI * 2;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const cl = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

interface Dot { x: number; y: number; a: number; sz: number; side: -1 | 1; ph: number; id: number; lift: number; name: string | null; last: string | null; lit: number; depth: number; dx: number; dy: number }
interface Thread {
  key: string; live: boolean; d: Dot; kind: Kind; name: string; cents: number;
  t0: number; tx: number; ty: number; ph: 'up' | 'held' | 'set' | 'ref'; hT: number; eT: number;
  heldMs: number | null; settleMs: number | null; hash: string; refund: string | null; target: 'held' | 'set' | 'ref' | null; meteorAt?: number;
}

export interface YardHandle {
  onGift(g: GiftPublic): void;
  onSnap(s: GameSnapshot): void;
  onEvent(e: GameEvent): void;
  attach(giftId: string, dot: unknown): void;
  expect(name: string, dot: unknown): void;
  rebuild(): void;
  destroy(): void;
}

export interface YardOptions {
  canvas: HTMLCanvasElement;
  copy: HTMLElement;
  onPick(dot: { side: -1 | 1; ref: unknown }): void;
  onStatus(s: { live: boolean; round: number | null; clock: string; help: number; chaos: number }): void;
}

export function startYard(o: YardOptions): YardHandle {
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cs = getComputedStyle(o.canvas);
  const v = (k: string, d: string) => cs.getPropertyValue(k).trim() || d;
  const rgbVar = (k: string, d: string) => `rgb(${v(k, d).split(' ').join(',')})`;
  const C = { ink: '#efe8dc', ink2: '#b3aa9b', ink3: '#7a7266', gold: rgbVar('--accent', '233 181 74'), help: rgbVar('--help', '92 200 192'), chaos: rgbVar('--chaos', '255 123 84'), refund: rgbVar('--refund', '133 125 113') };
  const MONO = `500 11.5px ${v('--font-mono', 'monospace')}, monospace`;
  const rgba = (c: string, a: number) => {
    const m = c.match(/\d+/g);
    if (c.startsWith('#')) {
      const n = parseInt(c.slice(1), 16);
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${cl(a)})`;
    }
    return `rgba(${m![0]},${m![1]},${m![2]},${cl(a)})`;
  };
  const mix = (a: string, b: string, k: number) => {
    const A = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
    const B = (b.match(/\d+/g) ?? ['0', '0', '0']).map(Number);
    return '#' + A.map((x, i) => Math.round(x + (B[i]! - x) * k).toString(16).padStart(2, '0')).join('');
  };
  const DOT_L = mix(C.ink, C.help, 0.3);
  const DOT_R = mix(C.ink, C.chaos, 0.3);

  const cv = o.canvas;
  const ctx = cv.getContext('2d')!;
  const DPR = Math.min(2, devicePixelRatio || 1);
  let W = 0, H = 0;
  let G = { cx: 0, cy: 0, rxo: 0, ryo: 0, q: 0.34, rxi: 0, ryi: 0, u: 0, mob: false };
  let dots: Dot[] = [];
  let threads: Thread[] = [];
  let snap: GameSnapshot | null = null;
  let prevSnap: GameSnapshot | null = null;
  let snapAt = 0;
  let fx: { k: string; x: number; y: number; r?: number; t0: number }[] = [];
  let lastLive = -1e9;
  let now = 0;
  let nextDemo = 0.8;
  let seq = 0;
  let mouse: [number, number] | null = null;
  const links = new Map<string, Dot>();
  let pending: { name: string; dot: Dot; at: number } | null = null;
  const R = Math.random;
  const pick = <T,>(a: T[]) => a[Math.floor(R() * a.length)]!;

  // --- layout: the arena is placed FROM the measured copy block, so text and yard always meet the same way ---
  function build() {
    const r = cv.getBoundingClientRect();
    W = r.width;
    H = r.height;
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const mob = W < 860;
    const q = mob ? 0.42 : 0.34;
    const copyBottom = o.copy.getBoundingClientRect().bottom - r.top;
    const gap = mob ? 22 : 34;
    const base = mob ? W * 0.66 : Math.min(W * 0.48, 900);
    const ryMax = (H - (mob ? 24 : 44) - copyBottom - gap) / 1.43;
    const rxo = Math.max(mob ? 150 : 260, Math.min(base, ryMax / q));
    const ryo = rxo * q;
    G = { cx: W / 2, cy: copyBottom + gap + ryo, rxo, ryo, q, rxi: rxo * 0.43, ryi: ryo * 0.43, u: rxo * 0.43 * 0.15, mob };
    dots = [];
    const rows = mob ? 9 : 13;
    let id = 0;
    for (let i = 0; i < rows; i++) {
      const k = i / (rows - 1);
      const rx = G.rxi * 1.12 + (G.rxo - G.rxi * 1.12) * k;
      const ry = rx * q;
      const per = 2 * Math.PI * Math.sqrt((rx * rx + ry * ry) / 2);
      const n = Math.floor(per / (mob ? 17 : 24 + k * 6));
      for (let j = 0; j < n; j++) {
        const a = (j / n) * TAU + (i % 2 ? (0.5 / n) * TAU : 0) + (R() - 0.5) * 0.01;
        const x = G.cx + Math.cos(a) * rx;
        const y = G.cy + Math.sin(a) * ry;
        const depth = (y - (G.cy - G.ryo)) / (2 * G.ryo);
        dots.push({ x, y, a, sz: 0.9 + depth * 2.4, side: Math.cos(a) < 0 ? -1 : 1, ph: R() * TAU, id: ++id, lift: 0, name: null, last: null, lit: -99, depth, dx: x, dy: y });
      }
    }
    dots.sort((a, b) => a.y - b.y);
    threads = threads.filter((t) => t.live); // keep live threads, re-seat them
    for (const t of threads) t.d = nearestFree(t.d.side) ?? t.d;
  }

  const visible = (d: Dot) => d.y < H - 50 && d.x > W * 0.05 && d.x < W * 0.95;
  function nearestFree(side: -1 | 1) {
    const pool = dots.filter((d) => d.side === side && visible(d) && !threads.some((t) => t.d === d));
    return pool.length ? pick(pool) : null;
  }

  // real arena (1600×900) → arena floor coordinates, then perspective
  const S = () => (G.rxi * 0.95) / (ARENA.w / 2);
  const toFloor = (x: number, y: number): [number, number] => [(x - ARENA.w / 2) * S(), (y - ARENA.h / 2) * S()];
  const P = (x: number, y: number): [number, number] => [G.cx + x, G.cy + y * G.q];

  function targetFor(kind: Kind): [number, number] {
    const u = G.u;
    if (kind === 'Shield' || kind === 'Repair' || kind === 'Airstrike') { const a = R() * TAU; return [Math.cos(a) * u * 2.4, Math.sin(a) * u * 2.4]; }
    if ((kind === 'Overclock' || kind === 'Blackout') && snap) return toFloor(snap.champ.x, snap.champ.y);
    const a = R() * TAU, r = u * (2.4 + R() * 2.6);
    return [Math.cos(a) * r, Math.sin(a) * r];
  }

  function spawn(live: boolean, key: string, kind: Kind, name: string, cents: number, hash: string, dot?: Dot | null): Thread | null {
    const side: -1 | 1 = HELP.has(kind) ? -1 : 1;
    const d = dot ?? dots.find((x) => x.name === name && x.side === side && !threads.some((t) => t.d === x)) ?? nearestFree(side);
    if (!d) return null;
    if (!d.name) d.name = name;
    const [tx, ty] = targetFor(kind);
    const t: Thread = { key, live, d, kind, name, cents, t0: now, tx, ty, ph: 'up', hT: 0, eT: 0, heldMs: null, settleMs: null, hash, refund: null, target: null };
    d.lit = now;
    threads.push(t);
    return t;
  }

  function demoGift() {
    if (threads.length >= (G.mob ? 2 : 3)) return;
    const kind = DEMO_SEQ[seq++ % DEMO_SEQ.length]!;
    const t = spawn(false, `demo-${seq}`, kind, pick(DEMO_NAMES), PRICE[kind] ?? 5, Array.from({ length: 64 }, () => Math.floor(R() * 16).toString(16)).join(''));
    if (!t) return;
    t.heldMs = pick([84, 97, 112, 126, 140]);
    t.settleMs = pick([2, 3, 3, 4, 6]);
    const refund = kind === 'Shield' && seq % 4 === 0 ? REFUND_COPY.already_active : kind === 'Repair' && seq % 3 === 0 ? REFUND_COPY.no_effect : null;
    t.target = 'held';
    setTimeout(() => (t.target = refund ? 'ref' : 'set'), 1600 + (kind === 'Meteor' ? 1240 : 200));
    if (refund) t.refund = refund;
  }

  // --- live feed ---
  function onGift(g: GiftPublic) {
    if (g.roomId !== 'arena') return;
    lastLive = now;
    let t = threads.find((x) => x.key === g.id);
    if (!t) {
      if (g.state === 'expired' || g.state === 'invoiced') return; // wait until someone actually paid
      if ((g.state === 'settled' || g.state === 'refunded') && Date.now() - (g.settledAt ?? g.refundedAt ?? g.createdAt) > 4000) return;
      let dot: Dot | undefined = links.get(g.id);
      if (!dot && pending && pending.name === g.name && now - pending.at < 5) { dot = pending.dot; pending = null; }
      t = spawn(true, g.id, cap(g.effect), g.name, g.priceCents, g.paymentHash.slice(2), dot) ?? undefined;
      if (!t) return;
    }
    if (g.heldAt) t.heldMs = g.heldAt - g.createdAt;
    if (g.state === 'held' || g.state === 'landed') t.target = 'held';
    if (g.state === 'settled') {
      t.settleMs = g.settledAt && g.landedAt ? g.settledAt - g.landedAt : 3;
      t.hash = (g.preimage ?? g.paymentHash).slice(2);
      t.target = 'set';
    }
    if (g.state === 'refunded') {
      t.refund = g.refundReason ? REFUND_COPY[g.refundReason] : 'Refunded';
      t.target = 'ref';
    }
  }

  function onSnap(s: GameSnapshot) {
    prevSnap = snap;
    snap = s;
    snapAt = performance.now();
  }

  function onEvent(e: GameEvent) {
    if (e.k === 'impact') {
      const [x, y] = toFloor(e.x, e.y);
      fx.push({ k: e.r > 200 ? 'Airstrike' : 'Meteor', x, y, r: e.r * S(), t0: now });
    } else if (e.k === 'landed') {
      const t = threads.find((x) => x.key === e.giftId);
      const [x, y] = toFloor(e.x, e.y);
      if (t) {
        t.tx = x;
        t.ty = y;
      }
      if (e.effect !== 'meteor') fx.push({ k: cap(e.effect), x, y, t0: now });
    }
  }

  // --- step + draw ---
  function stepThreads() {
    for (const t of threads) {
      const e = now - t.t0;
      if (t.ph === 'up' && e >= (RM ? 0.2 : 1.1) && t.target) {
        t.ph = 'held';
        t.hT = now;
      } else if (t.ph === 'held' && now - t.hT > 0.55 && (t.target === 'set' || t.target === 'ref')) {
        t.ph = t.target;
        t.eT = now;
        t.d.last = t.ph === 'set' ? `${t.kind} · settled ${t.settleMs ?? 3} ms` : `${t.kind} · refunded`;
        t.d.lit = now;
        if (!t.live && t.ph === 'set') fx.push({ k: t.kind, x: t.tx, y: t.ty, t0: now });
      }
    }
    threads = threads.filter((t) => !((t.ph === 'set' || t.ph === 'ref') && now - t.eT > 3.4) && now - t.t0 < 30);
    fx = fx.filter((f) => now - f.t0 < 1.6);
  }

  const ell = (x: number, y: number, rx: number, ry: number) => {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, TAU);
    ctx.stroke();
  };
  const qp = (a: number[], c: number[], b: number[], t: number): [number, number] => {
    const u = 1 - t;
    return [u * u * a[0]! + 2 * u * t * c[0]! + t * t * b[0]!, u * u * a[1]! + 2 * u * t * c[1]! + t * t * b[1]!];
  };

  function drawArena() {
    const { cx, cy, rxi, ryi, u, q } = G;
    ctx.fillStyle = 'rgba(239,232,220,.025)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rxi, ryi, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = rgba(C.ink, 0.14);
    ctx.lineWidth = 1;
    ell(cx, cy, rxi, ryi);
    ctx.fillStyle = rgba(C.ink, 0.07);
    for (let x = -rxi; x < rxi; x += 18) for (let y = -rxi; y < rxi; y += 18) if ((x * x + y * y) / (rxi * rxi) < 0.9) {
      const p = P(x, y);
      ctx.fillRect(p[0] - 0.6, p[1] - 0.5, 1.2, 1);
    }
    const t = Date.now();
    const hp = snap ? snap.core.hp / snap.core.max : 0.9;
    ctx.strokeStyle = C.ink;
    [1, 1.3, 1.6].forEach((m, i) => {
      ctx.globalAlpha = [0.3, 0.8, 0.45][i]!;
      ell(cx, cy, u * m, u * m * q);
    });
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2;
    ctx.strokeStyle = hp < 0.3 ? C.chaos : C.ink;
    ctx.beginPath();
    ctx.ellipse(cx, cy, u, u * q, 0, -Math.PI / 2, -Math.PI / 2 + TAU * hp);
    ctx.stroke();
    if (snap && snap.core.shieldUntil > t) {
      ctx.strokeStyle = rgba(C.help, Math.min(1, (snap.core.shieldUntil - t) / 1000));
      ctx.lineWidth = 1.5;
      ell(cx, cy, u * 2.2, u * 2.2 * q);
    }
    if (!snap) return;
    const k = Math.min(1, (performance.now() - snapAt) / 100);
    const prev = new Map<number, [number, number]>();
    if (prevSnap) for (let i = 0; i < prevSnap.units.length; i += 6) prev.set(prevSnap.units[i]!, [prevSnap.units[i + 2]!, prevSnap.units[i + 3]!]);
    const lim = rxi * 0.98;
    for (let i = 0; i < snap.units.length; i += 6) {
      let x = snap.units[i + 2]!, y = snap.units[i + 3]!;
      const p0 = prev.get(snap.units[i]!);
      if (p0) { x = p0[0] + (x - p0[0]) * k; y = p0[1] + (y - p0[1]) * k; }
      let [fx2, fy2] = toFloor(x, y);
      const rr = Math.hypot(fx2, fy2);
      if (rr > lim) { fx2 *= lim / rr; fy2 *= lim / rr; }
      const p = P(fx2, fy2);
      ctx.strokeStyle = rgba(C.chaos, 0.85);
      ctx.lineWidth = 1.2;
      if (snap.units[i + 1] === 1) ell(p[0], p[1], 5, 3.5);
      else {
        const a = Math.atan2(cy - p[1], cx - p[0]);
        ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(a);
        ctx.beginPath(); ctx.moveTo(-3, -2.4); ctx.lineTo(3, 0); ctx.lineTo(-3, 2.4); ctx.stroke(); ctx.restore();
      }
    }
    let chx = snap.champ.x, chy = snap.champ.y;
    if (prevSnap) { chx = prevSnap.champ.x + (chx - prevSnap.champ.x) * k; chy = prevSnap.champ.y + (chy - prevSnap.champ.y) * k; }
    const ch = P(...toFloor(chx, chy));
    if (snap.champ.overclockUntil > t) { ctx.strokeStyle = C.help; ctx.lineWidth = 1.3; ell(ch[0], ch[1], 9, 9 * q + 2); }
    ctx.fillStyle = snap.champ.blindUntil > t ? C.ink3 : C.ink;
    ctx.beginPath(); ctx.ellipse(ch[0], ch[1], 4.5, 3.4, 0, 0, TAU); ctx.fill();
    for (let i = 0; i < snap.shots.length; i += 4) {
      const a = P(...toFloor(snap.shots[i]!, snap.shots[i + 1]!)), b = P(...toFloor(snap.shots[i + 2]!, snap.shots[i + 3]!));
      ctx.strokeStyle = rgba(C.ink, 0.35 * (1 - k)); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
    for (const m of snap.meteors) {
      const left = Math.max(0, (m.at - t) / 1200);
      const p = P(...toFloor(m.x, m.y)), r = u * (0.5 + 0.8 * left);
      ctx.strokeStyle = C.chaos; ctx.setLineDash([3, 3]); ctx.lineWidth = 1.2; ell(p[0], p[1], r, r * q); ctx.setLineDash([]);
    }
    if (snap.champ.blindUntil > t) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, rxi, ryi, 0, 0, TAU); ctx.clip();
      ctx.fillStyle = 'rgba(5,4,3,.6)'; ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.ellipse(ch[0], ch[1], u * 3, u * 3 * q, 0, 0, TAU, true); ctx.fill('evenodd'); ctx.restore();
    }
  }

  function drawFx() {
    const { u, q } = G;
    for (const f of fx) {
      const e = now - f.t0, k = cl(e / 1.5), p = P(f.x, f.y), col = HELP.has(f.k) ? C.help : C.chaos;
      if (f.k === 'Meteor') for (let i = 0; i < 3; i++) { const kk = cl(k * 1.3 - i * 0.15); ctx.strokeStyle = rgba(col, 1 - kk); ctx.lineWidth = 1.5; ell(p[0], p[1], 4 + kk * u * 1.8, (4 + kk * u * 1.8) * q); }
      else if (f.k === 'Airstrike') { ctx.strokeStyle = rgba(col, 1 - k); ctx.lineWidth = 1.5; ell(G.cx, G.cy, G.rxi * k, G.ryi * k); }
      else { ctx.strokeStyle = rgba(col, 1 - k); ctx.lineWidth = 1.5; ell(p[0], p[1], 6 + k * u * 1.5, (6 + k * u * 1.5) * q); }
    }
  }

  function drawYard() {
    for (const d of dots) {
      let lift = 0;
      if (mouse) { const dd = Math.hypot(d.x - mouse[0], d.y - mouse[1]); lift = dd < 110 ? 1 - dd / 110 : 0; }
      d.lift += (lift - d.lift) * 0.15;
      const br = RM ? 0 : Math.sin((now * TAU) / 8 + d.ph + d.a * 2) * 0.9;
      d.dx = d.x; d.dy = d.y + br - d.lift * 7;
      const lit = cl(1 - (now - d.lit - 4) / 3);
      const base = 0.16 + d.depth * 0.2;
      ctx.fillStyle = lit > 0 ? rgba(C.ink, base + lit * 0.7) : rgba(d.side < 0 ? DOT_L : DOT_R, base + d.lift * 0.5);
      ctx.beginPath(); ctx.arc(d.dx, d.dy, d.sz * (1 + d.lift * 0.4), 0, TAU); ctx.fill();
    }
  }

  function drawThreads() {
    ctx.font = MONO;
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const free = (x0: number, x1: number, y0: number, y1: number) => !placed.some((r) => x0 < r.x1 && x1 > r.x0 && y0 < r.y1 && y1 > r.y0);
    threads.forEach((g, gi) => {
      const e = now - g.t0, a = [g.d.dx, g.d.dy], b = P(g.tx, g.ty);
      const sag = g.ph === 'ref' ? ease(cl((now - g.eT) / 0.6)) : 0;
      const c = [(a[0]! + b[0]) / 2, Math.min(a[1]!, b[1]) - Math.abs(a[0]! - b[0]) * 0.12 + sag * G.ryo * 1.2];
      const alpha = g.ph === 'set' || g.ph === 'ref' ? cl(1 - (now - g.eT - 2.4) / 1) : 1;
      if (e < 0.45) { ctx.strokeStyle = rgba(C.gold, 1 - e / 0.45); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(a[0]!, a[1]!, 3 + e * 26, 0, TAU); ctx.stroke(); }
      const k = g.ph === 'up' ? (RM ? 1 : ease(cl((e - 0.2) / 0.9))) : 1, N = 48, end = Math.floor(N * k);
      ctx.strokeStyle = g.ph === 'ref' ? rgba(C.refund, alpha) : g.ph === 'set' ? rgba(C.ink, 0.5 * alpha) : rgba(C.gold, 0.75);
      ctx.lineWidth = 1;
      if (g.ph === 'ref') ctx.setLineDash([3, 3]);
      ctx.beginPath();
      for (let i = 0; i <= end; i++) { const p = qp(a, c, b, i / N); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
      ctx.stroke(); ctx.setLineDash([]);
      if (k > 0.5 && g.ph !== 'ref') { // the hub, a tick on the thread
        const p = qp(a, c, b, 0.5), p2 = qp(a, c, b, 0.52), an = Math.atan2(p2[1] - p[1], p2[0] - p[0]) + Math.PI / 2;
        ctx.strokeStyle = rgba(C.ink, 0.85 * alpha); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(p[0] + Math.cos(an) * 5, p[1] + Math.sin(an) * 5); ctx.lineTo(p[0] - Math.cos(an) * 5, p[1] - Math.sin(an) * 5); ctx.stroke();
      }
      if (g.ph === 'up') { const p = qp(a, c, b, k); ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(p[0], p[1], 3.4, 0, TAU); ctx.fill(); }
      if (g.ph === 'held') { ctx.strokeStyle = C.gold; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(b[0], b[1], 7, 0, TAU); ctx.stroke(); }
      if (g.ph === 'set') {
        const ck = cl((now - g.eT) / 0.24);
        ctx.fillStyle = rgba(C.ink, alpha); ctx.beginPath(); ctx.arc(b[0], b[1], 7 - ck * 2.5, 0, TAU); ctx.fill();
        const rk = RM ? 1 : cl((now - g.eT - 0.25) / 0.85);
        if (rk < 1) { const p = qp(a, c, b, 1 - rk); ctx.fillStyle = C.gold; ctx.beginPath(); ctx.arc(p[0], p[1], 2.6, 0, TAU); ctx.fill(); }
      }
      if (g.ph === 'ref') {
        ctx.strokeStyle = rgba(C.refund, alpha); ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(b[0], b[1], 7, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
        const rk = RM ? 1 : cl((now - g.eT - 0.4) / 0.9);
        if (rk < 1) { const p = qp(a, c, b, 1 - rk); ctx.strokeStyle = C.refund; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(p[0], p[1], 3.2, 0, TAU); ctx.stroke(); }
      }
      if (g.ph !== 'up') {
        const right = b[0] >= G.cx;
        let lx = b[0] + (right ? 14 : -14), ly = b[1] - 14;
        ctx.textAlign = right ? 'left' : 'right';
        if (G.mob) { ctx.textAlign = 'center'; lx = W / 2; ly = G.cy + G.ryi + 22 + gi * 36; }
        ctx.textBaseline = 'middle';
        const wTxt = 230;
        const x0 = ctx.textAlign === 'left' ? lx : ctx.textAlign === 'right' ? lx - wTxt : lx - wTxt / 2;
        for (let tries = 0; tries < 6 && !free(x0, x0 + wTxt, ly - 10, ly + 24); tries++) ly += G.mob ? 36 : -36;
        placed.push({ x0, x1: x0 + wTxt, y0: ly - 10, y1: ly + 24 });
        const side = HELP.has(g.kind) ? C.help : C.chaos;
        ctx.fillStyle = rgba(g.ph === 'ref' ? C.ink3 : side, alpha);
        ctx.fillText(`${g.kind} · ${g.name} · ${g.cents}¢`, lx, ly);
        let s2: string, c2 = C.ink;
        if (g.ph === 'held') { s2 = g.kind === 'Meteor' ? 'held · lands at impact' : `held ${g.heldMs ?? '…'} ms`; c2 = C.gold; }
        else if (g.ph === 'set') { const fresh = now - g.eT < 0.9; s2 = fresh ? `preimage ${g.hash.slice(0, 4)}…${g.hash.slice(-2)}` : `settled ${g.settleMs ?? 3} ms`; c2 = fresh ? C.gold : C.ink; }
        else { s2 = `↺ ${g.refund ?? 'refunded'}`; c2 = C.ink2; }
        ctx.fillStyle = rgba(c2, alpha);
        ctx.fillText(s2, lx, ly + 16);
      }
    });
    if (mouse) {
      let best: Dot | null = null, bd = 12;
      for (const d of dots) { const dd = Math.hypot(d.dx - mouse[0], d.dy - mouse[1]); if (dd < bd) { bd = dd; best = d; } }
      if (best) {
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillStyle = C.ink;
        ctx.fillText(`${best.name ? '@' + best.name : 'viewer ' + best.id} · ${best.side < 0 ? 'Defenders' : 'Raiders'} · click to gift`, best.dx, best.dy - 12);
        if (best.last) { ctx.fillStyle = C.ink2; ctx.fillText(best.last, best.dx, best.dy - 27); }
      }
    }
  }

  const fmt = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  let statusAt = 0;
  let raf = 0;
  let last = performance.now();
  function frame(tm: number) {
    const dt = Math.min(0.05, (tm - last) / 1000);
    last = tm;
    now += dt;
    const live = now - lastLive < 25;
    if (!live && now >= nextDemo) { nextDemo = now + (RM ? 4 : 1.7 + R() * 1.2); demoGift(); }
    stepThreads();
    ctx.clearRect(0, 0, W, H);
    drawArena();
    drawFx();
    drawYard();
    drawThreads();
    if (tm - statusAt > 250) {
      statusAt = tm;
      o.onStatus({ live, round: snap?.round ?? null, clock: snap ? (snap.phase === 'play' ? fmt(snap.phaseEndsAt - Date.now()) : `next round in ${fmt(snap.phaseEndsAt - Date.now())}`) : '', help: snap?.score.help ?? 0, chaos: snap?.score.chaos ?? 0 });
    }
    raf = requestAnimationFrame(frame);
  }

  const onMove = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); mouse = [e.clientX - r.left, e.clientY - r.top]; };
  const onLeave = () => (mouse = null);
  const onClick = (e: MouseEvent) => {
    const r = cv.getBoundingClientRect();
    const m = [e.clientX - r.left, e.clientY - r.top];
    let best: Dot | null = null, bd = 40;
    for (const d of dots) { const dd = Math.hypot(d.dx - m[0]!, d.dy - m[1]!); if (dd < bd) { bd = dd; best = d; } }
    if (best) { best.lit = now; o.onPick({ side: best.side, ref: best }); }
  };
  cv.addEventListener('mousemove', onMove);
  cv.addEventListener('mouseleave', onLeave);
  cv.addEventListener('click', onClick);
  const ro = new ResizeObserver(() => build());
  ro.observe(cv);
  build();
  raf = requestAnimationFrame(frame);

  return {
    onGift, onSnap, onEvent,
    attach(giftId, dot) { links.set(giftId, dot as Dot); },
    expect(name, dot) { pending = { name, dot: dot as Dot, at: now }; },
    rebuild: build,
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      cv.removeEventListener('mousemove', onMove);
      cv.removeEventListener('mouseleave', onLeave);
      cv.removeEventListener('click', onClick);
    },
  };
}
