import { expect, it } from 'vitest';
import type { GameEvent } from '@groundling/protocol';
import { CoreSiege } from '../src/game/coreSiege.js';

// Balance: quiet rounds should usually go to the defenders; a steady chaos budget should be able to win.
function play(seed: number, chaosEveryMs: number) {
  let t = 0;
  let s = seed;
  const g = new CoreSiege({ now: () => t, random: () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646, autostart: false });
  let winner = '';
  let hp = 0;
  g.on('event', (e: GameEvent) => {
    if (e.k === 'round_end' && !winner) {
      winner = e.winner;
      hp = g.coreHp;
    }
  });
  const fx = ['swarm', 'meteor', 'brute', 'swarm', 'blackout'];
  let n = 0;
  for (let i = 0; i < 3700 && !winner; i++) {
    t += 50;
    if (chaosEveryMs && i % (chaosEveryMs / 50) === 0) void g.apply({ id: String(n), effect: fx[n++ % fx.length]!, name: 'x', priceCents: 5 });
    g.step();
  }
  return { winner, hp: Math.round(hp), sec: Math.round(t / 1000) };
}

it('quiet rounds favour the defenders, sustained chaos can break the core', () => {
  const quiet = [1, 2, 3, 4, 5, 6].map((s) => play(s, 0));
  const busy = [1, 2, 3, 4, 5, 6].map((s) => play(s, 6000));
  const light = [1, 2, 3, 4, 5, 6].map((s) => play(s, 15000));
  console.log('chaos every 15s', JSON.stringify(light));
  console.log('quiet', JSON.stringify(quiet));
  console.log('chaos every 6s', JSON.stringify(busy));
  expect(quiet.filter((r) => r.winner === 'help').length).toBeGreaterThanOrEqual(4);
  expect(busy.filter((r) => r.winner === 'chaos').length).toBeGreaterThanOrEqual(3);
});
