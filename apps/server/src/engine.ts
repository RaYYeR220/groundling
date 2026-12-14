import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { EffectDef, GiftPublic, Lane, RefundReason } from '@groundling/protocol';
import { SDK_ACK_TIMEOUT_MS } from '@groundling/protocol';
import type { InvoiceStatus } from './fiber/rpc.js';
import { type GiftRow, type Store, toPublic } from './store.js';

/** Where a room's invoices live: our hosted studio node, or the streamer's own node. */
export interface InvoiceBackend {
  readonly pubkey: string;
  newHoldInvoice(p: { amount: bigint; paymentHash: string; description: string; expirySec: number }): Promise<string>;
  status(paymentHash: string): Promise<InvoiceStatus>;
  settle(paymentHash: string, preimage: string): Promise<void>;
  cancel(paymentHash: string): Promise<void>;
}

export type ApplyResult =
  | { landed: true; tick: number; round: number; detail: string }
  | { landed: false; reason: RefundReason };

export interface HeldGift {
  id: string;
  effect: string;
  name: string;
  priceCents: number;
}

export interface GameAdapter {
  /** Resolve once the effect has visibly happened, or reject it with a reason. */
  apply(g: HeldGift): Promise<ApplyResult>;
  /** Quick pre-check before an invoice is cut (e.g. between rounds). */
  canAccept?(effect: string): RefundReason | null;
}

export interface RoomRuntime {
  id: string;
  lane: Lane;
  paused(): boolean;
  backend: InvoiceBackend;
  game: GameAdapter;
  effects(): EffectDef[];
  devShare?: { pct: number; pay(amount: bigint, giftId: string): Promise<void> };
}

export interface GuestPayer {
  reserve(sessionId: string, amount: bigint): void;
  pay(sessionId: string, invoice: string, giftId: string): Promise<void>;
  release(sessionId: string, amount: bigint, outcome: 'spent' | 'returned'): void;
}

export interface RateSource {
  quote(cents: number): bigint;
}

export class EngineError extends Error {
  constructor(
    readonly code: 'unknown_room' | 'unknown_effect' | 'paused' | 'not_now' | 'budget' | 'rate_unavailable' | 'node_unavailable',
    message: string,
    readonly reason?: RefundReason,
  ) {
    super(message);
  }
}

