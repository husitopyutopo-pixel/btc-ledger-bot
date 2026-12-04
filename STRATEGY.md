# Strategy: guarded dip-buying

This bot trades ETH, SOL and RAY against BTC on 15-minute candles, and
it spends most of its time doing nothing. That is deliberate. The score
is final BTC multiplied by one minus the worst drawdown, so sitting in
BTC cannot lose anything, while every trade pays 0.3% each way and
every position held through a slide deepens the drawdown that the
score multiplies against. The bot therefore trades only when a dip
looks like a brief dislocation, takes its profit quickly, and cuts
the trade if the dislocation turns into a slide.

## The decision, step by step

For each asset separately, the bot keeps the last 48 closes (prices
quoted in BTC) and rebuilds its own ledger: its BTC balance, the
quantity it holds of each asset, and any order still waiting to fill.
An order fills at the next candle's open, so when a line for an asset
arrives, the bot first settles that asset's outstanding order at this
line's open, with the 0.3% fee, using exact integer arithmetic. Total
holdings are the rebuilt BTC balance plus every position valued at its
latest close.

**Buy.** When the latest close is at least 1.2% below the average of
the last 16 closes, the bot buys 40% of total holdings in that asset.
Two guards apply:

- The close must not also be more than 1% below the average of the
  last 48 closes. A dip inside a flat or rising range is a dislocation
  worth buying; a price already sliding for hours is a falling knife,
  and buying it is how drawdowns happen.
- The bot holds no position in the asset, has no order waiting for
  it, and is not in the short cooldown that follows a sell. At most
  one order per asset is ever outstanding, and a buy never spends
  more BTC than is free after reserving the spends of orders still
  waiting to fill.

**Sell.** A position is sold in full, never in part, on whichever of
these happens first:

- The close climbs back to 0.8% above the 16-close average. The
  dislocation has corrected, the small gain is banked, and the bot
  goes back to holding BTC.
- The close falls 2% below the close at which the buy was decided.
  The dip was not a dislocation after all; the loss is cut at about
  0.8% of total holdings plus fees instead of being ridden down.

After a sell the bot waits four candles for that asset before it may
buy again, so it cannot retrade the same whipsaw twice in a row.

**Everything else is a hold.** Fewer than 16 closes seen, no dip, a
downtrend guard triggered, a line that cannot be parsed, a price that
is not a positive integer string: all hold. A malformed line is never
a reason to guess.

## Why this shape

On the practice window (288 fifteen-minute candles, 1–4 December
2026) the bot's behaviour was compared against several genuinely
different families before this one was chosen: moving-average trend
following, Donchian breakout entries, pullback entries in an uptrend,
and this dip-buying mean reversion. Trend following and breakouts lost
money after fees in both halves of the window — by the time a trend
is visible in 15-minute closes, the fill at the next open has already
given most of it back, and every whipsaw costs 0.6% round-trip.
Dip-buying was the only family that finished above holding BTC in
both halves, with a worst drawdown under 1%.

Two refinements were tested and rejected on the same data. Scaling
the dip threshold to each asset's recent volatility produced more
trades, a worse score and a drawdown over 2%: it bought too much
noise. A trailing exit below the peak since entry cut into winners
without reducing drawdown, because the average-reversion exit already
sells into strength. The size, 40% of holdings, was set from a sweep
of 20% to 60% on the same eight-trade set: the score rose
monotonically with size in both halves, which is leverage on eight
trades in one window rather than evidence, so the middle of the
range was chosen to cap what any single stopped-out trade can cost.

The final window is recorded after entries close, so none of this is
a promise about it. What carries over is the shape, not the numbers:
trade rarely, only on dips that are not slides, exit quickly either
way, and let the drawdown term stay small by spending most of the
time in BTC.

## Determinism and limits

The bot uses no randomness, no clock, no network and no files. All
comparisons are exact integer arithmetic on BigInt pBTC values, so two
runs on the same candles give identical decisions. It answers every
line exactly once and exits when its input closes.
