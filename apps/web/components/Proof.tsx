'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { REFUND_COPY, type RefundReason } from '@groundling/protocol';
import { api } from '@/lib/api';
import { Nav } from './Nav';

interface Stats {
  gifts: Record<string, number>;
  refunds: { reason: RefundReason; n: number }[];
  latencyMs: { n: number; toHeld: P; toLand: P; toSettle: P; tapToSettled: P };
}
interface P { p50: number | null; p95: number | null }
interface RoomRow { id: string; title: string; lane: string; custody: string; receiverPubkey: string; viewers: number; totals: { n_settled: number; n_refunded: number } }

const fmt = (v: number | null) => (v === null ? '—' : `${v} ms`);

export function Proof() {
  const [s, setS] = useState<Stats | null>(null);
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  useEffect(() => {
    const load = () => {
      api<Stats>('/api/stats').then(setS, () => {});
      api<RoomRow[]>('/api/rooms').then(setRooms, () => {});
    };
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <Nav lane="testnet" />
      <div className="page">
        <div className="kicker">Proof · live numbers from the running system</div>
        <h1 style={{ fontSize: 52, margin: '8px 0 12px' }}>What actually happened</h1>
        <p className="muted" style={{ fontSize: 17, maxWidth: 720 }}>
          Every number here is read from the production database and refreshes every five seconds. Latency is measured on guest-wallet gifts over the last 7 days: from the invoice being cut to the payment locking, the effect landing, and the preimage being released.
        </p>
        <div className="grid3" style={{ marginTop: 28 }}>
          <div className="panel stat" style={{ padding: 20 }}><div className="k">Gifts settled</div><div className="v">{s?.gifts.settled ?? '—'}</div></div>
          <div className="panel stat" style={{ padding: 20 }}><div className="k">Gifts refunded (couldn’t land)</div><div className="v">{s?.gifts.refunded ?? '—'}</div></div>
          <div className="panel stat" style={{ padding: 20 }}><div className="k">Invoices never paid</div><div className="v">{s?.gifts.expired ?? '—'}</div></div>
        </div>
        <div className="panel" style={{ marginTop: 20, overflowX: 'auto' }}>
          <table className="ledger">
            <thead><tr><th>Step (n = {s?.latencyMs.n ?? 0})</th><th style={{ textAlign: 'right' }}>p50</th><th style={{ textAlign: 'right' }}>p95</th></tr></thead>
            <tbody>
              <tr><td>Invoice cut → payment locked (2 hops)</td><td className="num">{fmt(s?.latencyMs.toHeld.p50 ?? null)}</td><td className="num">{fmt(s?.latencyMs.toHeld.p95 ?? null)}</td></tr>
              <tr><td>Locked → effect landed (excluding meteors, which land at impact)</td><td className="num">{fmt(s?.latencyMs.toLand.p50 ?? null)}</td><td className="num">{fmt(s?.latencyMs.toLand.p95 ?? null)}</td></tr>
              <tr><td>Landed → preimage released (settled)</td><td className="num">{fmt(s?.latencyMs.toSettle.p50 ?? null)}</td><td className="num">{fmt(s?.latencyMs.toSettle.p95 ?? null)}</td></tr>
              <tr><td><b>Tap → settled</b></td><td className="num"><b>{fmt(s?.latencyMs.tapToSettled.p50 ?? null)}</b></td><td className="num"><b>{fmt(s?.latencyMs.tapToSettled.p95 ?? null)}</b></td></tr>
            </tbody>
          </table>
        </div>
        <div className="grid2" style={{ marginTop: 20, alignItems: 'start' }}>
          <div className="panel" style={{ padding: 20 }}>
            <div className="kicker" style={{ marginBottom: 10 }}>Why gifts were refunded</div>
            {(s?.refunds ?? []).map((r) => (
              <div key={r.reason} className="row between small" style={{ padding: '4px 0' }}><span>{REFUND_COPY[r.reason] ?? r.reason}</span><span className="mono">{r.n}</span></div>
            ))}
            {!s?.refunds.length && <div className="small faint">None yet.</div>}
          </div>
          <div className="panel" style={{ padding: 20 }}>
            <div className="kicker" style={{ marginBottom: 10 }}>Rooms and the nodes they pay into</div>
            {rooms.map((r) => (
              <div key={r.id} className="small" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                <div className="row between"><Link href={`/live/${r.id}`} style={{ textDecoration: 'underline' }}>{r.title}</Link><span className="faint">{r.totals.n_settled} settled · {r.totals.n_refunded} refunded</span></div>
                <div className="mono tiny faint">{r.custody === 'own-node' ? 'streamer’s own node' : 'studio node'} {r.receiverPubkey}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
