'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Channel, CredentialProvider, FiberBrowserNode, Script } from '@fiber-pay/sdk/browser';
import type { GiftPublic } from '@groundling/protocol';
import { REFUND_COPY, TERMINAL_STATES } from '@groundling/protocol';
import { api } from '@/lib/api';
import {
  CHANNEL_CKB,
  HUB,
  OPENING_STEPS,
  SHANNONS,
  checkRoute,
  claimFaucet,
  connectHub,
  forgetProfile,
  fundingTx,
  hex,
  holdTabLock,
  hubChannels,
  loadProfile,
  nodeAddress,
  onchainBalance,
  passkeyStatus,
  rpcMessage,
  saveProfile,
  stateName,
  startNode,
  txSeen,
  unlockCredential,
  type CredentialKind,
  type NodeProfile,
  type TxSeen,
} from '@/lib/fiberNode';
import { EXPLORER, fmtCkb, short, stateText } from '@/lib/format';
import { Nav } from './Nav';

type Phase = 'checking' | 'not-isolated' | 'setup' | 'locked' | 'starting' | 'running';

interface NodeView {
  pubkey: string;
  address: string;
  lock: Script;
  version: string;
}

interface Faucet {
  state: 'claiming' | 'waiting' | 'arrived' | 'error';
  at: number;
  before: bigint;
  msg?: string;
}

interface Payment {
  invoice: string;
  hash?: string;
  status: 'Sending' | 'Created' | 'Inflight' | 'Success' | 'Failed';
  t0: number;
  inflightMs?: number;
  doneMs?: number;
  error?: string;
  fee?: string;
  trampoline: boolean;
}

interface Parsed {
  amount: bigint | null;
  hash: string;
}

type Route = { state: 'checking' | 'waiting' } | { state: 'ok'; fee: bigint; trampoline: boolean } | { state: 'error'; error: string };

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const MIN_FUNDS = (CHANNEL_CKB + 70n) * SHANNONS;

function seenText(s: TxSeen | null) {
  if (!s) return '';
  if (s.status === 'committed') return `${s.confirmations} confirmation${s.confirmations === 1 ? '' : 's'}`;
  if (s.status === 'unknown') return 'not broadcast yet';
  return 'in the mempool';
}

function Copy({ value, label }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn sm"
      onClick={() =>
        navigator.clipboard.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        })
      }
    >
      {done ? 'Copied' : (label ?? 'Copy')}
    </button>
  );
}

function Line({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="row small" style={{ alignItems: 'baseline' }}>
      <span className="faint" style={{ width: 120, flex: 'none' }}>
        {k}
      </span>
      <span className="grow" style={{ minWidth: 0 }}>
        {children}
      </span>
    </div>
  );
}

function Step({ n, title, state, children }: { n: number; title: string; state: 'todo' | 'doing' | 'done' | 'failed'; children: React.ReactNode }) {
  const glyph = state === 'done' ? 'settled' : state === 'doing' ? 'held' : state === 'failed' ? 'refunded' : 'invoiced';
  return (
    <section className="panel" style={{ padding: 20, opacity: state === 'todo' ? 0.6 : 1 }}>
      <div className="row" style={{ gap: 10, marginBottom: 14 }}>
        <span className={`sg ${glyph}`} />
        <span className="kicker">
          {n} · {title}
        </span>
      </div>
      <div className="stack" style={{ gap: 12 }}>
        {children}
      </div>
    </section>
  );
}

