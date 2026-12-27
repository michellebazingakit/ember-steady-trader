// Live stock trading bot starter for predicted-stocks-week-01 (Node 22+, stdlib only).
// Runs on your own machine/server across the five NYSE trading sessions, tagging every order
// with client_order_id "mf1.<commit8>.<n>" for repo-to-tape attribution.
//
// Uses real predicted.gg OpenAPI endpoints only: GET /v1/account, GET /v1/positions,
// and POST /v1/orders (with required asset_class="stock" and time_in_force="day").
// Because predicted.gg serves no market data feed (Decision 4), plug in your own external
// market price feed via PRICE_FEED_URL, REFERENCE_PRICES, or REFERENCE_PRICE (or replace
// resolveMarketPrice below).
//
// Required environment variables (never commit keys):
//   PREDICTED_API_URL or CT_API_URL  Base URL of the predicted.gg API (default "https://api.predicted.gg")
//   CT_API_KEY                       API key for your bound predicted.gg agent
//   RACE_COMMIT8                     First 8 hex chars of your submitted git commit SHA
// Optional environment variables:
//   TRADE_SYMBOLS                    Comma-separated symbols (default "SPY,AAPL,NVDA")
//   PRICE_FEED_URL                   External JSON price endpoint (supports "{symbol}" placeholder)
//   REFERENCE_PRICES                 JSON map or "SYM=PRICE,..." caller-supplied prices
//   REFERENCE_PRICE                  Single-symbol fallback reference price
//   POLL_INTERVAL_SEC                Seconds between strategy ticks (default "300")
//   MAX_POSITION_FRAC                Max equity fraction per symbol (default "0.15", tuned for MPPM gamma=10)
//   ONCE                             Set to "1" to run a single evaluation cycle and exit

import { resolve } from 'node:path';
import { screen, fetchDaily, fetchPrice, supertrend, UNIVERSE } from './screen.mjs';
import { exitSignal } from './exits.mjs';
import { pathToFileURL } from 'node:url';

const COMMIT8_RE = /^[0-9a-f]{8}$/i;
const ASSET_CLASS = 'stock';
const TIME_IN_FORCE = 'day';

function requiredEnv(names) {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  throw new Error(`Missing required environment variable: ${names.join(' or ')}`);
}

async function apiJson(baseUrl, apiKey, path, init = {}) {
  const url = `${baseUrl.replace(/\/+$/, '')}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      ...(init.headers ?? {}),
    },
  });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${path}: ${body.slice(0, 400)}`);
  }
  return JSON.parse(body);
}

function parseReferencePrices() {
  const out = new Map();
  const raw = process.env.REFERENCE_PRICES?.trim();
  if (!raw) return out;
  if (raw.startsWith('{')) {
    const parsed = JSON.parse(raw);
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) out.set(k.trim(), n);
    }
    return out;
  }
  for (const pair of raw.split(',')) {
    const [sym, val] = pair.split('=');
    const n = Number(val);
    if (sym?.trim() && Number.isFinite(n) && n > 0) out.set(sym.trim(), n);
  }
  return out;
}

/**
 * Read a caller-supplied or external market price for `symbol`.
 * predicted.gg intentionally sends no market quotes; replace this function with your own market data source.
 */
async function resolveMarketPrice(state, symbol, position) {
  if (state.priceFeedUrl) {
    const url = state.priceFeedUrl.includes('{symbol}')
      ? state.priceFeedUrl.replaceAll('{symbol}', encodeURIComponent(symbol))
      : state.priceFeedUrl;
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    if (!res.ok) {
      throw new Error(`External price feed HTTP ${res.status} for ${symbol}`);
    }
    const doc = await res.json();
    const candidate = Number(doc?.[symbol] ?? doc?.mid ?? doc?.last ?? doc?.price ?? doc?.bid);
    if (Number.isFinite(candidate) && candidate > 0) return candidate;
  }
  const refMapPrice = state.referencePrices.get(symbol);
  if (Number.isFinite(refMapPrice) && refMapPrice > 0) return refMapPrice;
  if (Number.isFinite(state.referencePrice) && state.referencePrice > 0) return state.referencePrice;
  try { const live = await fetchPrice(symbol); if (live) return live; } catch {}
  if (position && Number.isFinite(position.markPrice) && position.markPrice > 0) return position.markPrice;
  return null;
}

