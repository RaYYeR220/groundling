# Market, users and go-to-market

## The problem, in numbers

Viewers already pay small amounts to change what happens on a live stream. On TikTok LIVE it is a whole genre: gifts spawn units, drop bombs, push a tug-of-war bar. TikFinity, the main tool streamers use to wire gifts into games, has 2.9 million creator sign-ups, and its largest market is Indonesia with 311,000 ([Trending Topics, Sep 2026](https://www.trendingtopics.eu/streamtv-tikfinity-tiktok-live-en/)). Crowd Control supports 330+ games and paid $1.35M to 22,000 streamers in a year ([Warp World, Aug 2024](https://www.linkedin.com/posts/warp-world_gaming-streaming-anniversary-activity-7224858170022637569-DuwW)).

The money mostly doesn't reach the streamer:

| Where the gift goes | Streamer receives | When |
|---|---|---|
| TikTok LIVE gift | about 23% of what the viewer paid: $1.10 of coins becomes $0.25 ([FXC Intelligence, Oct 2024](https://www.fxcintel.com/research/reports/ct-tiktok-gifting-flows)) | after review, up to 36 days |
| Twitch Bits | about 71% | monthly, $50 minimum |
| YouTube Super Chat | 70% | monthly, $100 minimum |
| Streamlabs tip by card | a $0.05 tip costs $0.30 in Stripe fees (603%) | immediately, but chargebacks |
| Saweria (Indonesia) | 5%, minimum Rp150 per gift | after 3 business days, Rp50,000 minimum + Rp5,000 per cashout |
| **Groundling** | **100% of the price, split with the game maker if the game takes a share (Core Siege: 90/10); the viewer pays a 0.1% routing fee on top** | **in about 170 ms, only if the effect actually happened** |

FXC estimates viewers sent about $6.5bn in TikTok gifts in 2023, and creators received about $1.5bn of it. TikTok's own terms say a gift "is not returnable or refundable in any circumstances", even when the stream drops.

## Who it is for

**First users: streamers who already run gift-triggered games on YouTube Live, Twitch and Kick, starting in Indonesia and the Philippines.**

- They already have the behaviour: their viewers pay to trigger effects, and they already put a tip link and QR code on stream (Saweria offers exactly that, and 90% of Saweria's streamers are gamers, [DailySocial](https://news.dailysocial.id/post/exclusive-saweria-streamer-game-bisa-dapatkan-rp44-juta-sebulan-dari-dana-dukungan/)).
- Their viewers gift in tiny amounts. In a Tirto × Jakpat survey of 1,250 Indonesians, 45% of livestream viewers have gifted, and 56% of those give Rp250–5,000 per gift, about $0.01–0.27 ([Tirto, Jul 2025](https://tirto.id/saweran-live-stream-apresiasi-eksploitasi-pengakuan-he6C)). Card rails can't carry those amounts; only 5.9% of Indonesian adults have a credit card ([World Bank Findex 2025](https://thedocs.worldbank.org/en/doc/be6615202d1f08a25855c8ac2d615122-0050012025/related/GlobalFindexDatabase2025.csv)).
- Most of them are small. On TikTok LIVE, 80% of creator revenue comes from creators with fewer than 50,000 followers ([Digiday, Apr 2025](https://digiday.com/media/tiktok-touts-livestreaming-as-next-big-revenue-stream-for-creators-and-agencies/)). Payout minimums hurt them most: when Twitch lowered its minimum from $100 to $50, more than 300,000 streamers got their first payout ([Twitch, Jan 2023](https://blog.twitch.tv/en/2023/01/25/2023-an-open-letter-from-our-chief-product-officer-and-chief-monetization-officer/)).

**Second users: makers of interactive stream games.** TT Interactive alone publishes 120 free gift-triggered games. Today they earn through plugin sales and DLC, if at all. On Douyin, the platform pays the game developer 8% of gift revenue ([Tencent News, Mar 2023](https://news.qq.com/rain/a/20230330A087JC00)). Groundling pays the game maker a share of every settled gift automatically, over Fiber, the moment it settles.

**Why we are not starting on TikTok.** TikTok LIVE Studio's rules (updated Nov 26, 2026) say "Do not display QR codes" and forbid showing third-party platforms on stream. Twitch and YouTube allow external support links, and Indonesia's big gaming streamers are YouTube-first. TikTok stays the comparison, not the launch channel.

## What we heard from people in this market

We have not run user interviews during the hackathon, and we won't present a demo as validation. What we lean on instead is public, attributable:

- "TikTok's 50/50 split was already an industry-low. Now, it's likely to be even lower on average." Harry Blanchflower, who teaches TikTok LIVE interactive games to 34,000 YouTube subscribers ([Feb 2025](https://live-success.beehiiv.com/p/tiktok-changes-the-gift-system)).
- "For the smaller streamers to benefit from that financial support a viewer gives them, they need to be able to actually receive it in a reasonable amount of time." SaltyWyvern, in Twitch's most-voted feature request ([NME, Jan 2022](https://www.nme.com/news/twitch-streamers-are-asking-for-a-better-revenue-split-3135383)).
- "Chargebacks suck and they are literally the biggest headache for streamers." Streamlabs' own support page ([Apr 2025](https://support.streamlabs.com/hc/en-us/articles/115006017667-I-Received-a-Chargeback-What-Now)).
- "One day, we'd love for you to wrap up your stream and already have the money you earned from that stream in your wallet." Twitch ([Jul 2022](https://blog.twitch.tv/en/2022/07/12/coming-soon-a-lower-payout-minimum/)). Groundling does this today, per gift.

The first thing we do after the hackathon is put the arena in front of ten Indonesian and Filipino gaming streamers who already use Saweria or TikFinity, and measure one number: how many viewers per stream send a second gift.

## Why Fiber, and why now

A gift-triggered game needs three things at once that card rails and platform coins can't give:

1. **Amounts of a few cents.** A Fiber payment of 0.05 USD in CKB costs the viewer a 0.1% routing fee.
2. **Settlement in the stream's own time.** The payment locks in about 130 ms and settles about 3 ms after the effect lands, so the streamer is paid while the viewer is still watching the explosion.
3. **Conditional payment.** Fiber's hold invoices let the money wait until the game confirms the effect, and cancel it if it never fires. Platform coins can't be refunded, and card tips can only be charged back weeks later.

## How we make money

- **Routing fee:** our hub charges 0.1% on every gift it forwards (live today).
- **Studio Pro (planned):** custom effects, analytics, more rooms, priced like the tools streamers already pay for (TikFinity Pro $19/month, Crowd Control Pro $7.99/month).
- **Hosted nodes and liquidity (planned):** streamers who don't run their own Fiber node pay a small monthly fee for a hosted one.

We take nothing from the gift itself. The full price goes to the streamer and the game maker.

## Size of the opportunity

We size this honestly rather than ambitiously.

- **Total:** about $6.5bn a year of TikTok gifts alone, plus Twitch, YouTube and Kick tipping.
- **Reachable:** gift-to-play streamers who can show a link on stream. Crowd Control's numbers put average gift-to-play income near $61 per streamer per year, with a long tail.
- **Year one, bottom-up:** if 1% of TikFinity's Indonesian streamers (about 3,100) moved their gift-to-play income to Groundling at Crowd Control's average, that is about $190,000 of gifts a year. Revenue at that stage is small. The real opportunity is the gap between a platform keeping 70–90% of every gift and a rail that keeps 0.1%, on the share of gift volume that streamers can move.

## Getting the first streamers

1. **The overlay is the ad.** Every Groundling stream shows a QR code and the effect list. Viewers who gift once see it on every stream they watch.
2. **Game makers bring their streamers.** One SDK integration reaches every streamer who already runs that game. Crowd Control's CEO put it plainly: "With the developers building out this sort of stuff, it means reaching thousands of creators pretty much instantly" ([TechCrunch, May 2023](https://techcrunch.com/2023/05/01/crowd-control-interactive-stream/)). We pay them a share of every gift, which none of the tools they use today does.
3. **Tutorial creators.** The gift-to-play niche learns from a handful of YouTube teachers. A free, working integration plus an affiliate share for them is cheaper than ads.
4. **Meet streamers where they are.** Saweria brought 100+ streamers to a single meetup in Jakarta in 2023. We start with community game nights on Indonesian gaming Discords, then a streamer meetup once the on-ramp below is live.

## The hard parts, stated plainly

- **Viewers need a funded Fiber wallet.** This is the main barrier. Today a viewer can use a guest wallet (testnet), their own Fiber wallet, or a Fiber node running in the browser tab. For real users we need a local on-ramp.
- **Indonesian law.** Crypto is not a legal means of payment in Indonesia (Currency Law 7/2011, Art. 21). The product there has to be Rupiah in and Rupiah out through licensed partners: a QRIS top-up through an OJK-licensed exchange, or a Rupiah stablecoin once OJK's sandbox allows it, with Fiber as the settlement layer underneath. The Philippines (GCash/Maya) and markets with clearer rules are the fallback launch order.
- **Incumbents can copy the game hooks.** Saweria (IDN Media) could add effects; TikTok already ships first-party interactive games. What they can't easily copy is settlement that depends on the effect, instant payout, and an automatic split with game makers on an open rail.
- **Content policy.** Indonesia's social ministry has acted against exploitative "online begging" streams. Rooms need rules from day one.

## Roadmap

| When | What |
|---|---|
| Done (Dec 2026) | Hold-invoice gifts, Core Siege arena, studio, own-node rooms with invoice-only Biscuit tokens, SDK + example game, in-browser Fiber node, live testnet |
| Q1 2027 | Ten-streamer pilot (ID/PH), stablecoin pricing on Fiber UDT channels, a Unity/Godot SDK |
| Q2 2027 | QRIS / GCash top-up through a licensed partner; hosted LSP wallets for viewers (Fiber v0.11) so a phone can receive refunds while offline |
| Q3 2027 | Game-maker marketplace: pick a game in the studio, revenue share set by the maker |
