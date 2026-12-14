#!/usr/bin/env node
// Runs real gifts against the live Groundling server on Fiber testnet and checks every claim we make:
//   1. gifts that land are settled, and sha256(preimage) === payment_hash
//   2. a gift that cannot land (a second shield while one is up) is refunded,
//      its preimage is never revealed, and the payer's payment fails back
//   3. timings: invoice cut -> payment held -> effect landed -> settled
// Usage: node scripts/verify-live.mjs [apiBase] [room]
// Writes results/live-run-<timestamp>.json and results/latest.json. No dependencies, Node 18+.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';

const API = process.argv[2] ?? process.env.GROUNDLING_API ?? 'https://api.136-85-58-185.sslip.io';
const ROOM = process.argv[3] ?? 'arena';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, body) {
  const res = await fetch(API + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${json.message ?? ''}`);
  return json;
}

async function untilTerminal(id, timeoutMs = 20_000) {
  const t0 = Date.now();
  for (;;) {
    const r = await call(`/api/gifts/${id}`);
    const g = r.gift;
    const payerDone = !r.payerSide || ['Success', 'Failed'].includes(r.payerSide.status);
    if (['settled', 'refunded', 'expired'].includes(g.state) && payerDone) return r;
    if (Date.now() - t0 > timeoutMs) throw new Error(`gift ${id} stuck in ${g.state}`);
    await sleep(150);
  }
}

const sha256 = (hex) => '0x' + createHash('sha256').update(Buffer.from(hex.replace(/^0x/, ''), 'hex')).digest('hex');

async function waitForPlay() {
  for (let i = 0; i < 30; i++) {
    const r = await call(`/api/rooms/${ROOM}`);
    // the rooms endpoint has no game clock; a probe tells us if the round is between rounds
    if (!r.room.paused) return;
    await sleep(1000);
  }
}

async function main() {
  console.log(`Groundling live check against ${API}, room "${ROOM}"`);
  await waitForPlay();
  const wallet = await call('/api/guest', { lane: 'testnet', name: 'verify-live' });
  console.log(`guest wallet ${wallet.id}: ${Number(BigInt(wallet.available)) / 1e8} CKB`);

  const plan = ['swarm', 'shield', 'shield', 'swarm', 'meteor', 'overclock', 'swarm', 'brute'];
  const rows = [];
  for (const effect of plan) {
    let gift;
    try {
      gift = await call(`/api/rooms/${ROOM}/gifts`, { effect, name: 'verify-live', payWith: 'guest', sessionId: wallet.id });
    } catch (e) {
      // between rounds the server refuses to cut an invoice at all; wait and retry once
      if (/round/i.test(String(e.message))) {
        await sleep(11_000);
        gift = await call(`/api/rooms/${ROOM}/gifts`, { effect, name: 'verify-live', payWith: 'guest', sessionId: wallet.id });
      } else throw e;
    }
    const r = await untilTerminal(gift.id);
    const g = r.gift;
    const row = {
      effect,
      id: g.id,
      state: g.state,
      refundReason: g.refundReason ?? null,
      payer: r.payerSide?.status ?? null,
      payerError: r.payerSide?.error ?? null,
      heldMs: g.heldAt ? g.heldAt - g.createdAt : null,
      landMs: g.landedAt && g.heldAt ? g.landedAt - g.heldAt : null,
      settleMs: g.settledAt && g.landedAt ? g.settledAt - g.landedAt : null,
      preimageRevealed: Boolean(g.preimage),
      preimageMatches: g.preimage ? sha256(g.preimage) === g.paymentHash : null,
      hops: r.payerSide?.hops?.length ?? null,
      receipt: `/r/${g.id}`,
    };
    rows.push(row);
    console.log(`${effect.padEnd(10)} ${row.state.padEnd(9)} held ${String(row.heldMs).padStart(4)} ms · land ${String(row.landMs ?? '-').padStart(4)} ms · settle ${String(row.settleMs ?? '-').padStart(3)} ms · payer ${row.payer}${row.refundReason ? ` · ${row.refundReason}` : ''}`);
    await sleep(effect === 'shield' ? 200 : 600); // the second shield is sent while the first is still up
  }

  const settled = rows.filter((r) => r.state === 'settled');
  const refunded = rows.filter((r) => r.state === 'refunded');
  const checks = {
    everySettledPreimageMatches: settled.every((r) => r.preimageMatches === true),
    everySettledPayerSucceeded: settled.every((r) => r.payer === 'Success'),
    noRefundRevealsPreimage: refunded.every((r) => !r.preimageRevealed),
    everyRefundFailedBackToPayer: refunded.every((r) => r.payer === 'Failed'),
    negativeControlRefunded: rows.filter((r) => r.effect === 'shield').some((r) => r.state === 'refunded' && r.refundReason === 'already_active'),
  };
  const pct = (xs, p) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] : null);
  const nonMeteor = settled.filter((r) => r.effect !== 'meteor');
  const summary = {
    api: API,
    room: ROOM,
    at: new Date().toISOString(),
    gifts: rows.length,
    settled: settled.length,
    refunded: refunded.length,
    heldMs: { p50: pct(rows.map((r) => r.heldMs).filter((x) => x !== null), 50), max: Math.max(...rows.map((r) => r.heldMs ?? 0)) },
    settleMs: { p50: pct(settled.map((r) => r.settleMs), 50), max: Math.max(...settled.map((r) => r.settleMs ?? 0)) },
    tapToSettledMs: { p50: pct(nonMeteor.map((r) => r.heldMs + r.landMs + r.settleMs), 50) },
    checks,
    passed: Object.values(checks).every(Boolean),
  };
  mkdirSync('results', { recursive: true });
  const stamp = summary.at.replace(/[:.]/g, '-');
  writeFileSync(`results/live-run-${stamp}.json`, JSON.stringify({ summary, rows }, null, 2));
  writeFileSync('results/latest.json', JSON.stringify({ summary, rows }, null, 2));
  console.log('\nchecks:');
  for (const [k, v] of Object.entries(checks)) console.log(`  ${v ? 'PASS' : 'FAIL'}  ${k}`);
  console.log(`\nheld p50 ${summary.heldMs.p50} ms · settle p50 ${summary.settleMs.p50} ms · tap→settled p50 ${summary.tapToSettledMs.p50} ms`);
  console.log(summary.passed ? '\nALL CHECKS PASSED' : '\nSOME CHECKS FAILED');
  process.exit(summary.passed ? 0 : 1);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(2);
});
