import type { WebSocket } from 'ws';
import type { RefundReason, SdkClientMessage, SdkServerMessage } from '@groundling/protocol';
import type { ApplyResult, GameAdapter, HeldGift } from './engine.js';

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
      let msg: SdkClientMessage;
      try {
        msg = JSON.parse(String(raw)) as SdkClientMessage;
      } catch {
        return;
      }
      const done = this.waiting.get(msg.giftId);
      if (!done) return;
      this.waiting.delete(msg.giftId);
      if (msg.t === 'gift.landed') done({ landed: true, tick: ++this.seq, round: 0, detail: (msg.detail ?? 'landed').slice(0, 160) });
      else if (msg.t === 'gift.rejected') done({ landed: false, reason: msg.reason as RefundReason });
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
