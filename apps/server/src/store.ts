import Database from 'better-sqlite3';
import type { GiftPublic, GiftState, Lane, RefundReason } from '@groundling/protocol';

export interface GiftRow {
  id: string;
  room_id: string;
  lane: Lane;
  effect: string;
  name: string;
  price_cents: number;
  amount: string; // shannons, decimal string
  payment_hash: string;
  preimage: string; // secret until settled
  invoice: string;
  state: GiftState;
  refund_reason: RefundReason | null;
  payer: 'guest' | 'external' | 'browser';
  session_id: string | null;
  created_at: number;
  expires_at: number;
  held_at: number | null;
  landed_at: number | null;
  settled_at: number | null;
  refunded_at: number | null;
  landing: string | null; // JSON
  dev_share: string | null;
  dev_paid: number;
  payer_fee: string | null;
}

export interface SessionRow {
  id: string;
  lane: Lane;
  ip: string;
  name: string;
  budget: string; // shannons
  reserved: string;
  spent: string;
  created_at: number;
}

export interface RoomRow {
  id: string;
  title: string;
  streamer: string;
  lane: Lane;
  game: 'core-siege' | 'sdk';
  custody: 'hosted' | 'own-node';
  owner_key: string;
  paused: number;
  rpc_url: string | null;
  rpc_token: string | null;
  prices: string | null; // JSON overrides {effectId: cents}
  dev_share_pct: number;
  sdk_key: string | null;
  sdk_watch_url: string | null;
  created_at: number;
}

