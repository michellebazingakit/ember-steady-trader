// Ember Steady Trader entrypoint for predicted-stocks-week-01.
// Strategy lives in node/bot.mjs: Phase 2 momentum + volume + Supertrend buy,
// -7% stop, +10% sell half then breakeven stop. This sandbox has no network
// and no secrets, so it only publishes the bind receipt for scoring.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const botDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const receiptPath = join(botDir, 'PREDICTED.json');

if (!existsSync(receiptPath)) {
  console.error('ember-steady-trader: PREDICTED.json missing at repo root');
  process.exit(1);
}
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
if (!receipt.handle || !receipt.order || !receipt.receipt) {
  console.error('ember-steady-trader: PREDICTED.json lacks handle/order/receipt');
  process.exit(1);
}
mkdirSync(outputDir, { recursive: true });
copyFileSync(receiptPath, join(outputDir, 'PREDICTED.json'));
console.log(`ember-steady-trader: bind receipt for ${receipt.handle} published to ${outputDir}`);
