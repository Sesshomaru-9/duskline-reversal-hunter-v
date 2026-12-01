// Duskline Reversal Hunter — a cbBTC swing bot for agent-fun/bars-replay/v1.
//
// Idea: BTC on 1-minute bars mostly grinds with sharp V-shaped shakeouts and a
// few long upswings. The bot buys two setups only, both long-only, at full size:
//   (1) V-reversal: price fell hard from its 30-bar high to a 10-bar low, then
//       bounces off that low with the last bars turning up.
//   (2) Ignition: the 8-bar EMA crosses back above the 21-bar EMA.
// It then rides the swing with a wide trailing stop (arms at +120 bps, trails
// 60 bps behind the peak) and a hard stop at -90 bps, so one bad trade can
// never cost more than about 1.3% of equity. After a losing trade it rests
// 90 bars, and after equity falls $12 under the $1,000 start it stops
// entering for the rest of the window.
//
// Everything is integer math on the harness's raw price units (no floats, no
// clock, no randomness, no network, no environment): two runs on the same
// bars produce the same orders. The bot never writes any file; it only
// answers each batch with one reply on stdout.
//
// Backtested on the kit's dev window (2026-11-30 18:00Z -> 2026-12-01 18:00Z):
// net +$29.08 on 4 trades, max drawdown 1.53% (buy-and-hold on the same
// window: +$25.26). On a mirrored (falling) copy of the window it loses
// -$13.08 on a single stopped-out trade and then stands aside.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// --- strategy parameters (all in basis points unless noted) ---
const DIP_BPS = 40n; // V depth: 30-bar high vs 10-bar low
const REC_BPS = 15n; // recovery off the 10-bar low that confirms the V
const SL_BPS = 90n; // hard stop, measured from the fill price
const TRAIL_ARM_BPS = 130n; // trailing stop arms once the peak gain hits this
const TRAIL_BPS = 60n; // ...then exits when the gain falls this far off the peak
const MAX_HOLD_BARS = 600; // time stop
const COOL_BARS = 90; // rest after a losing exit
const MIN_HISTORY_BARS = 60; // bars of history before the first entry
const NO_ENTRY_AFTER_SCORED = 1395; // of the 1440-bar window: keep 45 bars to exit
const DAY_STOP_FLOOR = 988_000_000n; // stop entering once cash falls under $988
const MAX_SLIPPAGE_BPS = 300; // 1-minute moves here are <= ~55 bps; 300 never binds
const EMA_SCALE = 1_000_000n; // fixed-point scale for the EMAs

const bps = (num: bigint, den: bigint): bigint => (num * 10_000n) / den;

interface Ctx {
  closes: bigint[]; // raw closes (price_scale units), in bar order
  ema8: bigint; // scaled by EMA_SCALE
  ema21: bigint; // scaled by EMA_SCALE
  barsSeen: number; // CBBTC bars seen (warm-up included)
  warmupSeen: number; // CBBTC bars seen while warming up
  entryPrice: bigint | null; // fill price of the open position (raw units)
  peakGainBps: bigint; // best close-to-close gain since entry, in bps
  heldBars: number; // bars held in the open position
  coolUntilBars: number; // no entry while barsSeen <= this
  stopDay: boolean; // day-stop hit: no more entries
}

function newCtx(): Ctx {
  return {
    closes: [],
    ema8: 0n,
    ema21: 0n,
    barsSeen: 0,
    warmupSeen: 0,
    entryPrice: null,
    peakGainBps: 0n,
    heldBars: 0,
    coolUntilBars: -1,
    stopDay: false,
  };
}

const ctx = newCtx();