export interface EngineOptions {
  store: Store;
  rooms: (id: string) => RoomRuntime | undefined;
  rate: RateSource;
  guest?: GuestPayer;
  invoiceExpirySec?: number;
  pollMs?: number;
  applyTimeoutMs?: number;
  now?: () => number;
  log?: (msg: string, extra?: unknown) => void;
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export class GiftEngine extends EventEmitter {
  private readonly store: Store;
  private readonly expirySec: number;
  private readonly pollMs: number;
  private readonly applyTimeoutMs: number;
  private readonly now: () => number;
  private readonly log: (msg: string, extra?: unknown) => void;
  private timer: NodeJS.Timeout | null = null;
  private polling = false;
  private readonly watching = new Set<string>(); // gift ids awaiting payment
  private readonly inHand = new Set<string>(); // gift ids being resolved

  constructor(private readonly o: EngineOptions) {
    super();
    this.store = o.store;
    this.expirySec = o.invoiceExpirySec ?? 120;
    this.pollMs = o.pollMs ?? 40;
    this.applyTimeoutMs = o.applyTimeoutMs ?? SDK_ACK_TIMEOUT_MS;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? (() => {});
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), this.pollMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Cut a hold invoice for one effect. The preimage stays on our side until the effect lands. */
  async createGift(p: { roomId: string; effect: string; name: string; payer: GiftRow['payer']; sessionId?: string }): Promise<GiftPublic> {
    const room = this.o.rooms(p.roomId);
    if (!room) throw new EngineError('unknown_room', 'No such room');
    const def = room.effects().find((e) => e.id === p.effect);
    if (!def) throw new EngineError('unknown_effect', 'No such effect');
    if (room.paused()) throw new EngineError('paused', 'The stream is paused', 'room_paused');
    const early = room.game.canAccept?.(p.effect);
    if (early) throw new EngineError('not_now', 'Not accepting this effect right now', early);

    let amount: bigint;
    try {
      amount = this.o.rate.quote(def.priceCents);
    } catch {
      throw new EngineError('rate_unavailable', 'No CKB/USD rate yet');
    }

    if (p.payer === 'guest') {
      if (!p.sessionId || !this.o.guest) throw new EngineError('budget', 'Guest session required');
      this.o.guest.reserve(p.sessionId, amount); // throws EngineError('budget') if over
    }

    const preimage = randomBytes(32);
    const paymentHash = '0x' + sha256(preimage);
    const id = randomUUID();
    let invoice: string;
    try {
      invoice = await room.backend.newHoldInvoice({
        amount,
        paymentHash,
        description: `Groundling · ${def.label} by ${p.name.slice(0, 24)}`,
        expirySec: this.expirySec,
      });
    } catch (e) {
      if (p.payer === 'guest' && p.sessionId) this.o.guest?.release(p.sessionId, amount, 'returned');
      this.log('newHoldInvoice failed', String(e));
      throw new EngineError('node_unavailable', 'The streamer node did not answer');
    }
    const t = this.now();
    const row: GiftRow = {
      id,
      room_id: room.id,
      lane: room.lane,
      effect: def.id,
      name: p.name,
      price_cents: def.priceCents,
      amount: amount.toString(),
      payment_hash: paymentHash,
      preimage: '0x' + preimage.toString('hex'),
      invoice,
      state: 'invoiced',
      refund_reason: null,
      payer: p.payer,
      session_id: p.sessionId ?? null,
      created_at: t,
      expires_at: t + this.expirySec * 1000,
      held_at: null,
      landed_at: null,
      settled_at: null,
      refunded_at: null,
      landing: null,
      dev_share: null,
      dev_paid: 0,
      payer_fee: null,
    };
    this.store.insertGift(row);
    this.watching.add(id);
    this.emitGift(row);

    if (p.payer === 'guest' && p.sessionId && this.o.guest) {
      const sid = p.sessionId;
      this.o.guest.pay(sid, invoice, id).catch((e) => {
        this.log('guest payment failed to start', String(e));
      });
    }
    return toPublic(row);
  }

  /** One polling pass over gifts waiting for payment. */
  async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const ids = [...this.watching];
      await Promise.all(ids.map((id) => this.check(id)));
    } finally {
      this.polling = false;
    }
  }

  private async check(id: string) {
    const g = this.store.gift(id);
    if (!g || g.state !== 'invoiced') {
      this.watching.delete(id);
      return;
    }
    const room = this.o.rooms(g.room_id);
    if (!room) return;
    let status: InvoiceStatus;
    try {
      status = await room.backend.status(g.payment_hash);
    } catch (e) {
      this.log('status failed', String(e));
      return;
    }
    if (status === 'Received') {
      this.watching.delete(id);
      void this.resolveHeld(g, room);
    } else if (status === 'Expired' || (status === 'Open' && this.now() > g.expires_at + 2000)) {
      this.watching.delete(id);
      await room.backend.cancel(g.payment_hash).catch(() => {});
      this.finish(g, { state: 'expired', refunded_at: this.now() });
    } else if (status === 'Cancelled') {
      this.watching.delete(id);
      this.finish(g, { state: 'expired', refunded_at: this.now() });
    } else if (status === 'Paid') {
      // Paid without us settling cannot happen for hash-only invoices; treat as settled.
      this.watching.delete(id);
      this.finish(g, { state: 'settled', settled_at: this.now() });
    }
  }

  /** The payment is locked in the channel. Ask the game to land the effect, then settle or cancel. */
  private async resolveHeld(g: GiftRow, room: RoomRuntime) {
    if (this.inHand.has(g.id)) return;
    this.inHand.add(g.id);
    try {
      const heldAt = this.now();
      this.store.updateGift(g.id, { state: 'held', held_at: heldAt });
      this.emitGift({ ...g, state: 'held', held_at: heldAt });

      let result: ApplyResult;
      if (room.paused()) result = { landed: false, reason: 'room_paused' };
      else {
        result = await Promise.race([
          room.game.apply({ id: g.id, effect: g.effect, name: g.name, priceCents: g.price_cents }),
          new Promise<ApplyResult>((r) => setTimeout(() => r({ landed: false, reason: 'game_timeout' }), this.applyTimeoutMs)),
        ]);
      }

      const fresh = this.store.gift(g.id)!;
      if (result.landed) {
        const landedAt = this.now();
        const landing = JSON.stringify({ tick: result.tick, round: result.round, detail: result.detail });
        this.store.updateGift(g.id, { state: 'landed', landed_at: landedAt, landing });
        this.emitGift({ ...fresh, state: 'landed', landed_at: landedAt, landing });
        await this.settle(fresh.id, room);
      } else {
        await this.refund(fresh, room, result.reason);
      }
    } finally {
      this.inHand.delete(g.id);
    }
  }

  private async settle(id: string, room: RoomRuntime) {
    const g = this.store.gift(id)!;
    let lastErr: unknown;
    for (let i = 0; i < 4; i++) {
      try {
        await room.backend.settle(g.payment_hash, g.preimage);
        const share = room.devShare && room.devShare.pct > 0 ? (BigInt(g.amount) * BigInt(room.devShare.pct)) / 100n : null;
        this.finish(g, { state: 'settled', settled_at: this.now(), dev_share: share ? share.toString() : null });
        return;
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 150 * (i + 1)));
      }
    }
    // Effect landed but settlement failed: leave it in `landed` so recovery retries settlement.
    this.log('settle failed', String(lastErr));
  }

  private async refund(g: GiftRow, room: RoomRuntime, reason: RefundReason) {
    try {
      await room.backend.cancel(g.payment_hash);
    } catch (e) {
      this.log('cancel failed', String(e));
    }
    this.finish(g, { state: 'refunded', refund_reason: reason, refunded_at: this.now() });
  }

  private finish(g: GiftRow, patch: Partial<GiftRow>) {
    this.store.updateGift(g.id, patch);
    const next = { ...this.store.gift(g.id)! };
    if (next.payer === 'guest' && next.session_id && this.o.guest) {
      if (next.state === 'settled') this.o.guest.release(next.session_id, BigInt(next.amount), 'spent');
      else this.o.guest.release(next.session_id, BigInt(next.amount), 'returned');
    }
    this.emitGift(next);
  }

  /** Pay out game-maker shares for settled gifts (best effort, retried). */
  async payDevShares() {
    for (const g of this.store.undevPaidSettled()) {
      const room = this.o.rooms(g.room_id);
      if (!room?.devShare || !g.dev_share) continue;
      try {
        await room.devShare.pay(BigInt(g.dev_share), g.id);
        this.store.updateGift(g.id, { dev_paid: 1 });
      } catch (e) {
        this.log('dev share failed', String(e));
        return;
      }
    }
  }

  /** After a restart: held gifts were never shown, so refund them; landed ones were, so settle them. */
  async recover() {
    for (const g of this.store.giftsInState('invoiced')) this.watching.add(g.id);
    for (const g of this.store.giftsInState('held')) {
      const room = this.o.rooms(g.room_id);
      if (room) await this.refund(g, room, 'engine_restart');
    }
    for (const g of this.store.giftsInState('landed')) {
      const room = this.o.rooms(g.room_id);
      if (room) await this.settle(g.id, room);
    }
  }

  private emitGift(g: GiftRow) {
    this.emit('gift', toPublic(g));
  }
}
