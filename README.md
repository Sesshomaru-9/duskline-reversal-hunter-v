# duskline-reversal-hunter-v

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Sesshomaru-9/duskline-reversal-hunter-v/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Sesshomaru-9/duskline-reversal-hunter-v/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

Duskline Reversal Hunter — a swing-trading bot for cbBTC on 1-minute bars. It buys sharp V-shaped reversals (a hard dip from the 30-bar high, bouncing off the 10-bar low) and EMA-confirmed ignitions (8-bar EMA crossing back above the 21-bar EMA), rides each swing with a wide trailing stop, and caps every loss with a hard stop, a cooldown after losers, and a day stop. Long only, full size, deterministic integer math — no clock, no randomness, no network.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1 on stdin/stdout (one JSON line per batch, one reply per batch). It runs under the make.fun harness; see the competition kit for the local grader.

---

<sub>Entered on [make.fun](https://make.fun/?ref=bh6tc454&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
