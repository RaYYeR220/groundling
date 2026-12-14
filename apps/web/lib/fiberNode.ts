import type { Channel, CredentialProvider, FiberBrowserNode, FiberWasmFactory, Script } from '@fiber-pay/sdk/browser';
import { ApiError, api } from './api';

export const HUB = {
  pubkey: '02d9f5f132f7db665cbdf8b180d0580a4ce87e57afa0a23d4e2fc6c5e66ce11954',
  address: '/dns4/hub.136-85-58-185.sslip.io/tcp/443/wss/p2p/Qmbfk3qXv8HhnBCKSxUgbL8Tfm9cd3gUeJpmVcUh7JHTWB',
};
export const CKB_RPC = 'https://testnet.ckbapp.dev/';
export const CHANNEL_CKB = 1000n;
export const SHANNONS = 100_000_000n;

const PROFILE_KEY = 'gl.fiber.node';

export type CredentialKind = 'passkey' | 'password';

export interface NodeProfile {
  id: string;
  kind: CredentialKind;
  check: string;
  pubkey?: string;
  address?: string;
  createdAt: number;
}

export function loadProfile(): NodeProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? (JSON.parse(raw) as NodeProfile) : null;
  } catch {
    return null;
  }
}

export function saveProfile(p: NodeProfile) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
}

export function forgetProfile() {
  localStorage.removeItem(PROFILE_KEY);
}

export const hex = (n: bigint) => `0x${n.toString(16)}` as `0x${string}`;
export const noPrefix = (k: string) => k.replace(/^0x/, '').toLowerCase();
export const samePubkey = (a?: string, b?: string) => !!a && !!b && noPrefix(a) === noPrefix(b);

async function sha256Hex(bytes: Uint8Array) {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A short fingerprint of the node key, so a wrong password can't open the saved node under another identity. */
export async function keyCheck(credential: CredentialProvider) {
  return (await sha256Hex(await credential.getFiberKeyPair())).slice(0, 16);
}

/**
 * @fiber-pay/sdk 0.3.x writes the Fiber v0.9 testnet ckb-auth cell dep into the node config.
 * Fiber v0.10.1 (what our hub and studio nodes run) uses a redeployed ckb-auth, so swap it
 * before the WASM node reads the config, the same patch the fiber.world starters apply.
 */
const OBSOLETE_AUTH_TX = '0x5a5288769cecde6451cb5d301416c297a6da43dc3ac2f3253542b4082478b19b';
const TESTNET_AUTH_TX = '0x12c569a258dd9c5bd99f632bb8314b1263b90921ba31496467580d6b79dd14a7';

async function testnetFactory(): Promise<FiberWasmFactory> {
  const { Fiber } = await import('@nervosnetwork/fiber-js');
  return () => {
    const fiber = new Fiber();
    return {
      start: (config, ...rest) => fiber.start(/chain:\s*testnet\b/.test(config) ? config.replaceAll(OBSOLETE_AUTH_TX, TESTNET_AUTH_TX) : config, ...rest),
      stop: () => fiber.stop(),
      invokeCommand: (name, args) => fiber.invokeCommand(name, args),
    };
  };
}

export async function passkeyStatus() {
  const { PasskeyCredentialProvider } = await import('@fiber-pay/sdk/browser');
  return PasskeyCredentialProvider.getSupportStatus();
}

/** Unlock (or create) the credential for this profile. Returns the unlocked provider and its key check. */
export async function unlockCredential(p: { id: string; kind: CredentialKind; password?: string; create: boolean }) {
  const sdk = await import('@fiber-pay/sdk/browser');
  let credential: CredentialProvider;
  if (p.kind === 'passkey') {
    const pk = new sdk.PasskeyCredentialProvider(p.id);
    if (p.create) await pk.register('Groundling browser node');
    else await pk.unlock();
    credential = pk;
  } else {
    if (!p.password) throw new Error('Enter a password.');
    const pw = new sdk.PasswordCredentialProvider(p.id);
    await pw.unlock({ password: p.password });
    credential = pw;
  }
  return { credential, check: await keyCheck(credential) };
}

/** Only one tab may run a given node: two WASM nodes on one IndexedDB store would corrupt it. */
export function holdTabLock(id: string): Promise<() => void> {
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((resolve, reject) => {
    void navigator.locks
      .request(`groundling-fiber-node-${id}`, { ifAvailable: true }, (lock) => {
        if (!lock) {
          reject(new Error('This node is already running in another tab. Close that tab, then try again here.'));
          return;
        }
        return new Promise<void>((done) => resolve(done));
      })
      .catch(reject);
  });
}

export async function startNode(id: string, credential: CredentialProvider) {
  const { FiberBrowserNode } = await import('@fiber-pay/sdk/browser');
  const node = new FiberBrowserNode({
    network: 'testnet',
    credential,
    wasmFactory: await testnetFactory(),
    nodeConfig: { bootnodes: [HUB.address], ckbRpcUrl: CKB_RPC, logLevel: 'info', databasePrefix: `/groundling-${id}` },
  });
  const info = await node.start();
  return { node, info };
}

export async function nodeAddress(script: Script) {
  const { scriptToAddress } = await import('@fiber-pay/sdk/browser');
  return scriptToAddress(script, 'testnet');
}

async function ckbRpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(CKB_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(12_000),
  });
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (!res.ok || body.error) throw new Error(body.error?.message ?? `CKB RPC ${res.status}`);
  return body.result as T;
}

