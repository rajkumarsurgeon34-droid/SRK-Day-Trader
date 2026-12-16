// LSTM AI signal tests — www/js/ai.js must match ml/srk_lstm.py exactly (fixture made by tests/ai/make_fixture.py)
const assert = require("assert");
const fs = require("fs"), path = require("path");
const AI = require("../www/js/ai.js");
const F = JSON.parse(fs.readFileSync(path.join(__dirname, "ai", "fixture.json"), "utf8"));
let n = 0;
const close = (a, b, tol, msg) => { assert.ok(Math.abs(a - b) <= tol, msg + ": " + a + " vs " + b); };

const B = AI.prepare(F.bars);
assert.strictEqual(B.length, F.n, "same candles kept (pre-open and 15:30 dropped)"); n++;
const X = AI.features(B);
X.forEach((row, i) => row.forEach((v, j) => close(v, F.features[i][j], 1e-9, "feature " + j + " at " + i))); n++;
const at = AI.predictor(F.model, B);
for (const k of Object.keys(F.probs)) F.probs[k].forEach((p, j) => close(at(+k)[j], p, 1e-9, "prob " + j + " at " + k));
n++;
assert.strictEqual(at(F.model.window - 2), null, "no call before the window is full"); n++;
const s = at(F.n - 1).reduce((a, v) => a + v, 0); close(s, 1, 1e-9, "probabilities sum to 1"); n++;
assert.strictEqual(AI.callOf(F.model, [0.1, 0.3, 0.6]), 1); assert.strictEqual(AI.callOf(F.model, [0.5, 0.2, 0.3]), -1);
assert.strictEqual(AI.callOf(F.model, [0.3, 0.4, 0.3]), 0); assert.strictEqual(AI.callOf(F.model, [0.46, 0.06, 0.48]), 1); n++;
// latest() ignores the candle still forming
const lastT = F.bars.filter((b) => AI.stamp(b.t).min < 930).map((b) => b.t).sort((a, b) => a - b).pop();
const r1 = AI.latest(F.model, F.bars, lastT + 120000), r2 = AI.latest(F.model, F.bars, lastT + 300000);
assert.ok(r1.t < lastT && r2.t === lastT, "forming candle dropped"); n++;
assert.ok(AI.valid(F.model) && !AI.valid({ format: "x" })); n++;
console.log("ai.test.js: " + n + " checks passed");

// ---- Algo lab AI filter
const AL = require("../www/js/algo.js");
(function () {
  // 30 days of index-like 5-minute candles with trends, so ORB / trend algos trade
  let px = 24000, seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const bars = [], t0 = 1764560700000;
  for (let d = 0, day = 0; day < 30; d++) {
    const wd = new Date(t0 + d * 864e5 + 19800000).getUTCDay(); if (wd === 0 || wd === 6) continue; day++;
    const drift = rnd() * 0.002;
    for (let k = 0; k < 75; k++) { const o = px; px *= Math.exp(drift / 10 + rnd() * 0.003); bars.push({ t: t0 + d * 864e5 + k * 3e5, o, h: Math.max(o, px) * 1.0005, l: Math.min(o, px) * 0.9995, c: px, v: 0 }); }
  }
  const model = F.model;
  for (const strategy of ["orb", "trend", "straddle"]) {
    const cfg = { inst: "NIFTY", strategy, lots: 1, capital: 200000, slipPct: 1, brokerage: 20, params: Object.assign({}, AL.STRATS[strategy].defaults) };
    const off = AL.backtest(bars, cfg, null, null, null, model);
    const on = AL.backtest(bars, Object.assign({}, cfg, { aiFilter: true, aiConf: 45 }), null, null, null, model);
    const all = AL.backtest(bars, Object.assign({}, cfg, { aiFilter: true, aiConf: strategy === "straddle" ? 0 : 101 }), null, null, null, model);
    assert.ok(off.trades.length > 0, strategy + " trades without the filter");
    assert.strictEqual(off.ai, null, "no AI info when the filter is off");
    assert.ok(on.trades.length <= off.trades.length && on.ai && on.ai.skipped + on.trades.length >= off.trades.length - 1, strategy + " filter only removes trades");
    assert.strictEqual(all.trades.length, 0, strategy + ": an extreme confidence setting vetoes every entry");
    assert.ok(on.trades.every((t) => Array.isArray(t.ai) && t.ai.length === 3), "each filtered trade records the AI odds");
    const noModel = AL.backtest(bars, Object.assign({}, cfg, { aiFilter: true }), null, null, null, null);
    assert.strictEqual(noModel.trades.length, off.trades.length, "no model → filter has no effect");
    n++;
    console.log("  " + strategy + ": " + off.trades.length + " trades → " + on.trades.length + " with AI filter (" + on.ai.skipped + " signals skipped)");
  }
  const pd = AL.paperDay(bars.slice(-300), { inst: "NIFTY", strategy: "orb", lots: 1, aiFilter: true, params: AL.STRATS.orb.defaults }, 14, bars[bars.length - 1].t + 6e5, model);
  assert.ok(pd.aiUsed === true); n++;
})();
console.log("ai.test.js: " + n + " checks passed (with algo filter)");
assert.strictEqual(AI.describe([0.4, 0.2, 0.4], F.model).label, "No clear call");
assert.strictEqual(AI.describe([0.39, 0.17, 0.43], F.model).label, "No clear call");
assert.strictEqual(AI.describe([0.2, 0.3, 0.5], F.model).label, "Bullish 50%");
assert.strictEqual(AI.describe([0.1, 0.6, 0.3], F.model).label, "Sideways 60%");
console.log("describe labels ok");