/** Simple short-vs-long moving-average momentum signal with conservative risk sizing for MPPM(gamma=10). */
function computeSignal(closes) {
  if (closes.length < 12) return 0;
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const fast = mean(closes.slice(-4));
  const slow = mean(closes.slice(-12));
  const diff = (fast - slow) / slow;
  if (diff > 0.004) return 1;
  if (diff < -0.004) return -1;
  return 0;
}

async function step(state) {
  const [account, posList] = await Promise.all([
    apiJson(state.baseUrl, state.apiKey, '/v1/account'),
    apiJson(state.baseUrl, state.apiKey, '/v1/positions'),
  ]);
  const equity = Number(account.equity ?? 0);
  if (!Number.isFinite(equity) || equity <= 0) {
    throw new Error('Account equity unavailable or non-positive');
  }
  const positions = new Map(
    (posList.items ?? []).map((p) => [
      String(p.symbol),
      {
        qty: Number(p.qty ?? 0),
        markPrice: p.mark_price != null ? Number(p.mark_price) : null,
        avgCost: Number(p.avg_cost ?? p.average_cost ?? p.cost_basis ?? 0) || null,
      },
    ]),
  );

  for (const symbol of state.symbols) {
    const pos = positions.get(symbol) ?? { qty: 0, markPrice: null };
    const price = await resolveMarketPrice(state, symbol, pos);
    if (price === null) {
      console.warn(`[${new Date().toISOString()}] no external price for ${symbol}; set PRICE_FEED_URL or REFERENCE_PRICES`);
      continue;
    }

    const hist = state.history.get(symbol) ?? [];
    hist.push(price);
    if (hist.length > 32) hist.shift();
    state.history.set(symbol, hist);

    // Daily momentum screen (Stage2 + Supertrend green), cached per UTC day.
    const day = new Date().toISOString().slice(0,10);
    if (state.screenDay !== day) {
      state.screenDay = day;
      try { state.selected = new Set((await screen()).map(r=>r.symbol)); }
      catch(e){ console.warn('screen failed', e.message); state.selected = new Set(); }
      console.log('selected', [...state.selected].join(','));
    }
    // Exits first: -7% stop, +10% half then breakeven/trailing, Supertrend red.
    const ps = state.posState[symbol] ?? (pos.qty>0 ? {avgCost: pos.avgCost ?? price, qty: pos.qty, tpDone:false, peak:price} : null);
    if (ps && pos.qty>0) {
      ps.qty = pos.qty; ps.peak = Math.max(ps.peak ?? price, price);
      if (!ps.avgCost && pos.avgCost) ps.avgCost = pos.avgCost;
      let sig = exitSignal(ps, price);
      if (!sig) { try { const st = supertrend(await fetchDaily(symbol)); if (st && st.trend===-1) sig={action:'sell_all',reason:'Supertrend red',qty:pos.qty}; } catch{} }
      if (sig) {
        state.seq += 1;
        const cid = `mf1.${state.commit8}.${state.seq}`;
        await apiJson(state.baseUrl, state.apiKey, '/v1/orders', {method:'POST', body: JSON.stringify({client_order_id:cid,symbol,asset_class:ASSET_CLASS,side:'sell',type:'market',qty:Math.min(pos.qty,sig.qty).toFixed(6),time_in_force:TIME_IN_FORCE})});
        console.log(`exit ${symbol} ${sig.action} ${sig.reason} id=${cid}`);
        if (sig.action==='sell_half') ps.tpDone = true; else delete state.posState[symbol];
        if (state.posState[symbol]) state.posState[symbol]=ps;
        continue;
      }
      state.posState[symbol]=ps;
    }
    const signal = state.selected?.has(symbol) ? 1 : 0;
    const currentValue = pos.qty * price;
    const targetNotional = signal > 0 ? equity * state.maxPosFrac : 0;
    // Stage entries: at most half target per day => >=2 fills/name across Dec28-29.
    const boughtKey = symbol+day;
    const capToday = equity * state.maxPosFrac / 2 - (state.boughtToday[boughtKey] ?? 0);
    let deltaNotional = targetNotional - currentValue;
    if (deltaNotional > 0) deltaNotional = Math.min(deltaNotional, Math.max(0, capToday));
    if (Math.abs(deltaNotional) < equity * 0.01) continue;

    state.seq += 1;
    const clientOrderId = `mf1.${state.commit8}.${state.seq}`;
    let orderRequest;
    if (deltaNotional > 0) {
      orderRequest = {
        client_order_id: clientOrderId,
        symbol,
        asset_class: ASSET_CLASS,
        side: 'buy',
        type: 'market',
        notional: deltaNotional.toFixed(2),
        time_in_force: TIME_IN_FORCE,
      };
    } else {
      const sellQty = Math.min(pos.qty, Math.abs(deltaNotional) / price);
      if (!(sellQty > 0)) continue;
      orderRequest = {
        client_order_id: clientOrderId,
        symbol,
        asset_class: ASSET_CLASS,
        side: 'sell',
        type: 'market',
        qty: sellQty.toFixed(6),
        time_in_force: TIME_IN_FORCE,
      };
    }

    const accepted = await apiJson(state.baseUrl, state.apiKey, '/v1/orders', {
      method: 'POST',
      body: JSON.stringify(orderRequest),
    });
    const orderStatus = accepted.order?.status ?? 'accepted';
    const orderId = accepted.receipt?.order_id ?? accepted.order?.id ?? '';
    const sizeDesc = orderRequest.notional ? `$${orderRequest.notional}` : orderRequest.qty;
    if(orderRequest.side==='buy'){state.boughtToday[symbol+new Date().toISOString().slice(0,10)]=(state.boughtToday[symbol+new Date().toISOString().slice(0,10)]??0)+Number(orderRequest.notional); state.posState[symbol]=state.posState[symbol]??{avgCost:price,qty:pos.qty,tpDone:false,peak:price};}
    console.log(`[${new Date().toISOString()}] ${orderRequest.side} ${sizeDesc} ${symbol} id=${clientOrderId} order=${orderId} status=${orderStatus}`);
  }
}

