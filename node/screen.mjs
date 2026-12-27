// Momentum screen: Weinstein Stage 2 (Phase 2) + volume expansion + Supertrend buy.
// Daily bars from external feed (Yahoo chart API, no key). No secrets.
// Universe: liquid large caps + SPY/QQQ. Each position <=5%, total ~30%.

export const UNIVERSE = ['SPY','QQQ','AAPL','MSFT','NVDA','AMZN','GOOGL','META','AVGO','JPM','LLY','UNH','XOM','COST','HD','PG','MA','V','NFLX','AMD'];

export async function fetchDaily(symbol, range='2y') {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`feed ${res.status} ${symbol}`);
  const j = await res.json();
  const r = j.chart.result[0], q = r.indicators.quote[0];
  const bars = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    if (q.close[i] == null) continue;
    bars.push({ t: r.timestamp[i], o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] ?? 0 });
  }
  return bars;
}

const sma = (xs, n) => xs.slice(-n).reduce((a,b)=>a+b,0)/n;

// Supertrend daily ATR10 (Wilder), hl2, x3 — same params as Michelle's watchlist.
export function supertrend(bars, period=10, mult=3) {
  if (bars.length < period + 2) return null;
  let atr = 0;
  for (let i = 1; i <= period; i++) {
    const b = bars[i], p = bars[i-1];
    atr += Math.max(b.h-b.l, Math.abs(b.h-p.c), Math.abs(b.l-p.c));
  }
  atr /= period;
  let upper = Infinity, lower = -Infinity, trend = 1, line = null, prevTrend = 1;
  for (let i = period + 1; i < bars.length; i++) {
    const b = bars[i], p = bars[i-1];
    const tr = Math.max(b.h-b.l, Math.abs(b.h-p.c), Math.abs(b.l-p.c));
    atr = (atr * (period - 1) + tr) / period;
    const hl2 = (b.h + b.l) / 2;
    const bu = hl2 + mult * atr, bl = hl2 - mult * atr;
    upper = (bu < upper || p.c > upper) ? bu : upper;
    lower = (bl > lower || p.c < lower) ? bl : lower;
    prevTrend = trend;
    if (trend === 1 && b.c < lower) trend = -1;
    else if (trend === -1 && b.c > upper) trend = 1;
    line = trend === 1 ? lower : upper;
  }
  return { trend, line, flipToBuy: prevTrend === -1 && trend === 1 };
}

// Weinstein Stage 2: price above rising 30-week MA (~150d), breakout, volume expansion.
export function stage2(bars) {
  if (bars.length < 170) return null;
  const closes = bars.map(b=>b.c), vols = bars.map(b=>b.v);
  const ma30w = sma(closes, 150);
  const ma30wPrev = sma(closes.slice(0,-20), 150); // ~4 weeks ago
  const price = closes.at(-1);
  const vol20 = sma(vols.slice(0,-5), 20);
  // 放量 within last 5 sessions (last bar may be holiday half-day / partial)
  const volRatio = Math.max(...vols.slice(-5)) / vol20;
  const high60 = Math.max(...closes.slice(-61,-1));
  return {
    price, ma30w,
    aboveMA: price > ma30w,
    maRising: ma30w > ma30wPrev,
    breakout: price >= high60 * 0.98,       // at/near 60d high breakout zone
    volRatio,
    volumeExpansion: volRatio >= 1.3,       // 放量: >=1.3x 20d avg
    momentum20: price / closes.at(-21) - 1,
  };
}

export function score(symbol, bars) {
  const s2 = stage2(bars), st = supertrend(bars);
  if (!s2 || !st) return null;
  // Hard gates: Stage 2 + Supertrend green. Volume expansion boosts rank.
  const pass = s2.aboveMA && s2.maRising && st.trend === 1;
  const rank = (st.flipToBuy ? 2 : 0) + (s2.volumeExpansion ? 1.5 : 0)
             + (s2.breakout ? 1 : 0) + Math.min(s2.momentum20, 0.3) * 5
             + Math.min(s2.volRatio - 1, 1);
  return { symbol, pass, rank, ...s2, supertrend: st.trend, stLine: st.line, flipToBuy: st.flipToBuy };
}

export async function screen(universe = UNIVERSE, maxNames = 6) {
  const out = [];
  for (const sym of universe) {
    try { const r = score(sym, await fetchDaily(sym)); if (r?.pass) out.push(r); }
    catch (e) { console.warn(sym, e.message); }
  }
  // Top maxNames x 5% = ~30% total. SPY/QQQ allowed as ballast if ranked in.
  return out.sort((a,b)=>b.rank-a.rank).slice(0, maxNames);
}

// Latest traded price (intraday) from the same Yahoo feed; null if unavailable.
export async function fetchPrice(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1m`;
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
  if (!res.ok) return null;
  const j = await res.json();
  const meta = j?.chart?.result?.[0]?.meta;
  const price = Number(meta?.regularMarketPrice);
  return Number.isFinite(price) && price > 0 ? price : null;
}
