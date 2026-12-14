'use client';

import { useEffect, useRef } from 'react';
import type { GameEvent, GameSnapshot } from '@groundling/protocol';
import { ARENA } from '@groundling/protocol';

type SnapRef = React.RefObject<{ snap: GameSnapshot | null; prev: GameSnapshot | null; at: number; prevAt: number }>;
type EventsRef = React.RefObject<{ e: GameEvent; at: number }[]>;

const CX = ARENA.w / 2;
const CY = ARENA.h / 2;
const EFFECT_LABEL: Record<string, string> = {
  shield: 'Shield', repair: 'Repair', airstrike: 'Airstrike', overclock: 'Overclock',
  swarm: 'Swarm', meteor: 'Meteor', brute: 'Brute', blackout: 'Blackout',
};
const HELP = new Set(['shield', 'repair', 'airstrike', 'overclock']);

function palette(el: HTMLElement) {
  const cs = getComputedStyle(el);
  const v = (k: string) => cs.getPropertyValue(k).trim();
  const rgb = (k: string) => `rgb(${v(k).split(' ').join(',')})`;
  const rgba = (k: string, a: number) => `rgba(${v(k).split(' ').join(',')},${a})`;
  return {
    sans: `${v('--font-sans') || 'system-ui'}, sans-serif`,
    serif: `${v('--font-serif') || 'serif'}, serif`,
    ground: v('--ground') || '#12100d',
    ink: v('--ink') || '#edece7',
    ink3: v('--ink-3') || '#6f6e68',
    help: rgb('--help'),
    chaos: rgb('--chaos'),
    accent: rgb('--accent'),
    helpA: (a: number) => rgba('--help', a),
    chaosA: (a: number) => rgba('--chaos', a),
    inkA: (a: number) => {
      const hex = v('--ink') || '#efe8dc';
      const n = parseInt(hex.slice(1), 16);
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    },
  };
}