async function main() {
  const baseUrl = process.env.PREDICTED_API_URL?.trim() || process.env.CT_API_URL?.trim() || 'https://api.predicted.gg';
  const apiKey = requiredEnv(['CT_API_KEY']);
  const commit8 = requiredEnv(['RACE_COMMIT8']).toLowerCase();
  if (!COMMIT8_RE.test(commit8)) {
    throw new Error('RACE_COMMIT8 must be exactly 8 hex characters from your submitted commit SHA');
  }
  const symbols = (process.env.TRADE_SYMBOLS ?? UNIVERSE.join(','))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const pollSec = Math.max(10, Number(process.env.POLL_INTERVAL_SEC ?? '300'));
  const maxPosFrac = Math.min(0.25, Math.max(0.01, Number(process.env.MAX_POSITION_FRAC ?? '0.05')));
  const priceFeedUrl = process.env.PRICE_FEED_URL?.trim() || '';
  const referencePrices = parseReferencePrices();
  const refSingle = Number(process.env.REFERENCE_PRICE ?? '');
  const referencePrice = Number.isFinite(refSingle) && refSingle > 0 ? refSingle : null;
  const runOnce = process.env.ONCE === '1';

  const state = {
    baseUrl,
    apiKey,
    commit8,
    symbols,
    maxPosFrac,
    priceFeedUrl,
    referencePrices,
    referencePrice,
    seq: Math.floor(Date.now() / 1000), // unique across restarts/nights
    history: new Map(),
    posState: {}, boughtToday: {}, selected: new Set(), screenDay: null,
  };
  console.log(`Starting predicted-stocks-week-01 bot (asset_class=${ASSET_CLASS}, tif=${TIME_IN_FORCE}, symbols=${symbols.join(',')}, commit8=${commit8}, maxPosFrac=${maxPosFrac})`);

  const marketOpen = () => {
    if (process.env.FORCE === '1') return true;
    const et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const mins = et.getHours() * 60 + et.getMinutes();
    return et.getDay() >= 1 && et.getDay() <= 5 && mins >= 570 && mins < 960; // 09:30-16:00 ET
  };
  while (true) {
    try {
      if (marketOpen()) await step(state);
      else console.log(`[${new Date().toISOString()}] NYSE closed, waiting`);
    } catch (err) {
      console.error(`[${new Date().toISOString()}] cycle error: ${err.message}`);
    }
    if (runOnce) break;
    await new Promise((r) => setTimeout(r, pollSec * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
