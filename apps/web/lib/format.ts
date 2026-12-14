import type { GiftPublic, RateInfo } from '@groundling/protocol';
import { REFUND_COPY } from '@groundling/protocol';

export const ckb = (shannons: string | bigint | number) => Number(BigInt(shannons)) / 1e8;

export function fmtCkb(shannons: string | bigint | number, digits = 2) {
  const v = ckb(shannons);
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtUsd(cents: number) {
  if (cents < 100) return `${cents}¢`;
  return `$${(cents / 100).toFixed(2)}`;
}

export function usdOf(shannons: string, rate: RateInfo | null) {
  if (!rate) return null;
  return ckb(shannons) * rate.usdPerCkb;
}

export function fmtUsdExact(usd: number | null) {
  if (usd === null) return '—';
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

export const short = (h?: string, n = 6) => (h ? `${h.slice(0, 2 + n)}…${h.slice(-4)}` : '');

export function stateText(g: GiftPublic) {
  switch (g.state) {
    case 'invoiced':
      return g.payer === 'external' ? 'waiting for payment' : 'paying';
    case 'held':
      return 'held · waiting to land';
    case 'landed':
      return 'landed · settling';
    case 'settled':
      return g.heldAt && g.settledAt ? `settled · ${g.settledAt - (g.landedAt ?? g.heldAt)} ms after landing` : 'settled';
    case 'refunded':
      return `refunded · ${g.refundReason ? REFUND_COPY[g.refundReason].toLowerCase() : 'cancelled'}`;
    case 'expired':
      return 'expired · never paid';
  }
}

export function clock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export const EXPLORER = {
  testnet: 'https://testnet.explorer.nervos.org',
  mainnet: 'https://explorer.nervos.org',
};
