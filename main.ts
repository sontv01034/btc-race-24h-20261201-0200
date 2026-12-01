// Dip-recovery mean-reversion bot for cbBTC (CBBTC/USDC), 1-minute bars.
//
// Idea: on a choppy, range-bound day the price keeps snapping back toward its
// 2-hour mean. The bot waits for a real dip — the close at least 80 bps below
// the 120-bar exponential mean — and only buys once the price has turned back
// up through that dip line, so it never catches a falling knife mid-drop. It
// sells the whole position once the price has run 40 bps past the mean, or
// cuts it at 200 bps below its average entry price. One full-size position at
// a time, long only, no leverage, no randomness, no clock: every decision is
// a pure function of the bars seen so far.
//
//   buy  : armed by a dip of >= 80 bps under EMA(120), fired when the close
//          climbs back above the EMA(120) minus 80 bps line
//   sell : close >= EMA(120) * 1.0040, or 200 bps under average entry, or
//          150 bps under the mean again (breakdown after entry), or a 40 bps
//          pullback from the running peak once the trade is 80 bps in profit
//   size : 100% of cash on a buy, 100% of the position on a sell
//   fill : orders decided on bar k fill at bar k+1's open; max slippage 200 bps
//          covers the largest 1-minute moves seen on the dev window (~50 bps)
//          with room, while still refusing absurd gaps. A buy the replay
//          rejects (a gapping open) is retried on the next bar while the
//          price is still below the exit line, instead of losing the setup.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// 2-hour exponential mean of closes (120 one-minute bars).
const MEAN_BARS = 120;
// A dip counts when the close sits this far under the mean (basis points).
const DIP_BPS = 80;
// Exit once the close runs this far past the mean (basis points).
const EXIT_OVER_BPS = 40;
// Stop out this far under the average entry price (basis points).
const STOP_BPS = 200;
// Exit a holding that has broken this far back under the mean (basis points):
// in a falling-mean crash this fires before the entry-based stop.
const BREAKDOWN_BPS = 150;
// Once a trade is this far in profit (basis points), a pullback of
// TRAIL_BPS from its running peak close locks the win in.
const TRAIL_ARM_BPS = 80;
const TRAIL_BPS = 40;
// Largest fill move tolerated from the latest close (basis points).
const MAX_SLIPPAGE_BPS = 200;

// Raw price units per USDC of position value: value = qty * price / 10^7
// (qty_scale 8 + price_scale 5 - quote_scale 6 = 7).
const VALUE_DIVISOR = 10_000_000n;

let ema = 0; // exponential mean of closes, in raw price units
let emaBars = 0; // closes folded into the mean so far
let armed = false; // true once a dip of DIP_BPS has been seen, awaiting recovery
let retryBuy = false; // a buy the replay rejected: try again while still below the exit line
let peakClose = 0; // highest close seen since the current entry, raw price units

function onBatch(state: BarsState, batch: Batch) {
  const bar = state.latest.get(SYMBOL);
  if (bar === undefined) return [];
  const close = Number(bar.c);
  if (!Number.isFinite(close) || close <= 0) return [];

  // A buy rejected on the previous bar (a gapping open) leaves us flat with
  // the setup already fired: remember to retry instead of waiting for a new dip.
  for (const fill of batch.fills) {
    if (fill.side === 'buy' && fill.status === 'rejected') retryBuy = true;
  }

  // Fold the close into the exponential mean.
  if (emaBars === 0) {
    ema = close;
  } else {
    ema += (2 / (MEAN_BARS + 1)) * (close - ema);
  }
  emaBars += 1;
  if (emaBars <= MEAN_BARS) return [];

  const held = state.positions.get(SYMBOL);
  const heldQty = held === undefined ? 0n : held.qty;
  const dipBps = ((ema - close) / close) * 10_000;

  if (heldQty === 0n) {
    peakClose = 0;
    // Flat: arm on a deep dip, buy on the recovery back through the dip line.
    // A rejected buy retries at once while the price is still below the exit
    // line; it clears on any fill (the position is no longer empty then).
    // The retry still waits for the recovery (dipBps under DIP_BPS): it only
    // skips waiting for a *new* dip, it never buys into a still-falling price.
    if (dipBps >= DIP_BPS) armed = true;
    const exitLine = ema * (1 + EXIT_OVER_BPS / 10_000);
    const buyNow = (armed && dipBps < DIP_BPS) || (retryBuy && dipBps < DIP_BPS && close < exitLine);
    retryBuy = false;
    if (buyNow) {
      armed = false;
      const cash = state.cash;
      if (cash <= 0n) return [];
      return [
        {
          side: 'buy',
          symbol: SYMBOL,
          notional_quote_units: cash,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        },
      ];
    }
    return [];
  }

  // Holding: average entry price from the position's cost, in raw price units.
  const avgEntry = Number((held.cost * VALUE_DIVISOR) / heldQty);
  const gainBps = ((close - avgEntry) / avgEntry) * 10_000;
  const exitLine = ema * (1 + EXIT_OVER_BPS / 10_000);
  if (close > peakClose) peakClose = close;
  const trailBps = ((peakClose - close) / peakClose) * 10_000;
  const trailed = gainBps >= TRAIL_ARM_BPS && trailBps >= TRAIL_BPS;
  if (close >= exitLine || gainBps <= -STOP_BPS || dipBps >= BREAKDOWN_BPS || trailed) {
    return [
      {
        side: 'sell',
        symbol: SYMBOL,
        qty: heldQty,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      },
    ];
  }
  return [];
}

await runBars({ onBatch });
