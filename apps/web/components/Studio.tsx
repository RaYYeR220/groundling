'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { GiftPublic, RateInfo, RoomPublic } from '@groundling/protocol';
import { REFUND_COPY } from '@groundling/protocol';
import { api, useLocal, useRoom } from '@/lib/api';
import { fmtCkb, fmtUsd, fmtUsdExact, short, usdOf } from '@/lib/format';
import { Nav } from './Nav';

interface Totals { settled: number; dev: number; settled_cents: number; n_settled: number; n_refunded: number; n_open: number; paidOut: number }
interface StudioData {
  room: RoomPublic;
  demo: boolean;
  viewers: number;
  totals: Totals;
  gifts: GiftPublic[];
  payouts: { id: string; amount: string; status: string; error: string | null; created_at: number; payment_hash: string }[];
  channel: { local: string; remote: string; peer: string; outpoint: string | null } | null;
  sdkKey: string | null;
  demoSession?: boolean;
  rate: RateInfo | null;
}
type Keys = Record<string, string>;

export function StudioHome() {
  const [keys, setKeys] = useLocal<Keys>('gl.studio', {});
  const router = useRouter();
  const [form, setForm] = useState({ title: '', streamer: '', custody: 'hosted' as 'hosted' | 'own-node', rpcUrl: '', rpcToken: '', game: 'core-siege' as 'core-siege' | 'sdk' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const r = await api<{ room: RoomPublic; ownerKey: string }>('/api/studio/rooms', {
        method: 'POST',
        json: { title: form.title, streamer: form.streamer, lane: 'testnet', game: form.game, custody: form.custody, rpcUrl: form.custody === 'own-node' ? form.rpcUrl : undefined, rpcToken: form.custody === 'own-node' ? form.rpcToken : undefined },
      });
      setKeys({ ...keys, [r.room.id]: r.ownerKey });
      router.push(`/studio/${r.room.id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Nav lane="testnet" />
      <div className="page">
        <div className="kicker">Studio</div>
        <h1 style={{ fontSize: 52, margin: '8px 0 10px' }}>Open a room in a minute</h1>
        <p className="muted" style={{ fontSize: 17, maxWidth: 680 }}>
          A room is a live game your viewers can gift into. Put its overlay in OBS, share the link, and every gift that lands is paid to you within milliseconds. Gifts that can’t land refund themselves.
        </p>
        <div className="grid2" style={{ marginTop: 32, alignItems: 'start' }}>
          <form className="panel stack" style={{ padding: 22, gap: 14 }} onSubmit={create}>
            <label className="field">Room title<input className="input" required minLength={2} maxLength={48} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Friday raid night" /></label>
            <label className="field">Your name on stream<input className="input" required maxLength={24} value={form.streamer} onChange={(e) => setForm({ ...form, streamer: e.target.value })} placeholder="rin" /></label>
            <label className="field">Game
              <select className="input" value={form.game} onChange={(e) => setForm({ ...form, game: e.target.value as 'core-siege' | 'sdk' })}>
                <option value="core-siege">Core Siege (built in)</option>
                <option value="sdk">My own game, wired with the SDK</option>
              </select>
            </label>
            <div className="field">Where the money goes
              <div className="tabs">
                <button type="button" className={form.custody === 'hosted' ? 'on' : ''} onClick={() => setForm({ ...form, custody: 'hosted' })}>Hosted node</button>
                <button type="button" className={form.custody === 'own-node' ? 'on' : ''} onClick={() => setForm({ ...form, custody: 'own-node' })}>My own Fiber node</button>
              </div>
            </div>
            {form.custody === 'hosted' ? (
              <div className="small muted">Gifts settle into the Groundling studio node; withdraw any time by pasting a Fiber invoice.</div>
            ) : (
              <>
                <div className="small muted">
                  Gifts settle straight into your node’s channel; Groundling never holds the money. Give us an HTTPS RPC URL and a Biscuit token with only <span className="mono">read(&quot;invoices&quot;)</span> and{' '}
                  <span className="mono">write(&quot;invoices&quot;)</span>. That token can cut and settle invoices and nothing else: it can’t pay, open or close channels.
                </div>
                <label className="field">Node RPC (https)<input className="input" type="url" required value={form.rpcUrl} onChange={(e) => setForm({ ...form, rpcUrl: e.target.value })} placeholder="https://fiber.example.com" /></label>
                <label className="field">Biscuit token<textarea className="input" rows={3} value={form.rpcToken} onChange={(e) => setForm({ ...form, rpcToken: e.target.value })} /></label>
              </>
            )}
            {err && <div className="small" style={{ color: 'var(--error)' }}>{err}</div>}
            <button className="btn primary" disabled={busy}>{busy ? 'Checking…' : 'Create room'}</button>
            <div className="tiny faint">Testnet rooms only during the beta. New mainnet rooms are invite-only.</div>
          </form>
          <div className="stack" style={{ gap: 14 }}>
            <div className="panel" style={{ padding: 20 }}>
              <div className="kicker" style={{ marginBottom: 8 }}>Try the streamer side now</div>
              <p className="small muted" style={{ margin: '0 0 12px' }}>The always-on demo arena has an open studio. Watch gifts settle into it in real time, pause the room, change prices, or withdraw to your own Fiber node.</p>
              <Link className="btn" href="/studio/arena?key=demo">Open the demo studio</Link>
            </div>
            {Object.keys(keys).length > 0 && (
              <div className="panel" style={{ padding: 20 }}>
                <div className="kicker" style={{ marginBottom: 8 }}>Your rooms on this device</div>
                {Object.keys(keys).map((id) => (
                  <div key={id} className="row between small" style={{ padding: '6px 0' }}>
                    <span className="mono">{id}</span>
                    <span className="row"><Link className="btn sm" href={`/studio/${id}`}>Studio</Link><Link className="btn sm" href={`/live/${id}`}>Watch</Link></span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export function StudioRoom({ roomId, keyParam, demoKey }: { roomId: string; keyParam?: string; demoKey: string }) {
  const [keys, setKeys] = useLocal<Keys>('gl.studio', {});
  const key = keyParam === 'demo' ? demoKey : keyParam ?? keys[roomId];
  const [d, setD] = useState<StudioData | null>(null);
  const [err, setErr] = useState('');
  const [invoice, setInvoice] = useState('');
  const [msg, setMsg] = useState('');
  const live = useRoom(roomId);

  useEffect(() => {
    if (keyParam && keyParam !== 'demo' && !keys[roomId]) setKeys({ ...keys, [roomId]: keyParam });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyParam]);

  const load = async () => {
    if (!key) return;
    try {
      setD(await api<StudioData>(`/api/studio/rooms/${roomId}`, { ownerKey: key }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    void load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, roomId]);

  if (!key) return (<><Nav /><div className="page">This device has no studio key for <span className="mono">{roomId}</span>.</div></>);
  if (err && !d) return (<><Nav /><div className="page">{err}</div></>);
  if (!d) return (<><Nav /><div className="page faint">Loading studio…</div></>);

  // live gift updates arrive over the socket between polls
  const byId = new Map(d.gifts.map((g) => [g.id, g]));
  for (const g of live.gifts) byId.set(g.id, g);
  const gifts = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 200);
  const rate = live.rate ?? d.rate;
  const net = BigInt(d.totals.settled) - BigInt(d.totals.dev);
  const held = gifts.filter((g) => g.state === 'held' || g.state === 'landed').reduce((a, g) => a + BigInt(g.amountShannons), 0n);
  const available = net - BigInt(d.totals.paidOut);
  const overlay = typeof window !== 'undefined' ? `${window.location.origin}/overlay/${roomId}` : '';

  async function patch(body: unknown) {
    try {
      await api(`/api/studio/rooms/${roomId}`, { method: 'PATCH', json: body, ownerKey: key });
      await load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }
  async function withdraw() {
    setMsg('Paying your invoice…');
    try {
      const r = await api<{ status: string; error: string | null; fee: string }>(`/api/studio/rooms/${roomId}/withdraw`, { method: 'POST', json: { invoice: invoice.trim() }, ownerKey: key });
      setMsg(r.status === 'Success' ? `Paid. Routing fee ${fmtCkb(r.fee, 4)} CKB.` : `Payment ${r.status}${r.error ? `: ${r.error}` : ''}`);
      setInvoice('');
      await load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div data-theme="dark" style={{ background: 'var(--ground)', color: 'var(--ink)', minHeight: '100vh' }}>
      <Nav lane={d.room.lane}>{d.demo && <span className="chip">demo studio</span>}</Nav>
      <div className="page" style={{ maxWidth: 1240 }}>
        <div className="row between wrap" style={{ gap: 16 }}>
          <div>
            <div className="kicker">Studio · {d.room.custody === 'own-node' ? 'your own Fiber node' : 'hosted studio node'}</div>
            <h1 style={{ fontSize: 34, marginTop: 6 }}>{d.room.title}</h1>
          </div>
          <div className="row">
            <Link className="btn" href={`/live/${roomId}`}>Open watch page</Link>
            {!d.demoSession && <button className="btn" onClick={() => patch({ paused: !d.room.paused })}>{d.room.paused ? 'Resume gifts' : 'Pause gifts'}</button>}
          </div>
        </div>

        <div className="grid3" style={{ marginTop: 26 }}>
          <div className="panel stat" style={{ padding: 20 }}>
            <div className="k">Settled to you</div>
            <div className="v">{fmtCkb(net, 2)} <span style={{ fontSize: 16 }}>CKB</span></div>
            <div className="small muted">{fmtUsdExact(usdOf(net.toString(), rate))} · {d.totals.n_settled} gifts · {fmtUsd(d.totals.settled_cents)} in prices</div>
          </div>
          <div className="panel stat" style={{ padding: 20 }}>
            <div className="k">Held right now</div>
            <div className="v" style={{ color: 'rgb(var(--accent))' }}>+{fmtCkb(held, 2)}</div>
            <div className="small muted">locked in the channel until the effect lands</div>
          </div>
          <div className="panel stat" style={{ padding: 20 }}>
            <div className="k">Refunded</div>
            <div className="v">{d.totals.n_refunded}</div>
            <div className="small muted">gifts that couldn’t land; viewers kept their money</div>
          </div>
        </div>

        <div className="grid2" style={{ marginTop: 20, alignItems: 'start' }}>
          <div className="panel" style={{ padding: 20 }}>
            <div className="kicker" style={{ marginBottom: 10 }}>Put it on stream</div>
            <div className="small muted" style={{ marginBottom: 8 }}>Add a Browser Source in OBS, 1920×1080, with this URL. Viewers scan the QR in the corner.</div>
            <div className="row"><input className="input mono small" readOnly value={overlay} /><button className="btn sm" onClick={() => navigator.clipboard.writeText(overlay)}>Copy</button></div>
            {d.sdkKey && (
              <div className="small muted" style={{ marginTop: 12 }}>SDK key for your game: <span className="mono">{d.demo ? short(d.sdkKey, 3) : d.sdkKey}</span> · <Link href="/developers" style={{ textDecoration: 'underline' }}>how to wire it</Link></div>
            )}
            {d.channel && (
              <div className="small muted" style={{ marginTop: 12 }}>
                Channel to the hub: <span className="mono">{fmtCkb(d.channel.local, 0)}</span> CKB on the studio side, <span className="mono">{fmtCkb(d.channel.remote, 0)}</span> CKB inbound capacity left for gifts.
              </div>
            )}
          </div>
          <div className="panel" style={{ padding: 20 }}>
            <div className="kicker" style={{ marginBottom: 10 }}>{d.room.custody === 'own-node' ? 'Payouts' : 'Withdraw'}</div>
            {d.room.custody === 'own-node' ? (
              <div className="small muted">Nothing to withdraw: every settled gift is already in your node’s channel. Groundling’s token can only create and settle invoices.</div>
            ) : (
              <>
                <div className="small muted" style={{ marginBottom: 8 }}>
                  Available <b className="mono" style={{ color: 'var(--ink)' }}>{fmtCkb(available, 2)} CKB</b>. Create an invoice on your Fiber node (<span className="mono">new_invoice</span>) and paste it here.
                  {d.demo ? ' The demo studio pays out at most 50 CKB at a time.' : ''}
                </div>
                <div className="row"><input className="input mono small" placeholder="fibt1…" value={invoice} onChange={(e) => setInvoice(e.target.value)} /><button className="btn sm primary" disabled={invoice.length < 20} onClick={withdraw}>Pay</button></div>
                {d.payouts.length > 0 && (
                  <div className="tiny faint" style={{ marginTop: 10 }}>
                    {d.payouts.slice(0, 3).map((p) => <div key={p.id} className="mono">{new Date(p.created_at).toLocaleTimeString()} · {fmtCkb(p.amount, 2)} CKB · {p.status}</div>)}
                  </div>
                )}
              </>
            )}
            {msg && <div className="small" style={{ marginTop: 10 }}>{msg}</div>}
          </div>
        </div>

        {d.demoSession && (
          <div className="panel small muted" style={{ padding: '12px 16px', marginTop: 20 }}>
            This is the shared demo studio: you see everything the streamer sees and can withdraw up to 50 CKB to your own Fiber node. Pausing and pricing are locked here so the live arena stays up for everyone; <Link href="/studio" style={{ textDecoration: 'underline' }}>open your own room</Link> to try them.
          </div>
        )}

        {d.room.game === 'core-siege' && !d.demoSession && (
          <div className="panel" style={{ padding: 20, marginTop: 20 }}>
            <div className="kicker" style={{ marginBottom: 12 }}>Prices (US cents, converted to CKB at the live rate per gift)</div>
            <div className="row wrap" style={{ gap: 12 }}>
              {d.room.effects.map((e) => (
                <label key={e.id} className="field" style={{ width: 120 }}>
                  {e.label}
                  <input className="input mono" type="number" min={1} max={500} defaultValue={e.priceCents} onBlur={(ev) => {
                    const v = Number(ev.currentTarget.value);
                    if (v && v !== e.priceCents) void patch({ prices: { ...Object.fromEntries(d.room.effects.map((x) => [x.id, x.priceCents])), [e.id]: v } });
                  }} />
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="panel" style={{ marginTop: 20, overflowX: 'auto' }}>
          <table className="ledger">
            <thead><tr><th>Time</th><th>Viewer</th><th>Effect</th><th>State</th><th style={{ textAlign: 'right' }}>Held after</th><th style={{ textAlign: 'right' }}>Amount</th><th>Receipt</th></tr></thead>
            <tbody>
              {gifts.map((g) => (
                <tr key={g.id}>
                  <td className="mono faint">{new Date(g.createdAt).toLocaleTimeString()}</td>
                  <td>{g.name}</td>
                  <td>{g.effect}</td>
                  <td><span className="row"><span className={`sg ${g.state}`} />{g.state}{g.refundReason ? <span className="faint small">· {REFUND_COPY[g.refundReason]}</span> : null}</span></td>
                  <td className="num">{g.heldAt ? `${g.heldAt - g.createdAt} ms` : '—'}</td>
                  <td className="num">{fmtCkb(g.amountShannons, 2)}</td>
                  <td><Link className="mono small" href={`/r/${g.id}`} style={{ textDecoration: 'underline' }}>{short(g.paymentHash, 4)}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
