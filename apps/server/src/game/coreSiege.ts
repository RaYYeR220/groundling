// Core Siege: a small server-authoritative arena built for interactive streams.
// A core sits in the middle, an auto-piloted champion defends it, drones walk in from the edges.
// Viewers' gifts either help the core or attack it. Every effect resolves inside a tick,
// so "landed" means the effect is now visible in the world.

import { EventEmitter } from 'node:events';
import type { GameEvent, GameSnapshot, RefundReason, Side } from '@groundling/protocol';
import { ARENA, CORE_SIEGE_EFFECTS } from '@groundling/protocol';
import type { ApplyResult, GameAdapter, HeldGift } from '../engine.js';

const TICK_HZ = 20;
const DT = 1 / TICK_HZ;
const CX = ARENA.w / 2;
const CY = ARENA.h / 2;
const CORE_R = 46;
const CORE_MAX = 1000;
const ROUND_MS = 180_000;
const INTERMISSION_MS = 10_000;
const METEOR_DELAY_MS = 1200;

interface Unit {
  id: number;
  kind: 0 | 1; // drone | brute
  x: number;
  y: number;
  hp: number;
  max: number;
  speed: number;
  label: number; // index into labels, -1 = ambient
}

interface Meteor {
  id: number;
  x: number;
  y: number;
  at: number;
  by: string;
  gift: HeldGift;
  resolve: (r: ApplyResult) => void;
}

interface Pending {
  gift: HeldGift;
  resolve: (r: ApplyResult) => void;
}

export interface CoreSiegeOptions {
  now?: () => number;
  random?: () => number;
  autostart?: boolean;
}

export class CoreSiege extends EventEmitter implements GameAdapter {
  private readonly now: () => number;
  private readonly rnd: () => number;
  private timer: NodeJS.Timeout | null = null;
  tick = 0;
  round = 1;
  phase: 'play' | 'intermission' = 'play';
  phaseEndsAt = 0;
  coreHp = CORE_MAX;
  shieldUntil = 0;
  champ = { x: CX + 140, y: CY, a: 0, cooldown: 0, overclockUntil: 0, blindUntil: 0, target: -1 };
  units: Unit[] = [];
  labels: string[] = [];
  meteors: Meteor[] = [];
  shots: number[] = [];
  private nextId = 1;
  private spawnClock = 0;
  private queue: Pending[] = [];
  private score = { help: 0, chaos: 0 };
  private contributors = new Map<string, number>();

  constructor(o: CoreSiegeOptions = {}) {
    super();
    this.now = o.now ?? Date.now;
    this.rnd = o.random ?? Math.random;
    this.phaseEndsAt = this.now() + ROUND_MS;
    if (o.autostart !== false) this.start();
  }

