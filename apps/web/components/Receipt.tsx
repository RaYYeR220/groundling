'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { GiftPublic, RoomPublic } from '@groundling/protocol';
import { REFUND_COPY, TERMINAL_STATES } from '@groundling/protocol';
import { api } from '@/lib/api';
import { fmtCkb, fmtUsd, short } from '@/lib/format';
import { Glyph } from './Glyph';
import { Nav } from './Nav';

interface ReceiptData {
  gift: GiftPublic;
  room: RoomPublic | null;
  hub: string | null;
  payerSide: { status: string; fee: string; error: string | null; preimage: string | null; payerPubkey?: string | null; hops: string[] } | null;
}

async function sha256Hex(hex: string) {
  const clean = hex.replace(/^0x/, '');
  const bytes = new Uint8Array(clean.match(/../g)!.map((b) => parseInt(b, 16)));
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return '0x' + [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function Step({ on, label, at, base, last }: { on: boolean; label: string; at?: number; base: number; last?: boolean }) {
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 12, opacity: on ? 1 : 0.35 }}>
      <div style={{ display: 'grid', justifyItems: 'center' }}>
        <span className={`sg ${on ? 'settled' : 'invoiced'}`} style={{ marginTop: 5 }} />
        {!last && <span style={{ width: 1, height: 26, background: 'var(--line-2)' }} />}
      </div>
      <div className="grow small">{label}</div>
      <div className="mono small faint">{at ? `+${at - base} ms` : ''}</div>
    </div>
  );
}

