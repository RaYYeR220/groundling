import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import ipaddr from 'ipaddr.js';
import type { EffectDef, GameEvent, GiftPublic, Lane, RateInfo, ServerMessage } from '@groundling/protocol';
import { REFUND_COPY } from '@groundling/protocol';
import { EngineError, type GiftEngine } from './engine.js';
import type { FiberRpc } from './fiber/rpc.js';
import type { GuestWallets } from './guest.js';
import type { LiveRate } from './rate.js';
import type { LiveRoom, Rooms } from './rooms.js';
import { type Store, toPublic } from './store.js';

export interface ApiDeps {
  store: Store;
  rooms: Rooms;
  engine: GiftEngine;
  guest: GuestWallets;
  rate: LiveRate;
  guestNodes: Partial<Record<Lane, FiberRpc>>;
  studioNodes: Partial<Record<Lane, FiberRpc>>;
  hubPubkeys: Partial<Record<Lane, string>>;
  guestPubkeys: Partial<Record<Lane, string>>;
  demoRoomIds: Set<string>;
  /** public key for the open demo studio: view + capped withdrawals only */
  demoKey: string;
}

const nameSchema = z.string().trim().min(1).max(24).regex(/^[\p{L}\p{N} ._'-]+$/u, 'letters, numbers, spaces');

class Hub {
  private rooms = new Map<string, Set<WebSocket>>();
  add(roomId: string, ws: WebSocket) {
    let s = this.rooms.get(roomId);
    if (!s) this.rooms.set(roomId, (s = new Set()));
    s.add(ws);
    ws.on('close', () => s!.delete(ws));
  }
  count(roomId: string) {
    return this.rooms.get(roomId)?.size ?? 0;
  }
  send(roomId: string, m: ServerMessage) {
    const s = this.rooms.get(roomId);
    if (!s?.size) return;
    const data = JSON.stringify(m);
    for (const ws of s) if (ws.readyState === 1) ws.send(data);
  }
  rooms_() {
    return [...this.rooms.keys()];
  }
}

const buckets = new Map<string, { n: number; at: number }>();
function limited(key: string, perSec: number) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now - b.at > 1000) {
    buckets.set(key, { n: 1, at: now });
    return false;
  }
  b.n++;
  return b.n > perSec;
}

function ip(req: FastifyRequest) {
  return req.ip; // resolved by Fastify from the trusted local proxy only
}

function pct(xs: number[], p: number) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
}

