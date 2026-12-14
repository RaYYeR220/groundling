'use client';

import { useEffect, useRef, useState } from 'react';
import type { GameEvent, GameSnapshot, GiftPublic, RateInfo, RoomPublic, ServerMessage } from '@groundling/protocol';

export const API = process.env.NEXT_PUBLIC_API ?? 'https://api.136-85-58-185.sslip.io';
export const WS = API.replace(/^http/, 'ws');

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: { error?: string; reason?: string; reasonText?: string } = {},
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown; ownerKey?: string }): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.json !== undefined) headers['content-type'] = 'application/json';
  if (init?.ownerKey) headers['x-owner-key'] = init.ownerKey;
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    cache: 'no-store',
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.reasonText ?? body.message ?? `HTTP ${res.status}`, res.status, body);
  return body as T;
}

export interface RoomLive {
  room: RoomPublic | null;
  rate: RateInfo | null;
  gifts: GiftPublic[];
  snap: GameSnapshot | null;
  prevSnap: GameSnapshot | null;
  snapAt: number;
  events: { e: GameEvent; at: number }[];
  connected: boolean;
}

/** Live room state over the server's WebSocket, with reconnects. */
export function useRoom(roomId: string) {
  const [state, setState] = useState<RoomLive>({ room: null, rate: null, gifts: [], snap: null, prevSnap: null, snapAt: 0, events: [], connected: false });
  const snapRef = useRef<{ snap: GameSnapshot | null; prev: GameSnapshot | null; at: number; prevAt: number }>({ snap: null, prev: null, at: 0, prevAt: 0 });
  const eventsRef = useRef<{ e: GameEvent; at: number }[]>([]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let stop = false;
    let retry = 600;
    const open = () => {
      ws = new WebSocket(`${WS}/ws/${encodeURIComponent(roomId)}`);
      ws.onopen = () => {
        retry = 600;
        setState((s) => ({ ...s, connected: true }));
      };
      ws.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data)) as ServerMessage;
        if (m.t === 'snap') {
          const r = snapRef.current;
          r.prev = r.snap;
          r.prevAt = r.at;
          r.snap = m.s;
          r.at = performance.now();
          return; // canvas reads the ref; avoid React renders at 10 Hz
        }
        if (m.t === 'event') {
          eventsRef.current = [...eventsRef.current.filter((x) => performance.now() - x.at < 6000), { e: m.e, at: performance.now() }];
          setState((s) => ({ ...s, events: eventsRef.current }));
          return;
        }
        setState((s) => {
          if (m.t === 'hello') return { ...s, room: m.room, rate: m.rate ?? s.rate, gifts: m.recent.length ? m.recent : s.gifts };
          if (m.t === 'rate') return { ...s, rate: m.rate };
          if (m.t === 'gift') {
            const i = s.gifts.findIndex((g) => g.id === m.g.id);
            const gifts = i >= 0 ? s.gifts.map((g) => (g.id === m.g.id ? m.g : g)) : [m.g, ...s.gifts].slice(0, 60);
            return { ...s, gifts };
          }
          return s;
        });
      };
      ws.onclose = () => {
        setState((s) => ({ ...s, connected: false }));
        if (!stop) setTimeout(open, (retry = Math.min(retry * 1.6, 8000)));
      };
    };
    open();
    return () => {
      stop = true;
      ws?.close();
    };
  }, [roomId]);

  return { ...state, snapRef, eventsRef };
}

export function useLocal<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) setV(JSON.parse(raw) as T);
    } catch {
      /* ignore */
    }
  }, [key]);
  const set = (next: T) => {
    setV(next);
    try {
      if (next === null || next === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  return [v, set] as const;
}
