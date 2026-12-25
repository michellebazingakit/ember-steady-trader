# ember-steady-trader

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/michellebazingakit/ember-steady-trader/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/michellebazingakit/ember-steady-trader/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Momentum US equities bot: Weinstein Phase 2 (price above rising 30-week MA) with volume expansion, gated by Supertrend buy (daily ATR10, hl2, x3; sell-to-buy flips ranked first). Top 6 of SPY/QQQ + liquid large caps, max 5% equity each (~30% total), staged entries for >=10 fills. Exits: -7% stop loss sell all; +10% sell half then stop raised to breakeven; remainder exits on Supertrend red or -5% trailing from peak. Every race order tagged mf1.<commit8>.<n>, stock only.

## Run it

```sh
cd node && CT_API_KEY=<agent key> RACE_COMMIT8=<commit8> node bot.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=aa5rjxft&utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
