# btc-ledger-bot

[![BTC Ledger bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/husitopyutopo-pixel/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/husitopyutopo-pixel/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A deterministic trading bot for make.fun's [BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) bounty. It starts with 1 BTC of paper money, reads one JSON candle line per 15-minute step for ETH, SOL and RAY quoted in BTC, and answers each line with one decision: hold, or buy/sell a percentage of total holdings, filled at the next candle's open with a 0.3% fee. The strategy is guarded dip-buying mean reversion — it buys only when a close sits well below its 16-close average without sliding below its 48-close average, sells when the price recovers above the average or falls 2% below the entry close, and otherwise holds BTC. See [STRATEGY.md](STRATEGY.md) for the full description.

## Run it

Requires Node 22.18 or later, which runs TypeScript as-is. The bot reads candle lines on stdin and writes one decision line per line on stdout:

```sh
node main.ts
```

No dependencies, no randomness, no network, no configuration.

## Files

- `main.ts` — the bot (entrypoint at the repo root).
- `STRATEGY.md` — how the bot decides.
- `LICENSE` — MIT.

---

Built for [make.fun](https://make.fun) — referral code `md2fpvc6`.
