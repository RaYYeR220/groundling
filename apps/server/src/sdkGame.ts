import type { WebSocket } from 'ws';
import type { RefundReason, SdkClientMessage, SdkServerMessage } from '@groundling/protocol';
import type { ApplyResult, GameAdapter, HeldGift } from './engine.js';

const SDK_REASONS = new Set<RefundReason>(['at_capacity', 'already_active', 'no_effect', 'round_over', 'game_rejected']);

/**
 * A third-party game connected over the SDK socket. The game receives `gift.held` while the
 * viewer's payment is locked, and answers `gift.landed` or `gift.rejected`. Its answer decides
 * whether the payment settles or is cancelled.
 */
export class RemoteGame implements GameAdapter {
  private sockets = new Set<WebSocket>();
  private waiting = new Map<string, (r: ApplyResult) => void>();
  private seq = 0;

  get connected() {
    return this.sockets.size;
  }

  attach(ws: WebSocket, hello: SdkServerMessage) {
    this.sockets.add(ws);
    ws.send(JSON.stringify(hello));
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as Partial<SdkClientMessage> | null;
        if (!msg || typeof msg !== 'object' || typeof msg.giftId !== 'string') return;
        const done = this.waiting.get(msg.giftId);
        if (!done) return;
        if (msg.t === 'gift.landed') {
          this.waiting.delete(msg.giftId);
          const detail = typeof msg.detail === 'string' ? msg.detail.slice(0, 160) : 'landed';
          done({ landed: true, tick: ++this.seq, round: 0, detail });
        } else if (msg.t === 'gift.rejected') {
          this.waiting.delete(msg.giftId);
          const reason = SDK_REASONS.has(msg.reason as RefundReason) ? (msg.reason as RefundReason) : 'game_rejected';
          done({ landed: false, reason });
        }
      } catch {
        /* malformed frame: ignore */
      }
    });
    ws.on('close', () => this.sockets.delete(ws));
  }

  canAccept(): RefundReason | null {
    return this.sockets.size ? null : 'room_paused';
  }

  apply(g: HeldGift): Promise<ApplyResult> {
    const ws = [...this.sockets][0];
    if (!ws) return Promise.resolve({ landed: false, reason: 'game_timeout' });
    return new Promise((resolve) => {
      this.waiting.set(g.id, resolve);
      const m: SdkServerMessage = { t: 'gift.held', giftId: g.id, effect: g.effect, name: g.name, priceCents: g.priceCents, deadline: Date.now() + 7000 };
      ws.send(JSON.stringify(m));
    });
  }
}
