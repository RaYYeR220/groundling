import Link from 'next/link';
import { Nav } from '@/components/Nav';

export const metadata = { title: 'Developers — Groundling' };

const install = `pnpm add @groundling/sdk`;

const sample = `import { connectGame } from '@groundling/sdk';

connectGame({
  server: 'wss://api.groundling.example',
  room: 'my-room',
  key: process.env.GROUNDLING_SDK_KEY!,   // from your studio
  effects: [
    { id: 'koi', label: 'Hatch a koi', side: 'help', priceCents: 3, blurb: 'Twelve fit in the pond' },
    { id: 'heron', label: 'Call the heron', side: 'chaos', priceCents: 8, blurb: 'Half the koi hide' },
  ],
  // Called while the viewer's payment is locked in a Fiber channel.
  onGift(gift) {
    if (gift.effect === 'koi') {
      if (pond.koi.length >= 12) return { landed: false, reason: 'at_capacity' };  // refunded
      pond.spawnKoi(gift.name);
      return { landed: true, detail: \`koi #\${pond.koi.length} for \${gift.name}\` }; // settled
    }
    // ...
    return { landed: false, reason: 'game_rejected' };
  },
});`;

const wire = `// server → game, while the payment is held
{ "t": "gift.held", "giftId": "…", "effect": "koi", "name": "ana", "priceCents": 3, "deadline": 1797260000000 }

// game → server: settle it…
{ "t": "gift.landed", "giftId": "…", "detail": "koi #4 hatched for ana" }

// …or refund it
{ "t": "gift.rejected", "giftId": "…", "reason": "at_capacity" }`;

const token = `// Biscuit token for "My own Fiber node" rooms: invoices only.
read("invoices");
write("invoices");
// it cannot call send_payment, open_channel, shutdown_channel or node_info`;

export default function Page() {
  return (
    <>
      <Nav lane="testnet" />
      <div className="page" style={{ maxWidth: 980 }}>
        <div className="kicker">Developers</div>
        <h1 style={{ fontSize: 52, margin: '8px 0 12px' }}>Your game decides what gets paid</h1>
        <p className="muted" style={{ fontSize: 17, maxWidth: 720 }}>
          Groundling turns viewers’ gifts into Fiber hold invoices. While a payment is locked, your game gets a <span className="mono">gift.held</span> message. Answer{' '}
          <span className="mono">landed</span> and the invoice settles to the streamer; answer <span className="mono">rejected</span>, throw, or miss the deadline and it is cancelled,
          so the viewer’s payment fails back to them. Game makers can take an automatic share of every settled gift.
        </p>

        <h2 style={{ fontSize: 24, margin: '40px 0 12px' }}>1. Install</h2>
        <pre>{install}</pre>

        <h2 style={{ fontSize: 24, margin: '32px 0 12px' }}>2. Connect your game</h2>
        <p className="muted">Works in the browser (an OBS browser source) or in Node. Create a room with “My own game” in the <Link href="/studio" style={{ textDecoration: 'underline' }}>studio</Link> to get the key.</p>
        <pre>{sample}</pre>

        <h2 style={{ fontSize: 24, margin: '32px 0 12px' }}>3. The protocol, if you are not using JavaScript</h2>
        <p className="muted">One WebSocket to <span className="mono">/sdk/&lt;room&gt;?key=…</span>. The first frame you send is your effect manifest <span className="mono">{`{ "t": "manifest", "effects": [...] }`}</span>. Then:</p>
        <pre>{wire}</pre>
        <p className="small muted">You have 8 seconds to answer. Allowed refund reasons: at_capacity, already_active, no_effect, round_over, game_rejected.</p>

        <h2 style={{ fontSize: 24, margin: '32px 0 12px' }}>A working example</h2>
        <p className="muted">
          <Link href="/live/sandbox" style={{ textDecoration: 'underline' }}>Pixel Pond</Link> is a separate process wired with this SDK. Twelve koi fit in its pond, five lanterns float at once, and food needs fish; anything it refuses
          is refunded on Fiber. Its source is in <span className="mono">examples/pond</span>.
        </p>

        <h2 style={{ fontSize: 24, margin: '32px 0 12px' }}>Streamers who run their own node</h2>
        <p className="muted">
          A room can cut its invoices on the streamer’s own Fiber node. The streamer gives Groundling an HTTPS RPC URL and a Biscuit token that only covers invoices, so gifts settle straight into their channel and Groundling never holds the money.
        </p>
        <pre>{token}</pre>
      </div>
    </>
  );
}