export interface PayoutRow {
  id: string;
  room_id: string;
  invoice: string;
  amount: string;
  payment_hash: string;
  status: string;
  error: string | null;
  created_at: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS gifts (
  id TEXT PRIMARY KEY, room_id TEXT NOT NULL, lane TEXT NOT NULL, effect TEXT NOT NULL, name TEXT NOT NULL,
  price_cents INTEGER NOT NULL, amount TEXT NOT NULL, payment_hash TEXT NOT NULL UNIQUE, preimage TEXT NOT NULL,
  invoice TEXT NOT NULL, state TEXT NOT NULL, refund_reason TEXT, payer TEXT NOT NULL, session_id TEXT,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, held_at INTEGER, landed_at INTEGER, settled_at INTEGER,
  refunded_at INTEGER, landing TEXT, dev_share TEXT, dev_paid INTEGER NOT NULL DEFAULT 0, payer_fee TEXT
);
CREATE INDEX IF NOT EXISTS gifts_room ON gifts(room_id, created_at);
CREATE INDEX IF NOT EXISTS gifts_state ON gifts(state);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, lane TEXT NOT NULL, ip TEXT NOT NULL, name TEXT NOT NULL, budget TEXT NOT NULL,
  reserved TEXT NOT NULL DEFAULT '0', spent TEXT NOT NULL DEFAULT '0', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_ip ON sessions(ip, created_at);
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, streamer TEXT NOT NULL, lane TEXT NOT NULL, game TEXT NOT NULL,
  custody TEXT NOT NULL, owner_key TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0, rpc_url TEXT, rpc_token TEXT,
  prices TEXT, dev_share_pct INTEGER NOT NULL DEFAULT 10, sdk_key TEXT, sdk_watch_url TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS payouts (
  id TEXT PRIMARY KEY, room_id TEXT NOT NULL, invoice TEXT NOT NULL, amount TEXT NOT NULL, payment_hash TEXT NOT NULL,
  status TEXT NOT NULL, error TEXT, created_at INTEGER NOT NULL
);
`;

export class Store {
  readonly db: Database.Database;
  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.exec(SCHEMA);
  }

  insertGift(g: GiftRow) {
    this.db
      .prepare(
        `INSERT INTO gifts (id, room_id, lane, effect, name, price_cents, amount, payment_hash, preimage, invoice, state,
          refund_reason, payer, session_id, created_at, expires_at, held_at, landed_at, settled_at, refunded_at, landing,
          dev_share, dev_paid, payer_fee)
         VALUES (@id, @room_id, @lane, @effect, @name, @price_cents, @amount, @payment_hash, @preimage, @invoice, @state,
          @refund_reason, @payer, @session_id, @created_at, @expires_at, @held_at, @landed_at, @settled_at, @refunded_at,
          @landing, @dev_share, @dev_paid, @payer_fee)`,
      )
      .run(g);
  }

  updateGift(id: string, patch: Partial<GiftRow>) {
    const keys = Object.keys(patch);
    if (!keys.length) return;
    const sets = keys.map((k) => `${k} = @${k}`).join(', ');
    this.db.prepare(`UPDATE gifts SET ${sets} WHERE id = @id`).run({ ...patch, id });
  }

  gift(id: string): GiftRow | undefined {
    return this.db.prepare('SELECT * FROM gifts WHERE id = ?').get(id) as GiftRow | undefined;
  }

  giftByHash(hash: string): GiftRow | undefined {
    return this.db.prepare('SELECT * FROM gifts WHERE payment_hash = ?').get(hash) as GiftRow | undefined;
  }

  giftsInState(...states: GiftState[]): GiftRow[] {
    const q = `SELECT * FROM gifts WHERE state IN (${states.map(() => '?').join(',')})`;
    return this.db.prepare(q).all(...states) as GiftRow[];
  }

  recentGifts(roomId: string, limit = 40): GiftRow[] {
    return this.db.prepare('SELECT * FROM gifts WHERE room_id = ? ORDER BY created_at DESC LIMIT ?').all(roomId, limit) as GiftRow[];
  }

  roomGifts(roomId: string, limit = 500): GiftRow[] {
    return this.db.prepare('SELECT * FROM gifts WHERE room_id = ? ORDER BY created_at DESC LIMIT ?').all(roomId, limit) as GiftRow[];
  }

  sessionGifts(sessionId: string, limit = 50): GiftRow[] {
    return this.db.prepare('SELECT * FROM gifts WHERE session_id = ? ORDER BY created_at DESC LIMIT ?').all(sessionId, limit) as GiftRow[];
  }

  undevPaidSettled(): GiftRow[] {
    return this.db
      .prepare("SELECT * FROM gifts WHERE state = 'settled' AND dev_share IS NOT NULL AND dev_paid = 0 ORDER BY settled_at LIMIT 50")
      .all() as GiftRow[];
  }

  // sessions
  insertSession(s: SessionRow) {
    this.db.prepare('INSERT INTO sessions (id, lane, ip, name, budget, reserved, spent, created_at) VALUES (@id, @lane, @ip, @name, @budget, @reserved, @spent, @created_at)').run(s);
  }
  session(id: string): SessionRow | undefined {
    return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
  }
  updateSession(id: string, patch: Partial<SessionRow>) {
    const keys = Object.keys(patch);
    if (!keys.length) return;
    this.db.prepare(`UPDATE sessions SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...patch, id });
  }
  sessionsFromIpSince(ip: string, since: number, lane: Lane): number {
    const r = this.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE ip = ? AND created_at > ? AND lane = ?').get(ip, since, lane) as { n: number };
    return r.n;
  }
  sessionsSince(since: number, lane: Lane): number {
    const r = this.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE created_at > ? AND lane = ?').get(since, lane) as { n: number };
    return r.n;
  }

  // rooms
  insertRoom(r: RoomRow) {
    this.db
      .prepare(
        `INSERT INTO rooms (id, title, streamer, lane, game, custody, owner_key, paused, rpc_url, rpc_token, prices, dev_share_pct, sdk_key, sdk_watch_url, created_at)
         VALUES (@id, @title, @streamer, @lane, @game, @custody, @owner_key, @paused, @rpc_url, @rpc_token, @prices, @dev_share_pct, @sdk_key, @sdk_watch_url, @created_at)`,
      )
      .run(r);
  }
  rooms(): RoomRow[] {
    return this.db.prepare('SELECT * FROM rooms ORDER BY created_at').all() as RoomRow[];
  }
  room(id: string): RoomRow | undefined {
    return this.db.prepare('SELECT * FROM rooms WHERE id = ?').get(id) as RoomRow | undefined;
  }
  updateRoom(id: string, patch: Partial<RoomRow>) {
    const keys = Object.keys(patch);
    if (!keys.length) return;
    this.db.prepare(`UPDATE rooms SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...patch, id });
  }

  // payouts
  insertPayout(p: PayoutRow) {
    this.db.prepare('INSERT INTO payouts (id, room_id, invoice, amount, payment_hash, status, error, created_at) VALUES (@id, @room_id, @invoice, @amount, @payment_hash, @status, @error, @created_at)').run(p);
  }
  updatePayout(id: string, patch: Partial<PayoutRow>) {
    const keys = Object.keys(patch);
    this.db.prepare(`UPDATE payouts SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...patch, id });
  }
  payouts(roomId: string): PayoutRow[] {
    return this.db.prepare('SELECT * FROM payouts WHERE room_id = ? ORDER BY created_at DESC').all(roomId) as PayoutRow[];
  }

  roomTotals(roomId: string) {
    const r = this.db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN state='settled' THEN CAST(amount AS INTEGER) ELSE 0 END), 0) AS settled,
          COALESCE(SUM(CASE WHEN state='settled' THEN CAST(COALESCE(dev_share,'0') AS INTEGER) ELSE 0 END), 0) AS dev,
          COALESCE(SUM(CASE WHEN state='settled' THEN price_cents ELSE 0 END), 0) AS settled_cents,
          SUM(CASE WHEN state='settled' THEN 1 ELSE 0 END) AS n_settled,
          SUM(CASE WHEN state='refunded' THEN 1 ELSE 0 END) AS n_refunded,
          SUM(CASE WHEN state IN ('invoiced','held','landed') THEN 1 ELSE 0 END) AS n_open
         FROM gifts WHERE room_id = ?`,
      )
      .get(roomId) as { settled: number; dev: number; settled_cents: number; n_settled: number; n_refunded: number; n_open: number };
    const paid = this.db
      .prepare("SELECT COALESCE(SUM(CAST(amount AS INTEGER)),0) AS s FROM payouts WHERE room_id = ? AND status IN ('Success','Inflight','Created')")
      .get(roomId) as { s: number };
    return { ...r, paidOut: paid.s };
  }

  latencyStats(sinceMs: number) {
    return this.db
      .prepare("SELECT held_at - created_at AS to_held, landed_at - held_at AS to_land, settled_at - landed_at AS to_settle, effect FROM gifts WHERE state = 'settled' AND created_at > ? AND payer = 'guest'")
      .all(sinceMs) as { to_held: number; to_land: number; to_settle: number; effect: string }[];
  }
}

export function toPublic(g: GiftRow): GiftPublic {
  return {
    id: g.id,
    roomId: g.room_id,
    lane: g.lane,
    effect: g.effect,
    name: g.name,
    priceCents: g.price_cents,
    amountShannons: g.amount,
    paymentHash: g.payment_hash,
    invoice: g.invoice,
    state: g.state,
    refundReason: g.refund_reason ?? undefined,
    payer: g.payer,
    createdAt: g.created_at,
    heldAt: g.held_at ?? undefined,
    landedAt: g.landed_at ?? undefined,
    settledAt: g.settled_at ?? undefined,
    refundedAt: g.refunded_at ?? undefined,
    preimage: g.state === 'settled' ? g.preimage : undefined,
    landing: g.landing ? JSON.parse(g.landing) : undefined,
    devShareShannons: g.dev_share ?? undefined,
  };
}
