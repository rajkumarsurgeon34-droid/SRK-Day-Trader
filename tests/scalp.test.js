// Scalp desk (merged ScalpDesk) — engine tests with mocked market data
const assert = require("assert");
global.window = global; global.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); } };
const C = require("../www/js/core.js"); require("../www/js/scalp-skills.js");
const IST0 = Date.parse("2026-11-27T09:15:00+05:30");
function bars(n, p0, seed) {
  const r = C.mulberry32(seed); const out = []; let p = p0;
  for (let i = 0; i < n; i++) { const o = p, c = o * (1 + (r() - 0.5) * 0.0012); out.push({ t: Math.floor((IST0 + i * 60000) / 1000), o, h: Math.max(o, c) + 2, l: Math.min(o, c) - 2, c, v: 0 }); p = c; }
  return out;
}
const B = { "^NSEI": bars(120, 25800, 3), "^NSEBANK": bars(120, 58000, 4) };
global.SRKData = {
  chart: async (y) => ({ meta: { regularMarketPrice: B[y][B[y].length - 1].c, chartPreviousClose: 25700 }, bars: B[y] }),
  quote: async (s) => ({ sym: s, price: s === "^INDIAVIX" ? 14.2 : 100, prevClose: s === "^INDIAVIX" ? 13.8 : 99 }),
  pool: async (items, n, fn) => Promise.all(items.map((x) => fn(x).catch((e) => ({ error: e.message })))),
  googleNews: async () => [{ title: "Nifty jumps as banks rally", source: "x", link: "", ts: 1 }, { title: "Markets fall on crude", source: "y", link: "", ts: 0 }],
  request: async () => { throw new Error("no network in tests"); },
};
let journal = [];
global.SRKApp = { rules: () => ({ maxDailyLoss: 1500 }), extraHolidays: () => ({}), dayRealised: () => journal.reduce((a, t) => a + t.pnl, 0), addScalpToJournal: (t) => journal.push(t), scalpJournal: () => journal, notify: () => {}, toast: () => {} };
const SC = require("../www/js/scalp.js");
// market open at 11:15 on Fri 27 Nov 2026
const realNow = Date.now; Date.now = () => Date.parse("2026-11-27T11:15:00+05:30");
const realMS = C.marketStatus; C.marketStatus = (ts, x) => realMS(ts == null ? Math.floor(Date.now() / 1000) : ts, x);
let n = 0; const t = async (name, f) => { await f(); n++; console.log("ok -", name); };
(async () => {
  await t("expiries: NIFTY weekly Tuesday, holiday-shifted", () => {
    const e = SC.expiries("NIFTY", Date.parse("2026-11-20T10:00:00+05:30"), 3);
    assert.deepEqual(e, ["2026-11-23", "2026-12-01", "2026-12-08"]);   // 24 Nov is a holiday → Monday 23
    assert.equal(SC.expiries("BANKNIFTY", Date.parse("2026-11-27T10:00:00+05:30"), 1)[0], "2026-12-29");
  });
  await t("index + modelled chain load", async () => {
    await SC.refresh("NIFTY", { chain: true });
    const ch = SC.M.chains.NIFTY; assert.ok(ch.modelled); assert.equal(ch.rows[ch.current].length, 31);
    const rows = SC.chainRows("NIFTY"); assert.ok(rows[15].CE.ltp > 0 && rows[15].PE.ltp > 0);
  });
  await t("greeks on modelled premium", () => { const rows = SC.chainRows("NIFTY"); const g = SC.Hub.greeks(rows[15].CE.token); assert.ok(g && g.delta > 0.3 && g.delta < 0.7, JSON.stringify(g)); });
  await t("snapshot + rule view", async () => { await SC.refreshSlow("NIFTY"); const sn = SC.snapshot("NIFTY"); assert.ok(sn.technical.ready); assert.equal(sn.optionChain.ready, false); const rv = SC.ruleView(sn); assert.ok(rv.headline); console.log("   ", rv.headline, "|", rv.cautions.join(" ")); });
  await t("regime + plans + vol", () => { const r = SC.Hub.regime("NIFTY"); assert.ok(r.ready, r.reason); const p = SC.Hub.plans("NIFTY"); assert.ok(p.plans.length >= 1); assert.ok(SC.Hub.vol("NIFTY").ready); console.log("   ", r.label, "·", p.plans[0].setup, p.plans[0].status); });
  await t("gate requires a stop; entry fills; target closes into journal", () => {
    const tok = SC.chainRows("NIFTY")[15].CE.token, o = SC.M.opts[tok];
    assert.throws(() => SC.Engine.enter({ token: tok, side: "BUY", lots: 1, slPts: 0, tgtPts: 10 }));
    let tr;
    try { tr = SC.Engine.enter({ token: tok, side: "BUY", lots: 1, slPts: 8, tgtPts: 12, ack: true }); }
    catch (e) { if (e.code === "REVIEW") tr = SC.Engine.enter({ token: tok, side: "BUY", lots: 1, slPts: 8, tgtPts: 12, ack: true }); else throw e; }
    assert.equal(tr.state, "OPEN"); assert.equal(tr.qty, 65);
    o.ltp = tr.tgt + 0.5; SC.Engine.onTick();
    assert.equal(tr.state, "CLOSED"); assert.equal(tr.exitReason, "TARGET"); assert.equal(journal.length, 1);
    assert.ok(tr.pnl < tr.gross && tr.charges > 40, "charges deducted " + tr.charges);
    console.log("    gross ₹" + tr.gross + " charges ₹" + tr.charges + " net ₹" + tr.pnl);
  });
  await t("shared daily loss limit blocks new scalps", () => {
    journal.push({ pnl: -2400 });
    const tok = SC.chainRows("NIFTY")[15].CE.token;
    assert.throws(() => SC.Engine.enter({ token: tok, side: "BUY", lots: 1, slPts: 8, tgtPts: 12, ack: true }), /loss limit|Locked/);
  });
  await t("loosening a rule mid-day waits until tomorrow", () => { const later = SC.Engine.updateRisk({ maxLotsPerOrder: 5, minRR: 2 }); assert.equal(later.maxLotsPerOrder, 5); assert.equal(SC.Engine.risk.minRR, 2); });
  await t("coach on journal", () => { const c = SC.Hub.coach(30); assert.ok(c.ready || c.reason); });
  console.log(n + " scalp tests passed"); Date.now = realNow;
})().catch((e) => { console.error(e); process.exit(1); });
