// Exit rules (Michelle): -7% stop sell all; +10% sell half once, then stop
// raised to breakeven (avg cost); remainder exits on -5% trailing from peak
// or Supertrend flip red (checked in bot via screen data).
export const STOP_LOSS=-0.07, TAKE_PROFIT=0.10, TRAILING=-0.05;
export function exitSignal(st, price){
  const {avgCost,qty,tpDone,peak}=st||{};
  if(!(avgCost>0)||!(qty>0)||!(price>0)) return null;
  const pnl=price/avgCost-1;
  if(tpDone && price<=avgCost) return {action:'sell_all',reason:'breakeven stop',qty};
  if(tpDone && peak>0 && price/peak-1<=TRAILING) return {action:'sell_all',reason:'trailing -5% from peak',qty};
  if(pnl<=STOP_LOSS) return {action:'sell_all',reason:`stop -7% (${(pnl*100).toFixed(1)}%)`,qty};
  if(pnl>=TAKE_PROFIT && !tpDone) return {action:'sell_half',reason:`take profit +10% (${(pnl*100).toFixed(1)}%)`,qty:qty/2};
  return null;
}
