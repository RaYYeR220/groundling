# Groundling

**Gifts that only count when they land.**

Viewers pay a few cents to change what happens in a streamer's live game: drop a meteor, send a swarm, shield the core. Each gift is a Fiber Network hold invoice. The payment locks in a channel, the game tries to land the effect, and only then does the invoice settle to the streamer. If the round ends first or the effect can't fire, the invoice is cancelled and the viewer's payment fails back to them.

On TikTok LIVE a creator receives about $0.25 of every $1.10 a viewer spends on gifts. On Groundling the full price reaches the stream about 170 ms after the tap, and the viewer pays a 0.1% routing fee.

- **Demo video (2:44):** https://youtu.be/yEhR4nU3IeQ
- **Live arena:** https://groundling-live.vercel.app/live/arena (no sign-up: a guest wallet pays from a real Fiber node)
- **Streamer studio (demo):** https://groundling-live.vercel.app/studio/arena?key=demo
- **Proof page (live numbers):** https://groundling-live.vercel.app/proof
- **Reviewing this for a hackathon?** Start with [JUDGES.md](JUDGES.md).

## What it does

| For | What they get |
|---|---|
| Viewers | A watch page with eight effects from 3¢. Pay with a guest wallet, any Fiber wallet (QR invoice), or a Fiber node running in the browser tab. Every gift has a receipt; a settled gift's receipt carries the preimage, and the browser checks `sha256(preimage) = payment_hash`. |
| Streamers | A studio: live earnings, a ledger of held, settled and refunded gifts, an OBS overlay with a QR code, prices, pause, and withdrawals to any Fiber invoice. Or connect their own Fiber node with a Biscuit token that can only create and settle invoices, so the money never passes through us. |
| Game makers | `@groundling/sdk`: your game receives `gift.held` while the viewer's payment is locked and answers `landed` or `rejected`. Your answer decides whether the payment settles. You can take a share of every settled gift, paid over Fiber automatically. |

## How it uses Fiber

```mermaid
sequenceDiagram
  participant V as Viewer node
  participant H as Groundling hub
  participant S as Streamer node
  participant E as Gift engine
  participant G as Game
  E->>S: new_invoice(payment_hash only)  ← hold invoice, we keep the preimage
  V->>H: send_payment (2 hops)
  H->>S: TLC
  S-->>E: get_invoice → Received (held, ~130 ms)
  E->>G: gift.held
  alt effect landed
    G-->>E: landed (tick, detail)
    E->>S: settle_invoice(preimage)  ← ~3 ms
    S-->>V: preimage travels back = receipt
  else round over / at capacity / no answer
    G-->>E: rejected (reason)
    E->>S: cancel_invoice
    S-->>V: payment fails back = refund
  end
```

- **Hold invoices** are the core mechanism: `new_invoice` with only a `payment_hash`, then `settle_invoice` or `cancel_invoice`.
- **Multi-hop routing** through our hub; the hub also has a channel to the public testnet node `bottle`, so any Fiber wallet on testnet can pay a gift invoice.
- **Biscuit-scoped RPC** for streamers who run their own node: the token grants `read("invoices")` and `write("invoices")` only.
- **Keysend** pays the game maker's share after each settlement.
- **fiber-js** runs a full Fiber node in the browser for viewers who want to pay from their own keys.

Details, RPC calls and failure handling: [docs/FIBER.md](docs/FIBER.md).

## Measured on testnet

From `pnpm verify:live`, which sends real gifts through the production server and checks every claim ([results/latest.json](results/latest.json)):

<!-- numbers:start -->
| | p50 |
|---|---|
| Tap → payment held (2 hops) | 134 ms |
| Effect landed → settled | 3 ms |
| Tap → streamer paid (excluding meteors, which land at impact 1.2 s later) | 169 ms |
| Checks: settled preimages match, refunds never reveal a preimage, refunded payments fail back to the payer, a second shield is refunded | 5 / 5 pass |
<!-- numbers:end -->

## What is real and what isn't

| Part | Status |
|---|---|
| Fiber payments, hold invoices, settle/cancel, routing, channels | **Real**, fnn v0.10.1 on Fiber testnet, 6 nodes we run plus a channel to the public node `bottle` |
| Guest wallet | **Real payments** from a Fiber node we run; each visitor gets a small testnet CKB budget. Custodial by design, for the demo. |
| Own-node room (`/live/own-node`) | **Real**: a separate fnn node with Biscuit auth behind HTTPS; Groundling only holds an invoice-scoped token |
| In-browser node (`/wallet`) | **Real** fiber-js node; funding comes from the Nervos testnet faucet |
| Core Siege game | **Real**, server-authoritative, our own design |
| Pixel Pond (SDK example) | **Real** separate process using the SDK; it has no graphics of its own, its results show in the feed |
| CKB/USD prices | Live CoinGecko rate; testnet CKB has no market value, so dollar amounts are illustrative on testnet |
| Mainnet | Not live yet. Nodes are configured; channels need funding. |
| Fiat on-ramp (QRIS, GCash) | **Not built.** It is the main thing between this and real users; see [docs/MARKET.md](docs/MARKET.md). |

## Run it locally

Needs Node 22+, pnpm 12, and access to Fiber nodes (your own, or a local devnet).

```bash
pnpm install
pnpm test                         # engine, game rules, URL guard

# server
cd apps/server
TESTNET_STUDIO_RPC=http://127.0.0.1:8229 \
TESTNET_GUEST_RPC=http://127.0.0.1:8231 \
TESTNET_HUB_PUBKEY=<hub pubkey> \
DEMO_OWNER_KEY=<any string> \
pnpm dev                          # http://127.0.0.1:8787

# web
cd apps/web
NEXT_PUBLIC_API=http://127.0.0.1:8787 pnpm dev   # http://localhost:3000
```

Server environment variables are listed in [apps/server/src/main.ts](apps/server/src/main.ts). The node layout we run (hub, studio, guest, game maker, own node) and how to open its channels are in [docs/FIBER.md](docs/FIBER.md).

## Repository

| Path | |
|---|---|
| `apps/server` | Gift engine, Core Siege, guest wallets, REST + WebSocket API |
| `apps/web` | Watch page, overlay, studio, receipts, wallet, docs pages (Next.js) |
| `packages/protocol` | Shared types and the SDK wire format |
| `packages/sdk` | `@groundling/sdk` for game makers |
| `examples/pond` | Pixel Pond, a third-party game wired with the SDK |
| `scripts/verify-live.mjs` | End-to-end check against the live server |
| `docs/` | How Fiber is used, market and go-to-market |

## Limits

- Testnet only for now. Mainnet Fiber has no stablecoin liquidity yet, so mainnet gifts would be priced in CKB.
- A hold invoice ties up channel liquidity while the effect is pending. Effects resolve in milliseconds (meteors in 1.2 s), and unpaid invoices expire after 2 minutes.
- Viewers who use the guest wallet trust us with a few cents of testnet CKB. Self-custodial options are the browser node and any Fiber wallet.
- Receivers can't read keysend `custom_records` through Fiber's RPC, so gift metadata travels in our database keyed by payment hash, not in the payment itself.

## License

MIT