export function Wallet({ pay: payParam, gift: giftParam }: { pay: string; gift: string }) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [profile, setProfile] = useState<NodeProfile | null>(null);
  const [passkeyOk, setPasskeyOk] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [step, setStep] = useState('');
  const [err, setErr] = useState('');
  const [view, setView] = useState<NodeView | null>(null);
  const [hubUp, setHubUp] = useState(false);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [faucet, setFaucet] = useState<Faucet | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [opening, setOpening] = useState<{ at: number; error?: string } | null>(null);
  const [openedIn, setOpenedIn] = useState<number | null>(null);
  const [seen, setSeen] = useState<TxSeen | null>(null);
  const [invoice, setInvoice] = useState(payParam);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [parseErr, setParseErr] = useState('');
  const [route, setRoute] = useState<Route | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [gift, setGift] = useState<GiftPublic | null>(null);
  const [, tick] = useState(0);

  const nodeRef = useRef<FiberBrowserNode | null>(null);
  const releaseRef = useRef<(() => void) | null>(null);

  // --- isolation check, saved profile, passkey support ---
  useEffect(() => {
    if (!window.crossOriginIsolated) {
      if (!sessionStorage.getItem('gl.coi-reload')) {
        sessionStorage.setItem('gl.coi-reload', '1');
        location.reload();
        return;
      }
      setPhase('not-isolated');
      return;
    }
    sessionStorage.removeItem('gl.coi-reload');
    const p = loadProfile();
    setProfile(p);
    setPhase(p ? 'locked' : 'setup');
    passkeyStatus().then(
      (s) => setPasskeyOk(s.supported || s.reason === 'unknown'),
      () => setPasskeyOk(false),
    );
  }, []);

  // stop the node when leaving the page
  useEffect(
    () => () => {
      const node = nodeRef.current;
      nodeRef.current = null;
      void node?.stop().finally(() => releaseRef.current?.());
    },
    [],
  );

  const hub = hubChannels(channels);
  const ready = hub.find((c) => stateName(c) === 'CHANNEL_READY') ?? null;
  const pending = ready ? null : (hub[hub.length - 1] ?? null);
  const shown = ready ?? pending;
  const fundTx = shown ? fundingTx(shown) : null;
  const payBusy = payment?.status === 'Sending' || payment?.status === 'Inflight' || payment?.status === 'Created';
  const paid = payment?.status === 'Success';

  // seconds counters
  const live = !!(faucet?.state === 'waiting' || payBusy || (opening && !ready));
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(t);
  }, [live]);

  // never let the tab close while money is moving
  const busyMoney = payBusy || (!!opening && !opening.error && !ready);
  useEffect(() => {
    if (!busyMoney) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [busyMoney]);

  // --- start / unlock ---
  async function start(kind: CredentialKind) {
    const create = !profile;
    const id = profile?.id ?? crypto.randomUUID();
    setErr('');
    setPhase('starting');
    let credential: CredentialProvider | null = null;
    try {
      releaseRef.current = await holdTabLock(id);
      setStep(kind === 'passkey' ? (create ? 'Creating a passkey for this node…' : 'Waiting for your passkey…') : 'Deriving keys from your password…');
      await new Promise((r) => setTimeout(r, 30));
      const unlocked = await unlockCredential({ id, kind, password, create });
      credential = unlocked.credential;
      if (profile && profile.check !== unlocked.check) {
        throw new Error(kind === 'password' ? 'That password opens a different node. Try again.' : 'That passkey belongs to a different node.');
      }
      setStep('Loading the Fiber node (WebAssembly, about 15 MB) and opening its database…');
      const { node, info } = await startNode(id, credential);
      nodeRef.current = node;
      node.on('error', (e) => setErr(rpcMessage(e)));
      const address = await nodeAddress(info.default_funding_lock_script);
      const next: NodeProfile = { id, kind, check: unlocked.check, pubkey: info.pubkey, address, createdAt: profile?.createdAt ?? Date.now() };
      saveProfile(next);
      setProfile(next);
      setView({ pubkey: info.pubkey, address, lock: info.default_funding_lock_script, version: info.version });
      setPassword('');
      setPhase('running');
      connectHub(node).then(
        () => setHubUp(true),
        (e) => setErr(rpcMessage(e)),
      );
    } catch (e) {
      await credential?.lock().catch(() => {});
      releaseRef.current?.();
      releaseRef.current = null;
      setPhase(profile ? 'locked' : 'setup');
      setErr(rpcMessage(e));
    } finally {
      setStep('');
    }
  }

  async function stop() {
    const node = nodeRef.current;
    nodeRef.current = null;
    setPhase('locked');
    setView(null);
    setHubUp(false);
    setChannels([]);
    setBalance(null);
    setRoute(null);
    try {
      await node?.stop();
    } finally {
      releaseRef.current?.();
      releaseRef.current = null;
    }
  }

  function startOver() {
    if (!confirm('Start a new node? The current one stays in this browser’s storage, but this page will stop opening it, so any CKB in it becomes unreachable from here.')) return;
    forgetProfile();
    setProfile(null);
    setPhase('setup');
    setErr('');
  }

  // --- live node state: peers, channels, on-chain balance ---
  const refresh = useCallback(async () => {
    const node = nodeRef.current;
    if (!node?.isRunning) return;
    try {
      const [{ peers }, { channels: list }] = await Promise.all([node.listPeers(), node.listChannels({})]);
      setHubUp(peers.some((p) => p.pubkey.replace(/^0x/, '') === HUB.pubkey));
      setChannels(list);
    } catch {
      /* next tick */
    }
  }, []);

  useEffect(() => {
    if (phase !== 'running') return;
    void refresh();
    const t = setInterval(() => void refresh(), 2000);
    return () => clearInterval(t);
  }, [phase, refresh]);

  const lock = view?.lock;
  useEffect(() => {
    if (!lock) return;
    let stop = false;
    const load = () =>
      onchainBalance(lock).then(
        (b) => !stop && setBalance(b),
        () => {},
      );
    void load();
    const t = setInterval(load, faucet?.state === 'waiting' ? 3000 : 6000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [lock, faucet?.state]);

  useEffect(() => {
    if (faucet?.state === 'waiting' && balance !== null && balance > faucet.before) setFaucet({ ...faucet, state: 'arrived', msg: `Arrived ${secs(Date.now() - faucet.at)} after the claim.` });
  }, [balance, faucet]);

  async function getCkb() {
    if (!view) return;
    const before = balance ?? 0n;
    setFaucet({ state: 'claiming', at: Date.now(), before });
    try {
      const r = await claimFaucet(view.address);
      setFaucet({ state: 'waiting', at: Date.now(), before, msg: r.via === 'nervos' ? 'Claimed straight from the Nervos Pudge faucet.' : 'Claim relayed to the Nervos Pudge faucet.' });
    } catch (e) {
      setFaucet({ state: 'error', at: Date.now(), before, msg: rpcMessage(e) });
    }
  }

  // --- channel to the hub ---
  const settledTx = !!ready && seen?.status === 'committed' && seen.confirmations >= 4;
  useEffect(() => {
    if (!fundTx || settledTx) return;
    let stop = false;
    const load = () =>
      txSeen(fundTx).then(
        (s) => !stop && setSeen(s),
        () => {},
      );
    void load();
    const t = setInterval(load, 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [fundTx, settledTx]);

  useEffect(() => {
    if (ready && opening && !opening.error) {
      setOpenedIn(Date.now() - opening.at);
      setOpening(null);
    }
  }, [ready, opening]);

  async function openChannel() {
    const node = nodeRef.current;
    if (!node) return;
    setOpening({ at: Date.now() });
    setOpenedIn(null);
    try {
      await connectHub(node);
      setHubUp(true);
      await node.openChannel({ pubkey: `0x${HUB.pubkey}`, funding_amount: hex(CHANNEL_CKB * SHANNONS), public: true });
      void refresh();
    } catch (e) {
      setOpening({ at: Date.now(), error: rpcMessage(e) });
    }
  }

  // --- invoice parsing ---
  useEffect(() => {
    const node = nodeRef.current;
    const inv = invoice.trim();
    setParsed(null);
    setParseErr('');
    if (!inv || phase !== 'running' || !node) return;
    let stop = false;
    node.parseInvoice({ invoice: inv }).then(
      (r) => {
        if (stop) return;
        if (r.invoice.currency !== 'Fibt') setParseErr('This invoice is not for Fiber testnet. This node runs on testnet.');
        else setParsed({ amount: r.invoice.amount ? BigInt(r.invoice.amount) : null, hash: r.invoice.data.payment_hash });
      },
      (e) => !stop && setParseErr(`Not a Fiber invoice: ${rpcMessage(e)}`),
    );
    return () => {
      stop = true;
    };
  }, [invoice, phase]);

  // --- gift state from Groundling ---
  useEffect(() => {
    if (!giftParam) return;
    let stop = false;
    const load = async () => {
      try {
        const r = await api<{ gift: GiftPublic }>(`/api/gifts/${encodeURIComponent(giftParam)}`);
        if (stop) return;
        setGift(r.gift);
        if (TERMINAL_STATES.includes(r.gift.state)) return;
      } catch {
        /* retry */
      }
      if (!stop) setTimeout(load, 1000);
    };
    void load();
    return () => {
      stop = true;
    };
  }, [giftParam]);

  const giftFor = gift && (parsed ? gift.paymentHash === parsed.hash : invoice.trim() === payParam) ? gift : null;
  const giftClosed = !!giftFor && TERMINAL_STATES.includes(giftFor.state) && !payment;

  // --- route check before paying ---
  const readyId = ready?.channel_id;
  const parsedHash = parsed?.hash;
  useEffect(() => {
    const node = nodeRef.current;
    const inv = invoice.trim();
    setRoute(null);
    if (!node || !readyId || !parsedHash || payBusy || paid || giftClosed) return;
    let stop = false;
    const since = Date.now();
    const probe = async () => {
      const r = await checkRoute(node, inv, Date.now() - since > 8000);
      if (stop) return;
      if (r.ok) setRoute({ state: 'ok', fee: r.fee, trampoline: r.trampoline });
      else if (!r.retry) setRoute({ state: 'error', error: rpcMessage(r.error) });
      else {
        setRoute({ state: 'waiting' });
        setTimeout(() => void probe(), 1500);
      }
    };
    setRoute({ state: 'checking' });
    void probe();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyId, parsedHash, payBusy, paid, giftClosed]);

  // --- pay ---
  async function pay() {
    const node = nodeRef.current;
    const inv = invoice.trim();
    if (!node || !inv || route?.state !== 'ok') return;
    const trampoline = route.trampoline;
    const t0 = performance.now();
    setPayment({ invoice: inv, status: 'Sending', t0, trampoline });
    try {
      const r = await node.sendPayment({ invoice: inv, ...(trampoline ? { trampoline_hops: [`0x${HUB.pubkey}` as const] } : {}) });
      setPayment((p) => (p && p.t0 === t0 ? { ...p, hash: r.payment_hash, status: r.status, error: r.failed_error } : p));
    } catch (e) {
      setPayment((p) => (p && p.t0 === t0 ? { ...p, status: 'Failed', error: rpcMessage(e), doneMs: performance.now() - t0 } : p));
    }
  }

  const payHash = payment?.hash;
  const payDone = payment?.status === 'Success' || payment?.status === 'Failed';
  useEffect(() => {
    const node = nodeRef.current;
    if (!payHash || payDone || !node) return;
    let stop = false;
    const poll = async () => {
      try {
        const r = await node.getPayment({ payment_hash: payHash as `0x${string}` });
        if (stop) return;
        const now = performance.now();
        setPayment((p) => {
          if (!p || p.hash !== payHash) return p;
          const next = { ...p, status: r.status, error: r.failed_error, fee: r.fee };
          if (r.status === 'Inflight' && p.inflightMs === undefined) next.inflightMs = now - p.t0;
          if ((r.status === 'Success' || r.status === 'Failed') && p.doneMs === undefined) next.doneMs = now - p.t0;
          return next;
        });
        if (r.status === 'Success' || r.status === 'Failed') {
          void refresh();
          return;
        }
      } catch {
        /* retry */
      }
      if (!stop) setTimeout(() => void poll(), 300);
    };
    void poll();
    return () => {
      stop = true;
    };
  }, [payHash, payDone, refresh]);

  // --- render ---
  const running = phase === 'running' && !!view;
  const local = ready ? BigInt(ready.local_balance) : 0n;
  const inFlight = ready ? BigInt(ready.offered_tlc_balance) : 0n;
  const enough = parsed?.amount != null ? local >= parsed.amount : true;
  const refunded = !!payment?.error && /cancel/i.test(payment.error);
  const pendingIdx = pending ? OPENING_STEPS.findIndex((s) => s.state === stateName(pending)) : -1;

  return (
    <>
      <Nav lane="testnet" />
      <div className="page" style={{ maxWidth: 880 }}>
        <div className="kicker">Fiber testnet · browser node</div>
        <h1 style={{ fontSize: 44, margin: '10px 0 8px' }}>Your Fiber node, in this tab</h1>
        <div className="muted" style={{ fontSize: 17, maxWidth: 680, marginBottom: 28 }}>
          A real Fiber node runs here in WebAssembly, opens its own channel to the Groundling hub and pays gift invoices itself. Its keys come from your passkey or password and never leave this browser.
        </div>

        {err && (
          <div className="panel small" style={{ padding: '12px 16px', marginBottom: 16, borderColor: 'var(--error)', color: 'var(--error)' }}>
            {err}
          </div>
        )}

        <div className="stack" style={{ gap: 16 }}>
          {phase === 'checking' && <div className="small faint">Checking this browser…</div>}

          {phase === 'not-isolated' && (
            <section className="panel" style={{ padding: 20 }}>
              <div className="kicker" style={{ marginBottom: 10 }}>This browser can’t run the node here</div>
              <div className="small muted">
                The Fiber node shares memory between its workers, which needs a cross-origin isolated page. This page sends the headers for that, but the browser did not apply them. Open it in a current Chrome, Edge or Firefox.
              </div>
            </section>
          )}

          {(phase === 'setup' || phase === 'locked' || phase === 'starting') && (
            <Step n={1} title={profile ? 'Unlock your node' : 'Start a node'} state={phase === 'starting' ? 'doing' : 'todo'}>
              {profile ? (
                <div className="small muted">
                  This browser holds a node{profile.pubkey ? <> (<span className="mono">{short(profile.pubkey, 8)}</span>)</> : null} protected by your {profile.kind}. Unlock it to bring it back online with its channels.
                </div>
              ) : (
                <div className="small muted">The node’s identity and on-chain keys are derived on this device. A passkey is the simplest; a password works anywhere.</div>
              )}
              {phase === 'starting' ? (
                <div className="row small">
                  <span className="sg held" /> {step || 'Starting…'}
                </div>
              ) : profile ? (
                profile.kind === 'passkey' ? (
                  <div className="row">
                    <button className="btn primary" onClick={() => start('passkey')}>
                      Unlock with passkey
                    </button>
                  </div>
                ) : (
                  <form
                    className="row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void start('password');
                    }}
                  >
                    <input className="input" type="password" autoComplete="current-password" placeholder="Node password" value={password} onChange={(e) => setPassword(e.target.value)} style={{ maxWidth: 320 }} />
                    <button className="btn primary" disabled={!password}>
                      Unlock
                    </button>
                  </form>
                )
              ) : (
                <div className="stack" style={{ gap: 12 }}>
                  {passkeyOk !== false && (
                    <div className="row">
                      <button className="btn primary" onClick={() => start('passkey')} disabled={passkeyOk === null}>
                        Start a Fiber node in this tab
                      </button>
                      <span className="small faint">with a passkey</span>
                    </div>
                  )}
                  <form
                    className="row wrap"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void start('password');
                    }}
                  >
                    <input className="input" type="password" autoComplete="new-password" placeholder={passkeyOk === false ? 'Choose a password' : 'Or choose a password'} value={password} onChange={(e) => setPassword(e.target.value)} style={{ maxWidth: 320 }} />
                    <button className={`btn ${passkeyOk === false ? 'primary' : ''}`} disabled={password.length < 8} title={password.length < 8 ? 'At least 8 characters' : undefined}>
                      {passkeyOk === false ? 'Start a Fiber node in this tab' : 'Use a password'}
                    </button>
                  </form>
                  {passkeyOk === false && <div className="tiny faint">This browser can’t derive keys from a passkey (it needs the WebAuthn PRF extension), so the node uses a password.</div>}
                </div>
              )}
              {profile && phase !== 'starting' && (
                <button className="btn sm" style={{ justifySelf: 'start' }} onClick={startOver}>
                  Start a different node
                </button>
              )}
            </Step>
          )}

          {running && view && (
            <Step n={1} title="Node" state="done">
              <Line k="Node ID">
                <span className="mono break">{view.pubkey}</span>
              </Line>
              <Line k="Runtime">
                <span className="mono">fnn {view.version}</span> · WebAssembly · data in this browser’s IndexedDB · unlocked with {profile?.kind}
              </Line>
              <Line k="Groundling hub">
                <span className="row">
                  <span className={`sg ${hubUp ? 'settled' : 'held'}`} />
                  {hubUp ? 'connected over WebSocket' : 'connecting…'}
                </span>
              </Line>
              <div className="row">
                <button className="btn sm" onClick={() => void stop()} disabled={busyMoney}>
                  Stop node
                </button>
              </div>
            </Step>
          )}

          {running && view && (
            <Step n={2} title="Testnet CKB" state={balance !== null && balance >= MIN_FUNDS ? 'done' : faucet?.state === 'claiming' || faucet?.state === 'waiting' ? 'doing' : 'todo'}>
              <Line k="Address">
                <span className="mono break small">{view.address}</span>
              </Line>
              <div className="row wrap" style={{ gap: 10 }}>
                <Copy value={view.address} label="Copy address" />
                <a className="btn sm" href={`${EXPLORER.testnet}/address/${view.address}`} target="_blank" rel="noreferrer">
                  Explorer ↗
                </a>
              </div>
              <div className="row between wrap" style={{ gap: 12 }}>
                <div className="stat">
                  <div className="v">{balance === null ? '—' : fmtCkb(balance, 2)}</div>
                  <div className="k">CKB on-chain, spendable by this node</div>
                </div>
                <button className="btn" onClick={getCkb} disabled={faucet?.state === 'claiming' || faucet?.state === 'waiting'}>
                  Get 10,000 testnet CKB
                </button>
              </div>
              {faucet && (
                <div className="small" style={{ color: faucet.state === 'error' ? 'var(--error)' : undefined }}>
                  {faucet.state === 'claiming' && 'Asking the faucet…'}
                  {faucet.state === 'waiting' && (
                    <span className="muted">
                      {faucet.msg} Waiting for it on-chain · {Math.round((Date.now() - faucet.at) / 1000)} s (usually 30–60 s)
                    </span>
                  )}
                  {faucet.state === 'arrived' && <span className="muted">{faucet.msg}</span>}
                  {faucet.state === 'error' && faucet.msg}
                </div>
              )}
            </Step>
          )}

          {running && view && (
            <Step n={3} title="Channel to the Groundling hub" state={ready ? 'done' : opening?.error ? 'failed' : pending || opening ? 'doing' : 'todo'}>
              {!shown && (
                <>
                  <div className="small muted">
                    Locks {CHANNEL_CKB.toLocaleString()} CKB in a public channel with the hub. About 900 CKB of it is spendable on gifts; the rest stays reserved for closing the channel on-chain. It needs a few block confirmations, roughly a minute.
                  </div>
                  <div className="row wrap">
                    <button className="btn primary" onClick={openChannel} disabled={!hubUp || balance === null || balance < MIN_FUNDS || !!(opening && !opening.error)}>
                      Open a channel to the Groundling hub
                    </button>
                    {balance !== null && balance < MIN_FUNDS && <span className="small faint">Needs a little over {CHANNEL_CKB.toLocaleString()} CKB on-chain first.</span>}
                  </div>
                  {opening && !opening.error && (
                    <div className="row small">
                      <span className="sg held" /> Proposing the channel to the hub…
                    </div>
                  )}
                  {opening?.error && <div className="small" style={{ color: 'var(--error)' }}>{opening.error}</div>}
                </>
              )}
              {shown && (
                <>
                  {pending && (
                    <div className="stack" style={{ gap: 6 }}>
                      {OPENING_STEPS.map((s, i) => (
                        <div key={s.state} className="row small" style={{ opacity: i <= pendingIdx ? 1 : 0.4 }}>
                          <span className={`sg ${i < pendingIdx ? 'settled' : i === pendingIdx ? 'held' : 'invoiced'}`} />
                          <span className="grow">{s.label}</span>
                          {i === pendingIdx && i >= 3 && seen && <span className="mono faint">{seenText(seen)}</span>}
                        </div>
                      ))}
                      {opening && <div className="tiny faint mono">{Math.round((Date.now() - opening.at) / 1000)} s since you opened it</div>}
                    </div>
                  )}
                  {ready && (
                    <div className="row wrap" style={{ gap: 28 }}>
                      <div className="stat">
                        <div className="v">{fmtCkb(local, 2)}</div>
                        <div className="k">CKB spendable in the channel</div>
                      </div>
                      {inFlight > 0n && (
                        <div className="stat">
                          <div className="v" style={{ color: 'rgb(var(--accent))' }}>
                            {fmtCkb(inFlight, 2)}
                          </div>
                          <div className="k">CKB held in flight</div>
                        </div>
                      )}
                    </div>
                  )}
                  <Line k="Channel">
                    <span className="mono">{short(shown.channel_id, 10)}</span> · {ready ? `ready${openedIn !== null ? ` ${secs(openedIn)} after you opened it` : ''}` : stateName(shown).toLowerCase().replace(/_/g, ' ')}
                  </Line>
                  {fundTx && (
                    <Line k="Funding tx">
                      <a className="mono" style={{ textDecoration: 'underline' }} href={`${EXPLORER.testnet}/transaction/${fundTx}`} target="_blank" rel="noreferrer">
                        {short(fundTx, 10)}
                      </a>
                      {seen && <span className="faint"> · {seenText(seen)}</span>}
                    </Line>
                  )}
                </>
              )}
            </Step>
          )}

          <Step n={running ? 4 : 2} title="Pay a gift" state={paid ? 'done' : payment?.status === 'Failed' ? 'failed' : payBusy ? 'doing' : 'todo'}>
            <textarea
              className="input break"
              rows={3}
              placeholder="Paste a Fiber invoice (fibt1…)"
              value={invoice}
              onChange={(e) => {
                setInvoice(e.target.value);
                if (!payBusy) setPayment(null);
              }}
              spellCheck={false}
              disabled={payBusy}
            />
            {!running && invoice && <div className="small muted">Start your node and open a channel to pay this invoice.</div>}
            {parseErr && <div className="small" style={{ color: 'var(--error)' }}>{parseErr}</div>}
            {giftFor && (
              <Line k="Gift">
                <span className="row">
                  <span className={`sg ${giftFor.state}`} /> <b>{giftFor.effect}</b> from {giftFor.name} · {stateText(giftFor)}
                </span>
              </Line>
            )}
            {running && parsed && !giftClosed && !paid && (
              <div className="row wrap" style={{ gap: 12 }}>
                <button className="btn primary" onClick={pay} disabled={!ready || !enough || payBusy || paid || route?.state !== 'ok'}>
                  {parsed.amount != null ? `Pay ${fmtCkb(parsed.amount, 2)} CKB` : 'Pay'}
                </button>
                <span className="small faint">
                  {!ready
                    ? 'Needs a ready channel to the hub.'
                    : !enough
                      ? 'Not enough in the channel.'
                      : payBusy || paid
                        ? ''
                        : route?.state === 'ok'
                          ? `Route found via the hub${route.trampoline ? ' (the hub routes the last hop)' : ''} · fee ${fmtCkb(route.fee, 4)} CKB`
                          : route?.state === 'error'
                            ? route.error
                            : 'Finding a route through the hub…'}
                </span>
              </div>
            )}
            {payment && (
              <div className="stack" style={{ gap: 6 }}>
                <div className="row small">
                  <span className={`sg ${paid ? 'settled' : payment.status === 'Failed' ? 'refunded' : 'held'}`} />
                  <span className="grow">
                    {payment.status === 'Sending' && 'Sending through the hub…'}
                    {payment.status === 'Created' && 'Payment created…'}
                    {payment.status === 'Inflight' && 'Held: your payment is locked in the channel until the effect lands on stream'}
                    {payment.status === 'Success' && 'Settled: the effect landed and the streamer released the preimage'}
                    {payment.status === 'Failed' && (refunded ? 'Refunded: the invoice was cancelled and the payment failed back to your channel' : 'Payment failed')}
                  </span>
                  <span className="mono faint">{secs(payment.doneMs ?? performance.now() - payment.t0)}</span>
                </div>
                {payment.inflightMs !== undefined && <div className="tiny faint mono">locked in the channel {secs(payment.inflightMs)} after Pay</div>}
                {paid && payment.doneMs !== undefined && (
                  <div className="tiny faint mono">
                    Pay → Success in {secs(payment.doneMs)}
                    {payment.fee ? ` · routing fee ${fmtCkb(payment.fee, 4)} CKB` : ''}
                  </div>
                )}
                {payment.status === 'Failed' && payment.error && <div className="small" style={{ color: refunded ? 'var(--ink-2)' : 'var(--error)' }}>{refunded && giftFor?.refundReason ? REFUND_COPY[giftFor.refundReason] : payment.error}</div>}
                {payment.hash && (
                  <Line k="payment_hash">
                    <span className="mono tiny break">{payment.hash}</span>
                  </Line>
                )}
              </div>
            )}
            {giftClosed && giftFor && <div className="small muted">{giftFor.state === 'expired' ? 'This invoice expired before it was paid. Pick the gift again on the stream for a fresh one.' : `This gift is already ${giftFor.state}.`}</div>}
            {giftFor && (
              <div className="row wrap">
                <a className="btn sm" href={`/r/${encodeURIComponent(giftParam)}`} target="_blank" rel="noreferrer">
                  Open the receipt ↗
                </a>
                {payBusy && <span className="tiny faint">Keep this tab open until it settles: your node signs the final step.</span>}
              </div>
            )}
          </Step>
        </div>
      </div>
    </>
  );
}
