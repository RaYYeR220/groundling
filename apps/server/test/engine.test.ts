import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { EffectDef, GiftPublic } from '@groundling/protocol';
import { type ApplyResult, EngineError, GiftEngine, type InvoiceBackend, type RoomRuntime } from '../src/engine.js';
import type { InvoiceStatus } from '../src/fiber/rpc.js';
import { Store } from '../src/store.js';

const EFFECTS: EffectDef[] = [
  { id: 'meteor', label: 'Meteor', side: 'chaos', priceCents: 5, blurb: '' },
  { id: 'shield', label: 'Shield', side: 'help', priceCents: 5, blurb: '' },
];

class FakeBackend implements InvoiceBackend {
  pubkey = '02fake';
  status_ = new Map<string, InvoiceStatus>();
  settled: { hash: string; preimage: string }[] = [];
  cancelled: string[] = [];
  failSettle = 0;
  async newHoldInvoice(p: { paymentHash: string }) {
    this.status_.set(p.paymentHash, 'Open');
    return `fibt1${p.paymentHash.slice(2, 12)}`;
  }
  async status(h: string) {
    return this.status_.get(h) ?? 'Open';
  }
  async settle(h: string, preimage: string) {
    if (this.failSettle-- > 0) throw new Error('node busy');
    this.settled.push({ hash: h, preimage });
    this.status_.set(h, 'Paid');
  }
  async cancel(h: string) {
    this.cancelled.push(h);
    this.status_.set(h, 'Cancelled');
  }
  /** what the viewer's payment does to a hold invoice */
  pay(h: string) {
    this.status_.set(h, 'Received');
  }
}

function setup(apply: (g: { effect: string }) => Promise<ApplyResult>, opts: { paused?: boolean; now?: () => number } = {}) {
  const store = new Store(':memory:');
  const backend = new FakeBackend();
  let paused = opts.paused ?? false;
  const room: RoomRuntime = {
    id: 'r1',
    lane: 'testnet',
    paused: () => paused,
    backend,
    game: { apply: (g) => apply(g) },
    effects: () => EFFECTS,
    devShare: { pct: 10, pay: vi.fn(async () => {}) },
  };
  const events: GiftPublic[] = [];
  const engine = new GiftEngine({
    store,
    rooms: (id) => (id === 'r1' ? room : undefined),
    rate: { quote: (c) => BigInt(c) * 793_650_000n }, // 1 cent ≈ 7.9365 CKB
    pollMs: 5,
    applyTimeoutMs: 200,
    now: opts.now,
  });
  engine.on('gift', (g: GiftPublic) => events.push(g));
  return { store, backend, room, engine, events, setPaused: (v: boolean) => (paused = v) };
}

