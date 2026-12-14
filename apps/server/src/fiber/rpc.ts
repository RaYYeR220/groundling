// Minimal typed JSON-RPC client for a Fiber node (fnn v0.10.x).
// Numbers on the wire are 0x-prefixed hex strings.
import { fetch as guardedFetch } from 'undici';
import { publicOnlyAgent } from './publicOnly.js';

export type InvoiceStatus = 'Open' | 'Received' | 'Paid' | 'Cancelled' | 'Expired';
export type PaymentStatus = 'Created' | 'Inflight' | 'Success' | 'Failed';

export interface FiberEndpoint {
  url: string;
  /** Biscuit token for nodes that enforce RPC auth (a streamer's own node). */
  token?: string;
  /** Streamer-supplied URL: only public addresses may be dialled. */
  untrusted?: boolean;
}

export class FiberRpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: number | undefined,
    message: string,
  ) {
    super(`${method}: ${message}`);
  }
}

export const hex = (n: bigint | number): string => '0x' + BigInt(n).toString(16);
export const big = (h: string | undefined | null): bigint => (h ? BigInt(h) : 0n);

export interface NodeInfo {
  version: string;
  pubkey: string;
  node_name: string;
  addresses: string[];
}

export interface Channel {
  channel_id: string;
  pubkey: string;
  state: { state_name: string; state_flags?: string };
  local_balance: string;
  remote_balance: string;
  offered_tlc_balance: string;
  received_tlc_balance: string;
  is_public: boolean;
  channel_outpoint: string | null;
}

export interface PaymentResult {
  payment_hash: string;
  payment_preimage?: string | null;
  status: PaymentStatus;
  failed_error?: string | null;
  fee: string;
  created_at: string;
  last_updated_at: string;
  routers?: { nodes: { pubkey: string; amount: string; channel_outpoint: string }[] }[];
}

export class FiberRpc {
  private seq = 0;
  constructor(
    readonly endpoint: FiberEndpoint,
    private readonly timeoutMs = 10_000,
  ) {}

  async call<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.endpoint.token) headers.authorization = `Bearer ${this.endpoint.token}`;
    const init = {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: ++this.seq, jsonrpc: '2.0', method, params: params ? [params] : [] }),
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'error' as const,
    };
    const res = this.endpoint.untrusted
      ? await guardedFetch(this.endpoint.url, { ...init, dispatcher: publicOnlyAgent })
      : await fetch(this.endpoint.url, init);
    if (!res.ok) throw new FiberRpcError(method, res.status, `HTTP ${res.status}`);
    const body = (await res.json()) as { result?: T; error?: { code?: number; message?: string } };
    if (body.error) throw new FiberRpcError(method, body.error.code, body.error.message ?? 'unknown error');
    return body.result as T;
  }

  nodeInfo() {
    return this.call<NodeInfo>('node_info');
  }

  newHoldInvoice(p: { amount: bigint; paymentHash: string; description: string; expirySec: number; mainnet: boolean }) {
    return this.call<{ invoice_address: string }>('new_invoice', {
      amount: hex(p.amount),
      currency: p.mainnet ? 'Fibb' : 'Fibt',
      description: p.description,
      payment_hash: p.paymentHash,
      hash_algorithm: 'sha256',
      expiry: hex(p.expirySec),
    });
  }

  newInvoice(p: { amount: bigint; description: string; expirySec: number; mainnet: boolean }) {
    return this.call<{ invoice_address: string; invoice: { data: { payment_hash: string } } }>('new_invoice', {
      amount: hex(p.amount),
      currency: p.mainnet ? 'Fibb' : 'Fibt',
      description: p.description,
      hash_algorithm: 'sha256',
      expiry: hex(p.expirySec),
    });
  }

  getInvoice(paymentHash: string) {
    return this.call<{ status: InvoiceStatus; invoice_address: string }>('get_invoice', { payment_hash: paymentHash });
  }

  parseInvoice(invoice: string) {
    return this.call<{ invoice: { amount?: string; currency: string; data: { payment_hash: string; timestamp: string } } }>(
      'parse_invoice',
      { invoice },
    );
  }

  settleInvoice(paymentHash: string, preimage: string) {
    return this.call<null>('settle_invoice', { payment_hash: paymentHash, payment_preimage: preimage });
  }

  cancelInvoice(paymentHash: string) {
    return this.call<{ status: InvoiceStatus }>('cancel_invoice', { payment_hash: paymentHash });
  }

  sendPayment(p: { invoice?: string; targetPubkey?: string; amount?: bigint; keysend?: boolean; timeoutSec?: number; maxFeeRate?: number; customRecords?: Record<string, string> }) {
    return this.call<PaymentResult>('send_payment', {
      invoice: p.invoice,
      target_pubkey: p.targetPubkey,
      amount: p.amount === undefined ? undefined : hex(p.amount),
      keysend: p.keysend,
      timeout: hex(p.timeoutSec ?? 60),
      max_fee_rate: p.maxFeeRate === undefined ? undefined : hex(p.maxFeeRate),
      custom_records: p.customRecords,
    });
  }

  getPayment(paymentHash: string) {
    return this.call<PaymentResult>('get_payment', { payment_hash: paymentHash });
  }

  listChannels(pubkey?: string) {
    return this.call<{ channels: Channel[] }>('list_channels', pubkey ? { pubkey } : {});
  }
}
