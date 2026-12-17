'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { GiftPublic, ServerMessage } from '@groundling/protocol';
import { api, ApiError, WS } from '@/lib/api';
import { startYard, type YardHandle } from './yard';

interface Stats {
  gifts: Record<string, number>;
  latencyMs: { n: number; toHeld: { p50: number | null }; toSettle: { p50: number | null }; tapToSettled: { p50: number | null } };
}
interface Guest { id: string; available: string }

const fmtUsd = (c: number) => (c < 100 ? `${c}¢` : `$${(c / 100).toFixed(2)}`);

function Mark() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="9" r="6.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="10" cy="15.5" r="2.6" fill="rgb(var(--accent))" />
    </svg>
  );
}

const SHARE = [
  { name: 'TikTok LIVE gift', pct: 23, note: '$1.10 of coins → $0.25' },
  { name: 'YouTube Super Chat', pct: 70, note: '70%, $100 minimum' },
  { name: 'Twitch Bits', pct: 71, note: '~71%, $50 minimum' },
  { name: 'Groundling', pct: 100, note: 'full price, in ~170 ms', us: true },
];

export function Landing() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const yard = useRef<YardHandle | null>(null);
  const [status, setStatus] = useState({ live: false, round: null as number | null, clock: '', help: 0, chaos: 0 });
  const [toast, setToast] = useState<{ text: string; href?: string } | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [bars, setBars] = useState(false);
  const barsRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const busy = useRef(false);

  const say = (text: string, href?: string) => {
    setToast({ text, href });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  };

  // a real gift from the spot the visitor clicked
  async function gift(side: -1 | 1, dot: unknown) {
    if (busy.current) return;
    busy.current = true;
    try {
      let name = '';
      try { name = JSON.parse(localStorage.getItem('gl.name') ?? '""') as string; } catch { /* ignore */ }
      if (!name) {
        name = `guest-${Math.floor(1000 + Math.random() * 9000)}`;
        localStorage.setItem('gl.name', JSON.stringify(name));
      }
      let guest: Guest | null = null;
      try { guest = JSON.parse(localStorage.getItem('gl.guest.testnet') ?? 'null') as Guest | null; } catch { /* ignore */ }
      if (guest) {
        try { guest = await api<Guest>(`/api/guest/${guest.id}`); } catch { guest = null; }
      }
      if (!guest || BigInt(guest.available) < 6_000_000_000n) {
        guest = await api<Guest>('/api/guest', { method: 'POST', json: { lane: 'testnet', name } });
        localStorage.setItem('gl.guest.testnet', JSON.stringify(guest));
      }
      const effect = side < 0 ? (Math.random() < 0.5 ? 'shield' : 'repair') : Math.random() < 0.5 ? 'meteor' : 'swarm';
      yard.current?.expect(name, dot);
      const g = await api<GiftPublic>('/api/rooms/arena/gifts', { method: 'POST', json: { effect, name, payWith: 'guest', sessionId: guest.id } });
      yard.current?.attach(g.id, dot);
      say(`You sent a real ${effect} (${fmtUsd(g.priceCents)}) on Fiber testnet as ${name}. Watch your thread.`, `/r/${g.id}`);
    } catch (e) {
      say(e instanceof ApiError ? e.message : 'Could not reach the arena right now.');
    } finally {
      setTimeout(() => (busy.current = false), 1200);
    }
  }

  useEffect(() => {
    const t = setTimeout(() => document.documentElement.classList.add('revealed'), 1600);
    let y: YardHandle | null = null;
    // wait a frame so the copy block has its final size before the yard measures it
    const r = requestAnimationFrame(() => {
      y = startYard({ canvas: canvas.current!, copy: copy.current!, onPick: ({ side, ref }) => void gift(side, ref), onStatus: setStatus });
      yard.current = y;
    });
    document.fonts?.ready.then(() => yard.current?.rebuild());
    let ws: WebSocket | null = null;
    let stop = false;
    const open = () => {
      ws = new WebSocket(`${WS}/ws/arena`);
      ws.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data)) as ServerMessage;
        if (m.t === 'snap') yard.current?.onSnap(m.s);
        else if (m.t === 'event') yard.current?.onEvent(m.e);
        else if (m.t === 'gift') yard.current?.onGift(m.g);
      };
      ws.onclose = () => { if (!stop) setTimeout(open, 2000); };
    };
    open();
    api<Stats>('/api/stats').then(setStats, () => {});
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setBars(true)), { threshold: 0.3 });
    if (barsRef.current) io.observe(barsRef.current);
    const failsafe = setTimeout(() => setBars(true), 6000);
    return () => {
      stop = true;
      ws?.close();
      cancelAnimationFrame(r);
      clearTimeout(t);
      clearTimeout(failsafe);
      io.disconnect();
      y?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const p50 = stats?.latencyMs.tapToSettled.p50;
  return (
    <main className="ld">
      <section className="ld-hero">
        <canvas ref={canvas} aria-label="A ring of viewers around the live Core Siege arena. Each gift is a thread from a viewer into the arena: held as an open ring, settled as a solid disc with the preimage travelling back, or refunded as a slack dashed thread. Click a viewer to send a real gift." />
        <nav className="ld-nav rise">
          <Link className="ld-brand" href="/"><Mark />Groundling</Link>
          <div className="ld-links">
            <a href="#how">How the hold works</a>
            <Link href="/studio">Studio</Link>
            <Link href="/developers">SDK</Link>
            <Link href="/proof">Proof</Link>
          </div>
        </nav>
        <div className="ld-copy" ref={copy}>
          <h1 className="ld-title rise d1">Viewers change <em>the game.</em></h1>
          <p className="ld-sub rise d2">
            Every viewer is a dot in the yard. Send a few cents over Fiber and a thread runs into the streamer’s arena: held while the effect fires, settled the moment it lands, paid back if it can’t.
          </p>
          <div className="ld-ctas rise d3">
            <Link className="ld-btn p" href="/live/arena">Watch the live arena</Link>
            <Link className="ld-btn s" href="/studio">Start a room</Link>
          </div>
          <p className="ld-proof rise d3">Live on Fiber testnet <span className="long">· 2-hop hold invoices </span>· {p50 ? `${p50} ms` : '~170 ms'} from tap to paid</p>
        </div>
        <div className="ld-fade" />
        <div className="ld-hud rise d3">
          <span><b>Core Siege{status.round ? ` · Round ${status.round}` : ''}</b>{status.clock ? ` · ${status.clock}` : ''}</span>
          <span className="c">
            <i className={`ld-live ${status.live ? '' : 'off'}`} />
            {status.live ? 'Live gifts from the arena · click a viewer to send a real one' : 'Quiet right now: demo viewers until the next live gift · click a viewer to send a real one'}
          </span>
          <span className="score">Defenders {fmtUsd(status.help)} · Raiders {fmtUsd(status.chaos)}</span>
        </div>
      </section>

      <section className="ld-sec" id="how">
        <div className="ld-kick">How the hold works</div>
        <h2 className="ld-h2">The money waits for the <em>effect.</em></h2>
        <p className="ld-lead">Every gift is a Fiber hold invoice. The streamer’s node can only collect it with a secret that Groundling releases after the game reports the effect happened. Measured on Fiber testnet:</p>
        <div className="ld-steps">
          <div className="ld-step">
            <span className="ld-glyph held" />
            <div className="n">{stats?.latencyMs.toHeld.p50 ?? 134}<small>ms</small></div>
            <h3>Tap, and it’s held</h3>
            <p>The viewer picks an effect. Their payment crosses two hops and locks in the streamer’s channel. Nobody is paid yet.</p>
          </div>
          <div className="ld-step">
            <span className="ld-glyph settled" />
            <div className="n">{stats?.latencyMs.toSettle.p50 ?? 3}<small>ms</small></div>
            <h3>It lands, then it settles</h3>
            <p>The game fires the effect on stream. Only then is the preimage released, and the streamer is paid. The preimage is the viewer’s receipt.</p>
          </div>
          <div className="ld-step">
            <span className="ld-glyph refunded" />
            <div className="n">0<small>¢ kept</small></div>
            <h3>Or it comes back</h3>
            <p>If the round ends first, the arena is full or the effect is already up, the invoice is cancelled and the payment fails back to the viewer.</p>
          </div>
        </div>
      </section>

      <section className="ld-sec">
        <div className="ld-kick">Who keeps the gift</div>
        <h2 className="ld-h2">The full price reaches <em>the stream.</em></h2>
        <div className="ld-bars" ref={barsRef}>
          {SHARE.map((s) => (
            <div key={s.name} className={`ld-bar ${s.us ? 'us' : ''}`}>
              <span className="name">{s.name}</span>
              <span className="track"><span className="fill" style={{ width: bars ? `${s.pct}%` : 0 }} /></span>
              <span className="v">{s.note}</span>
            </div>
          ))}
        </div>
        <p className="ld-note">
          Share of what a viewer spends that reaches the creator. TikTok: <a href="https://www.fxcintel.com/research/reports/ct-tiktok-gifting-flows">FXC Intelligence, Oct 2024</a>. A 5¢ tip by card costs 30¢ in Stripe fees. On Groundling the viewer pays a 0.1% routing fee on top, and the price is split with the game maker when the game takes a share (Core Siege: 10%).
        </p>
      </section>

      <section className="ld-sec">
        <div className="ld-kick">Three sides, one payment</div>
        <h2 className="ld-h2">Built for the people in <em>the yard.</em></h2>
        <div className="ld-who">
          <div className="ld-card">
            <h3>Viewers</h3>
            <p>Pay only for what happens on stream, from 3¢. Use a guest wallet, any Fiber wallet, or a Fiber node running in your browser tab.</p>
            <Link className="more" href="/live/arena">Send a gift →</Link>
          </div>
          <div className="ld-card">
            <h3>Streamers</h3>
            <p>Get paid while you are still live, with no minimum and no chargebacks. Or connect your own Fiber node with a token that can only create and settle invoices.</p>
            <Link className="more" href="/studio">Open the studio →</Link>
          </div>
          <div className="ld-card">
            <h3>Game makers</h3>
            <p>Your game decides what lands. Answer <span className="mono">landed</span> or <span className="mono">rejected</span> while the payment is held, and take a share of every gift that settles.</p>
            <Link className="more" href="/developers">Read the SDK →</Link>
          </div>
        </div>
      </section>

      <section className="ld-sec">
        <div className="ld-kick">Proof, from the running system</div>
        <h2 className="ld-h2">Check it <em>yourself.</em></h2>
        <div className="ld-stats">
          <div className="ld-stat"><div className="v">{stats?.gifts.settled ?? '—'}</div><div className="k">gifts settled</div></div>
          <div className="ld-stat"><div className="v">{stats?.gifts.refunded ?? '—'}</div><div className="k">gifts refunded because they couldn’t land</div></div>
          <div className="ld-stat"><div className="v">{p50 ? `${p50} ms` : '—'}</div><div className="k">tap to paid, p50</div></div>
          <div className="ld-stat"><div className="v">2</div><div className="k">hops: viewer → hub → streamer</div></div>
        </div>
        <div className="ld-run">
          <Link className="ld-btn s" href="/proof">Open the proof page</Link>
          <span>or run</span><code>pnpm verify:live</code><span>to send eight real gifts, including one that must be refunded.</span>
        </div>
      </section>

      <footer className="ld-foot">
        <span>Groundling · gifts that only count when they land</span>
        <span className="row" style={{ gap: 18 }}>
          <a href="https://youtu.be/yEhR4nU3IeQ">Demo video</a>
          <Link href="/live/arena">Live arena</Link>
          <Link href="/studio">Studio</Link>
          <a href="/wallet">Wallet</a>
          <Link href="/developers">SDK</Link>
          <a href="https://www.fiber.world/">Fiber Network</a>
        </span>
      </footer>

      {toast && (
        <div className="ld-toast" role="status">
          <span>{toast.text}</span>
          {toast.href && <Link href={toast.href}>Receipt</Link>}
        </div>
      )}
    </main>
  );
}
