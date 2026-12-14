'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EffectDef, GiftPublic, Lane } from '@groundling/protocol';
import { REFUND_COPY } from '@groundling/protocol';
import { api, ApiError, useLocal, useRoom } from '@/lib/api';
import { clock, fmtCkb, fmtUsd, fmtUsdExact, stateText, usdOf } from '@/lib/format';
import { Arena } from './Arena';
import { Glyph } from './Glyph';
import { Nav } from './Nav';
import { Qr } from './Qr';

interface Guest {
  id: string;
  lane: Lane;
  budget: string;
  available: string;
  spent: string;
}

function Hud({ snapRef }: { snapRef: ReturnType<typeof useRoom>['snapRef'] }) {
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((x) => x + 1), 250);
    return () => clearInterval(t);
  }, []);
  const s = snapRef.current?.snap;
  if (!s) return <div className="hud">waiting for the first frame…</div>;
  const hp = Math.round((s.core.hp / s.core.max) * 100);
  return (
    <div className="hud">
      <span>
        Round <b>{s.round}</b>
      </span>
      <span>
        <b>{s.phase === 'play' ? clock(s.phaseEndsAt - Date.now()) : 'intermission'}</b>
      </span>
      <span className="row">
        Core <b>{hp}%</b>
        <span className="bar">
          <i style={{ width: `${hp}%` }} />
        </span>
      </span>
      <span>
        Defenders <b style={{ color: 'rgb(var(--help))' }}>{fmtUsd(s.score.help)}</b> · Raiders <b style={{ color: 'rgb(var(--chaos))' }}>{fmtUsd(s.score.chaos)}</b>
      </span>
    </div>
  );
}

function FeedRow({ g, mine, rate }: { g: GiftPublic; mine: boolean; rate: ReturnType<typeof useRoom>['rate'] }) {
  const held = g.heldAt ? g.heldAt - g.createdAt : null;
  return (
    <Link href={`/r/${g.id}`} className={`feed-row ${g.state}`} title="Open receipt">
      <span className={`sg ${g.state}`} />
      <span>
        <span className="who">{g.name}</span>
        {mine && <span className="chip" style={{ marginLeft: 6, padding: '0 6px' }}>you</span>} <span className="muted">· {g.effect}</span>
        <div className="sub">
          {stateText(g)}
          {held !== null && g.state !== 'refunded' && g.state !== 'expired' ? ` · held in ${held} ms` : ''}
        </div>
      </span>
      <span className="amt">
        {fmtCkb(g.amountShannons, 1)} CKB
        <div className="faint">{fmtUsdExact(usdOf(g.amountShannons, rate))}</div>
      </span>
    </Link>
  );
}

