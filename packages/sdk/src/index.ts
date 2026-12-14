// @groundling/sdk — let viewers' Fiber gifts drive your game.
//
// While a viewer's payment is locked in a Fiber channel, Groundling hands your game a `gift`.
// Return `landed` once the effect is visible and the payment settles to the streamer.
// Return `rejected` (or throw, or take longer than the deadline) and the viewer is refunded.

import type { EffectDef, RefundReason, SdkClientMessage, SdkServerMessage } from '@groundling/protocol';

export type { EffectDef } from '@groundling/protocol';

export interface Gift {
  id: string;
  effect: string;
  name: string;
  priceCents: number;
  /** ms epoch; answer before this or the viewer is refunded */
  deadline: number;
}

export type GiftOutcome =
  | { landed: true; detail?: string }
  | { landed: false; reason?: Extract<RefundReason, 'at_capacity' | 'already_active' | 'no_effect' | 'round_over' | 'game_rejected'> };

export interface ConnectOptions {
  /** e.g. wss://api.groundling.example */
  server: string;
  room: string;
  /** the room's SDK key from the Groundling studio */
  key: string;
  effects: EffectDef[];
  onGift(gift: Gift): GiftOutcome | Promise<GiftOutcome>;
  onStatus?(s: 'connecting' | 'ready' | 'closed'): void;
  /** any WebSocket constructor (browser global or the `ws` package in Node) */
  WebSocketImpl?: typeof WebSocket;
}

export interface GameConnection {
  close(): void;
}

export function connectGame(o: ConnectOptions): GameConnection {
  const WS = o.WebSocketImpl ?? globalThis.WebSocket;
  if (!WS) throw new Error('No WebSocket implementation available; pass WebSocketImpl');
  let ws: WebSocket | null = null;
  let closed = false;
  let retry = 500;

  const open = () => {
    o.onStatus?.('connecting');
    const url = `${o.server.replace(/\/$/, '')}/sdk/${encodeURIComponent(o.room)}?key=${encodeURIComponent(o.key)}`;
    const sock = new WS(url);
    ws = sock;
    sock.onopen = () => {
      retry = 500;
      sock.send(JSON.stringify({ t: 'manifest', effects: o.effects }));
    };
    sock.onmessage = async (ev: MessageEvent) => {
      let msg: SdkServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as SdkServerMessage;
      } catch {
        return;
      }
      if (msg.t === 'ready') return o.onStatus?.('ready');
      if (msg.t !== 'gift.held') return;
      const gift: Gift = { id: msg.giftId, effect: msg.effect, name: msg.name, priceCents: msg.priceCents, deadline: msg.deadline };
      let out: SdkClientMessage;
      try {
        const r = await o.onGift(gift);
        out = r.landed
          ? { t: 'gift.landed', giftId: gift.id, detail: r.detail }
          : { t: 'gift.rejected', giftId: gift.id, reason: r.reason ?? 'game_rejected' };
      } catch {
        out = { t: 'gift.rejected', giftId: gift.id, reason: 'game_rejected' };
      }
      if (sock.readyState === 1) sock.send(JSON.stringify(out));
    };
    sock.onclose = () => {
      o.onStatus?.('closed');
      if (closed) return;
      setTimeout(open, retry);
      retry = Math.min(retry * 2, 15_000);
    };
  };
  open();
  return {
    close() {
      closed = true;
      ws?.close();
    },
  };
}