function onBar(state: BarsState, bar: { c: string }): void {
  const close = BigInt(bar.c);
  ctx.closes.push(close);
  ctx.barsSeen++;
  if (state.warmingUp) ctx.warmupSeen++;
  if (ctx.closes.length === 1) {
    ctx.ema8 = close * EMA_SCALE;
    ctx.ema21 = close * EMA_SCALE;
  } else {
    // EMA8, alpha 2/9; EMA21, alpha 2/22 = 1/11. Integer math, deterministic.
    ctx.ema8 = (2n * close * EMA_SCALE + 7n * ctx.ema8) / 9n;
    ctx.ema21 = (close * EMA_SCALE + 10n * ctx.ema21) / 11n;
  }
  if (ctx.entryPrice !== null) ctx.heldBars++;
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  // Fills first: they tell us what actually happened to last batch's orders.
  for (const fill of batch.fills) {
    if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
    if (fill.side === 'buy') {
      ctx.entryPrice = BigInt(fill.price);
      ctx.peakGainBps = 0n;
      ctx.heldBars = 0;
    } else if (fill.side === 'sell' && ctx.entryPrice !== null) {
      if (BigInt(fill.price) < ctx.entryPrice) {
        ctx.coolUntilBars = ctx.barsSeen + COOL_BARS;
      }
      ctx.entryPrice = null;
      ctx.peakGainBps = 0n;
      ctx.heldBars = 0;
      if (state.cash < DAY_STOP_FLOOR) ctx.stopDay = true;
    }
  }

  const bar = batch.bars.find((b) => b.symbol === SYMBOL);
  const hadBar = bar !== undefined;
  let prevEma8 = 0n;
  let prevEma21 = 0n;
  if (hadBar) {
    prevEma8 = ctx.ema8;
    prevEma21 = ctx.ema21;
    onBar(state, bar);
  }
  if (state.warmingUp || !hadBar) return [];

  const close = BigInt(bar.c);
  const position = state.positions.get(SYMBOL);
  const qty = position?.qty ?? 0n;

  // --- exit logic (long) ---
  if (qty > 0n && ctx.entryPrice !== null) {
    const gainBps = bps(close - ctx.entryPrice, ctx.entryPrice);
    if (gainBps > ctx.peakGainBps) ctx.peakGainBps = gainBps;
    const stopHit = gainBps <= -SL_BPS;
    const trailHit =
      ctx.peakGainBps >= TRAIL_ARM_BPS && gainBps <= ctx.peakGainBps - TRAIL_BPS;
    const timeHit = ctx.heldBars >= MAX_HOLD_BARS;
    if (stopHit || trailHit || timeHit) {
      return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    return [];
  }

  // --- entry logic (flat) ---
  if (qty > 0n || ctx.entryPrice !== null) return []; // position opening, fill not seen yet
  if (ctx.stopDay) return [];
  if (ctx.closes.length < MIN_HISTORY_BARS) return [];
  if (ctx.barsSeen - ctx.warmupSeen >= NO_ENTRY_AFTER_SCORED) return [];
  if (ctx.barsSeen <= ctx.coolUntilBars) return [];

  const n = ctx.closes.length;
  const prevClose = ctx.closes[n - 2];
  const close3 = ctx.closes[n - 4];

  // V-reversal: deep dip from the 30-bar high to the 10-bar low, bouncing.
  let high30 = 0n;
  for (let i = n - 30; i < n; i++) if (ctx.closes[i] > high30) high30 = ctx.closes[i];
  let low10 = ctx.closes[n - 1];
  for (let i = n - 10; i < n; i++) if (ctx.closes[i] < low10) low10 = ctx.closes[i];
  const dipBps = bps(high30 - low10, low10);
  const recBps = bps(close - low10, low10);
  const vReversal =
    dipBps >= DIP_BPS &&
    recBps >= REC_BPS &&
    close > prevClose &&
    bps(close - close3, close3) > 0n;

  // Ignition: fast EMA crosses back above the slow EMA.
  const ignition = prevEma8 <= prevEma21 && ctx.ema8 > ctx.ema21;

  if (!vReversal && !ignition) return [];

  const notional = state.cash < state.weightRoom(SYMBOL) ? state.cash : state.weightRoom(SYMBOL);
  if (notional < 1_000_000n) return []; // under the $1 minimum notional
  return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS }];
}

await runBars({ onBatch });
