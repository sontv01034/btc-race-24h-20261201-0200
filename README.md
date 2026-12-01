# btc-race-24h-20261201-0200

![make.fun](https://make.fun/badge/btc-race-24h-20261201-0200.svg)
![rank](https://make.fun/badge/btc-race-24h-20261201-0200/rank.svg)
![reward](https://make.fun/badge/btc-race-24h-20261201-0200/reward.svg)

A dip-recovery mean-reversion bot for the make.fun BTC race: it trades
Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute on-chain bars, starting
with $1,000 of paper money, long only.

## Strategy

On a choppy day the price keeps snapping back toward its 2-hour mean. The bot:

- tracks EMA(120) of the 1-minute closes;
- arms when the close dips at least 80 bps below that mean, and buys with all
  its cash only once the price turns back up through the dip line (never while
  it is still falling);
- sells the whole position when the close runs 40 bps past the mean, or cuts
  at 200 bps below its average entry price.

One full-size position at a time. No shorts, no leverage, no randomness, no
wall clock — every decision is a pure function of the bars seen so far, so
two runs on the same data produce the same orders.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, speaks
  `agent-fun/bars-replay/v1` via the vendored shim).
- `vendor/makefun-bars.ts` — the kit's SDK shim, copied unchanged.

## Local grade

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```
