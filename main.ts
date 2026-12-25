// Pyramid the Broad Tape — deterministic pump.fun 6h paper-trading bot.
// Protocol agent-fun/replay/v2: a hello line, then one batch per slot
// answered with orders, then done. Paper money only, no network, no
// clock, no randomness: the same batches always produce the same orders.
//
// Thesis: a 6-hour pump.fun sprint pays the right tail, not the median
// coin. Most launches bleed, so the first ticket on a coin is kept
// modest, but a coin that keeps proving itself — broad distinct-buyer
// flow, net SOL still pouring in, price pressing its window high — is
// pyramided batch after batch up to a full stake. Half the position is
// banked at 1.5x cost; the rest rides behind a trailing stop so a
// genuine runner (the only thing that wins a sprint) is never capped
// early. Losers are cut on a hard stop, on flow reversal, on a creator
// sell, or when they go stale, freeing one of the five position slots
// for the next candidate. Tiny probe round trips pace the guardrail
// (20+ coins with a >= 0.01 SOL round trip) if real entries run slow.

type Msg = Record<string, any>;

const LAMPORTS = 1e9;
const FEE_KEEP = 0.9875; // sell-side curve fees are about 1.25%
const TX_SOL = 0.000105; // base + priority fee per order

// Entry gates: broad, accelerating buyer flow on a live curve.
// Revision after dev v1 (-3.89 SOL, drawdown 45.8%): pyramiding into a
// price pressing its high bought local tops and the adds raised cost
// into the reversal. Demand an older, deeper curve, a wider buyer
// base, and a real pullback off the window high before entering; adds
// now need profit proof, not just a higher print.
// Dev sweep: young/thin entries (age < 300, reserve < 10 SOL) lost
// several SOL; the older/deeper region (age 300-1000, reserve 10-15)
// was consistently near flat with the gains concentrated in a few
// runners. The settings below sit in the middle of that region rather
// than on its single best cell — one dev window does not predict the
// final window, so this shapes variance, it does not curve-fit a coin.
const WINDOW = 90; // slots of tape the entry signal reads
const MIN_AGE = 400; // slots since CreateEvent
const MAX_AGE = 6000;
const MIN_RQ = 12; // real SOL reserve bounds at entry
const MAX_RQ = 55;
const MIN_NET = 2.0; // net SOL inflow over WINDOW
const MIN_BUYS = 8;
const MIN_BUYERS = 10; // distinct buying wallets over WINDOW
const MAX_BUYER_SHARE = 0.35; // no single wallet dominates the tape
const MAX_SELL_RATIO = 0.3; // sell SOL / buy SOL over WINDOW
const MIN_UP = 0.0; // price change over WINDOW
const MAX_UP = 0.6; // already vertical: too late to chase
const OFF_HIGH_MIN = 0.0; // a shallow pullback is fine, a collapse is not
const OFF_HIGH_MAX = 0.12;
const ACCEL = 0.7; // newer-half net >= ACCEL * older-half net

// Sizing: pyramid into strength, bank half at 1.5x, trail the rest.
const INITIAL_SOL = 0.5;
const ADD_SOL = 0.4;
const STAKE_SOL = 1.6; // most SOL committed to one coin
const MIN_BUY_SOL = 0.015;
const MAX_ADDS = 12;
const ADD_DELAY = 3; // slots between buys on one coin
const ADD_STEP = 0.03; // add only above the last buy's price
const ADD_IF_UP = 1.08; // and only once the position proves itself
const ADD_NET = 1.2; // and only while net inflow stays strong
const ADD_BUYERS = 8;
const MAX_MAIN = 4; // of 5 position slots; one stays free for probes
const MAX_EXPOSURE = 5.0; // SOL at cost across the book
const BUY_SLIP_BPS = 800; // refuse a fill that jumped >8% in latency

