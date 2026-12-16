// Algo lab engine tests — synthetic 5-minute candles, no network
const assert = require("assert");
const A = require("../www/js/algo.js");
const C = require("../www/js/core.js");

// Black-Scholes sanity: put-call parity
const S = 25000, K = 25000, T = 5 / 365, v = 0.14;
const ce = A.bs("CE", S, K, T, v), pe = A.bs("PE", S, K, T, v);
assert(Math.abs(ce - pe - (S - K * Math.exp(-0.065 * T))) < 0.01, "put-call parity");
assert(ce > 100 && ce < 250, "ATM weekly Nifty call ≈ ₹100–250, got " + ce);

// expiries: Nifty weekly Tuesday, Bank Nifty last Tuesday, Sensex Thursday
assert.strictEqual(A.expiryFor("2026-12-10", A.instrument({ inst: "NIFTY" })), "2026-12-15");
assert.strictEqual(A.expiryFor("2026-12-10", A.instrument({ inst: "BANKNIFTY" })), "2026-12-29");
assert.strictEqual(A.expiryFor("2026-12-10", A.instrument({ inst: "SENSEX" })), "2026-12-10");

// charges match the app's own F&O charge calculator
assert(Math.abs(A.charges(65, 100, 120, 20) - C.optionCharges(65, 100, 120, { brokeragePerOrder: 20 }).total) < 0.02, "charges");

// synthetic market: 80 trading days of 5-min bars
function market(days, seed, drift) {
  const r = C.mulberry32(seed), out = []; let p = 25000;
  let d = Date.parse("2026-06-01T09:15:00+05:30");
  for (let k = 0; k < days; k++) {
    while ([0, 6].includes(new Date(d + 19800000).getUTCDay())) d += 864e5;
    for (let i = 0; i < 75; i++) {
      const o = p, c = o * (1 + (r() - 0.5) * 0.003 + drift);
      out.push({ t: d + i * 300000, o, h: Math.max(o, c) * 1.0004, l: Math.min(o, c) * 0.9996, c, v: 0 }); p = c;
    }
    d += 864e5;
  }
  return out;
}
const bars = market(80, 7, 0.00004);
for (const strategy of ["straddle", "orb", "trend"]) {
  const res = A.backtest(bars, { inst: "NIFTY", strategy, lots: 1, capital: 200000, slipPct: 1, brokerage: 20 }, null);
  assert(res.trades.length > 0, strategy + " made trades");
  assert.strictEqual(res.interval, 5);
  for (const t of res.trades) {
    assert(t.legs.every((l) => l.exit != null && l.exitMin <= 930), strategy + " every leg closed in session");
    assert(t.charges > 0, "charges taken");
    if (strategy === "straddle") { assert.strictEqual(t.legs.length, 2); assert.strictEqual(t.entryMin, 560); }
  }
  const per = res.trades.reduce((m, t) => (m[t.date] = (m[t.date] || 0) + 1, m), {});
  assert(Math.max(...Object.values(per)) <= (strategy === "trend" ? 2 : 1), strategy + " respects max trades per day");
  assert(Math.abs(res.stats.total - res.daily[res.daily.length - 1].equity) < 2, "equity ends at total P&L");
  console.log(strategy.padEnd(9), "trades", String(res.stats.trades).padStart(3), "P&L ₹" + res.stats.total, "win", res.stats.winRate.toFixed(0) + "%", "maxDD ₹" + res.stats.maxDD);
}

// straddle stop-loss: a big rally after 9:20 must stop the call leg out at +25%
const day = market(3, 1, 0).slice(150);   // one day
const spike = day.map((b, i) => (i > 3 && i < 20 ? Object.assign({}, b, { h: b.h + 40 * (i - 3), c: b.c + 40 * (i - 3) }) : b));
const r = A.backtest(spike.concat(), { inst: "NIFTY", strategy: "straddle", lots: 1, slipPct: 0 }, null);
const ceLeg = r.trades[0].legs.find((l) => l.type === "CE");
assert.strictEqual(ceLeg.reason, "Stop-loss");
assert(Math.abs(ceLeg.exit - A.bs("CE", 1, 1, 1, 1) * 0 - Math.round(ceLeg.model * 1.25 * 20) / 20) < 0.06, "CE stopped at 25% above its sell price");