export function registerApi(app: FastifyInstance, d: ApiDeps) {
  const hub = new Hub();

  // --- live fan-out ---
  d.engine.on('gift', (g: GiftPublic) => hub.send(g.roomId, { t: 'gift', g }));
  const wireSiege = (lr: LiveRoom) => {
    lr.siege?.on('event', (e: GameEvent) => hub.send(lr.row.id, { t: 'event', e }));
  };
  for (const lr of d.rooms.all()) wireSiege(lr);
  setInterval(() => {
    for (const id of hub.rooms_()) {
      if (!hub.count(id)) continue;
      const lr = d.rooms.get(id);
      if (lr?.siege) hub.send(id, { t: 'snap', s: lr.siege.snapshot() });
    }
  }, 100);
  setInterval(() => {
    const rate = d.rate.current;
    if (rate) for (const id of hub.rooms_()) hub.send(id, { t: 'rate', rate });
  }, 30_000);

  const roomOr404 = (id: string) => {
    const lr = d.rooms.get(id);
    if (!lr) throw Object.assign(new Error('No such room'), { statusCode: 404 });
    return lr;
  };
  /** Returns true when the caller uses the public demo key (view and capped withdrawals only). */
  const owner = (req: FastifyRequest, lr: LiveRoom) => {
    const key = (req.headers['x-owner-key'] as string | undefined) ?? '';
    const isDemo = key === d.demoKey;
    if (isDemo && lr.row.lane === 'mainnet') throw Object.assign(new Error('The demo key does not work on mainnet rooms'), { statusCode: 403 });
    if (key !== lr.row.owner_key) throw Object.assign(new Error('Wrong studio key'), { statusCode: 403 });
    return isDemo;
  };
  let demoPaidToday = { day: '', shannons: 0n };

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof EngineError) {
      const status = err.code === 'unknown_room' || err.code === 'unknown_effect' ? 404 : err.code === 'node_unavailable' || err.code === 'rate_unavailable' ? 503 : 409;
      return reply.status(status).send({ error: err.code, message: err.message, reason: err.reason, reasonText: err.reason ? REFUND_COPY[err.reason] : undefined });
    }
    if (err instanceof z.ZodError) return reply.status(400).send({ error: 'bad_request', message: err.issues.map((i) => i.message).join('; ') });
    reply.status(err.statusCode ?? 500).send({ error: 'error', message: err.message });
  });

  app.get('/api/health', async () => ({ ok: true, rate: d.rate.current }));

  app.get('/api/rooms', async () =>
    d.rooms.all().map((lr) => ({ ...d.rooms.toPublic(lr), viewers: hub.count(lr.row.id), totals: d.store.roomTotals(lr.row.id), demo: d.demoRoomIds.has(lr.row.id) })),
  );

  app.get<{ Params: { id: string } }>('/api/rooms/:id', async (req) => {
    const lr = roomOr404(req.params.id);
    return { room: d.rooms.toPublic(lr), viewers: hub.count(lr.row.id), totals: d.store.roomTotals(lr.row.id), rate: d.rate.current, recent: d.store.recentGifts(lr.row.id, 30).map(toPublic) };
  });

  app.post<{ Params: { id: string } }>('/api/rooms/:id/gifts', async (req) => {
    const body = z
      .object({ effect: z.string().max(32), name: nameSchema, payWith: z.enum(['guest', 'external', 'browser']), sessionId: z.string().uuid().optional() })
      .parse(req.body);
    if (limited(`gift:${body.sessionId ?? ip(req)}`, 3)) throw Object.assign(new Error('Slow down'), { statusCode: 429 });
    return d.engine.createGift({ roomId: req.params.id, effect: body.effect, name: body.name, payer: body.payWith, sessionId: body.sessionId });
  });

  app.get<{ Params: { id: string } }>('/api/gifts/:id', async (req) => {
    const row = d.store.gift(req.params.id) ?? d.store.giftByHash(req.params.id);
    if (!row) throw Object.assign(new Error('No such gift'), { statusCode: 404 });
    const lr = d.rooms.get(row.room_id);
    let payerSide: unknown = null;
    if (row.payer === 'guest') {
      const node = d.guestNodes[row.lane];
      const p = await node?.getPayment(row.payment_hash).catch(() => null);
      // fnn 0.10 does not return the route from get_payment; the path is payer -> hub -> receiver by construction
      if (p) payerSide = { status: p.status, fee: p.fee, error: p.failed_error ?? null, preimage: p.payment_preimage ?? null, payerPubkey: d.guestPubkeys[row.lane] ?? null, hops: p.routers?.[0]?.nodes.map((n) => n.pubkey) ?? [] };
    }
    return { gift: toPublic(row), room: lr ? d.rooms.toPublic(lr) : null, payerSide, hub: d.hubPubkeys[row.lane] ?? null };
  });

  // --- guest wallets ---
  app.post('/api/guest', async (req) => {
    const body = z.object({ lane: z.enum(['testnet', 'mainnet']), name: nameSchema }).parse(req.body);
    return d.guest.open(body.lane, ip(req), body.name);
  });
  app.get<{ Params: { id: string } }>('/api/guest/:id', async (req) => {
    const v = d.guest.view(req.params.id);
    if (!v) throw Object.assign(new Error('No such guest wallet'), { statusCode: 404 });
    return { ...v, gifts: d.store.sessionGifts(req.params.id, 30).map(toPublic) };
  });

  // --- testnet faucet relay for in-browser Fiber nodes (Nervos Pudge faucet) ---
  const faucetSeen = new Map<string, number>(); // client prefix or destination address -> last claim
  let faucetDay = { day: '', n: 0 };
  // normalise: IPv4-mapped -> IPv4, IPv6 -> its /64 prefix
  const clientKey = (raw: string) => {
    if (!ipaddr.isValid(raw)) return raw;
    let a = ipaddr.parse(raw);
    if (a.kind() === 'ipv6' && (a as ipaddr.IPv6).isIPv4MappedAddress()) a = (a as ipaddr.IPv6).toIPv4Address();
    if (a.kind() === 'ipv4') return a.toString();
    return (a as ipaddr.IPv6).toNormalizedString().split(':').slice(0, 4).join(':');
  };
  app.post('/api/faucet', async (req) => {
    const body = z.object({ address: z.string().regex(/^ckt1[0-9a-z]{40,120}$/, 'a testnet ckt1… address') }).parse(req.body);
    const now = Date.now();
    for (const [k, t] of faucetSeen) if (now - t > 3_600_000) faucetSeen.delete(k);
    const day = new Date().toISOString().slice(0, 10);
    if (faucetDay.day !== day) faucetDay = { day, n: 0 };
    const who = `ip:${clientKey(ip(req))}`;
    const dest = `addr:${body.address}`;
    if (faucetSeen.has(who) || faucetSeen.has(dest)) throw Object.assign(new Error('One faucet claim per hour per visitor and per address'), { statusCode: 429 });
    if (faucetDay.n >= 60) throw Object.assign(new Error('The faucet relay has reached today’s limit; claim directly at faucet.nervos.org'), { statusCode: 429 });
    faucetSeen.set(who, now);
    faucetSeen.set(dest, now);
    faucetDay.n++;
    const r = await fetch('https://faucet-api.nervos.org/claim_events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ claim_event: { address_hash: body.address, amount: '10000' } }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json().catch(() => ({}))) as { data?: { attributes?: { status?: string } }; error?: unknown };
    if (!r.ok) throw Object.assign(new Error('The Nervos faucet refused this claim (monthly limit?)'), { statusCode: 502 });
    return { ok: true, amountCkb: 10000, status: j.data?.attributes?.status ?? 'pending' };
  });

  // --- stats for the proof page ---
  app.get('/api/stats', async () => {
    const since = Date.now() - 7 * 86_400_000;
    const rows = d.store.latencyStats(since);
    const states = d.store.db.prepare('SELECT state, COUNT(*) AS n FROM gifts GROUP BY state').all() as { state: string; n: number }[];
    const reasons = d.store.db.prepare("SELECT refund_reason AS reason, COUNT(*) AS n FROM gifts WHERE state='refunded' GROUP BY refund_reason").all();
    return {
      gifts: Object.fromEntries(states.map((s) => [s.state, s.n])),
      refunds: reasons,
      latencyMs: {
        n: rows.length,
        toHeld: { p50: pct(rows.map((r) => r.to_held), 50), p95: pct(rows.map((r) => r.to_held), 95) },
        toLand: { p50: pct(rows.filter((r) => r.effect !== 'meteor').map((r) => r.to_land), 50), p95: pct(rows.filter((r) => r.effect !== 'meteor').map((r) => r.to_land), 95) },
        toSettle: { p50: pct(rows.map((r) => r.to_settle), 50), p95: pct(rows.map((r) => r.to_settle), 95) },
        tapToSettled: { p50: pct(rows.filter((r) => r.effect !== 'meteor').map((r) => r.to_held + r.to_land + r.to_settle), 50), p95: pct(rows.filter((r) => r.effect !== 'meteor').map((r) => r.to_held + r.to_land + r.to_settle), 95) },
      },
    };
  });

  // --- studio ---
  app.post('/api/studio/rooms', async (req) => {
    if (limited(`room:${ip(req)}`, 1)) throw Object.assign(new Error('Slow down'), { statusCode: 429 });
    const body = z
      .object({
        title: z.string().trim().min(2).max(48),
        streamer: nameSchema,
        lane: z.enum(['testnet', 'mainnet']).default('testnet'),
        game: z.enum(['core-siege', 'sdk']).default('core-siege'),
        custody: z.enum(['hosted', 'own-node']).default('hosted'),
        rpcUrl: z.string().url().optional(),
        rpcToken: z.string().max(4096).optional(),
        devSharePct: z.number().int().min(0).max(50).optional(),
        sdkWatchUrl: z.string().url().optional(),
      })
      .parse(req.body);
    if (body.lane === 'mainnet') throw Object.assign(new Error('New mainnet rooms are invite-only during the beta'), { statusCode: 403 });
    if (body.custody === 'own-node' && !body.rpcUrl) throw Object.assign(new Error('Your node RPC URL is required'), { statusCode: 400 });
    let lr: LiveRoom;
    try {
      lr = await d.rooms.create(body, wireSiege);
    } catch (e) {
      const msg = (e as Error).message;
      const safe = /https|publicly reachable|credentials/.test(msg) ? msg : 'Could not reach that node with this token. Check the URL, that the token grants read/write("invoices"), and that the node is online.';
      throw Object.assign(new Error(safe), { statusCode: 400 });
    }
    return { room: d.rooms.toPublic(lr), ownerKey: lr.row.owner_key, sdkKey: lr.row.sdk_key };
  });

  app.get<{ Params: { id: string } }>('/api/studio/rooms/:id', async (req) => {
    const lr = roomOr404(req.params.id);
    const demoSession = owner(req, lr);
    let channel: unknown = null;
    if (lr.row.custody === 'hosted') {
      const studio = d.studioNodes[lr.row.lane];
      const hubPk = d.hubPubkeys[lr.row.lane];
      const chans = await studio?.listChannels(hubPk).catch(() => null);
      const c = chans?.channels.find((x) => x.state.state_name === 'ChannelReady');
      if (c) channel = { local: c.local_balance, remote: c.remote_balance, peer: hubPk, outpoint: c.channel_outpoint };
    }
    return {
      room: d.rooms.toPublic(lr),
      demo: d.demoRoomIds.has(lr.row.id),
      viewers: hub.count(lr.row.id),
      totals: d.store.roomTotals(lr.row.id),
      gifts: d.store.roomGifts(lr.row.id, 200).map(toPublic),
      payouts: d.store.payouts(lr.row.id),
      channel,
      sdkKey: demoSession ? null : lr.row.sdk_key,
      demoSession,
      rate: d.rate.current,
    };
  });

  app.patch<{ Params: { id: string } }>('/api/studio/rooms/:id', async (req) => {
    const lr = roomOr404(req.params.id);
    if (owner(req, lr)) throw Object.assign(new Error('The demo studio can’t change shared room settings. Create your own room to try pausing and pricing.'), { statusCode: 403 });
    const body = z.object({ paused: z.boolean().optional(), prices: z.record(z.string(), z.number().int().min(1).max(500)).optional() }).parse(req.body);
    if (body.paused !== undefined) d.rooms.setPaused(lr, body.paused);
    if (body.prices && lr.row.game === 'core-siege') d.rooms.setPrices(lr, body.prices);
    const pub = d.rooms.toPublic(lr);
    hub.send(lr.row.id, { t: 'hello', room: pub, rate: d.rate.current as RateInfo, recent: [] });
    return { room: pub };
  });

  const withdrawing = new Set<string>();
  app.post<{ Params: { id: string } }>('/api/studio/rooms/:id/withdraw', async (req) => {
    const lr = roomOr404(req.params.id);
    const demoSession = owner(req, lr);
    if (withdrawing.has(lr.row.id)) throw Object.assign(new Error('A withdrawal is already in progress'), { statusCode: 409 });
    withdrawing.add(lr.row.id);
    try {
      return await withdraw(lr, req.body, demoSession);
    } finally {
      withdrawing.delete(lr.row.id);
    }
  });

  async function withdraw(lr: LiveRoom, rawBody: unknown, demoSession: boolean) {
    if (lr.row.custody !== 'hosted') throw Object.assign(new Error('Own-node rooms are paid straight into your channel'), { statusCode: 400 });
    const body = z.object({ invoice: z.string().min(20).max(2000) }).parse(rawBody);
    const studio = d.studioNodes[lr.row.lane]!;
    const parsed = await studio.parseInvoice(body.invoice).catch(() => null);
    if (!parsed) throw Object.assign(new Error('That is not a Fiber invoice for this network'), { statusCode: 400 });
    const amount = BigInt(parsed.invoice.amount ?? '0x0');
    if (amount <= 0n) throw Object.assign(new Error('The invoice needs an amount'), { statusCode: 400 });
    const t = d.store.roomTotals(lr.row.id);
    const available = BigInt(t.settled) - BigInt(t.dev) - BigInt(t.paidOut);
    const cap = demoSession ? 50n * 100_000_000n : available;
    if (amount > available || amount > cap) throw Object.assign(new Error(`Available to withdraw: ${Number(available < cap ? available : cap) / 1e8} CKB`), { statusCode: 400 });
    if (demoSession) {
      const day = new Date().toISOString().slice(0, 10);
      if (demoPaidToday.day !== day) demoPaidToday = { day, shannons: 0n };
      if (demoPaidToday.shannons + amount > 1000n * 100_000_000n) throw Object.assign(new Error('The demo studio has paid out its 1,000 CKB for today'), { statusCode: 429 });
      demoPaidToday.shannons += amount; // released again below unless the node confirms Success
    }
    const releaseDemo = (status: string) => {
      if (demoSession && status === 'Failed') demoPaidToday.shannons -= amount;
    };
    const id = crypto.randomUUID();
    const hash = parsed.invoice.data.payment_hash;
    d.store.insertPayout({ id, room_id: lr.row.id, invoice: body.invoice, amount: amount.toString(), payment_hash: hash, status: 'Created', error: null, created_at: Date.now() });
    try {
      const r = await studio.sendPayment({ invoice: body.invoice, timeoutSec: 60 });
      let status = r.status;
      for (let i = 0; i < 40 && (status === 'Created' || status === 'Inflight'); i++) {
        await new Promise((res) => setTimeout(res, 250));
        status = (await studio.getPayment(hash)).status;
      }
      const final = await studio.getPayment(hash);
      d.store.updatePayout(id, { status: final.status, error: final.failed_error ?? null });
      releaseDemo(final.status);
      return { status: final.status, error: final.failed_error ?? null, paymentHash: hash, fee: final.fee };
    } catch (e) {
      // Never assume failure: only a node-confirmed Failed frees the balance again.
      const known = await studio.getPayment(hash).catch(() => null);
      const status = known?.status ?? 'Inflight';
      d.store.updatePayout(id, { status, error: known?.failed_error ?? String((e as Error).message).slice(0, 200) });
      releaseDemo(status);
      throw Object.assign(new Error(status === 'Failed' ? 'Payment failed' : 'Payment still in flight, check back shortly'), { statusCode: 502 });
    }
  }

  // --- websockets ---
  app.get<{ Params: { id: string } }>('/ws/:id', { websocket: true }, (socket, req) => {
    const lr = d.rooms.get(req.params.id);
    if (!lr) return socket.close(4404, 'no such room');
    hub.add(lr.row.id, socket);
    const hello: ServerMessage = { t: 'hello', room: d.rooms.toPublic(lr), rate: d.rate.current as RateInfo, recent: d.store.recentGifts(lr.row.id, 30).map(toPublic) };
    socket.send(JSON.stringify(hello));
    if (lr.siege) socket.send(JSON.stringify({ t: 'snap', s: lr.siege.snapshot() } satisfies ServerMessage));
  });

  app.get<{ Params: { id: string }; Querystring: { key?: string } }>('/sdk/:id', { websocket: true }, (socket, req) => {
    const lr = d.rooms.get(req.params.id);
    if (!lr?.remote || req.query.key !== lr.row.sdk_key) return socket.close(4403, 'bad room or key');
    socket.once('message', (raw) => {
      // first message: the game's effect manifest
      try {
        const m = JSON.parse(String(raw)) as { t: 'manifest'; effects: EffectDef[] };
        if (m.t === 'manifest' && Array.isArray(m.effects)) {
          const effects = m.effects.slice(0, 12).map((e) => ({ id: String(e.id).slice(0, 24), label: String(e.label).slice(0, 24), side: e.side === 'help' ? 'help' : 'chaos', priceCents: Math.max(1, Math.min(500, Math.round(Number(e.priceCents) || 1))), blurb: String(e.blurb ?? '').slice(0, 80) }) as EffectDef);
          d.rooms.setSdkEffects(lr, effects);
        }
      } catch {
        /* ignore */
      }
      lr.remote!.attach(socket, { t: 'ready', room: d.rooms.toPublic(lr) });
      hub.send(lr.row.id, { t: 'hello', room: d.rooms.toPublic(lr), rate: d.rate.current as RateInfo, recent: [] });
    });
  });
}