export function Receipt({ id }: { id: string }) {
  const [d, setD] = useState<ReceiptData | null>(null);
  const [err, setErr] = useState('');
  const [verify, setVerify] = useState<null | { ok: boolean; digest: string }>(null);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await api<ReceiptData>(`/api/gifts/${id}`);
        if (stop) return;
        setD(r);
        const terminal = TERMINAL_STATES.includes(r.gift.state);
        const payerDone = !r.payerSide || r.payerSide.status === 'Success' || r.payerSide.status === 'Failed';
        if (!(terminal && payerDone)) setTimeout(load, 700);
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    return () => {
      stop = true;
    };
  }, [id]);

  if (err) return (<><Nav /><div className="page">{err}</div></>);
  if (!d) return (<><Nav /><div className="page faint">Loading receipt…</div></>);
  const g = d.gift;
  const base = g.createdAt;
  const refunded = g.state === 'refunded' || g.state === 'expired';
  const pre = g.preimage ?? d.payerSide?.preimage ?? null;

  return (
    <>
      <Nav lane={g.lane} />
      <div className="page" style={{ maxWidth: 980 }}>
        <div className="kicker">Gift receipt · {g.lane === 'mainnet' ? 'CKB mainnet' : 'Fiber testnet'}</div>
        <div className="row" style={{ gap: 16, margin: '10px 0 6px' }}>
          <span style={{ color: g.effect && ['shield', 'repair', 'airstrike', 'overclock'].includes(g.effect) ? 'rgb(var(--help))' : 'rgb(var(--chaos))' }}>
            <Glyph id={g.effect} size={36} />
          </span>
          <h1 style={{ fontSize: 44 }}>
            {g.name} · {g.effect}
          </h1>
        </div>
        <div className="muted" style={{ fontSize: 17, marginBottom: 28 }}>
          {fmtUsd(g.priceCents)} = <span className="mono">{fmtCkb(g.amountShannons, 4)} CKB</span> in{' '}
          {d.room ? <Link href={`/live/${d.room.id}`} style={{ textDecoration: 'underline' }}>{d.room.title}</Link> : 'a room'} ·{' '}
          {refunded ? (
            <b style={{ color: 'rgb(var(--refund))' }}>{g.state === 'expired' ? 'never paid, invoice expired' : `refunded: ${g.refundReason ? REFUND_COPY[g.refundReason] : 'cancelled'}`}</b>
          ) : g.state === 'settled' ? (
            <b>landed and settled</b>
          ) : (
            <b>{g.state}</b>
          )}
        </div>

        <div className="grid2" style={{ alignItems: 'start' }}>
          <div className="panel" style={{ padding: 20 }}>
            <div className="kicker" style={{ marginBottom: 14 }}>What happened</div>
            <Step on label="Hold invoice cut on the streamer's node (hash only; we keep the preimage)" at={g.createdAt} base={base} />
            <Step on={!!g.heldAt} label="Payment locked in the channel: invoice status Received" at={g.heldAt} base={base} />
            {refunded ? (
              <Step on label={g.state === 'expired' ? 'Nobody paid before expiry: invoice cancelled' : `Effect could not land (${g.refundReason ? REFUND_COPY[g.refundReason] : '—'}): invoice cancelled, payment failed back to the viewer`} at={g.refundedAt} base={base} last />
            ) : (
              <>
                <Step on={!!g.landedAt} label={`Effect landed on stream${g.landing ? ` · round ${g.landing.round}, tick ${g.landing.tick}` : ''}`} at={g.landedAt} base={base} />
                <Step on={!!g.settledAt} label="Preimage released: settle_invoice → Paid" at={g.settledAt} base={base} last />
              </>
            )}
            {g.landing?.detail && <div className="small muted" style={{ marginTop: 14 }}>Game report: {g.landing.detail}</div>}
          </div>

          <div className="panel" style={{ padding: 20 }}>
            <div className="kicker" style={{ marginBottom: 14 }}>Route</div>
            <div className="stack" style={{ gap: 8 }}>
              {(d.payerSide?.hops.length ? d.payerSide.hops : [d.payerSide?.payerPubkey ?? (g.payer === 'guest' ? 'guest wallet node' : 'your wallet'), d.hub ?? 'hub', d.room?.receiverPubkey ?? 'streamer']).map((h, i, arr) => (
                <div key={i} className="row small">
                  <span className={`sg ${i === arr.length - 1 ? (refunded ? 'refunded' : g.state === 'settled' ? 'settled' : 'held') : 'settled'}`} />
                  <span className="muted">{i === 0 ? (g.payer === 'guest' ? 'payer (guest wallet node)' : 'payer') : i === arr.length - 1 ? (d.room?.custody === 'own-node' ? 'streamer’s own node' : 'streamer (studio node)') : 'Groundling hub'}</span>
                  <span className="mono faint grow" style={{ textAlign: 'right' }}>{h.startsWith('0') ? short(h, 8) : h}</span>
                </div>
              ))}
            </div>
            {d.payerSide && (
              <div className="small muted" style={{ marginTop: 14 }}>
                Payer side: <b style={{ color: 'var(--ink)' }}>{d.payerSide.status}</b>
                {d.payerSide.error ? ` (${d.payerSide.error})` : ''} · routing fee <span className="mono">{fmtCkb(d.payerSide.fee, 4)} CKB</span>
              </div>
            )}
          </div>
        </div>

        <div className="panel" style={{ padding: 20, marginTop: 20 }}>
          <div className="kicker" style={{ marginBottom: 12 }}>Proof that it landed</div>
          <div className="small muted" style={{ marginBottom: 12 }}>
            The streamer can only collect by revealing the preimage, and Groundling reveals it only after the game reports the effect. So for a settled gift,{' '}
            <span className="mono">sha256(preimage) = payment_hash</span> is the receipt. A refunded gift never reveals it.
          </div>
          <div className="stack small" style={{ gap: 6 }}>
            <div className="row"><span className="faint" style={{ width: 110 }}>payment_hash</span><span className="mono break">{g.paymentHash}</span></div>
            <div className="row"><span className="faint" style={{ width: 110 }}>preimage</span><span className="mono break">{pre ?? (refunded ? 'never revealed' : 'not yet revealed')}</span></div>
          </div>
          {pre && (
            <div className="row" style={{ marginTop: 14 }}>
              <button className="btn sm" onClick={async () => { const digest = await sha256Hex(pre); setVerify({ ok: digest === g.paymentHash, digest }); }}>
                Verify in this browser
              </button>
              {verify && <span className="small mono" style={{ color: verify.ok ? 'rgb(var(--help))' : 'var(--error)' }}>{verify.ok ? '✓ sha256(preimage) matches payment_hash' : `✗ got ${short(verify.digest)}`}</span>}
            </div>
          )}
          <details style={{ marginTop: 14 }}>
            <summary className="small faint" style={{ cursor: 'pointer' }}>Invoice</summary>
            <div className="mono tiny break" style={{ marginTop: 8 }}>{g.invoice}</div>
          </details>
        </div>
      </div>
    </>
  );
}
