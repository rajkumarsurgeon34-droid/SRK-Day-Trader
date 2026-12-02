// SRK Day Trader — strategy advisor.
// 1) suggestStrategies: picks option strategies (with strikes) for the market view and IV.
// 2) monitorPosition: checks an open strategy against the live chain and says if the market is moving against it.
// 3) adjustments: concrete repair / profit-taking moves for every preset, each re-priced so you see the effect.
import { analyzeStrategy, blackScholes, presetLegs, PRESETS } from './skills.js';

const R2 = (x) => Math.round(x * 100) / 100;
const roundTo = (x, step) => Math.round(x / step) * step;
const sgn = (L) => (L.side === 'buy' ? 1 : -1);
const fmt = (x) => Math.round(x).toLocaleString('en-IN');

export const DIRECTION = {
  long_call: 'bullish', bull_call_spread: 'bullish', bull_put_spread: 'bullish',
  long_put: 'bearish', bear_put_spread: 'bearish', bear_call_spread: 'bearish',
  iron_condor: 'neutral', iron_fly: 'neutral', short_strangle: 'neutral', short_straddle: 'neutral',
  long_straddle: 'big move', long_strangle: 'big move',
};
export const ivLevel = (iv) => (iv == null ? 'normal' : iv < 12 ? 'low' : iv > 17 ? 'high' : 'normal');
export const expectedMove = (spot, iv, days) => spot * ((iv || 12) / 100) * Math.sqrt(Math.max(days, 1) / 365);

// Current premium of one option: chain LTP when available, otherwise Black-Scholes.
export function premiumOf(kind, strike, ctx) {
  const r = ctx.chain && ctx.chain.find((x) => x.strike === strike);
  const v = r ? (kind === 'CE' ? r.ceLtp : r.peLtp) : null;
  if (v > 0) return R2(v);
  const t = Math.max(ctx.days, 0.2) / 365;
  return R2(Math.max(blackScholes(ctx.spot, strike, t, (ctx.iv || 12) / 100, 0.065, kind).price, 0.05));
}

// Probability of finishing in profit (lognormal, from the expiry payoff curve).
export function probProfit(R, spot, iv, days, offset = 0) {
  const s = ((iv || 12) / 100) * Math.sqrt(Math.max(days, 0.2) / 365);
  let p = 0, tot = 0;
  for (let i = 1; i < R.curve.length; i++) {
    const [x0] = R.curve[i - 1], [x1, y] = R.curve[i], x = (x0 + x1) / 2, dx = x1 - x0;
    if (dx <= 0) continue;
    const z = (Math.log(x / spot) + s * s / 2) / s, f = Math.exp(-z * z / 2) / (x * s * Math.sqrt(2 * Math.PI));
    tot += f * dx; if (y + offset > 0) p += f * dx;
  }
  return tot > 0 ? Math.min(Math.max((p / tot) * 100, 0), 100) : null;
}

// Expiry picture of a set of legs plus profit/loss already booked.
export function structure(legs, realised, ctx, lot, lots) {
  if (!legs.length) return { maxProfit: realised, maxLoss: realised, breakevens: [], greeks: { delta: 0, gamma: 0, theta: 0, vega: 0 }, payoff: () => realised, flat: true };
  const R = analyzeStrategy(legs, ctx.spot, Math.max(ctx.days, 0), ctx.iv || 12, lot, lots);
  const vals = R.curve.map(([, y]) => y + realised), bes = [];
  for (let i = 1; i < vals.length; i++) {
    const a = vals[i - 1], b = vals[i];
    if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) {
      const x = R.curve[i - 1][0] + (R.curve[i][0] - R.curve[i - 1][0]) * (b !== a ? -a / (b - a) : 0);
      if (!bes.length || Math.abs(x - bes.at(-1)) > 5) bes.push(Math.round(x));
    }
  }
  return { maxProfit: R.maxProfit + realised, maxLoss: R.maxLoss + realised, breakevens: bes, greeks: R.greeks,
    payoff: (S) => R.payoff(S) + realised, R, flat: false };
}

