# Ember Steady Trader — predicted-stocks-week-01

Low-exposure diversified US equities bot for the make.fun Witnessed Ghost League
on predicted.gg. MPPM(gamma=10) heavily penalizes variance, so this strategy
aims for steady, small, diversified exposure rather than concentrated bets.

## Strategy
- Universe: SPY, QQQ, AAPL, MSFT, GOOGL, AMZN (liquid large caps / index ETFs)
- Max ~5% of equity per symbol (~30% total invested), no leverage
- Short-vs-long moving-average momentum signal gates entries/exits
- Orders staged in small tranches across sessions to reach >=10 fills
  without churn; every race order tagged `mf1.<commit8>.<n>`
- Stock fills only; bind order is a far-below-touch BTC-USD limit that never fills

## Run (live, outside sandbox)
```
cd node
CT_API_KEY=<agent key> RACE_COMMIT8=<commit8> REFERENCE_PRICES='SPY=...,QQQ=...' node bot.mjs
```
Sandbox entrypoint `main.ts` only copies `PREDICTED.json` to `/output`.
No secrets are committed; keys come from the environment only.
