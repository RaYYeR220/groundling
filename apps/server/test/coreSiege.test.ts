import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@groundling/protocol';
import type { ApplyResult } from '../src/engine.js';
import { CoreSiege } from '../src/game/coreSiege.js';

function world(seed = 7) {
  let t = 1_000_000;
  let s = seed;
  const random = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const g = new CoreSiege({ now: () => t, random, autostart: false });
  const events: GameEvent[] = [];
  g.on('event', (e: GameEvent) => events.push(e));
  const run = (ms: number) => {
    for (let i = 0; i < ms / 50; i++) {
      t += 50;
      g.step();
    }
  };
  let n = 0;
  const gift = (effect: string, name = 'v') => {
    let out: ApplyResult | undefined;
    void g.apply({ id: `g${++n}`, effect, name, priceCents: 5 }).then((r) => (out = r));
    return () => out;
  };
  return { g, events, run, gift, advance: (ms: number) => (t += ms) };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('CoreSiege', () => {
  it('lands a shield and refuses a second one while it is still up', async () => {
    const w = world();
    const a = w.gift('shield');
    w.run(50);
    await flush();
    expect(a()).toMatchObject({ landed: true });
    const b = w.gift('shield');
    w.run(50);
    await flush();
    expect(b()).toEqual({ landed: false, reason: 'already_active' });
    expect(w.events.some((e) => e.k === 'landed' && e.effect === 'shield')).toBe(true);
  });

  it('refuses a repair that would do nothing, accepts it after damage', async () => {
    const w = world();
    const a = w.gift('repair');
    w.run(50);
    await flush();
    expect(a()).toEqual({ landed: false, reason: 'no_effect' });
    w.g.coreHp = 400;
    const b = w.gift('repair');
    w.run(50);
    await flush();
    expect(b()).toMatchObject({ landed: true });
    expect(w.g.coreHp).toBe(550);
  });

  it('caps brutes at three alive', async () => {
    const w = world();
    const r = [w.gift('brute'), w.gift('brute'), w.gift('brute'), w.gift('brute')];
    w.run(50);
    await flush();
    expect(r.map((f) => f()?.landed)).toEqual([true, true, true, false]);
    expect(r[3]!()).toEqual({ landed: false, reason: 'at_capacity' });
  });

  it('counts a meteor as landed only at impact', async () => {
    const w = world();
    const m = w.gift('meteor', 'kai');
    w.run(50);
    await flush();
    expect(m()).toBeUndefined(); // in flight
    expect(w.g.snapshot().meteors).toHaveLength(1);
    w.run(1300);
    await flush();
    expect(m()).toMatchObject({ landed: true });
    expect(w.events.some((e) => e.k === 'impact')).toBe(true);
  });

  it('refunds a meteor that would hit after the round ends', async () => {
    const w = world();
    w.advance(180_000 - 600); // 0.6 s left on the clock
    const m = w.gift('meteor');
    w.run(50);
    await flush();
    expect(m()).toEqual({ landed: false, reason: 'round_over' });
  });

  it('refunds gifts during the intermission and reports a winner', async () => {
    const w = world();
    w.g.coreHp = 0;
    w.run(100);
    const end = w.events.find((e) => e.k === 'round_end');
    expect(end).toBeTruthy();
    expect(w.g.phase).toBe('intermission');
    expect(w.g.canAccept('shield')).toBe('round_over');
    const late = w.gift('shield');
    w.run(50);
    await flush();
    expect(late()).toEqual({ landed: false, reason: 'round_over' });
    w.run(11_000);
    expect(w.g.phase).toBe('play');
    expect(w.g.round).toBe(2);
  });

  it('plays a quiet round to the clock without gifts', () => {
    const w = world(11);
    w.run(181_000);
    const end = w.events.find((e) => e.k === 'round_end');
    expect(end).toBeTruthy();
  });
});