export function Watch({ roomId }: { roomId: string }) {
  const live = useRoom(roomId);
  const room = live.room;
  const lane: Lane = room?.lane ?? 'testnet';
  const [name, setName] = useLocal<string>('gl.name', '');
  const [draft, setDraft] = useState('');
  const [guest, setGuest] = useLocal<Guest | null>(`gl.guest.${lane}`, null);
  const [mode, setMode] = useState<'guest' | 'external'>('guest');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null); // gift id shown in the invoice modal
  const [optimistic, setOptimistic] = useState<{ key: number; effect: string; name: string; priceCents: number; mode: 'guest' | 'external' } | null>(null);
  const mine = useRef(new Set<string>());
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const say = useCallback((m: string) => {
    setToast(m);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3800);
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(`gl.mine.${roomId}`);
      if (raw) for (const id of JSON.parse(raw) as string[]) mine.current.add(id);
    } catch {
      /* ignore */
    }
  }, [roomId]);
  const remember = (id: string) => {
    mine.current.add(id);
    try {
      localStorage.setItem(`gl.mine.${roomId}`, JSON.stringify([...mine.current].slice(-100)));
    } catch {
      /* ignore */
    }
  };

  const refreshGuest = useCallback(async () => {
    if (!guest) return;
    try {
      const v = await api<Guest>(`/api/guest/${guest.id}`);
      setGuest({ ...guest, ...v });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setGuest(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guest?.id]);

  useEffect(() => {
    void refreshGuest();
    const t = setInterval(() => void refreshGuest(), 4000);
    return () => clearInterval(t);
  }, [refreshGuest]);

  // refresh the balance as soon as one of my gifts resolves
  const lastMine = live.gifts.find((g) => mine.current.has(g.id));
  useEffect(() => {
    if (lastMine && (lastMine.state === 'settled' || lastMine.state === 'refunded')) void refreshGuest();
    if (lastMine?.state === 'refunded') say(`Refunded: ${lastMine.refundReason ? REFUND_COPY[lastMine.refundReason] : 'cancelled'}. Your payment came back.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMine?.id, lastMine?.state]);

  async function openGuest(n: string) {
    const g = await api<Guest>('/api/guest', { method: 'POST', json: { lane, name: n } });
    setGuest(g);
    return g;
  }

  async function send(e: EffectDef) {
    const n = name || draft.trim();
    if (!n) {
      say('Pick a name first: it shows on stream next to your gift.');
      return;
    }
    if (!name) setName(n);
    setBusy(e.id);
    setOptimistic({ key: Date.now(), effect: e.id, name: n, priceCents: e.priceCents, mode });
    try {
      if (mode === 'guest') {
        const g = guest ?? (await openGuest(n));
        const gift = await api<GiftPublic>(`/api/rooms/${roomId}/gifts`, { method: 'POST', json: { effect: e.id, name: n, payWith: 'guest', sessionId: g.id } });
        remember(gift.id);
        say(`${e.label} paid from your guest wallet. Held until it lands.`);
      } else {
        const gift = await api<GiftPublic>(`/api/rooms/${roomId}/gifts`, { method: 'POST', json: { effect: e.id, name: n, payWith: 'external' } });
        remember(gift.id);
        setPending(gift.id);
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      if (err instanceof ApiError && err.body.error === 'budget' && /empty|Unknown/.test(m)) setGuest(null);
      say(m);
    } finally {
      setBusy(null);
      setOptimistic(null);
    }
  }

  const pendingGift = pending ? live.gifts.find((g) => g.id === pending) : undefined;
  const effects = room?.effects ?? [];
  const help = effects.filter((e) => e.side === 'help');
  const chaos = effects.filter((e) => e.side === 'chaos');
  const isSiege = room?.game !== 'sdk';
  const totals = useMemo(() => {
    const s = live.gifts.filter((g) => g.state === 'settled');
    return { n: s.length, refunded: live.gifts.filter((g) => g.state === 'refunded').length };
  }, [live.gifts]);

  return (
    <div data-theme="dark" style={{ background: 'var(--ground)', color: 'var(--ink)', minHeight: '100vh' }}>
      <Nav lane={lane}>
        <span className="small faint">{live.connected ? '● live' : '○ reconnecting'}</span>
      </Nav>
      <div className="watch">
        <section className="stage">
          <div className="row between wrap" style={{ gap: 12 }}>
            <div>
              <h1 style={{ fontSize: 26, letterSpacing: '-.02em' }}>{room?.title ?? 'Loading…'}</h1>
              <div className="small muted">
                {room ? (
                  <>
                    hosted by <b>{room.streamer}</b> · {room.custody === 'own-node' ? 'paid straight into the streamer’s own Fiber node' : 'paid into the Groundling studio node'}
                    {room.devSharePct ? ` · game maker gets ${room.devSharePct}%` : ''}
                  </>
                ) : (
                  '…'
                )}
              </div>
            </div>
            <div className="row small faint">
              <span>{totals.n} settled</span>·<span>{totals.refunded} refunded</span>·<Link className="muted" href={`/overlay/${roomId}`}>OBS overlay ↗</Link>
            </div>
          </div>
          {isSiege ? (
            <>
              <div className="screen">
                <Arena snapRef={live.snapRef} eventsRef={live.eventsRef} />
              </div>
              <Hud snapRef={live.snapRef} />
            </>
          ) : (
            <SdkStage gifts={live.gifts} connected={!room?.paused} />
          )}
          <div className="panel" style={{ padding: '14px 16px' }}>
            <div className="small muted" style={{ maxWidth: 760 }}>
              Every gift is a Fiber <b>hold invoice</b>. Your payment locks in the channel, the game tries to land the effect, and only then is the invoice settled.
              If the round ends first or the effect can’t fire, the invoice is cancelled and the payment fails back to you. Open any row for its receipt.
            </div>
          </div>
        </section>

        <aside className="rail">
          <div className="rail-sec stack" style={{ gap: 10 }}>
            <div className="tabs" role="tablist">
              <button className={mode === 'guest' ? 'on' : ''} onClick={() => setMode('guest')}>
                Guest wallet
              </button>
              <button className={mode === 'external' ? 'on' : ''} onClick={() => setMode('external')}>
                Any Fiber wallet
              </button>
            </div>
            {!name && (
              <input className="input" placeholder="Your name on stream" maxLength={24} value={draft} onChange={(e) => setDraft(e.target.value)} />
            )}
            {mode === 'guest' ? (
              <div className="row between small">
                <span className="muted">
                  {guest ? (
                    <>
                      <b style={{ color: 'var(--ink)' }}>{fmtUsdExact(usdOf(guest.available, live.rate))}</b> left · <span className="mono">{fmtCkb(guest.available, 0)} CKB</span>
                    </>
                  ) : (
                    <>A real Fiber node we run pays for you, {lane === 'mainnet' ? 'with a few cents of real CKB' : 'with testnet CKB'}.</>
                  )}
                </span>
                {name && (
                  <button className="btn sm" onClick={() => setName('')} title="Change name">
                    {name}
                  </button>
                )}
              </div>
            ) : (
              <div className="small muted">
                You get a QR invoice. Pay it from your own Fiber node, or from a Fiber node running in your browser (<a href="/wallet" target="_blank" rel="noopener" style={{ textDecoration: 'underline' }}>set one up</a>). The hub is connected to the public {lane} network.
              </div>
            )}
          </div>
          <div className="rail-sec">
            {effects.length === 0 ? (
              <div className="small faint">{room?.game === 'sdk' ? 'The game is offline right now.' : 'Loading effects…'}</div>
            ) : (
              <div className="stack" style={{ gap: 14 }}>
                {[help, chaos].map((row, i) =>
                  row.length ? (
                    <div key={i}>
                      <div className="kicker" style={{ marginBottom: 8, color: i === 0 ? 'rgb(var(--help))' : 'rgb(var(--chaos))' }}>
                        {i === 0 ? (isSiege ? 'Defend the core' : 'Help') : isSiege ? 'Raid the core' : 'Chaos'}
                      </div>
                      <div className="gifts">
                        {row.map((e) => (
                          <button key={e.id} className={`gift ${e.side}`} disabled={!!busy || room?.paused} onClick={() => send(e)} title={e.blurb}>
                            <span className="disc">{busy === e.id ? <span className="sg held" /> : <Glyph id={e.id} />}</span>
                            <span className="lbl">{e.label}</span>
                            <span className="price">{fmtUsd(e.priceCents)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null,
                )}
              </div>
            )}
          </div>
          <div className="rail-sec row between" style={{ paddingTop: 10, paddingBottom: 10 }}>
            <span className="kicker">Live gifts</span>
            <span className="tiny faint mono">{live.rate ? `1 CKB = $${live.rate.usdPerCkb.toFixed(5)}` : ''}</span>
          </div>
          <div className="feed">
            {optimistic && (
              <div className="feed-row" key={optimistic.key}>
                <span className="sg invoiced" />
                <span>
                  <span className="who">{optimistic.name}</span> <span className="chip" style={{ marginLeft: 6, padding: '0 6px' }}>you</span> <span className="muted">· {optimistic.effect}</span>
                  <div className="sub">{optimistic.mode === 'guest' ? 'cutting the hold invoice and paying…' : 'cutting the hold invoice…'}</div>
                </span>
                <span className="amt">{fmtUsd(optimistic.priceCents)}</span>
              </div>
            )}
            {live.gifts.length === 0 && !optimistic && <div className="small faint" style={{ padding: 18 }}>No gifts yet. Be the first.</div>}
            {live.gifts.map((g) => (
              <FeedRow key={g.id} g={g} mine={mine.current.has(g.id)} rate={live.rate} />
            ))}
          </div>
        </aside>
      </div>

      {pendingGift && (
        <div className="modal-back" onClick={() => setPending(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="row between">
              <h3 style={{ fontSize: 20 }}>Pay {fmtCkb(pendingGift.amountShannons, 2)} CKB</h3>
              <span className={`sg ${pendingGift.state}`} />
            </div>
            <div className="small muted">
              {pendingGift.effect} · {fmtUsd(pendingGift.priceCents)} · expires in 2 minutes. Scan or paste into your Fiber wallet (<span className="mono">send_payment</span>).
            </div>
            <Qr value={pendingGift.invoice} />
            <textarea className="input break" rows={4} readOnly value={pendingGift.invoice} onFocus={(e) => e.currentTarget.select()} />
            <div className="row between">
              <span className="small">{stateText(pendingGift)}</span>
              <div className="row">
                <button className="btn sm" onClick={() => navigator.clipboard.writeText(pendingGift.invoice).then(() => say('Invoice copied'))}>
                  Copy
                </button>
                <a className="btn sm accent" href={`/wallet?pay=${encodeURIComponent(pendingGift.invoice)}&gift=${pendingGift.id}`} target="_blank" rel="noopener">
                  Pay from my browser node
                </a>
                <Link className="btn sm" href={`/r/${pendingGift.id}`}>
                  Receipt
                </Link>
                <button className="btn sm" onClick={() => setPending(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function SdkStage({ gifts, connected }: { gifts: GiftPublic[]; connected: boolean }) {
  const landed = gifts.filter((g) => g.landing?.detail).slice(0, 12);
  return (
    <div className="screen" style={{ display: 'grid', placeItems: 'center', aspectRatio: '16 / 8' }}>
      <div style={{ width: 'min(640px, 90%)' }} className="stack">
        <div className="kicker">Third-party game · Pixel Pond</div>
        <h2 style={{ fontSize: 30 }}>This game runs in its own process and talks to Groundling through the SDK.</h2>
        <div className="small muted">
          Its rules decide what lands: twelve koi fit in the pond, five lanterns float at once, food needs fish. Whatever it rejects is refunded. {connected ? '' : 'The game is offline.'}
        </div>
        <div className="hair-t" style={{ paddingTop: 10 }}>
          {landed.length === 0 && <div className="small faint">Nothing has landed yet.</div>}
          {landed.map((g) => (
            <div key={g.id} className="row small" style={{ padding: '4px 0' }}>
              <span className="sg settled" /> <b>{g.name}</b> <span className="muted">{g.landing!.detail}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