  start() {
    if (!this.timer) this.timer = setInterval(() => this.step(), 1000 / TICK_HZ);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  canAccept(_effect: string): RefundReason | null {
    return this.phase === 'intermission' ? 'round_over' : null;
  }

  apply(gift: HeldGift): Promise<ApplyResult> {
    return new Promise((resolve) => this.queue.push({ gift, resolve }));
  }

  // ---------- simulation ----------

  step() {
    const t = this.now();
    this.tick++;
    this.shots = [];

    if (this.phase === 'intermission') {
      this.drainQueue((p) => p.resolve({ landed: false, reason: 'round_over' }));
      if (t >= this.phaseEndsAt) this.startRound(t);
      return;
    }

    this.drainQueue((p) => {
      const r = this.applyNow(p.gift, t, p.resolve);
      if (r) p.resolve(r);
    });
    this.resolveMeteors(t);
    this.spawnAmbient();
    this.moveUnits(t);
    this.runChampion(t);

    if (this.coreHp <= 0) this.endRound('chaos', t);
    else if (t >= this.phaseEndsAt) this.endRound('help', t);
  }

  private drainQueue(fn: (p: Pending) => void) {
    const q = this.queue;
    this.queue = [];
    for (const p of q) fn(p);
  }

  private startRound(t: number) {
    this.round++;
    this.phase = 'play';
    this.phaseEndsAt = t + ROUND_MS;
    this.coreHp = CORE_MAX;
    this.shieldUntil = 0;
    this.units = [];
    this.labels = [];
    this.score = { help: 0, chaos: 0 };
    this.contributors.clear();
    this.champ.overclockUntil = 0;
    this.champ.blindUntil = 0;
    this.event({ k: 'round_start', round: this.round });
  }

  private endRound(winner: Side, t: number) {
    this.phase = 'intermission';
    this.phaseEndsAt = t + INTERMISSION_MS;
    for (const m of this.meteors) m.resolve({ landed: false, reason: 'round_over' });
    this.meteors = [];
    const top = [...this.contributors.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name, cents]) => ({ name, cents }));
    this.event({ k: 'round_end', round: this.round, winner, help: this.score.help, chaos: this.score.chaos, top });
  }

  private label(name: string): number {
    const i = this.labels.indexOf(name);
    if (i >= 0) return i;
    this.labels.push(name);
    return this.labels.length - 1;
  }

  private spawnAt(kind: 0 | 1, x: number, y: number, label: number) {
    const max = kind === 0 ? 50 : 420;
    const speed = kind === 0 ? 64 + this.rnd() * 20 : 30;
    this.units.push({ id: this.nextId++, kind, x, y, hp: max, max, speed, label });
  }

  private edgePoint(angle?: number): [number, number] {
    const a = angle ?? this.rnd() * Math.PI * 2;
    const rx = ARENA.w / 2 + 40;
    const ry = ARENA.h / 2 + 40;
    return [CX + Math.cos(a) * rx, CY + Math.sin(a) * ry];
  }

  private spawnAmbient() {
    // Pressure rises over the round so quiet rooms still play out.
    const elapsed = 1 - (this.phaseEndsAt - this.now()) / ROUND_MS;
    const every = 2.0 - 1.1 * Math.min(1, Math.max(0, elapsed));
    this.spawnClock += DT;
    if (this.spawnClock >= every) {
      this.spawnClock = 0;
      const n = 1 + Math.floor(this.rnd() * 2);
      const a = this.rnd() * Math.PI * 2;
      for (let i = 0; i < n; i++) {
        const [x, y] = this.edgePoint(a + (this.rnd() - 0.5) * 0.3);
        this.spawnAt(0, x, y, -1);
      }
    }
  }

  private damageCore(n: number, t: number) {
    if (t < this.shieldUntil) return;
    this.coreHp = Math.max(0, this.coreHp - n);
  }

  private moveUnits(t: number) {
    const keep: Unit[] = [];
    for (const u of this.units) {
      const dx = CX - u.x;
      const dy = CY - u.y;
      const d = Math.hypot(dx, dy);
      const reach = CORE_R + (u.kind === 0 ? 6 : 18);
      if (d <= reach) {
        if (u.kind === 0) {
          this.damageCore(18, t);
          continue; // drone detonates on the core
        }
        this.damageCore(16 * DT, t); // brute grinds the core while alive
        keep.push(u);
        continue;
      }
      const step = Math.min(d - reach, u.speed * DT);
      u.x += (dx / d) * step;
      u.y += (dy / d) * step;
      keep.push(u);
    }
    this.units = keep;
  }

  private runChampion(t: number) {
    const c = this.champ;
    // pick the closest threat to the core
    let best: Unit | undefined;
    let bestD = Infinity;
    for (const u of this.units) {
      const d = Math.hypot(u.x - CX, u.y - CY) - (u.kind === 1 ? 60 : 0);
      if (d < bestD) {
        bestD = d;
        best = u;
      }
    }
    // patrol on a ring around the core, leaning towards the threat
    const ringR = 150;
    const ta = best ? Math.atan2(best.y - CY, best.x - CX) : this.tick * 0.01;
    const gx = CX + Math.cos(ta) * ringR;
    const gy = CY + Math.sin(ta) * ringR;
    const md = Math.hypot(gx - c.x, gy - c.y);
    const ms = 260 * DT;
    if (md > 1) {
      c.x += ((gx - c.x) / md) * Math.min(ms, md);
      c.y += ((gy - c.y) / md) * Math.min(ms, md);
    }
    c.cooldown -= DT;
    if (!best) return;
    c.a = Math.atan2(best.y - c.y, best.x - c.x);
    if (t < c.blindUntil) return;
    const range = Math.hypot(best.x - c.x, best.y - c.y);
    if (range > 400 || c.cooldown > 0) return;
    c.cooldown = t < c.overclockUntil ? 0.24 : 0.48;
    best.hp -= best.kind === 0 ? 34 : 30;
    this.shots.push(Math.round(c.x), Math.round(c.y), Math.round(best.x), Math.round(best.y));
    if (best.hp <= 0) this.units = this.units.filter((u) => u !== best);
  }

  private resolveMeteors(t: number) {
    const due = this.meteors.filter((m) => t >= m.at);
    if (!due.length) return;
    this.meteors = this.meteors.filter((m) => t < m.at);
    for (const m of due) {
      const r = 110;
      const before = this.units.length;
      this.units = this.units.filter((u) => Math.hypot(u.x - m.x, u.y - m.y) > r || u.kind === 1);
      const killed = before - this.units.length;
      this.damageCore(t < this.shieldUntil ? 0 : 55, t);
      this.event({ k: 'impact', x: m.x, y: m.y, r });
      this.credit(m.gift, 'chaos');
      this.event({ k: 'landed', giftId: m.gift.id, effect: 'meteor', by: m.gift.name, x: m.x, y: m.y, tick: this.tick });
      m.resolve({ landed: true, tick: this.tick, round: this.round, detail: `impact at ${Math.round(m.x)},${Math.round(m.y)}; core ${Math.round(this.coreHp)}/${CORE_MAX}; ${killed} drones caught` });
    }
  }

  private credit(g: HeldGift, side: Side) {
    this.score[side] += g.priceCents;
    this.contributors.set(g.name, (this.contributors.get(g.name) ?? 0) + g.priceCents);
  }

  private landed(g: HeldGift, side: Side, x: number, y: number, detail: string): ApplyResult {
    this.credit(g, side);
    this.event({ k: 'landed', giftId: g.id, effect: g.effect, by: g.name, x, y, tick: this.tick });
    return { landed: true, tick: this.tick, round: this.round, detail };
  }

  /** Try to make one effect happen right now. Returns null when the outcome is decided later (meteors). */
  private applyNow(g: HeldGift, t: number, resolve: (r: ApplyResult) => void): ApplyResult | null {
    const c = this.champ;
    switch (g.effect) {
      case 'shield': {
        if (this.shieldUntil - t > 3000) return { landed: false, reason: 'already_active' };
        this.shieldUntil = t + 8000;
        return this.landed(g, 'help', CX, CY - CORE_R - 30, `shield up until round clock ${this.clock(this.shieldUntil)}`);
      }
      case 'repair': {
        if (this.coreHp >= CORE_MAX * 0.98) return { landed: false, reason: 'no_effect' };
        const before = this.coreHp;
        this.coreHp = Math.min(CORE_MAX, this.coreHp + CORE_MAX * 0.15);
        return this.landed(g, 'help', CX, CY - CORE_R - 30, `core ${Math.round(before)} → ${Math.round(this.coreHp)}`);
      }
      case 'airstrike': {
        const r = 330;
        let hit = 0;
        const keep: Unit[] = [];
        for (const u of this.units) {
          if (Math.hypot(u.x - CX, u.y - CY) <= r) {
            hit++;
            if (u.kind === 1) {
              u.hp -= 260;
              if (u.hp > 0) keep.push(u);
            }
          } else keep.push(u);
        }
        if (!hit) return { landed: false, reason: 'no_effect' };
        this.units = keep;
        this.event({ k: 'impact', x: CX, y: CY, r });
        return this.landed(g, 'help', CX, CY, `${hit} units hit inside ${r} px`);
      }
      case 'overclock': {
        if (c.overclockUntil - t > 3000) return { landed: false, reason: 'already_active' };
        c.overclockUntil = t + 10_000;
        return this.landed(g, 'help', c.x, c.y - 28, 'champion fire rate ×2 for 10 s');
      }
      case 'swarm': {
        const a = this.rnd() * Math.PI * 2;
        const li = this.label(g.name);
        let x = 0;
        let y = 0;
        for (let i = 0; i < 10; i++) {
          [x, y] = this.edgePoint(a + (i - 4.5) * 0.05);
          this.spawnAt(0, x, y, li);
        }
        const [lx, ly] = this.edgePoint(a);
        return this.landed(g, 'chaos', clampX(lx), clampY(ly), `10 drones from ${Math.round((a * 180) / Math.PI)}°`);
      }
      case 'brute': {
        if (this.units.filter((u) => u.kind === 1).length >= 3) return { landed: false, reason: 'at_capacity' };
        const [x, y] = this.edgePoint();
        this.spawnAt(1, x, y, this.label(g.name));
        return this.landed(g, 'chaos', clampX(x), clampY(y), 'brute deployed');
      }
      case 'blackout': {
        if (c.blindUntil > t) return { landed: false, reason: 'already_active' };
        c.blindUntil = t + 6000;
        return this.landed(g, 'chaos', c.x, c.y - 28, 'champion blind for 6 s');
      }
      case 'meteor': {
        // A meteor is "landed" at impact, not at launch: if the round ends first, it is refunded.
        if (t + METEOR_DELAY_MS > this.phaseEndsAt) return { landed: false, reason: 'round_over' };
        const a = this.rnd() * Math.PI * 2;
        const d = 70 + this.rnd() * 60;
        this.meteors.push({ id: this.nextId++, x: CX + Math.cos(a) * d, y: CY + Math.sin(a) * d, at: t + METEOR_DELAY_MS, by: g.name, gift: g, resolve });
        return null;
      }
      default:
        return { landed: false, reason: 'game_rejected' };
    }
  }

  private clock(at: number) {
    const s = Math.max(0, Math.round((this.phaseEndsAt - at) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  private event(e: GameEvent) {
    this.emit('event', e);
  }

  snapshot(): GameSnapshot {
    const units: number[] = [];
    for (const u of this.units) units.push(u.id, u.kind, Math.round(u.x), Math.round(u.y), Math.round((u.hp / u.max) * 100), u.label);
    return {
      tick: this.tick,
      round: this.round,
      phase: this.phase,
      phaseEndsAt: this.phaseEndsAt,
      core: { hp: Math.round(this.coreHp), max: CORE_MAX, shieldUntil: this.shieldUntil },
      champ: { x: Math.round(this.champ.x), y: Math.round(this.champ.y), a: +this.champ.a.toFixed(2), overclockUntil: this.champ.overclockUntil, blindUntil: this.champ.blindUntil },
      units,
      labels: this.labels,
      shots: this.shots,
      meteors: this.meteors.map((m) => ({ id: m.id, x: Math.round(m.x), y: Math.round(m.y), at: m.at, by: m.by })),
      score: { ...this.score },
    };
  }
}

const clampX = (x: number) => Math.min(ARENA.w - 60, Math.max(60, x));
const clampY = (y: number) => Math.min(ARENA.h - 40, Math.max(40, y));

export const EFFECTS = CORE_SIEGE_EFFECTS;