// paper trading uses only completed candles and leaves positions open mid-day
const live = market(4, 3, 0);
const lastDay = A.stamp(live[live.length - 1].t).date;
const noon = Date.parse(lastDay + "T12:02:00+05:30");
const p = A.paperDay(live, { inst: "NIFTY", strategy: "straddle", lots: 1 }, 13.5, noon);
assert.strictEqual(p.date, lastDay);
assert.strictEqual(p.lastBar, "12:00 PM");
assert(p.open.length + p.trades.length === 1, "one straddle today");
console.log("algo tests passed");

// optimise + verify: tunes on the first 2/3, judges on the last 1/3 only
(async () => {
  const long = market(150, 11, 0);
  let calls = 0;
  const o = await A.optimise(long, { inst: "NIFTY", strategy: "orb", lots: 1, capital: 200000, slipPct: 1, params: A.STRATS.orb.defaults }, null, { onProgress: () => calls++ });
  assert.strictEqual(o.tested, A.combos("orb").length); assert.strictEqual(calls, o.tested);
  assert(o.inTo < o.outFrom, "tuning and test periods do not overlap");
  assert(o.best.outRun.trades.every((t) => t.date >= o.outFrom), "out-of-sample trades only from unseen days");
  assert(o.best.inRun.trades.every((t) => t.date <= o.inTo), "in-sample trades only from tuning days");
  assert(["good", "warn", "bad"].includes(o.tone));
  const t = await A.optimise(long, { inst: "NIFTY", strategy: "trend", lots: 1, params: A.STRATS.trend.defaults }, null);
  assert.strictEqual(t.tested, 24);
  console.log("optimise orb:", o.verdict.split(" —")[0], "| in ₹" + o.best.ins.total, "out ₹" + o.best.out.total);
  console.log("optimise tests passed");
})().catch((e) => { console.error(e); process.exit(1); });

// ---- straddle: combined-premium stop-loss
(function () {
  // a spike up at the open that fully reverses by 11:45, then flat
  function day(amp) {
    const d0 = Date.parse("2026-12-08T09:15:00+05:30"), bars = [];
    const path = (i) => i < 15 ? 25000 * (1 + amp * i / 15) : i < 30 ? 25000 * (1 + amp * (30 - i) / 15) : 25000 + 5 * Math.sin(i);
    for (let k = -2; k <= 0; k++) for (let i = 0; i < 75; i++) {   // two quiet days first, for the volatility estimate
      const c = k < 0 ? 25000 + 10 * Math.sin(i) : path(i), o = k < 0 ? 25000 : (i ? path(i - 1) : 25000);
      bars.push({ t: d0 + k * 864e5 + i * 3e5, o, h: Math.max(o, c) + 2, l: Math.min(o, c) - 2, c, v: 0 });
    }
    const base = { inst: "NIFTY", strategy: "straddle", lots: 1, capital: 200000, slipPct: 0, brokerage: 0 };
    const run = (params) => A.backtest(bars, Object.assign({}, base, { params: Object.assign({}, A.STRATS.straddle.defaults, params) }), null, { from: "2026-12-08", to: "2026-12-08" }).trades[0];
    return { leg: run({ slPct: 25, slToCost: false, combinedSl: false }), comb: run({ slPct: 25, combinedSl: true }) };
  }
  // small spike: per-leg stops the call, combined rides it out and wins more
  const a = day(0.002);
  assert.strictEqual(a.leg.legs[0].reason, "Stop-loss");
  assert(a.comb.legs.every((l) => l.reason === "Exit time") && a.comb.pnl > a.leg.pnl, "small spike: combined holds and does better");
  // big spike: combined stop fires (both legs together, at the stop level); per-leg keeps the decaying put and does better
  const b = day(0.005);
  assert(b.comb.legs.every((l) => l.reason === "Combined stop-loss" && l.exitMin === b.comb.legs[0].exitMin), "combined: both legs exit together");
  const sold = b.comb.legs.reduce((x, l) => x + l.model, 0), back = b.comb.legs.reduce((x, l) => x + l.exit, 0);
  assert(Math.abs(back - sold * 1.25) < 1, "combined exit at the stop level: " + back + " vs " + sold * 1.25);
  assert(b.leg.pnl > b.comb.pnl, "big spike that reverses: per-leg does better");
  // optimise grid: combined stop is tested, and never paired with stop-to-cost
  const grid = A.combos("straddle");
  assert.strictEqual(grid.length, 36, "24 per-leg + 12 combined settings");
  assert(grid.every((g) => !(g.combinedSl && g.slToCost)));
  console.log("combined stop tests passed — small spike: per-leg ₹" + a.leg.pnl + " vs combined ₹" + a.comb.pnl + "; big spike: per-leg ₹" + b.leg.pnl + " vs combined ₹" + b.comb.pnl);
})();
