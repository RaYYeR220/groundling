import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { Lane } from '@groundling/protocol';
import { registerApi } from './api.js';
import { GiftEngine } from './engine.js';
import { FiberRpc } from './fiber/rpc.js';
import { type GuestLaneConfig, GuestWallets } from './guest.js';
import { LiveRate } from './rate.js';
import { type LaneNodes, type LiveRoom, Rooms } from './rooms.js';
import { Store } from './store.js';

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`missing env ${k}`);
  return v;
};
const opt = (k: string) => process.env[k] || undefined;

async function main() {
  const store = new Store(env('DB_PATH', './groundling.db'));
  const rate = new LiveRate((m) => console.warn(m));
  rate.start();

  const lanes: Partial<Record<Lane, LaneNodes>> = {};
  const guestNodes: Partial<Record<Lane, FiberRpc>> = {};
  const studioNodes: Partial<Record<Lane, FiberRpc>> = {};
  const hubPubkeys: Partial<Record<Lane, string>> = {};
  const guestPubkeys: Partial<Record<Lane, string>> = {};
  const guestCfg: Partial<Record<Lane, GuestLaneConfig>> = {};

  for (const lane of ['testnet', 'mainnet'] as Lane[]) {
    const P = lane === 'testnet' ? 'TESTNET' : 'MAINNET';
    const studioUrl = opt(`${P}_STUDIO_RPC`);
    if (!studioUrl) continue;
    const studio = new FiberRpc({ url: studioUrl });
    const info = await studio.nodeInfo();
    lanes[lane] = { studio, studioPubkey: info.pubkey, devPubkey: opt(`${P}_DEV_PUBKEY`) };
    studioNodes[lane] = studio;
    hubPubkeys[lane] = opt(`${P}_HUB_PUBKEY`);
    const guestUrl = opt(`${P}_GUEST_RPC`);
    if (guestUrl) {
      const g = new FiberRpc({ url: guestUrl });
      guestNodes[lane] = g;
      guestPubkeys[lane] = (await g.nodeInfo()).pubkey;
      guestCfg[lane] = {
        node: g,
        budgetCents: Number(env(`${P}_GUEST_BUDGET_CENTS`, lane === 'testnet' ? '60' : '6')),
        perIpPerHour: Number(env(`${P}_GUEST_PER_IP_HOUR`, lane === 'testnet' ? '6' : '2')),
        perDay: Number(env(`${P}_GUEST_PER_DAY`, lane === 'testnet' ? '400' : '60')),
      };
    }
    console.log(`lane ${lane}: studio ${info.pubkey}`);
  }

  // wait for a first price so the first gift does not fail
  for (let i = 0; i < 20 && !rate.current; i++) await new Promise((r) => setTimeout(r, 250));

  const rooms = new Rooms(store, lanes);
  const guest = new GuestWallets(store, guestCfg, (c) => rate.quote(c));
  const engine = new GiftEngine({
    store,
    rooms: (id) => rooms.get(id)?.runtime,
    rate,
    guest,
    log: (m, x) => console.warn(m, x ?? ''),
  });

  const sieges: LiveRoom[] = [];
  await rooms.boot((lr) => sieges.push(lr));

  // demo rooms
  const demoKey = env('DEMO_OWNER_KEY');
  const demo = new Set<string>();
  const seed = async (spec: Parameters<Rooms['create']>[0], ownerKey = demoKey) => {
    if (ownerKey === demoKey) demo.add(spec.id!);
    const existing = rooms.get(spec.id!);
    if (existing) {
      // keep stored owner keys in line with config (rotates the mainnet key if it ever changes)
      if (existing.row.owner_key !== ownerKey) {
        existing.row.owner_key = ownerKey;
        store.updateRoom(spec.id!, { owner_key: ownerKey });
      }
      return;
    }
    try {
      await rooms.create({ ...spec, ownerKey }, (lr) => sieges.push(lr));
    } catch (e) {
      console.error(`demo room ${spec.id} not created`, e);
    }
  };
  if (lanes.testnet) {
    await seed({ id: 'arena', title: 'Core Siege — the always-on arena', streamer: 'Groundling', lane: 'testnet', game: 'core-siege', custody: 'hosted' });
    await seed({ id: 'sandbox', title: 'SDK sandbox — a third-party game', streamer: 'Pixel Pond', lane: 'testnet', game: 'sdk', custody: 'hosted', devSharePct: 0, sdkWatchUrl: opt('SANDBOX_WATCH_URL') });
    const ownUrl = opt('OWN_NODE_RPC');
    if (ownUrl) await seed({ id: 'own-node', title: 'Core Siege — on the streamer’s own node', streamer: 'Rin', lane: 'testnet', game: 'core-siege', custody: 'own-node', rpcUrl: ownUrl, rpcToken: opt('OWN_NODE_TOKEN') });
  }
  // the mainnet room is never controlled by the public demo key
  if (lanes.mainnet && env('MAINNET_OWNER_KEY') === demoKey) throw new Error('MAINNET_OWNER_KEY must differ from DEMO_OWNER_KEY');
  if (lanes.mainnet) await seed({ id: 'mainnet', title: 'Core Siege — real CKB on mainnet', streamer: 'Groundling', lane: 'mainnet', game: 'core-siege', custody: 'hosted', devSharePct: 0 }, env('MAINNET_OWNER_KEY'));

  await engine.recover();
  engine.start();
  setInterval(() => void engine.payDevShares(), 5000);

  const app = Fastify({ logger: { level: 'warn' }, trustProxy: '127.0.0.1' });
  await app.register(cors, { origin: (opt('CORS_ORIGINS') ?? '*').split(',') });
  await app.register(websocket);
  registerApi(app, { store, rooms, engine, guest, rate, guestNodes, studioNodes, hubPubkeys, guestPubkeys, demoRoomIds: demo, demoKey });
  await app.listen({ port: Number(env('PORT', '8787')), host: env('HOST', '127.0.0.1') });
  console.log(`groundling server on :${env('PORT', '8787')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
