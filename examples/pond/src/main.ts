// Pixel Pond: a tiny third-party game wired to Groundling with the SDK.
// It has its own rules, and its answers decide whether each viewer's payment settles or is refunded.
import WebSocket from 'ws';
import { connectGame, type EffectDef } from '@groundling/sdk';

const effects: EffectDef[] = [
  { id: 'koi', label: 'Hatch a koi', side: 'help', priceCents: 3, blurb: 'A koi with your name, twelve fit in the pond' },
  { id: 'feed', label: 'Scatter food', side: 'help', priceCents: 2, blurb: 'Every koi grows a little' },
  { id: 'lantern', label: 'Float a lantern', side: 'help', priceCents: 5, blurb: 'Five lanterns at most on the water' },
  { id: 'heron', label: 'Call the heron', side: 'chaos', priceCents: 8, blurb: 'Scares half the koi into hiding for 10 s' },
];

const pond = { koi: [] as { name: string; size: number; born: number }[], lanterns: [] as { name: string; until: number }[], heronUntil: 0 };

// koi drift away after a few minutes so the pond never stays full
setInterval(() => {
  const now = Date.now();
  pond.koi = pond.koi.filter((k) => now - k.born < 5 * 60_000);
  pond.lanterns = pond.lanterns.filter((l) => l.until > now);
}, 1000);

connectGame({
  server: process.env.GROUNDLING_WS ?? 'wss://api.136-85-58-185.sslip.io',
  room: process.env.ROOM ?? 'sandbox',
  key: process.env.SDK_KEY ?? '',
  effects,
  WebSocketImpl: WebSocket as unknown as typeof globalThis.WebSocket,
  onStatus: (s) => console.log(`[pond] ${s}`),
  onGift(g) {
    const now = Date.now();
    switch (g.effect) {
      case 'koi':
        if (pond.koi.length >= 12) return { landed: false, reason: 'at_capacity' };
        pond.koi.push({ name: g.name, size: 1, born: now });
        return { landed: true, detail: `koi #${pond.koi.length} hatched for ${g.name}` };
      case 'feed':
        if (!pond.koi.length) return { landed: false, reason: 'no_effect' };
        pond.koi.forEach((k) => (k.size += 0.2));
        return { landed: true, detail: `${pond.koi.length} koi fed` };
      case 'lantern':
        if (pond.lanterns.length >= 5) return { landed: false, reason: 'at_capacity' };
        pond.lanterns.push({ name: g.name, until: now + 60_000 });
        return { landed: true, detail: `lantern ${pond.lanterns.length}/5 afloat` };
      case 'heron':
        if (pond.heronUntil > now) return { landed: false, reason: 'already_active' };
        if (!pond.koi.length) return { landed: false, reason: 'no_effect' };
        pond.heronUntil = now + 10_000;
        return { landed: true, detail: `${Math.ceil(pond.koi.length / 2)} koi hid from the heron` };
      default:
        return { landed: false, reason: 'game_rejected' };
    }
  },
});