// Exit plan for a new trade (₹, for the whole position).
export function exitPlan(preset, R) {
  const credit = R.netType === 'credit', prem = Math.abs(R.netTotal);
  const finite = Number.isFinite(R.maxLoss);
  if (credit) {
    const tp = preset === 'iron_fly' || preset === 'short_straddle' ? 0.3 : 0.5;
    const stop = finite ? Math.min(2 * prem, 0.6 * -R.maxLoss) : 2 * prem;
    return { target: R2(prem * tp), stop: -R2(stop), text: `Book at ${Math.round(tp * 100)}% of the credit (₹${fmt(prem * tp)}); exit if the loss reaches ₹${fmt(stop)}${finite ? '' : ' (about 2× the credit)'}. Square off by 3:15 pm on expiry day.` };
  }
  const isVol = preset === 'long_straddle' || preset === 'long_strangle';
  const spread = Number.isFinite(R.maxProfit);
  const target = spread ? 0.7 * R.maxProfit : prem * (isVol ? 0.5 : 0.6);
  const stop = prem * (isVol ? 0.35 : 0.5);
  return { target: R2(target), stop: -R2(stop), text: `Book at ₹${fmt(target)} profit${spread ? ' (70% of max)' : ''}; exit if the loss reaches ₹${fmt(stop)} (${Math.round((stop / prem) * 100)}% of what you paid). Don't hold a bought option into the last hour of expiry day.` };
}

// ═══ 1. Suggest strategies ══════════════════════════════════════════════════
const PICKS = {
  bullish: { low: ['bull_call_spread', 'long_call'], normal: ['bull_call_spread', 'bull_put_spread', 'long_call'], high: ['bull_put_spread', 'bull_call_spread'] },
  'mildly bullish': { low: ['bull_call_spread', 'bull_put_spread'], normal: ['bull_put_spread', 'bull_call_spread'], high: ['bull_put_spread', 'iron_condor'] },
  neutral: { low: ['iron_condor', 'long_straddle'], normal: ['iron_condor', 'iron_fly'], high: ['iron_condor', 'iron_fly', 'short_strangle'] },
  'mildly bearish': { low: ['bear_put_spread', 'bear_call_spread'], normal: ['bear_call_spread', 'bear_put_spread'], high: ['bear_call_spread', 'iron_condor'] },
  bearish: { low: ['bear_put_spread', 'long_put'], normal: ['bear_put_spread', 'bear_call_spread', 'long_put'], high: ['bear_call_spread', 'bear_put_spread'] },
  'big move': { low: ['long_straddle', 'long_strangle'], normal: ['long_strangle', 'long_straddle'], high: ['long_strangle'] },
};
const WHY = {
  long_call: 'Simple bullish bet with limited loss; works best when IV is low and you expect a quick, strong move up.',
  long_put: 'Simple bearish bet with limited loss; works best when IV is low and you expect a quick fall.',
  bull_call_spread: 'Bullish with lower cost than a naked call; the sold call pays for part of it. Loss and profit both capped.',
  bear_put_spread: 'Bearish with lower cost than a naked put; loss and profit both capped.',
  bull_put_spread: 'Collects premium below support; wins if the market stays up, goes sideways or falls a little. Time decay works for you.',
  bear_call_spread: 'Collects premium above resistance; wins if the market stays down, sideways or rises a little.',
  iron_condor: 'Range-bound view: sells premium on both sides beyond the expected move, with wings to cap the loss.',
  iron_fly: 'Tight range view near the current price: bigger credit than a condor but needs the index to stay close.',
  short_strangle: 'High IV, sideways view: collects the most premium but the loss is UNLIMITED — only with strict stops and enough margin.',
  short_straddle: 'Sells the ATM straddle: maximum decay, unlimited risk on both sides.',
  long_straddle: 'Expecting a big move but not sure which way (event, breakout); cheap when IV is low.',
  long_strangle: 'Like a straddle but cheaper; needs a bigger move.',
};
function strikesFor(name, { spot, step, em, support, resistance }) {
  const atm = roundTo(spot, step), w = Math.max(step, roundTo(em * 0.5, step)), far = Math.max(2 * step, roundTo(em, step));
  const sp = support && support < spot - step ? Math.min(support, roundTo(spot - 0.5 * em, step)) : roundTo(spot - Math.max(0.6 * em, step), step);
  const sc = resistance && resistance > spot + step ? Math.max(resistance, roundTo(spot + 0.5 * em, step)) : roundTo(spot + Math.max(0.6 * em, step), step);
  const c1 = Math.min(roundTo(spot - em, step), atm - step), c2 = Math.max(roundTo(spot + em, step), atm + step);
  return {
    long_call: [atm], long_put: [atm], short_straddle: [atm], long_straddle: [atm],
    bull_call_spread: [atm, atm + far], bear_put_spread: [atm - far, atm],
    bull_put_spread: [sp - w, sp], bear_call_spread: [sc, sc + w],
    iron_condor: [c1 - w, c1, c2, c2 + w], iron_fly: [atm - far, atm, atm + far],
    short_strangle: [roundTo(spot - 1.2 * em, step), roundTo(spot + 1.2 * em, step)],
    long_strangle: [Math.min(roundTo(spot - 0.5 * em, step), atm - step), Math.max(roundTo(spot + 0.5 * em, step), atm + step)],
  }[name];
}
export function suggestStrategies({ view = 'neutral', spot, step = 50, days = 7, iv = 12, chain = null, support = null, resistance = null, lot, lots = 1 }) {
  if (!spot || !lot) throw new Error('Need spot and lot size');
  const lvl = ivLevel(iv), em = expectedMove(spot, iv, days);
  let names = (PICKS[view] || PICKS.neutral)[lvl];
  if (days <= 0) names = names.filter((n) => !['short_strangle', 'short_straddle', 'long_call', 'long_put'].includes(n));
  if (!names.length) names = ['iron_condor'];
  const ctx = { spot, days, iv, chain };
  return names.map((name, rank) => {
    const strikes = strikesFor(name, { spot, step, em, support, resistance });
    const legs = presetLegs(name, strikes).map((L) => ({ ...L, premium: premiumOf(L.kind, L.strike, ctx) }));
    const R = analyzeStrategy(legs, spot, Math.max(days, 0), iv, lot, lots);
    const plan = exitPlan(name, R);
    const pop = probProfit(R, spot, iv, days);
    return { name, label: PRESETS[name].label, rank, best: rank === 0, view, ivLevel: lvl, strikes: legs.map((L) => L.strike), legs,
      netType: R.netType, netTotal: R.netTotal, maxProfit: R.maxProfit, maxLoss: R.maxLoss, breakevens: R.breakevens, rr: R.rr,
      greeks: R.greeks, pop, plan, why: WHY[name], expectedMove: em, R };
  });
}

