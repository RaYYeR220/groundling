import { randomBytes } from 'node:crypto';
import type { EffectDef, Lane, RoomPublic } from '@groundling/protocol';
import { CORE_SIEGE_EFFECTS } from '@groundling/protocol';
import type { GameAdapter, InvoiceBackend, RoomRuntime } from './engine.js';
import { FiberRpc } from './fiber/rpc.js';
import { assertPublicHttpsUrl } from './fiber/publicOnly.js';
import { CoreSiege } from './game/coreSiege.js';
import { RemoteGame } from './sdkGame.js';
import type { RoomRow, Store } from './store.js';

export interface LaneNodes {
  studio: FiberRpc;
  studioPubkey: string;
  devPubkey?: string;
}

export class FiberInvoices implements InvoiceBackend {
  constructor(
    private readonly rpc: FiberRpc,
    readonly pubkey: string,
    private readonly mainnet: boolean,
  ) {}
  async newHoldInvoice(p: { amount: bigint; paymentHash: string; description: string; expirySec: number }) {
    const r = await this.rpc.newHoldInvoice({ ...p, mainnet: this.mainnet });
    return r.invoice_address;
  }
  async status(h: string) {
    return (await this.rpc.getInvoice(h)).status;
  }
  async settle(h: string, preimage: string) {
    await this.rpc.settleInvoice(h, preimage);
  }
  async cancel(h: string) {
    await this.rpc.cancelInvoice(h);
  }
}

export interface LiveRoom {
  row: RoomRow;
  runtime: RoomRuntime;
  game: GameAdapter;
  siege?: CoreSiege;
  remote?: RemoteGame;
  sdkEffects?: EffectDef[];
}

export class Rooms {
  private live = new Map<string, LiveRoom>();

  constructor(
    private readonly store: Store,
    private readonly lanes: Partial<Record<Lane, LaneNodes>>,
  ) {}

  get(id: string) {
    return this.live.get(id);
  }
  all() {
    return [...this.live.values()];
  }

  /** Bring every stored room to life (games, invoice backends). */
  async boot(onSiege: (room: LiveRoom) => void) {
    for (const row of this.store.rooms()) {
      try {
        const lr = await this.materialize(row);
        this.live.set(row.id, lr);
        if (lr.siege) onSiege(lr);
      } catch (e) {
        console.error(`room ${row.id} failed to boot`, e);
      }
    }
  }

  async create(
    input: { id?: string; title: string; streamer: string; lane: Lane; game: 'core-siege' | 'sdk'; custody: 'hosted' | 'own-node'; rpcUrl?: string; rpcToken?: string; devSharePct?: number; sdkWatchUrl?: string; ownerKey?: string },
    onSiege: (room: LiveRoom) => void,
  ) {
    const id = input.id ?? randomBytes(4).toString('hex');
    const row: RoomRow = {
      id,
      title: input.title,
      streamer: input.streamer,
      lane: input.lane,
      game: input.game,
      custody: input.custody,
      owner_key: input.ownerKey ?? randomBytes(18).toString('base64url'),
      paused: 0,
      rpc_url: input.rpcUrl ?? null,
      rpc_token: input.rpcToken ?? null,
      prices: null,
      dev_share_pct: input.devSharePct ?? 10,
      sdk_key: input.game === 'sdk' ? randomBytes(12).toString('base64url') : null,
      sdk_watch_url: input.sdkWatchUrl ?? null,
      created_at: Date.now(),
    };
    const lr = await this.materialize(row); // validates the node before we persist
    this.store.insertRoom(row);
    this.live.set(id, lr);
    if (lr.siege) onSiege(lr);
    return lr;
  }

