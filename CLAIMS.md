# Claims and their evidence

Every public statement about Groundling, tagged by how you can check it.

- **REPRODUCIBLE**: run a command in this repo and see it.
- **LIVE**: visible on the running system right now.
- **SOURCED**: a third-party figure, with the link.
- **NOT CLAIMED**: things we deliberately don't say.

| Claim | Tier | Evidence |
|---|---|---|
| A gift's payment settles only after the game reports the effect landed | REPRODUCIBLE | `apps/server/test/engine.test.ts` "settles a held payment only after the game lands the effect"; `pnpm verify:live` check `everySettledPreimageMatches` |
| A gift that can't land is refunded and its preimage is never revealed | REPRODUCIBLE | engine tests "cancels the invoice (refund) when the game rejects the effect", "refunds when the game never answers"; `verify:live` checks `noRefundRevealsPreimage`, `everyRefundFailedBackToPayer`, `negativeControlRefunded` |
| Payment held ~134 ms after the invoice is cut, settled ~3 ms after landing, ~169 ms tap to paid (p50) | REPRODUCIBLE + LIVE | `results/latest.json` (8 gifts, Dec 14 2026); https://groundling-live.vercel.app/proof (rolling 7 days) |
| Payments are real Fiber testnet payments over 2 hops | LIVE | every receipt shows the payer node's `get_payment` status and routing fee (0.1%, the hub's cut, only charged on a 2-hop route); the nodes and channels are listed in `docs/FIBER.md`. fnn 0.10 does not return the route itself from `get_payment`, so the receipt shows the payer, hub and receiver keys from our node layout |
| A streamer's own node can be used with a token that only covers invoices | LIVE | `/live/own-node`; the token's scopes are `read("invoices")`, `write("invoices")`; `send_payment` and `node_info` with it return `Unauthorized` |
| A third-party game decides settle vs refund through the SDK | LIVE | `/live/sandbox` (Pixel Pond, `examples/pond`) |
| After a restart, held gifts are refunded and landed gifts are settled | REPRODUCIBLE | engine test "recovers after a restart" |
| The game maker's share is paid once per settled gift | REPRODUCIBLE | engine test "pays the game maker share once per settled gift" |
| Quiet rounds go to the defenders; sustained chaos gifts can break the core | REPRODUCIBLE | `apps/server/test/balance.test.ts` prints six seeded rounds of each |
| TikTok creators receive about 23% of gift spend ($1.10 → $0.25) | SOURCED | [FXC Intelligence, Oct 2024](https://www.fxcintel.com/research/reports/ct-tiktok-gifting-flows) |
| A $0.05 card tip costs about $0.30 in Stripe fees | SOURCED | [Streamlabs Stripe FAQ](https://support.streamlabs.com/hc/en-us/articles/42349792511771-Stripe-Tipping-FAQs): 2.9% + $0.30 |
| More market figures | SOURCED | each one is linked in [docs/MARKET.md](docs/MARKET.md) |

## Not claimed

- **Real users.** Nobody outside the team has streamed with Groundling yet. The validation plan is in `docs/MARKET.md`.
- **Mainnet.** Mainnet nodes are configured but not funded; all numbers are from testnet.
- **Dollar value on testnet.** Prices use the live CKB/USD rate, but testnet CKB has no market value.
- **Fiat on-ramp.** There is no QRIS or card top-up. Viewers need a guest wallet, a Fiber wallet or the browser node.
- **That guest wallets are self-custodial.** They are a convenience for the demo: we run the node that pays.
- **Scale.** We have not load-tested beyond a few gifts per second on one room.