// ═══ 2. Monitor an open position ════════════════════════════════════════════
// pos: { preset, legs:[{side,kind,strike,premium}], lot, lots, entrySpot, realised, plan:{target,stop} }
// ctx: { spot, days, iv, chain, step }
export function positionPnl(pos, ctx) {
  const qty = pos.lot * pos.lots;
  const legs = pos.legs.map((L) => ({ ...L, now: premiumOf(L.kind, L.strike, ctx) }));
  const open = legs.reduce((a, L) => a + sgn(L) * (L.now - L.premium) * qty, 0);
  return { legs, open, pnl: (pos.realised || 0) + open };
}
export function monitorPosition(pos, ctx) {
  const step = ctx.step || 50, qty = pos.lot * pos.lots;
  const { legs, pnl } = positionPnl(pos, ctx);
  const st = structure(pos.legs, pos.realised || 0, ctx, pos.lot, pos.lots);
  const em = expectedMove(ctx.spot, ctx.iv, Math.max(ctx.days, 1)), emDay = expectedMove(ctx.spot, ctx.iv, 1);
  const dir = DIRECTION[pos.preset] || 'neutral';
  const reasons = []; let danger = false, warn = false, threat = null;
  // short strikes being tested
  const atmShort = pos.preset === 'iron_fly' || pos.preset === 'short_straddle';   // sold at the money: judge by breakevens instead
  if (atmShort && st.breakevens.length === 2) {
    const [lo, hi] = st.breakevens, room = Math.max(step, 0.5 * emDay);
    if (ctx.spot >= hi || ctx.spot <= lo) { danger = true; threat = ctx.spot >= hi ? 'up' : 'down'; reasons.push(`Spot ${Math.round(ctx.spot)} is outside your breakevens ${lo} – ${hi}.`); }
    else if (hi - ctx.spot <= room || ctx.spot - lo <= room) { warn = true; threat = hi - ctx.spot <= room ? 'up' : 'down'; reasons.push(`Spot is close to your ${hi - ctx.spot <= room ? 'upper' : 'lower'} breakeven (${hi - ctx.spot <= room ? hi : lo}).`); }
  }
  for (const L of legs.filter((x) => x.side === 'sell' && !atmShort)) {
    const d = L.kind === 'CE' ? L.strike - ctx.spot : ctx.spot - L.strike;
    if (d <= 0) { danger = true; threat = L.kind === 'CE' ? 'up' : 'down'; reasons.push(`${L.kind === 'CE' ? 'Spot is above' : 'Spot is below'} your sold ${L.strike} ${L.kind} — this leg is in the money.`); }
    else if (d <= Math.max(step, 0.6 * emDay)) { warn = true; threat = threat || (L.kind === 'CE' ? 'up' : 'down'); reasons.push(`Spot is only ${Math.round(d)} pts from your sold ${L.strike} ${L.kind}.`); }
  }
  // directional trades going the wrong way
  const move = ctx.spot - pos.entrySpot;
  if (dir === 'bullish' && move < -0.5 * emDay) { warn = true; threat = threat || 'down'; reasons.push(`Bullish trade, but the index is down ${Math.round(-move)} pts since entry.`); }
  if (dir === 'bearish' && move > 0.5 * emDay) { warn = true; threat = threat || 'up'; reasons.push(`Bearish trade, but the index is up ${Math.round(move)} pts since entry.`); }
  if (dir === 'big move' && Math.abs(move) < 0.3 * em && pnl < 0) { warn = true; threat = threat || 'flat'; reasons.push('You need a big move, but the index is going nowhere — time decay is eating the premium.'); }
  // would lose at expiry from here
  const atExpiry = st.payoff(ctx.spot);
  if (atExpiry < 0 && (danger || warn)) reasons.push(`If the index stays at ${Math.round(ctx.spot)}, this position loses ₹${fmt(-atExpiry)} at expiry.`);
  const plan = pos.plan || {};
  let status = 'OK';
  if (plan.target != null && pnl >= plan.target) { status = 'TARGET'; reasons.unshift(`Profit ₹${fmt(pnl)} has reached your target ₹${fmt(plan.target)} — consider booking.`); }
  else if ((plan.stop != null && pnl <= plan.stop) || danger) { status = 'DANGER'; if (plan.stop != null && pnl <= plan.stop) reasons.unshift(`Loss ₹${fmt(-pnl)} has hit your stop (₹${fmt(-plan.stop)}).`); }
  else if (warn || (plan.stop != null && pnl <= plan.stop * 0.5)) { status = 'WARNING'; if (plan.stop != null && pnl <= plan.stop * 0.5 && !warn) reasons.push(`Loss ₹${fmt(-pnl)} is past half of your stop.`); }
  if (!threat) threat = move >= 0 ? 'up' : 'down';
  if (ctx.days <= 0) reasons.push('Expiry day: gamma risk is highest — adjust or exit early, square off by 3:15 pm.');
  if (!reasons.length) reasons.push('Position is within its plan.');
  const res = { status, pnl, legs, threat, reasons, spot: ctx.spot, breakevens: st.breakevens, maxProfit: st.maxProfit, maxLoss: st.maxLoss, greeks: st.greeks, qty };
  res.adjustments = adjustments(pos, ctx, res);
  return res;
}

