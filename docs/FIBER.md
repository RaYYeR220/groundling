# How Groundling uses Fiber

Groundling is built on one Fiber feature: the **hold invoice**. A normal invoice settles the moment the payment arrives. A hold invoice is created with only the payment hash, so the receiver can't settle it until someone supplies the preimage. We keep the preimage and release it only when the game reports that the effect happened. That makes "pay only if it lands" a property of the payment, not a promise from us.

## Nodes we run (Fiber testnet, fnn v0.10.1)

| Node | Role | Channels |
|---|---|---|
| hub | Routes every gift, charges 0.1%, connects to the public Fiber network | studio (65,000 CKB), own (3,000), dev (1,000), guest (90,000 inbound), `bottle` public node (1,000) |
| studio | Receives gifts for hosted rooms | ← hub |
| guest | Pays for visitors using a guest wallet | → hub |
| dev | Receives game-maker shares by keysend | ← hub |
| own | Stands in for a streamer who runs their own node: RPC behind HTTPS with Biscuit auth | ← hub |

Viewers can also pay from any Fiber node: the hub's channel to `bottle` puts our streamer nodes on the public testnet graph, and the hub accepts WebSocket connections at `/dns4/hub.136-85-58-185.sslip.io/tcp/443/wss` for browser nodes.

## One gift, call by call

1. **Quote.** The effect's price in US cents is converted to CKB at the live CoinGecko rate.
2. **Invoice.** The engine draws 32 random bytes as the preimage and calls `new_invoice` on the streamer's node with `payment_hash = sha256(preimage)`, `hash_algorithm: sha256`, `expiry: 120`. No preimage is sent to the node.
3. **Payment.** The viewer's node calls `send_payment` with the invoice. For guest wallets that is our guest node; for everyone else it is their own wallet or the in-browser node. The route is viewer → hub → streamer.
4. **Held.** The engine polls `get_invoice` every 40 ms. Status `Received` means the TLC is locked at the streamer's node. Measured p50: 134 ms from invoice to held.
5. **Land or reject.** The engine hands the gift to the game. Core Siege resolves it on its next 50 ms tick (a meteor resolves at impact, 1.2 s later). An SDK game has 8 seconds to answer.
6. **Settle.** On `landed`, the engine records the landing and calls `settle_invoice(payment_hash, preimage)`. Measured p50: 3 ms. The preimage travels back along the route, and the viewer's node marks the payment `Success`.
7. **Or cancel.** On `rejected`, a timeout, a paused room or an engine restart, the engine calls `cancel_invoice`. The viewer's payment fails with `InvoiceCancelled` and the locked funds return to their side of the channel.
8. **Share.** For hosted rooms with a game-maker share, the studio node sends the share to the game maker by keysend, with the gift id in `custom_records`.

## Failure handling

| Situation | What happens |
|---|---|
| Nobody pays the invoice | Cancelled at expiry (2 min), marked `expired` |
| The game rejects the effect (round over, at capacity, already active, no effect) | `cancel_invoice`, viewer refunded, reason shown on the receipt |
| The game doesn't answer within 8 s | Treated as rejected |
| The server restarts with a payment held | On boot, held gifts are cancelled (the effect never showed); landed gifts are settled (it did) |
| `settle_invoice` fails | Retried 4 times; the gift stays `landed` and the next boot settles it |
| The streamer's own node is unreachable | No invoice is cut; the viewer is never charged |

These cases are covered by the engine tests (`apps/server/test/engine.test.ts`) and the live check (`scripts/verify-live.mjs`), which forces a refund by sending a second shield while the first is still up.

## Streamers who run their own node

Biscuit auth in fnn scopes RPC methods. A streamer mints a token with:

```
read("invoices");
write("invoices");
```

That token can call `new_invoice`, `get_invoice`, `settle_invoice` and `cancel_invoice`, and nothing else. It cannot call `send_payment`, `open_channel`, `shutdown_channel` or even `node_info` (we verified each returns `Unauthorized`). The streamer's gifts settle directly into their own channel; Groundling never holds the money. We learn the node's public key from the `payee_public_key` attribute of a probe invoice.

The URL a streamer gives us is only dialled if it is HTTPS, uses a hostname, and resolves to a public address; the check repeats at connect time.

## What Fiber doesn't do yet, and how we work around it

- **No push notifications for invoice status** in v0.10.1, so we poll `get_invoice` on localhost every 40 ms. The undocumented `subscribe_store_changes` would remove the polling.
- **Receivers can't read keysend `custom_records`** over RPC, so gifts are invoice-based and the metadata lives in our database, keyed by payment hash.
- **Two channel opens from one wallet at the same time** abort with `FUNDING_ABORTED` (both try to spend the same cell). We open channels one at a time.
- **Mainnet has no stablecoin liquidity yet**, so we price in US cents and settle in CKB. On testnet the same engine works with UDT channels; RUSD's faucet is currently broken, which is why the demo uses CKB.
- **Hosted LSP (v0.11, release candidate)** would let a viewer's phone wallet receive refunds while offline. We stayed on the stable v0.10.1 because mixing versions can force-close channels.