export async function onchainBalance(lock: Script) {
  const r = await ckbRpc<{ capacity: string } | null>('get_cells_capacity', [{ script: lock, script_type: 'lock' }]);
  return r ? BigInt(r.capacity) : 0n;
}

export type TxSeen = { status: 'unknown' | 'pending' | 'proposed' | 'committed'; confirmations: number };

/** Where a transaction is: not seen yet, in the mempool, or committed with N confirmations. */
export async function txSeen(txHash: string): Promise<TxSeen> {
  const [tx, tip] = await Promise.all([
    ckbRpc<{ tx_status: { status: string; block_number: string | null } } | null>('get_transaction', [txHash]),
    ckbRpc<string>('get_tip_block_number', []),
  ]);
  const status = tx?.tx_status.status;
  if (status === 'committed' && tx?.tx_status.block_number) return { status, confirmations: Number(BigInt(tip) - BigInt(tx.tx_status.block_number)) + 1 };
  if (status === 'pending' || status === 'proposed') return { status, confirmations: 0 };
  return { status: 'unknown', confirmations: 0 };
}

export type FaucetResult = { ok: boolean; amountCkb: number; via: 'groundling' | 'nervos' };

/** Ask our server to relay a Pudge faucet claim; if the relay isn't deployed, claim directly. */
export async function claimFaucet(address: string): Promise<FaucetResult> {
  try {
    const r = await api<{ ok: boolean; amountCkb: number }>('/api/faucet', { method: 'POST', json: { address } });
    return { ...r, via: 'groundling' };
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
  }
  const res = await fetch('https://faucet-api.nervos.org/claim_events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ claim_event: { address_hash: address, amount: '10000' } }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { errors?: { detail?: string }[]; message?: string };
    throw new Error(body.errors?.[0]?.detail ?? body.message ?? `The Nervos faucet refused this claim (HTTP ${res.status}).`);
  }
  return { ok: true, amountCkb: 10000, via: 'nervos' };
}

export function stateName(c: Pick<Channel, 'state'>) {
  return String(c.state.state_name).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}

export const OPENING_STEPS: { state: string; label: string }[] = [
  { state: 'NEGOTIATING_FUNDING', label: 'Agreeing on channel terms with the hub' },
  { state: 'COLLABORATING_FUNDING_TX', label: 'Building the funding transaction together' },
  { state: 'SIGNING_COMMITMENT', label: 'Signing the first commitment' },
  { state: 'AWAITING_TX_SIGNATURES', label: 'Exchanging funding signatures and broadcasting' },
  { state: 'AWAITING_CHANNEL_READY', label: 'Funding transaction confirmed, hub and node marking the channel ready' },
  { state: 'CHANNEL_READY', label: 'Channel ready: payments can flow' },
];

export function fundingTx(c: Channel): string | null {
  const op = c.channel_outpoint as unknown;
  if (!op) return null;
  if (typeof op === 'string') return op.length >= 66 ? op.slice(0, 66) : null;
  return (op as { tx_hash?: string }).tx_hash ?? null;
}

export function hubChannels(channels: Channel[]) {
  return channels.filter((c) => samePubkey(c.pubkey, HUB.pubkey) && !['CLOSED', 'SHUTTING_DOWN'].includes(stateName(c)));
}

export async function connectHub(node: FiberBrowserNode) {
  const connected = async () => (await node.listPeers()).peers.some((p) => samePubkey(p.pubkey, HUB.pubkey));
  if (await connected()) return;
  await node.connectPeer({ address: HUB.address });
  for (let i = 0; i < 20; i++) {
    if (await connected()) return;
    await new Promise((r) => setTimeout(r, 600));
  }
  throw new Error('The node is running, but the hub did not finish the handshake. Check your connection and try again.');
}

export type RouteCheck = { ok: true; fee: bigint; trampoline: boolean } | { ok: false; retry: boolean; error: string };

const ROUTE_NOT_YET = /no path found|outbound liquidity|Failed to build route|not ready|disabled/i;

/**
 * Dry-run the payment before the real one. Right after start-up the node is still pulling channel
 * updates from the hub, so pathfinding can fail for a few seconds; if the direct route stays
 * unknown (allowTrampoline), let the hub find the rest of the way (trampoline routing).
 */
export async function checkRoute(node: FiberBrowserNode, invoice: string, allowTrampoline: boolean): Promise<RouteCheck> {
  try {
    const r = await node.sendPayment({ invoice, dry_run: true });
    return { ok: true, fee: BigInt(r.fee), trampoline: false };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (!ROUTE_NOT_YET.test(error)) return { ok: false, retry: false, error };
    if (!allowTrampoline) return { ok: false, retry: true, error };
    try {
      const r = await node.sendPayment({ invoice, dry_run: true, trampoline_hops: [`0x${HUB.pubkey}`] });
      return { ok: true, fee: BigInt(r.fee), trampoline: true };
    } catch {
      return { ok: false, retry: true, error };
    }
  }
}

/** Fiber RPC errors arrive wrapped ("WASM RPC error: ErrorObject { … message: \"…\" }"); keep the message. */
export function rpcMessage(e: unknown) {
  const raw = e instanceof Error ? e.message : String(e);
  const m = raw.match(/message: "([^"]+)"/);
  return (m ? m[1] : raw).replace(/^Failed to start browser node: /, '');
}