// ═══ 3. Adjustments ═════════════════════════════════════════════════════════
// action: { op:'close', i } closes pos.legs[i]; { op:'open', side, kind, strike } opens a new leg at today's premium.
export function applyAdjustment(pos, actions, ctx) {
  const qty = pos.lot * pos.lots, closing = new Set(actions.filter((a) => a.op === 'close').map((a) => a.i));
  let realised = pos.realised || 0, cash = 0;
  const steps = [];
  pos.legs.forEach((L, i) => {
    if (!closing.has(i)) return;
    const now = premiumOf(L.kind, L.strike, ctx), r = sgn(L) * (now - L.premium) * qty;
    realised += r; cash += sgn(L) * now * qty;
    steps.push(`${L.side === 'sell' ? 'Buy back' : 'Sell'} ${L.strike} ${L.kind} @ ${now} (${L.side === 'sell' ? 'sold' : 'bought'} at ${L.premium}) → ${r >= 0 ? 'profit' : 'loss'} ₹${fmt(Math.abs(r))}`);
  });
  const kept = pos.legs.filter((_, i) => !closing.has(i));
  const added = actions.filter((a) => a.op === 'open').map((a) => {
    const premium = premiumOf(a.kind, a.strike, ctx);
    cash -= (a.side === 'buy' ? 1 : -1) * premium * qty;
    steps.push(`${a.side === 'buy' ? 'Buy' : 'Sell'} ${a.strike} ${a.kind} @ ${premium}`);
    return { side: a.side, kind: a.kind, strike: a.strike, premium };
  });
  const legs = kept.concat(added);
  return { legs, realised: R2(realised), cash: R2(cash), steps };
}
function idx(pos, side, kind) { return pos.legs.map((L, i) => (L.side === side && L.kind === kind ? i : -1)).filter((i) => i >= 0); }
function evalAdj(pos, ctx, title, why, actions, kind = 'repair') {
  const a = applyAdjustment(pos, actions, ctx);
  const st = structure(a.legs, a.realised, ctx, pos.lot, pos.lots);
  const pop = st.flat ? null : probProfit(st.R, ctx.spot, ctx.iv, ctx.days, a.realised);
  return { title, why, kind, actions, steps: a.steps, cash: a.cash, newLegs: a.legs, newRealised: a.realised,
    after: { maxProfit: st.maxProfit, maxLoss: st.maxLoss, breakevens: st.breakevens, pop, delta: st.greeks.delta } };
}
export function adjustments(pos, ctx, mon) {
  const step = ctx.step || 50, spot = ctx.spot, em = expectedMove(spot, ctx.iv, Math.max(ctx.days, 1));
  const out = [], P = pos.preset, up = mon.threat === 'up', all = pos.legs.map((_, i) => ({ op: 'close', i }));
  const atm = roundTo(spot, step), width = Math.max(step, roundTo(em * 0.5, step));
  const L0 = (side, kind) => idx(pos, side, kind)[0];
  const leg = (i) => pos.legs[i];
  const good = mon.status === 'TARGET' || (mon.pnl > 0 && mon.status === 'OK');
  const add = (...a) => { try { const r = evalAdj(pos, ctx, ...a); if (r.steps.length) out.push(r); } catch { /* skip a move that does not fit */ } };

  // ── profit side: lock in / let it run ──
  if (good) {
    add('Book the full profit', 'Close every leg now and keep the gain.', all, 'profit');
    if (P === 'long_call' || P === 'long_put') {
      const i = L0('buy', P === 'long_call' ? 'CE' : 'PE'), k = leg(i).strike, ce = leg(i).kind === 'CE';
      const hk = ce ? Math.max(k, atm) + Math.max(2 * step, roundTo(em, step)) : Math.min(k, atm) - Math.max(2 * step, roundTo(em, step));
      add(`Lock profit: sell the ${hk} ${leg(i).kind}`, 'Turns it into a spread: the premium you collect locks in part of the gain and protects you if the move reverses. Upside is then capped.', [{ op: 'open', side: 'sell', kind: leg(i).kind, strike: hk }], 'profit');
      add(`Roll ${ce ? 'up' : 'down'} to the ${atm} ${leg(i).kind}`, 'Take your profit off the table and stay in the trend with a fresh at-the-money option.', [{ op: 'close', i }, { op: 'open', side: 'buy', kind: leg(i).kind, strike: atm }], 'profit');
    }
    if (P === 'bull_call_spread' || P === 'bear_put_spread') {
      const kind = P === 'bull_call_spread' ? 'CE' : 'PE', b = leg(L0('buy', kind)), s = leg(L0('sell', kind)), w = Math.abs(s.strike - b.strike);
      const nb = atm, ns = kind === 'CE' ? atm + w : atm - w;
      add(`Roll ${kind === 'CE' ? 'up' : 'down'} the spread to ${nb}/${ns}`, 'Book this spread’s profit and open the same width around today’s price to ride the trend further.', [...all, { op: 'open', side: 'buy', kind, strike: nb }, { op: 'open', side: 'sell', kind, strike: ns }], 'profit');
    }
    if (P === 'long_straddle' || P === 'long_strangle') {
      const win = spot >= pos.entrySpot ? 'CE' : 'PE', i = L0('buy', win);
      add(`Book the winning ${win}, keep the other leg`, 'Banks most of the move; the losing leg is now cheap and still pays if the market swings back.', [{ op: 'close', i }], 'profit');
    }
    return out;
  }

  // ── market moving against the trade ──
  if (P === 'long_call' || P === 'long_put') {
    const i = L0('buy', P === 'long_call' ? 'CE' : 'PE'), k = leg(i).strike, ce = leg(i).kind === 'CE';
    const hk = ce ? k + Math.max(2 * step, roundTo(em, step)) : k - Math.max(2 * step, roundTo(em, step));
    add(`Cut the cost: sell the ${hk} ${leg(i).kind}`, 'Converts to a spread. The premium received lowers your breakeven and your maximum loss; profit becomes capped.', [{ op: 'open', side: 'sell', kind: leg(i).kind, strike: hk }]);
    if (atm !== k) add(`Roll ${ce ? 'down' : 'up'} to the ${atm} ${leg(i).kind}`, 'Only if your view is unchanged: moves the strike to the money so a smaller bounce is needed. Adds risk — never average down beyond your plan.', [{ op: 'close', i }, { op: 'open', side: 'buy', kind: leg(i).kind, strike: atm }]);
  }
  if (P === 'bull_call_spread' || P === 'bear_put_spread') {
    const kind = P === 'bull_call_spread' ? 'CE' : 'PE', ib = L0('buy', kind), is = L0('sell', kind), b = leg(ib).strike, s = leg(is).strike;
    const ns = kind === 'CE' ? Math.max(b + step, atm + step) : Math.min(b - step, atm - step);
    if ((kind === 'CE' && ns < s) || (kind === 'PE' && ns > s)) add(`Roll the sold ${kind} ${kind === 'CE' ? 'down' : 'up'} to ${ns}`, 'Collect extra premium by moving the short strike closer: lowers the loss if the market keeps going against you; profit cap comes closer.', [{ op: 'close', i: is }, { op: 'open', side: 'sell', kind, strike: ns }]);
  }
  if (P === 'bull_put_spread' || P === 'bear_call_spread') {
    const kind = P === 'bull_put_spread' ? 'PE' : 'CE', is = L0('sell', kind), ib = L0('buy', kind), w = Math.abs(leg(is).strike - leg(ib).strike);
    const ns = kind === 'PE' ? Math.min(roundTo(spot - Math.max(0.5 * em, step), step), leg(is).strike - step) : Math.max(roundTo(spot + Math.max(0.5 * em, step), step), leg(is).strike + step);
    add(`Roll ${kind === 'PE' ? 'down' : 'up'} to ${ns}/${kind === 'PE' ? ns - w : ns + w}`, 'Close the tested spread and reopen it further away (same expiry; next week’s expiry collects more). Gives the market room again.', [{ op: 'close', i: is }, { op: 'close', i: ib }, { op: 'open', side: 'sell', kind, strike: ns }, { op: 'open', side: 'buy', kind, strike: kind === 'PE' ? ns - w : ns + w }]);
    const ok = kind === 'PE' ? 'CE' : 'PE', os = ok === 'CE' ? roundTo(spot + Math.max(0.5 * em, step), step) : roundTo(spot - Math.max(0.5 * em, step), step);
    add(`Add a ${ok === 'CE' ? 'bear call' : 'bull put'} spread at ${os}`, 'Sell a spread on the other side (makes it an iron condor). The extra credit reduces your loss and lowers the breakeven.', [{ op: 'open', side: 'sell', kind: ok, strike: os }, { op: 'open', side: 'buy', kind: ok, strike: ok === 'CE' ? os + w : os - w }]);
  }
  if (P === 'short_strangle' || P === 'short_straddle') {
    const tk = up ? 'CE' : 'PE', uk = up ? 'PE' : 'CE', it = L0('sell', tk), iu = L0('sell', uk);
    const nu = P === 'short_straddle' ? atm : up ? Math.min(roundTo(spot - Math.max(0.5 * em, step), step), leg(it).strike) : Math.max(roundTo(spot + Math.max(0.5 * em, step), step), leg(it).strike);
    if (nu !== leg(iu).strike) add(`Roll the untested ${uk} ${up ? 'up' : 'down'} to ${nu}`, 'Buy back the far, cheap leg and sell a closer one: the extra credit offsets part of the loss on the tested side.', [{ op: 'close', i: iu }, { op: 'open', side: 'sell', kind: uk, strike: nu }]);
    const hk = up ? Math.max(leg(it).strike, atm) + width : Math.min(leg(it).strike, atm) - width;
    add(`Buy a protective ${hk} ${tk}`, 'Caps the loss on the tested side (no more unlimited risk). Costs a little premium.', [{ op: 'open', side: 'buy', kind: tk, strike: hk }]);
    add(`Close the tested ${leg(it).strike} ${tk}`, 'Take the loss on the side that is in trouble and keep the profitable leg.', [{ op: 'close', i: it }]);
  }
  if (P === 'iron_condor' || P === 'iron_fly') {
    const tk = up ? 'CE' : 'PE', uk = up ? 'PE' : 'CE';
    const us = L0('sell', uk), ub = L0('buy', uk), ts = L0('sell', tk), tb = L0('buy', tk);
    const w = Math.abs(leg(us).strike - leg(ub).strike);
    let ns = up ? roundTo(spot - Math.max(0.4 * em, step), step) : roundTo(spot + Math.max(0.4 * em, step), step);
    if (P === 'iron_condor') ns = up ? Math.min(ns, leg(ts).strike) : Math.max(ns, leg(ts).strike);
    else if (up ? ns <= leg(us).strike : ns >= leg(us).strike) ns = up ? Math.max(roundTo(spot, step), leg(us).strike + step) : Math.min(roundTo(spot, step), leg(us).strike - step);
    if (ns !== leg(us).strike) add(`Roll the ${uk === 'PE' ? 'put' : 'call'} spread ${up ? 'up' : 'down'} to ${ns}/${uk === 'PE' ? ns - w : ns + w}`, 'Move the safe side towards the price: the extra credit reduces the loss on the tested side.', [{ op: 'close', i: us }, { op: 'close', i: ub }, { op: 'open', side: 'sell', kind: uk, strike: ns }, { op: 'open', side: 'buy', kind: uk, strike: uk === 'PE' ? ns - w : ns + w }]);
    if (P === 'iron_condor') add(`Convert to an iron fly at ${leg(ts).strike}`, 'Roll the safe side all the way to the tested short strike: biggest extra credit, narrow profit zone around that strike.', [{ op: 'close', i: us }, { op: 'close', i: ub }, { op: 'open', side: 'sell', kind: uk, strike: leg(ts).strike }, { op: 'open', side: 'buy', kind: uk, strike: uk === 'PE' ? leg(ts).strike - w : leg(ts).strike + w }]);
    add(`Close the tested ${tk === 'CE' ? 'call' : 'put'} spread`, 'Stop the loss on the side in trouble; keep collecting decay on the other side.', [{ op: 'close', i: ts }, { op: 'close', i: tb }]);
  }
  if (P === 'long_straddle' || P === 'long_strangle') {
    const sk1 = roundTo(spot + Math.max(em, 2 * step), step), sk2 = roundTo(spot - Math.max(em, 2 * step), step);
    add(`Sell a ${sk2}/${sk1} strangle against it`, 'Turns it into a long iron-fly shape: the premium collected fights time decay and lowers the breakeven. Profit from a huge move is then capped.', [{ op: 'open', side: 'sell', kind: 'CE', strike: sk1 }, { op: 'open', side: 'sell', kind: 'PE', strike: sk2 }]);
  }
  add('Exit completely', 'Respect the stop. A small loss now protects your capital for the next setup.', all, 'exit');
  return out;
}