// Exits.
const BANK_MULT = 1.5;
const BANK_FRAC = 0.5;
const TRAIL_AFTER_BANK = 0.28;
const TRAIL_ARM = 1.3; // pre-bank trailing stop arms at 1.3x cost
const TRAIL = 0.3;
const STOP = 0.28; // hard stop: value <= cost * (1 - STOP)
const FLOW_EXIT = 3.0; // net outflow over 20 slots that forces an exit
const STALE_HOLD = 600; // slots without progress before giving up
const MAX_HOLD = 6000;
const RIDE_RQ = 55; // near completion: hold through the time stops
const COOLDOWN = 600;
const MAX_ENTRIES = 2; // entries per coin over the run

// Guardrail pacing: 24 round-trip coins targeted inside 3 hours.
const TARGET_COINS = 24;
const PACE_SECS = 3 * 3600;
const PROBE_SOL = 0.02;
const MAX_PROBES = 36; // hard cap: probes must never become the strategy

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Coin {
  mint: string;
  createSlot: number;
  creator: string;
  creatorSold: boolean;
  vq: number; // virtual SOL reserve
  vt: number; // virtual token reserve (raw units)
  rq: number; // real SOL reserve
  complete: boolean;
  tape: Trade[];
  entries: number;
  cooldownUntil: number;
}

interface Meta {
  entrySlot: number;
  committed: number; // SOL sent in buys, filled or not
  adds: number;
  lastBuySlot: number;
  lastBuyPrice: number;
  peakValue: number;
  banked: boolean;
  probe: boolean;
  exiting: boolean;
}

const coins = new Map<string, Coin>();
const metas = new Map<string, Meta>();
const pending = new Map<string, { side: string; mint: string }>();
const roundTripCoins = new Set<string>();
const boughtSol = new Map<string, number>();
let cash = 10;
let positions = new Map<string, { tokens: number; cost: number }>();
let orderSeq = 0;
let firstTime: number | null = null;
let curTime = 0;
let peakEquity = 10;
let maxOrders = 16;
let maxPositions = 5;
let probesSent = 0;

const priceOf = (c: Coin): number => (c.vt > 0 ? c.vq / c.vt : 0);

function sellValue(c: Coin, tokens: number): number {
  if (tokens <= 0 || c.vt <= 0) return 0;
  return ((tokens * c.vq) / (c.vt + tokens)) * FEE_KEEP;
}

function windowStats(c: Coin, slot: number, window: number) {
  let net = 0;
  let buySol = 0;
  let sellSol = 0;
  let buys = 0;
  let netOld = 0;
  let netNew = 0;
  let high = 0;
  let firstPrice = 0;
  const buyers = new Map<string, number>();
  const half = slot - window / 2;
  for (const t of c.tape) {
    if (t.slot <= slot - window) continue;
    if (firstPrice === 0) firstPrice = t.price;
    if (t.price > high) high = t.price;
    const signed = t.buy ? t.sol : -t.sol;
    net += signed;
    if (t.slot <= half) netOld += signed;
    else netNew += signed;
    if (t.buy) {
      buys += 1;
      buySol += t.sol;
      buyers.set(t.user, (buyers.get(t.user) ?? 0) + t.sol);
    } else {
      sellSol += t.sol;
    }
  }
  let maxBuyer = 0;
  for (const v of buyers.values()) if (v > maxBuyer) maxBuyer = v;
  return { net, buySol, sellSol, buys, buyers: buyers.size, maxBuyer, netOld, netNew, high, firstPrice };
}

function equity(): number {
  let eq = cash;
  for (const [mint, p] of positions) {
    const c = coins.get(mint);
    if (c) eq += sellValue(c, p.tokens);
  }
  return eq;
}

interface Order {
  side: string;
  client_id: string;
  mint: string;
  quote_lamports?: string;
  token_amount?: string;
  max_slippage_bps: number;
}

function buyOrder(mint: string, sol: number): Order {
  orderSeq += 1;
  const id = `o${orderSeq}`;
  pending.set(id, { side: 'buy', mint });
  return {
    side: 'buy',
    client_id: id,
    mint,
    quote_lamports: String(Math.floor(sol * LAMPORTS)),
    max_slippage_bps: BUY_SLIP_BPS,
  };
}

