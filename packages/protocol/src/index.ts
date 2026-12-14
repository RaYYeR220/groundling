// Shared contract between the Groundling server, the web app and third-party games.

export type Lane = 'testnet' | 'mainnet';

/** Lifecycle of one gift. A gift is a hold invoice: money is locked when the viewer pays,
 *  and only moves to the streamer once the game reports the effect actually happened. */
export type GiftState =
  | 'invoiced' // invoice issued, waiting for the viewer's payment
  | 'held' // payment locked in the channel, effect handed to the game
  | 'landed' // game confirmed the effect happened on stream; settling
  | 'settled' // preimage released, streamer paid
  | 'refunded' // game could not apply the effect; invoice cancelled, viewer's payment failed back
  | 'expired'; // nobody paid before the invoice expired

export const TERMINAL_STATES: readonly GiftState[] = ['settled', 'refunded', 'expired'];

export type RefundReason =
  | 'round_over' // round ended before the effect could fire
  | 'at_capacity' // e.g. too many brutes alive already
  | 'already_active' // e.g. shield already up
  | 'no_effect' // e.g. repair on a full-health core
  | 'room_paused' // streamer paused the room
  | 'game_timeout' // the game did not answer in time
  | 'game_rejected' // a third-party game declined the effect
  | 'engine_restart'; // the server restarted while the payment was held

export const REFUND_COPY: Record<RefundReason, string> = {
  round_over: 'Round ended before it could land',
  at_capacity: 'Arena at capacity for this effect',
  already_active: 'Already active on stream',
  no_effect: 'Would have had no effect',
  room_paused: 'Stream paused',
  game_timeout: 'Game did not respond in time',
  game_rejected: 'Game declined the effect',
  engine_restart: 'Server restarted while held',
};

export type Side = 'help' | 'chaos';

export interface EffectDef {
  id: string;
  label: string;
  side: Side;
  /** Price in US cents; converted to CKB at the live rate when the invoice is cut. */
  priceCents: number;
  blurb: string;
}

export interface GiftPublic {
  id: string;
  roomId: string;
  lane: Lane;
  effect: string;
  name: string;
  priceCents: number;
  amountShannons: string;
  paymentHash: string;
  invoice: string;
  state: GiftState;
  refundReason?: RefundReason;
  payer: 'guest' | 'external' | 'browser';
  createdAt: number;
  heldAt?: number;
  landedAt?: number;
  settledAt?: number;
  refundedAt?: number;
  /** Revealed only after settlement: sha256(preimage) === paymentHash proves the gift landed. */
  preimage?: string;
  landing?: { tick: number; round: number; detail: string };
  devShareShannons?: string;
}

export interface RoomPublic {
  id: string;
  title: string;
  streamer: string;
  lane: Lane;
  game: 'core-siege' | 'sdk';
  custody: 'hosted' | 'own-node';
  paused: boolean;
  receiverPubkey: string;
  effects: EffectDef[];
  devSharePct: number;
  sdkWatchUrl?: string;
}

/** Messages the server pushes to watch pages, overlays and studios. */
export type ServerMessage =
  | { t: 'hello'; room: RoomPublic; rate: RateInfo; recent: GiftPublic[] }
  | { t: 'snap'; s: GameSnapshot }
  | { t: 'gift'; g: GiftPublic }
  | { t: 'event'; e: GameEvent }
  | { t: 'rate'; rate: RateInfo };

export interface RateInfo {
  usdPerCkb: number;
  source: string;
  at: number;
}

// ----- game wire format (Core Siege) -----

export interface GameSnapshot {
  tick: number;
  round: number;
  phase: 'play' | 'intermission';
  phaseEndsAt: number; // ms epoch
  core: { hp: number; max: number; shieldUntil: number };
  champ: { x: number; y: number; a: number; overclockUntil: number; blindUntil: number };
  /** packed: id, kind(0 drone,1 brute), x, y, hp, labelIndex */
  units: number[];
  labels: string[];
  shots: number[]; // packed x1,y1,x2,y2
  meteors: { id: number; x: number; y: number; at: number; by: string }[];
  score: { help: number; chaos: number };
}

export type GameEvent =
  | { k: 'landed'; giftId: string; effect: string; by: string; x: number; y: number; tick: number }
  | { k: 'impact'; x: number; y: number; r: number }
  | { k: 'round_end'; round: number; winner: Side; help: number; chaos: number; top: { name: string; cents: number }[] }
  | { k: 'round_start'; round: number };

// ----- third-party game SDK protocol (WebSocket /sdk) -----

export type SdkServerMessage =
  | { t: 'gift.held'; giftId: string; effect: string; name: string; priceCents: number; deadline: number }
  | { t: 'ready'; room: RoomPublic };

export type SdkClientMessage =
  | { t: 'gift.landed'; giftId: string; detail?: string }
  | { t: 'gift.rejected'; giftId: string; reason: Extract<RefundReason, 'at_capacity' | 'already_active' | 'no_effect' | 'round_over' | 'game_rejected'> };

export const SDK_ACK_TIMEOUT_MS = 8000;

export const CORE_SIEGE_EFFECTS: EffectDef[] = [
  { id: 'shield', label: 'Shield', side: 'help', priceCents: 5, blurb: 'Bubble the core for 8 seconds' },
  { id: 'repair', label: 'Repair', side: 'help', priceCents: 3, blurb: 'Restore 15% of the core' },
  { id: 'airstrike', label: 'Airstrike', side: 'help', priceCents: 10, blurb: 'Clear every drone near the core' },
  { id: 'overclock', label: 'Overclock', side: 'help', priceCents: 5, blurb: 'Champion fires twice as fast for 10 s' },
  { id: 'swarm', label: 'Swarm', side: 'chaos', priceCents: 3, blurb: 'Ten drones carrying your name' },
  { id: 'meteor', label: 'Meteor', side: 'chaos', priceCents: 5, blurb: 'A strike next to the core' },
  { id: 'brute', label: 'Brute', side: 'chaos', priceCents: 10, blurb: 'A heavy unit, three at most' },
  { id: 'blackout', label: 'Blackout', side: 'chaos', priceCents: 25, blurb: 'The champion cannot fire for 6 s' },
];

export const ARENA = { w: 1600, h: 900 } as const;
