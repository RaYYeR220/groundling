# Reviewing Groundling in five minutes

Everything below runs on Fiber testnet against nodes we operate. Nothing needs an install, a wallet or a faucet. Prefer to watch first? The 2:44 demo: https://youtu.be/yEhR4nU3IeQ

**0. The front page is live (15 s).** https://groundling-live.vercel.app shows the real arena in the middle of a ring of viewers; each thread is a real gift from the arena's feed (demo viewers fill in only while it is quiet, and the footer says so). Click any viewer dot to send a real gift from that spot.

**1. Send a gift (1 min).** Open https://groundling-live.vercel.app/live/arena, type a name, press **Swarm** or **Meteor**. A guest wallet (a real Fiber node we run, with a small testnet budget) pays the hold invoice. Watch the row in the feed go `held · held in ~130 ms` → `landed` → `settled · 3 ms after landing`, and your name appear in the arena.

**2. Make it refund (30 s).** Press **Shield** twice in a row. The second shield can't land while the first is still up, so its invoice is cancelled: the row turns dashed, `refunded · already active on stream`, and your guest balance goes back up. **Repair** on a full-health core refunds the same way.

**3. Check a receipt (1 min).** Click any settled row. The receipt shows the route (payer node → hub → streamer node, with their public keys), the payer's own `get_payment` status and routing fee, each step's timing, and the preimage. Press **Verify in this browser**: it computes `sha256(preimage)` locally and compares it with the payment hash. A refunded gift's receipt shows the preimage was never revealed.

**4. See the streamer side (1 min).** Open https://groundling-live.vercel.app/studio/arena?key=demo. Earnings tick up only on settlement, held amounts show separately, and the ledger lists every gift with its state. To test a payout, create an invoice on your own Fiber testnet node and paste it into **Withdraw** (up to 50 CKB).

**5. The non-custodial room and a third-party game (1 min).**
- https://groundling-live.vercel.app/live/own-node pays into a separate node that only gave Groundling an invoice-scoped Biscuit token. See [docs/FIBER.md](docs/FIBER.md#streamers-who-run-their-own-node).
- https://groundling-live.vercel.app/live/sandbox is Pixel Pond, a separate process wired with `@groundling/sdk`. Its own rules decide what settles: try **Scatter food** before anyone has hatched a koi.

**6. Pay from your own node (optional).** Switch the rail to **Any Fiber wallet**, press an effect, and pay the QR invoice from any Fiber testnet node: our hub has a channel to the public node `bottle`. Or open https://groundling-live.vercel.app/wallet to run a Fiber node in the tab.

## Check the claims yourself

```bash
git clone <this repo> && cd groundling && pnpm install
pnpm test           # 20 tests: gift engine states, game rules, URL guard
pnpm verify:live    # sends 8 real gifts, including a forced refund, and checks every claim
```

`verify:live` exits non-zero if any check fails and writes its run to `results/`. The live dashboard at https://groundling-live.vercel.app/proof reads the same numbers from the production database.

## Where things are

| Question | Answer |
|---|---|
| How is Fiber used? | [docs/FIBER.md](docs/FIBER.md): every RPC call per gift, failure handling, the Biscuit scopes |
| What is real, what is simulated? | [README.md#what-is-real-and-what-isnt](README.md#what-is-real-and-what-isnt) and [CLAIMS.md](CLAIMS.md) |
| Who is it for, how does it reach them? | [docs/MARKET.md](docs/MARKET.md) |
| The core logic | `apps/server/src/engine.ts` (gift state machine), `apps/server/src/game/coreSiege.ts` (the game) |