function sellOrder(mint: string, tokens: number): Order {
  orderSeq += 1;
  const id = `o${orderSeq}`;
  pending.set(id, { side: 'sell', mint });
  return {
    side: 'sell',
    client_id: id,
    mint,
    token_amount: String(Math.floor(tokens)),
    max_slippage_bps: 10_000,
  };
}

function onBatch(batch: Msg): Order[] {
  const slot: number = batch.slot;
  const orders: Order[] = [];
  const touched: string[] = [];

  // Fills first: clear pending, note round trips, drop dead metas.
  for (const f of batch.fills ?? []) {
    pending.delete(f.client_id);
    if (f.status === 'filled' && f.side === 'buy') {
      boughtSol.set(f.mint, (boughtSol.get(f.mint) ?? 0) + Number(f.quote_lamports) / LAMPORTS);
    }
  }
  cash = Number(batch.account?.cash_lamports ?? cash * LAMPORTS) / LAMPORTS;
  positions = new Map();
  for (const p of batch.account?.positions ?? []) {
    const tokens = Number(p.token_amount);
    if (tokens > 0) positions.set(p.mint, { tokens, cost: Number(p.cost_lamports) / LAMPORTS });
  }
  for (const mint of [...metas.keys()]) {
    const stillPending = [...pending.values()].some((p) => p.mint === mint);
    if (!positions.has(mint) && !stillPending) {
      if ((boughtSol.get(mint) ?? 0) >= 0.01) roundTripCoins.add(mint);
      metas.delete(mint);
    }
  }

  // Marks refresh held curves; events build the tape for every coin.
  for (const m of batch.marks ?? []) {
    const c = coins.get(m.mint);
    if (c) {
      c.vq = Number(m.virtual_quote_reserves) / LAMPORTS;
      c.vt = Number(m.virtual_token_reserves);
      c.rq = Number(m.real_quote_reserves) / LAMPORTS;
    }
  }
  for (const e of batch.events ?? []) {
    const ts = Number(e.timestamp ?? e.block_time ?? 0);
    if (ts > 0) {
      if (firstTime === null) firstTime = ts;
      if (ts > curTime) curTime = ts;
    }
    if (e.event === 'CreateEvent') {
      coins.set(e.mint, {
        mint: e.mint,
        createSlot: slot,
        creator: e.creator,
        creatorSold: false,
        vq: Number(e.virtual_quote_reserves) / LAMPORTS,
        vt: Number(e.virtual_token_reserves),
        rq: 0,
        complete: false,
        tape: [],
        entries: 0,
        cooldownUntil: 0,
      });
    } else if (e.event === 'TradeEvent') {
      const c = coins.get(e.mint);
      if (!c) continue;
      c.vq = Number(e.virtual_quote_reserves) / LAMPORTS;
      c.vt = Number(e.virtual_token_reserves);
      c.rq = Number(e.real_quote_reserves) / LAMPORTS;
      const sol = Number(e.sol_amount) / LAMPORTS;
      c.tape.push({ slot, buy: !!e.is_buy, sol, user: e.user, price: priceOf(c) });
      if (c.tape.length > 400) c.tape.splice(0, c.tape.length - 400);
      if (e.user === c.creator && !e.is_buy) c.creatorSold = true;
      touched.push(e.mint);
    } else if (e.event === 'CompleteEvent') {
      const c = coins.get(e.mint);
      if (c) c.complete = true;
    }
  }

  const eq = equity();
  if (eq > peakEquity) peakEquity = eq;
  const drawdown = peakEquity > 0 ? 1 - eq / peakEquity : 0;
  const pendingMints = new Set([...pending.values()].map((p) => p.mint));

  // Exits and pyramid adds on held positions.
  for (const [mint, meta] of [...metas.entries()]) {
    const c = coins.get(mint);
    const p = positions.get(mint);
    if (!c || c.complete || pendingMints.has(mint) || orders.length >= maxOrders) continue;
    if (!p) continue; // buy still in flight
    const value = sellValue(c, p.tokens);
    if (value > meta.peakValue) meta.peakValue = value;
    const held = slot - meta.entrySlot;
    const net20 = windowStats(c, slot, 20).net;
    let sellFrac = 0;
    if (meta.probe) sellFrac = 1;
    else if (!meta.banked && p.cost > 0 && value >= BANK_MULT * p.cost) sellFrac = BANK_FRAC;
    else if (meta.banked && value <= meta.peakValue * (1 - TRAIL_AFTER_BANK)) sellFrac = 1;
    else if (!meta.banked && p.cost > 0 && meta.peakValue >= TRAIL_ARM * p.cost && value <= meta.peakValue * (1 - TRAIL)) sellFrac = 1;
    else if (p.cost > 0 && value <= p.cost * (1 - STOP)) sellFrac = 1;
    else if (net20 < -FLOW_EXIT && value < p.cost * 1.1) sellFrac = 1;
    else if (c.creatorSold && value < p.cost * 1.3 && !meta.banked) sellFrac = 1;
    else if (held > MAX_HOLD && c.rq < RIDE_RQ) sellFrac = 1;
    else if (held > STALE_HOLD && value < p.cost * 1.1 && c.rq < RIDE_RQ) sellFrac = 1;

    if (sellFrac > 0) {
      orders.push(sellOrder(mint, p.tokens * sellFrac));
      if (sellFrac >= 1) {
        meta.exiting = true;
        c.cooldownUntil = slot + COOLDOWN;
      } else {
        meta.banked = true;
        meta.peakValue = value * (1 - sellFrac);
      }
      continue;
    }

    // Pyramid: add into strength only, while the buyer tape stays broad.
    if (
      !meta.probe &&
      meta.adds < MAX_ADDS &&
      slot - meta.lastBuySlot >= ADD_DELAY &&
      meta.committed < STAKE_SOL &&
      priceOf(c) >= meta.lastBuyPrice * (1 + ADD_STEP) &&
      value >= p.cost * ADD_IF_UP &&
      drawdown < 0.42
    ) {
      const s = windowStats(c, slot, WINDOW);
      if (s.net >= ADD_NET && s.buyers >= ADD_BUYERS) {
        const cap = 0.01 * c.rq;
        const amt = Math.min(ADD_SOL, cap, STAKE_SOL - meta.committed, cash - 0.05);
        if (amt >= MIN_BUY_SOL) {
          orders.push(buyOrder(mint, amt));
          meta.adds += 1;
          meta.committed += amt;
          meta.lastBuySlot = slot;
          meta.lastBuyPrice = priceOf(c);
          cash -= amt + TX_SOL;
        }
      }
    }
  }

  // Fresh entries, best signal first.
  const committedCount = new Set([...positions.keys(), ...[...pending.values()].filter((p) => p.side === 'buy').map((p) => p.mint)]).size;
  let mainOpen = [...metas.values()].filter((m) => !m.probe && !m.exiting).length;
  let exposure = 0;
  for (const p of positions.values()) exposure += p.cost;
  for (const [mint, m] of metas) if (!positions.has(mint)) exposure += m.committed;

  if (drawdown < 0.42 && mainOpen < MAX_MAIN && committedCount < maxPositions) {
    const cands: { score: number; mint: string }[] = [];
    for (const mint of new Set(touched)) {
      if (metas.has(mint) || pendingMints.has(mint)) continue;
      const c = coins.get(mint);
      if (!c || c.complete || c.creatorSold) continue;
      const age = slot - c.createSlot;
      if (age < MIN_AGE || age > MAX_AGE) continue;
      if (c.rq < MIN_RQ || c.rq > MAX_RQ) continue;
      if (c.entries >= MAX_ENTRIES || slot < c.cooldownUntil) continue;
      const last = c.tape[c.tape.length - 1];
      if (!last || !last.buy) continue;
      const s = windowStats(c, slot, WINDOW);
      if (s.net < MIN_NET || s.buys < MIN_BUYS || s.buyers < MIN_BUYERS) continue;
      if (s.buySol <= 0 || s.maxBuyer / s.buySol > MAX_BUYER_SHARE) continue;
      if (s.sellSol / s.buySol > MAX_SELL_RATIO) continue;
      if (s.firstPrice <= 0 || s.high <= 0) continue;
      const up = priceOf(c) / s.firstPrice - 1;
      if (up < MIN_UP || up > MAX_UP) continue;
      const offHigh = 1 - priceOf(c) / s.high;
      if (offHigh < OFF_HIGH_MIN || offHigh > OFF_HIGH_MAX) continue;
      if (s.netNew < ACCEL * Math.max(s.netOld, 0)) continue;
      const score = s.net * Math.log1p(s.buyers) * (1 + up);
      cands.push({ score, mint });
    }
    cands.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
    for (const cand of cands) {
      if (mainOpen >= MAX_MAIN || orders.length >= maxOrders) break;
      if (exposure >= MAX_EXPOSURE) break;
      const c = coins.get(cand.mint);
      if (!c) continue;
      const amt = Math.min(INITIAL_SOL, 0.01 * c.rq, cash - 0.05);
      if (amt < MIN_BUY_SOL) continue;
      orders.push(buyOrder(cand.mint, amt));
      metas.set(cand.mint, {
        entrySlot: slot,
        committed: amt,
        adds: 0,
        lastBuySlot: slot,
        lastBuyPrice: priceOf(c),
        peakValue: 0,
        banked: false,
        probe: false,
        exiting: false,
      });
      c.entries += 1;
      mainOpen += 1;
      exposure += amt;
      cash -= amt + TX_SOL;
    }
  }

  // Guardrail probes: tiny round trips on liquid coins if pacing lags.
  if (firstTime !== null && curTime > firstTime && orders.length < maxOrders) {
    const elapsed = curTime - firstTime;
    const target = Math.min(TARGET_COINS, (TARGET_COINS * elapsed) / PACE_SECS);
    const have = roundTripCoins.size + metas.size;
    const slotsFree = maxPositions - new Set([...positions.keys(), ...[...pending.values()].filter((p) => p.side === 'buy').map((p) => p.mint)]).size;
    if (elapsed > 600 && have < target && slotsFree > 0 && probesSent < MAX_PROBES) {
      for (const mint of new Set(touched)) {
        if (metas.has(mint) || pendingMints.has(mint) || roundTripCoins.has(mint)) continue;
        const c = coins.get(mint);
        if (!c || c.complete || c.rq < 4 || slot - c.createSlot < 100) continue;
        const last = c.tape[c.tape.length - 1];
        if (!last || !last.buy) continue;
        const amt = Math.min(PROBE_SOL, 0.01 * c.rq, cash - 0.05);
        if (amt < 0.011) continue;
        orders.push(buyOrder(mint, amt));
        probesSent += 1;
        metas.set(mint, {
          entrySlot: slot,
          committed: amt,
          adds: 0,
          lastBuySlot: slot,
          lastBuyPrice: priceOf(c),
          peakValue: 0,
          banked: false,
          probe: true,
          exiting: false,
        });
        cash -= amt + TX_SOL;
        break;
      }
    }
  }

  return orders.slice(0, maxOrders);
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  let nl = buffer.indexOf('\n');
  while (nl >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    nl = buffer.indexOf('\n');
    if (!line) continue;
    const msg = JSON.parse(line) as Msg;
    if (msg.type === 'hello') {
      cash = Number(msg.capital?.lamports ?? 10 * LAMPORTS) / LAMPORTS;
      peakEquity = cash;
      maxOrders = msg.caps?.max_orders_per_batch ?? 16;
      maxPositions = msg.caps?.max_open_positions ?? 5;
    } else if (msg.type === 'batch') {
      const orders = onBatch(msg);
      process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
    } else if (msg.type === 'done') {
      process.exit(0);
    }
  }
});