export function Arena({ snapRef, eventsRef, transparent = false }: { snapRef: SnapRef; eventsRef: EventsRef; transparent?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    let raf = 0;
    let pal = palette(c);
    const trail: { x: number; y: number }[] = [];
    const fit = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      pal = palette(c);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const { snap, prev, at } = snapRef.current ?? { snap: null, prev: null, at: 0 };
      const W = c.width;
      const H = c.height;
      const k = W / ARENA.w;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (transparent) ctx.clearRect(0, 0, W, H);
      else {
        ctx.fillStyle = pal.ground;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.setTransform(k, 0, 0, k, 0, 0);
      const lw = (px: number) => Math.max(px, 1.2 / k);

      // dot grid floor
      if (!transparent) {
        ctx.fillStyle = pal.inkA(0.06);
        for (let x = 24; x < ARENA.w; x += 48) for (let y = 24; y < ARENA.h; y += 48) ctx.fillRect(x - 1, y - 1, 2, 2);
      }
      if (!snap) {
        ctx.fillStyle = pal.ink3;
        ctx.font = `500 26px ${pal.sans}`;
        ctx.textAlign = 'center';
        ctx.fillText('Connecting to the arena…', CX, CY);
        return;
      }
      const now = Date.now();
      const t = Math.min(1, (performance.now() - at) / 100);
      const prevUnits = new Map<number, [number, number]>();
      if (prev) for (let i = 0; i < prev.units.length; i += 6) prevUnits.set(prev.units[i]!, [prev.units[i + 2]!, prev.units[i + 3]!]);

      // core
      const hp = snap.core.hp / snap.core.max;
      ctx.lineWidth = lw(2);
      for (const r of [104, 84]) {
        ctx.strokeStyle = pal.inkA(0.22);
        ctx.beginPath();
        ctx.arc(CX, CY, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = pal.inkA(0.18);
      ctx.lineWidth = lw(3);
      ctx.beginPath();
      ctx.arc(CX, CY, 64, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = hp < 0.3 ? pal.chaos : pal.ink;
      ctx.lineWidth = lw(5);
      ctx.beginPath();
      ctx.arc(CX, CY, 64, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hp);
      ctx.stroke();
      ctx.fillStyle = pal.ink;
      ctx.beginPath();
      ctx.arc(CX, CY, 10, 0, Math.PI * 2);
      ctx.fill();
      // shield arc
      if (snap.core.shieldUntil > now) {
        const left = (snap.core.shieldUntil - now) / 8000;
        ctx.strokeStyle = pal.help;
        ctx.lineWidth = lw(5);
        ctx.beginPath();
        ctx.arc(CX, CY, 128, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, left));
        ctx.stroke();
        ctx.strokeStyle = pal.helpA(0.18);
        ctx.beginPath();
        ctx.arc(CX, CY, 128, 0, Math.PI * 2);
        ctx.stroke();
      }

      // shots
      ctx.lineWidth = lw(2);
      for (let i = 0; i < snap.shots.length; i += 4) {
        ctx.strokeStyle = pal.inkA(0.5 * (1 - t));
        ctx.beginPath();
        ctx.moveTo(snap.shots[i]!, snap.shots[i + 1]!);
        ctx.lineTo(snap.shots[i + 2]!, snap.shots[i + 3]!);
        ctx.stroke();
      }

      // units
      const labelled = new Set<number>();
      for (let i = 0; i < snap.units.length; i += 6) {
        const id = snap.units[i]!;
        const kind = snap.units[i + 1]!;
        let x = snap.units[i + 2]!;
        let y = snap.units[i + 3]!;
        const hpPct = snap.units[i + 4]!;
        const label = snap.units[i + 5]!;
        const p0 = prevUnits.get(id);
        if (p0) {
          x = p0[0] + (x - p0[0]) * t;
          y = p0[1] + (y - p0[1]) * t;
        }
        const a = Math.atan2(CY - y, CX - x);
        if (kind === 0) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(a);
          ctx.strokeStyle = label >= 0 ? pal.chaos : pal.chaosA(0.75);
          ctx.lineWidth = lw(3);
          ctx.beginPath();
          ctx.moveTo(-9, -10);
          ctx.lineTo(8, 0);
          ctx.lineTo(-9, 10);
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.strokeStyle = pal.chaos;
          ctx.lineWidth = lw(3);
          ctx.beginPath();
          for (let s = 0; s < 6; s++) {
            const ang = (Math.PI / 3) * s + Math.PI / 6;
            const px = x + Math.cos(ang) * 28;
            const py = y + Math.sin(ang) * 28;
            if (s === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
          ctx.fillStyle = pal.chaosA(0.25);
          ctx.fillRect(x - 18, y + 30, 36 * (hpPct / 100), 3);
        }
        if (label >= 0 && !labelled.has(label)) {
          labelled.add(label);
          const name = snap.labels[label] ?? '';
          ctx.font = `500 24px ${pal.sans}`;
          ctx.textAlign = 'center';
          ctx.fillStyle = pal.chaos;
          ctx.fillText(name, x, y - (kind === 1 ? 40 : 22));
        }
      }

      // champion
      const ch = snap.champ;
      let cx = ch.x;
      let cy = ch.y;
      if (prev) {
        cx = prev.champ.x + (ch.x - prev.champ.x) * t;
        cy = prev.champ.y + (ch.y - prev.champ.y) * t;
      }
      trail.push({ x: cx, y: cy });
      while (trail.length > (ch.overclockUntil > now ? 26 : 14)) trail.shift();
      ctx.lineWidth = lw(2.5);
      for (let i = 1; i < trail.length; i++) {
        ctx.strokeStyle = pal.inkA((i / trail.length) * 0.35);
        ctx.beginPath();
        ctx.moveTo(trail[i - 1]!.x, trail[i - 1]!.y);
        ctx.lineTo(trail[i]!.x, trail[i]!.y);
        ctx.stroke();
      }
      if (ch.overclockUntil > now) {
        ctx.strokeStyle = pal.help;
        ctx.lineWidth = lw(2);
        ctx.beginPath();
        ctx.arc(cx, cy, 26, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = ch.blindUntil > now ? pal.ink3 : pal.ink;
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = lw(2);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ch.a) * 16, cy + Math.sin(ch.a) * 16);
      ctx.lineTo(cx + Math.cos(ch.a) * 28, cy + Math.sin(ch.a) * 28);
      ctx.stroke();

      // blackout: dim everything outside the champion's light
      if (ch.blindUntil > now) {
        const fade = Math.min(1, (ch.blindUntil - now) / 400, (6000 - (ch.blindUntil - now)) / 400);
        ctx.save();
        ctx.fillStyle = transparent ? `rgba(0,0,0,${0.55 * fade})` : `rgba(0,0,0,${0.6 * fade})`;
        ctx.beginPath();
        ctx.rect(0, 0, ARENA.w, ARENA.h);
        ctx.arc(cx, cy, 200, 0, Math.PI * 2, true);
        ctx.fill('evenodd');
        ctx.restore();
      }

      // meteors in flight: shrinking dashed reticle
      for (const m of snap.meteors) {
        const left = Math.max(0, (m.at - now) / 1200);
        ctx.strokeStyle = pal.chaos;
        ctx.lineWidth = lw(2);
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.arc(m.x, m.y, 30 + 70 * left, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = `500 18px ${pal.sans}`;
        ctx.fillStyle = pal.chaos;
        ctx.textAlign = 'center';
        ctx.fillText(m.by, m.x, m.y - 40 - 70 * left);
      }

      // events
      const evs = eventsRef.current ?? [];
      const pnow = performance.now();
      for (const { e, at: eat } of evs) {
        const age = pnow - eat;
        if (e.k === 'impact' && age < 900) {
          const p = age / 900;
          for (let r = 0; r < 3; r++) {
            ctx.strokeStyle = e.r > 200 ? pal.helpA(0.7 * (1 - p)) : pal.chaosA(0.8 * (1 - p));
            ctx.lineWidth = lw(2);
            ctx.beginPath();
            ctx.arc(e.x, e.y, (e.r * (0.35 + r * 0.3)) * (0.6 + 0.4 * p), 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        if (e.k === 'landed' && age < 2600) {
          const p = age / 2600;
          const help = HELP.has(e.effect);
          const text = `${e.by} · ${EFFECT_LABEL[e.effect] ?? e.effect}`;
          ctx.font = `500 28px ${pal.sans}`;
          const w = ctx.measureText(text).width + 48;
          const x = Math.min(ARENA.w - w / 2 - 12, Math.max(w / 2 + 12, e.x));
          const y = Math.max(40, e.y - 40 - p * 30);
          ctx.globalAlpha = p < 0.8 ? 1 : (1 - p) / 0.2;
          ctx.fillStyle = transparent ? 'rgba(12,12,11,.82)' : pal.ground;
          ctx.fillRect(x - w / 2, y - 26, w, 46);
          ctx.strokeStyle = help ? pal.help : pal.chaos;
          ctx.lineWidth = lw(1.5);
          ctx.strokeRect(x - w / 2, y - 26, w, 46);
          ctx.fillStyle = help ? pal.help : pal.chaos;
          ctx.beginPath();
          ctx.arc(x - w / 2 + 18, y - 3, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = pal.ink;
          ctx.textAlign = 'left';
          ctx.fillText(text, x - w / 2 + 32, y + 7);
          ctx.globalAlpha = 1;
        }
      }

      // intermission banner
      if (snap.phase === 'intermission') {
        const end = [...evs].reverse().find((x) => x.e.k === 'round_end')?.e as Extract<GameEvent, { k: 'round_end' }> | undefined;
        ctx.fillStyle = transparent ? 'rgba(12,12,11,.85)' : pal.ground;
        ctx.globalAlpha = 0.92;
        ctx.fillRect(CX - 330, CY - 92, 660, 184);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = pal.inkA(0.18);
        ctx.lineWidth = lw(1);
        ctx.strokeRect(CX - 330, CY - 92, 660, 184);
        ctx.textAlign = 'center';
        ctx.fillStyle = pal.ink;
        ctx.font = `400 58px ${pal.serif}`;
        const won = end?.winner ?? (snap.core.hp > 0 ? 'help' : 'chaos');
        ctx.fillText(won === 'help' ? 'The core held' : 'The core broke', CX, CY - 22);
        ctx.font = `400 20px ${pal.sans}`;
        ctx.fillStyle = pal.ink3;
        const top = end?.top?.length ? `Top gifters: ${end.top.map((x) => x.name).join(' · ')}` : 'No gifts landed this round';
        ctx.fillText(top, CX, CY + 18);
        ctx.fillText(`Next round in ${Math.max(0, Math.ceil((snap.phaseEndsAt - now) / 1000))} s`, CX, CY + 52);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [snapRef, eventsRef, transparent]);

  return <canvas ref={canvas} aria-label="Live Core Siege arena" />;
}
