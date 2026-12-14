import Link from 'next/link';
import { Nav } from '@/components/Nav';

// Interim landing; the hero object lands after the art-direction pick.
export default function Home() {
  return (
    <>
      <Nav lane="testnet" />
      <main className="page" style={{ paddingTop: 96 }}>
        <div className="kicker">Interactive streams on Fiber Network</div>
        <h1 style={{ fontSize: 'clamp(48px, 7vw, 96px)', lineHeight: 1, letterSpacing: '-.045em', margin: '14px 0 20px', maxWidth: 980 }}>
          Gifts that only count when they land.
        </h1>
        <p className="muted" style={{ fontSize: 19, maxWidth: 640 }}>
          Viewers pay a few cents to change the streamer’s game. Each gift waits in a Fiber channel until the effect happens on stream, then settles in milliseconds. If it can’t land, it refunds itself.
        </p>
        <div className="row" style={{ marginTop: 28, gap: 12 }}>
          <Link className="btn primary" href="/live/arena">Watch the live arena</Link>
          <Link className="btn" href="/studio">Start a room</Link>
        </div>
        <p className="small faint" style={{ marginTop: 22 }}>Live on Fiber testnet · 2-hop hold invoices · TikTok keeps ~77% of gift spend; here the hub keeps 0.1%.</p>
      </main>
    </>
  );
}
