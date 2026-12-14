import { randomUUID } from 'node:crypto';
import type { Lane } from '@groundling/protocol';
import { EngineError, type GuestPayer } from './engine.js';
import type { FiberRpc } from './fiber/rpc.js';
import type { Store } from './store.js';

export interface GuestLaneConfig {
  node: FiberRpc;
  budgetCents: number;
  perIpPerHour: number;
  perDay: number;
}

/**
 * Guest wallets: a real Fiber node we run, shared by visitors, with a small per-visitor budget.
 * Every gift a guest sends is a real payment from that node over a real channel.
 */
export class GuestWallets implements GuestPayer {
  constructor(
    private readonly store: Store,
    private readonly lanes: Partial<Record<Lane, GuestLaneConfig>>,
    private readonly quote: (cents: number) => bigint,
  ) {}

  open(lane: Lane, ip: string, name: string) {
    const cfg = this.lanes[lane];
    if (!cfg) throw new EngineError('budget', 'Guest wallets are not available on this lane');
    const now = Date.now();
    if (this.store.sessionsFromIpSince(ip, now - 3_600_000, lane) >= cfg.perIpPerHour) throw new EngineError('budget', 'Too many guest wallets from this address, try again later');
    if (this.store.sessionsSince(now - 86_400_000, lane) >= cfg.perDay) throw new EngineError('budget', 'Daily guest budget used up');
    const budget = this.quote(cfg.budgetCents);
    const id = randomUUID();
    this.store.insertSession({ id, lane, ip, name, budget: budget.toString(), reserved: '0', spent: '0', created_at: now });
    return this.view(id)!;
  }

  view(id: string) {
    const s = this.store.session(id);
    if (!s) return undefined;
    const budget = BigInt(s.budget);
    const reserved = BigInt(s.reserved);
    const spent = BigInt(s.spent);
    return { id: s.id, lane: s.lane, name: s.name, budget: budget.toString(), reserved: reserved.toString(), spent: spent.toString(), available: (budget - reserved - spent).toString() };
  }

  private withFee(amount: bigint) {
    return amount + amount / 100n; // routing fee headroom (hub charges 0.1%)
  }

  reserve(sessionId: string, amount: bigint) {
    const s = this.store.session(sessionId);
    if (!s) throw new EngineError('budget', 'Unknown guest wallet');
    const need = this.withFee(amount);
    const free = BigInt(s.budget) - BigInt(s.reserved) - BigInt(s.spent);
    if (need > free) throw new EngineError('budget', 'Guest wallet is empty');
    this.store.updateSession(sessionId, { reserved: (BigInt(s.reserved) + need).toString() });
  }

  release(sessionId: string, amount: bigint, outcome: 'spent' | 'returned') {
    const s = this.store.session(sessionId);
    if (!s) return;
    const held = this.withFee(amount);
    const reserved = BigInt(s.reserved) - held;
    const spent = outcome === 'spent' ? BigInt(s.spent) + held : BigInt(s.spent);
    this.store.updateSession(sessionId, { reserved: (reserved < 0n ? 0n : reserved).toString(), spent: spent.toString() });
  }

  async pay(sessionId: string, invoice: string, _giftId: string) {
    const s = this.store.session(sessionId);
    if (!s) throw new Error('unknown session');
    const cfg = this.lanes[s.lane];
    if (!cfg) throw new Error('lane unavailable');
    await cfg.node.sendPayment({ invoice, timeoutSec: 90, maxFeeRate: 10 });
  }
}