  private async materialize(row: RoomRow): Promise<LiveRoom> {
    const lane = this.lanes[row.lane];
    if (!lane) throw new Error(`lane ${row.lane} not configured`);
    let backend: InvoiceBackend;
    if (row.custody === 'own-node') {
      if (!row.rpc_url) throw new Error('own-node room without rpc url');
      assertPublicHttpsUrl(row.rpc_url);
      const rpc = new FiberRpc({ url: row.rpc_url, token: row.rpc_token ?? undefined, untrusted: true });
      // An invoice-scoped token cannot call node_info, so we learn the pubkey from a probe invoice.
      const probe = await rpc.newInvoice({ amount: 1n, description: 'Groundling connection check', expirySec: 60, mainnet: row.lane === 'mainnet' });
      const attrs = (probe.invoice as unknown as { data?: { attrs?: Record<string, unknown>[] } }).data?.attrs ?? [];
      const pk = attrs.map((a) => a.payee_public_key ?? a.PayeePublicKey).find((v) => typeof v === 'string');
      const pubkey = typeof pk === 'string' ? pk : 'own-node';
      await rpc.cancelInvoice(probe.invoice.data.payment_hash).catch(() => {});
      backend = new FiberInvoices(rpc, pubkey, row.lane === 'mainnet');
    } else {
      backend = new FiberInvoices(lane.studio, lane.studioPubkey, row.lane === 'mainnet');
    }

    let game: GameAdapter;
    let siege: CoreSiege | undefined;
    let remote: RemoteGame | undefined;
    let sdkEffects: EffectDef[] | undefined;
    if (row.game === 'core-siege') {
      siege = new CoreSiege();
      game = siege;
    } else {
      remote = new RemoteGame();
      game = remote;
      sdkEffects = row.prices ? (JSON.parse(row.prices) as { effects?: EffectDef[] }).effects : undefined;
    }

    const lr: LiveRoom = { row, game, siege, remote, sdkEffects, runtime: undefined as unknown as RoomRuntime };
    const studio = lane.studio;
    const devPubkey = lane.devPubkey;
    lr.runtime = {
      id: row.id,
      lane: row.lane,
      paused: () => lr.row.paused === 1,
      backend,
      game,
      effects: () => this.effects(lr),
      devShare:
        row.custody === 'hosted' && devPubkey && row.dev_share_pct > 0
          ? {
              pct: row.dev_share_pct,
              pay: async (amount, giftId) => {
                const r = await studio.sendPayment({ targetPubkey: devPubkey, amount, keysend: true, timeoutSec: 60, customRecords: { '0x10': '0x' + Buffer.from(giftId).toString('hex') } });
                if (r.status === 'Failed') throw new Error(r.failed_error ?? 'dev share failed');
              },
            }
          : undefined,
    };
    return lr;
  }

  effects(lr: LiveRoom): EffectDef[] {
    if (lr.row.game === 'sdk') return lr.sdkEffects ?? [];
    const overrides = lr.row.prices ? (JSON.parse(lr.row.prices) as Record<string, number>) : {};
    return CORE_SIEGE_EFFECTS.map((e) => ({ ...e, priceCents: overrides[e.id] ?? e.priceCents }));
  }

  setSdkEffects(lr: LiveRoom, effects: EffectDef[]) {
    lr.sdkEffects = effects;
    const prices = JSON.stringify({ effects });
    lr.row.prices = prices;
    this.store.updateRoom(lr.row.id, { prices });
  }

  setPrices(lr: LiveRoom, prices: Record<string, number>) {
    const json = JSON.stringify(prices);
    lr.row.prices = json;
    this.store.updateRoom(lr.row.id, { prices: json });
  }

  setPaused(lr: LiveRoom, paused: boolean) {
    lr.row.paused = paused ? 1 : 0;
    this.store.updateRoom(lr.row.id, { paused: lr.row.paused });
  }

  toPublic(lr: LiveRoom): RoomPublic {
    return {
      id: lr.row.id,
      title: lr.row.title,
      streamer: lr.row.streamer,
      lane: lr.row.lane,
      game: lr.row.game,
      custody: lr.row.custody,
      paused: lr.row.paused === 1,
      receiverPubkey: lr.runtime.backend.pubkey,
      effects: this.effects(lr),
      devSharePct: lr.runtime.devShare?.pct ?? 0,
      sdkWatchUrl: lr.row.sdk_watch_url ?? undefined,
    };
  }
}