const until = async (fn: () => boolean, ms = 2000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('GiftEngine', () => {
  it('settles a held payment only after the game lands the effect', async () => {
    const { engine, backend, store, events } = setup(async () => ({ landed: true, tick: 42, round: 3, detail: 'meteor at 800,450' }));
    const g = await engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'ana', payer: 'external' });
    expect(g.state).toBe('invoiced');
    expect(g.amountShannons).toBe((5n * 793_650_000n).toString());
    expect(g.preimage).toBeUndefined();

    await engine.poll();
    expect(backend.settled).toHaveLength(0); // nobody paid yet

    backend.pay(g.paymentHash);
    await engine.poll();
    await until(() => store.gift(g.id)!.state === 'settled');

    expect(backend.settled).toHaveLength(1);
    expect(backend.cancelled).toHaveLength(0);
    const pre = backend.settled[0]!.preimage;
    expect('0x' + createHash('sha256').update(Buffer.from(pre.slice(2), 'hex')).digest('hex')).toBe(g.paymentHash);
    expect(events.map((e) => e.state)).toEqual(['invoiced', 'held', 'landed', 'settled']);
    const last = events.at(-1)!;
    expect(last.preimage).toBe(pre);
    expect(last.landing).toEqual({ tick: 42, round: 3, detail: 'meteor at 800,450' });
    expect(last.devShareShannons).toBe(((5n * 793_650_000n * 10n) / 100n).toString());
  });

  it('cancels the invoice (refund) when the game rejects the effect', async () => {
    const { engine, backend, store, events } = setup(async () => ({ landed: false, reason: 'round_over' }));
    const g = await engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'bo', payer: 'external' });
    backend.pay(g.paymentHash);
    await engine.poll();
    await until(() => store.gift(g.id)!.state === 'refunded');
    expect(backend.cancelled).toEqual([g.paymentHash]);
    expect(backend.settled).toHaveLength(0);
    expect(store.gift(g.id)!.refund_reason).toBe('round_over');
    expect(events.at(-1)!.preimage).toBeUndefined(); // the receipt secret never leaks on refund
  });

  it('refunds when the game never answers', async () => {
    const { engine, backend, store } = setup(() => new Promise(() => {}));
    const g = await engine.createGift({ roomId: 'r1', effect: 'shield', name: 'cy', payer: 'external' });
    backend.pay(g.paymentHash);
    await engine.poll();
    await until(() => store.gift(g.id)!.state === 'refunded', 3000);
    expect(store.gift(g.id)!.refund_reason).toBe('game_timeout');
    expect(backend.settled).toHaveLength(0);
  });

  it('refunds when the room is paused while the payment is held', async () => {
    const s = setup(async () => ({ landed: true, tick: 1, round: 1, detail: '' }));
    const g = await s.engine.createGift({ roomId: 'r1', effect: 'shield', name: 'dee', payer: 'external' });
    s.setPaused(true);
    s.backend.pay(g.paymentHash);
    await s.engine.poll();
    await until(() => s.store.gift(g.id)!.state === 'refunded');
    expect(s.store.gift(g.id)!.refund_reason).toBe('room_paused');
  });

  it('refuses to cut an invoice for a paused room or unknown effect', async () => {
    const s = setup(async () => ({ landed: true, tick: 1, round: 1, detail: '' }), { paused: true });
    await expect(s.engine.createGift({ roomId: 'r1', effect: 'shield', name: 'x', payer: 'external' })).rejects.toBeInstanceOf(EngineError);
    s.setPaused(false);
    await expect(s.engine.createGift({ roomId: 'r1', effect: 'nuke', name: 'x', payer: 'external' })).rejects.toMatchObject({ code: 'unknown_effect' });
    await expect(s.engine.createGift({ roomId: 'nope', effect: 'shield', name: 'x', payer: 'external' })).rejects.toMatchObject({ code: 'unknown_room' });
  });

  it('expires and cancels invoices nobody paid', async () => {
    let t = 1_000_000;
    const s = setup(async () => ({ landed: true, tick: 1, round: 1, detail: '' }), { now: () => t });
    const g = await s.engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'eve', payer: 'external' });
    t += 125_000;
    await s.engine.poll();
    expect(s.store.gift(g.id)!.state).toBe('expired');
    expect(s.backend.cancelled).toEqual([g.paymentHash]);
  });

  it('retries a failed settlement and still settles', async () => {
    const s = setup(async () => ({ landed: true, tick: 7, round: 1, detail: '' }));
    s.backend.failSettle = 2;
    const g = await s.engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'fay', payer: 'external' });
    s.backend.pay(g.paymentHash);
    await s.engine.poll();
    await until(() => s.store.gift(g.id)!.state === 'settled', 3000);
    expect(s.backend.settled).toHaveLength(1);
  });

  it('recovers after a restart: held → refunded, landed → settled', async () => {
    const s = setup(async () => ({ landed: true, tick: 1, round: 1, detail: '' }));
    const a = await s.engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'held', payer: 'external' });
    const b = await s.engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'landed', payer: 'external' });
    s.store.updateGift(a.id, { state: 'held' });
    s.store.updateGift(b.id, { state: 'landed' });
    await s.engine.recover();
    expect(s.store.gift(a.id)!.state).toBe('refunded');
    expect(s.store.gift(a.id)!.refund_reason).toBe('engine_restart');
    expect(s.store.gift(b.id)!.state).toBe('settled');
    expect(s.backend.cancelled).toEqual([a.paymentHash]);
    expect(s.backend.settled.map((x) => x.hash)).toEqual([b.paymentHash]);
  });

  it('pays the game maker share once per settled gift', async () => {
    const s = setup(async () => ({ landed: true, tick: 1, round: 1, detail: '' }));
    const g = await s.engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'gil', payer: 'external' });
    s.backend.pay(g.paymentHash);
    await s.engine.poll();
    await until(() => s.store.gift(g.id)!.state === 'settled');
    await s.engine.payDevShares();
    await s.engine.payDevShares();
    expect(s.room.devShare!.pay).toHaveBeenCalledTimes(1);
  });

  it('reserves guest budget and returns it on refund', async () => {
    const reserved = new Map<string, bigint>();
    const s = setup(async () => ({ landed: false, reason: 'at_capacity' }));
    const guest = {
      reserve: (sid: string, a: bigint) => {
        const cur = reserved.get(sid) ?? 0n;
        if (cur + a > 5_000_000_000n) throw new EngineError('budget', 'over');
        reserved.set(sid, cur + a);
      },
      pay: vi.fn(async (_sid: string, _inv: string) => {}),
      release: (sid: string, a: bigint) => reserved.set(sid, (reserved.get(sid) ?? 0n) - a),
    };
    const engine = new GiftEngine({ store: s.store, rooms: () => s.room, rate: { quote: (c) => BigInt(c) * 793_650_000n }, guest, pollMs: 5, applyTimeoutMs: 200 });
    const g = await engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'h', payer: 'guest', sessionId: 's1' });
    expect(reserved.get('s1')).toBe(BigInt(g.amountShannons));
    expect(guest.pay).toHaveBeenCalledOnce();
    s.backend.pay(g.paymentHash);
    await engine.poll();
    await until(() => s.store.gift(g.id)!.state === 'refunded');
    expect(reserved.get('s1')).toBe(0n);
    await expect(engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'h', payer: 'guest', sessionId: 's1' })).resolves.toBeTruthy();
    await expect(engine.createGift({ roomId: 'r1', effect: 'meteor', name: 'h', payer: 'guest', sessionId: 's1' })).rejects.toMatchObject({ code: 'budget' });
  });
});
