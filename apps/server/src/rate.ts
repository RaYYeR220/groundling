import type { RateInfo } from '@groundling/protocol';
import type { RateSource } from './engine.js';

const SHANNONS = 100_000_000;

/** CKB/USD from public price APIs, refreshed every minute. Invoices are cut in CKB at this rate. */
export class LiveRate implements RateSource {
  private info: RateInfo | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly log: (m: string) => void = () => {}) {}

  get current(): RateInfo | null {
    return this.info;
  }

  async refresh() {
    const sources: [string, () => Promise<number>][] = [
      ['coingecko', async () => {
        const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=nervos-network&vs_currencies=usd', { signal: AbortSignal.timeout(5000) });
        const j = (await r.json()) as { 'nervos-network'?: { usd?: number } };
        return j['nervos-network']?.usd ?? NaN;
      }],
      ['coinpaprika', async () => {
        const r = await fetch('https://api.coinpaprika.com/v1/tickers/ckb-nervos-network', { signal: AbortSignal.timeout(5000) });
        const j = (await r.json()) as { quotes?: { USD?: { price?: number } } };
        return j.quotes?.USD?.price ?? NaN;
      }],
    ];
    for (const [source, get] of sources) {
      try {
        const usd = await get();
        if (Number.isFinite(usd) && usd > 0) {
          this.info = { usdPerCkb: usd, source, at: Date.now() };
          return;
        }
      } catch (e) {
        this.log(`rate ${source} failed: ${String(e)}`);
      }
    }
  }

  start() {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), 60_000);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  quote(cents: number): bigint {
    // A quote older than 15 minutes is refused rather than guessed.
    if (!this.info || Date.now() - this.info.at > 15 * 60_000) throw new Error('rate unavailable');
    const ckb = cents / 100 / this.info.usdPerCkb;
    return BigInt(Math.ceil(ckb * SHANNONS));
  }
}

export const shannonsToCkb = (s: bigint | string) => Number(BigInt(s)) / SHANNONS;
