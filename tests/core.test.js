const assert = require("assert");
const C = require("../www/js/core.js");
let pass = 0; const t = (n, f) => { f(); pass++; console.log("ok -", n); };

// IST clock
const ts = Date.UTC(2026, 10, 27, 4, 0) / 1000; // 09:30 IST Fri 27 Nov 2026
t("ist", () => { const p = C.ist(ts); assert.equal(p.date, "2026-11-27"); assert.equal(p.min, 570); });
t("holiday", () => { assert.equal(C.isTradingDay("2026-11-24"), false); assert.equal(C.isTradingDay("2026-11-28"), false); assert.equal(C.isTradingDay("2026-11-27"), true); });
t("status open", () => assert.equal(C.marketStatus(ts).state, "open"));
t("next day", () => assert.equal(C.nextTradingDay("2026-12-24"), "2026-12-28"));

// synthetic intraday 5m bars: 61 sessions random walk
function mkSessions(nDays, seed) {
  const rnd = C.mulberry32(seed); const bars = []; let p = 1000;
  const start = Date.UTC(2026, 8, 1, 3, 45) / 1000; // 09:15 IST
  let d = 0, made = 0;
  while (made < nDays) {
    const day0 = start + d * 86400; d++;
    const info = C.ist(day0); if (!C.isTradingDay(info.date)) continue;
    for (let i = 0; i < 75; i++) {
      const o = p, c = o * (1 + (rnd() - 0.5) * 0.006), h = Math.max(o, c) * (1 + rnd() * 0.002), l = Math.min(o, c) * (1 - rnd() * 0.002);
      const tt = day0 + i * 300; const q = C.ist(tt);
      bars.push({ t: tt, o, h, l, c, v: 1000 + rnd() * 1000, date: q.date, min: q.min }); p = c;
    }
    made++;
  }
  return bars;
}
const bars = mkSessions(61, 7);
const sess = C.sessionsOf(bars);
t("sessions", () => { assert.equal(sess.length, 61); assert.equal(Object.keys(sess[0].slots).length, 75); });
const lastDate = sess[sess.length - 1].date;
const full = C.fullSessions(sess, lastDate);
t("full sessions", () => assert.equal(full.length, 60));

// entry timer on last session, at 15:00 IST of that date
const [y, m, dd] = lastDate.split("-").map(Number);
const at = Date.UTC(y, m - 1, dd, 9, 30) / 1000; // 15:00 IST
const e = C.entryTimer(bars, { type: "orb", orMinutes: 15, interval: 5, entryBefore: "15:20" }, at);
t("entry timer returns state", () => assert.ok(["triggered", "waiting", "expired"].includes(e.state), e.state));
console.log("   entry:", e.state, e.msg);

// exit
const ex = C.exitPlan({ entry: 364.18, stopRule: "or-mid", orHigh: 362.18, orLow: 354.47, targetRule: "1R", tick: 0.05 });
t("exit or-mid", () => { assert.ok(ex.ok); assert.equal(ex.stop, 358.3); assert.ok(ex.target >= 370.05 && ex.target <= 370.1, ex.target); });
t("exit refuses stop above", () => assert.equal(C.exitPlan({ entry: 100, stopRule: "price", stopValue: 101 }).ok, false));
t("exit refuses too tight", () => assert.equal(C.exitPlan({ entry: 100, stopRule: "price", stopValue: 99.95 }).ok, false));

// time machine
const poolB = C.buildPool(full);
const mc = C.simulate(poolB, 1000, 995, 1010, 3, 70, 4000, 19);
t("sim probabilities sum to 1", () => assert.ok(Math.abs(mc.pTarget + mc.pStop + mc.pNeither - 1) < 1e-9));
t("sim deterministic", () => { const m2 = C.simulate(poolB, 1000, 995, 1010, 3, 70, 4000, 19); assert.equal(m2.pTarget, mc.pTarget); });
t("bands", () => assert.equal(mc.bands.length, 68));
console.log("   ", C.verdict(mc));
const hr = C.historyReplay(full, { orMinutes: 15, stopRule: "or-mid", targetR: 2 }, 70);
t("history", () => assert.equal(hr.target + hr.stop + hr.close, hr.triggered));
console.log("   history fired", hr.triggered, "of", hr.sessions);

// sizing
const sz = C.sizePosition({ sym: "RELIANCE", entry: 1500, stop: 1490, target: 1520 }, { budget: 50000, maxLossPerTrade: 500 });
t("size", () => { assert.ok(sz.ok); assert.equal(sz.qty, 25); assert.ok(sz.decidedBy.includes("position")); });
console.log("   qty", sz.qty, "decided by", sz.decidedBy, "charges", sz.chargesTarget.total);
const sz2 = C.sizePosition({ sym: "X", entry: 5000, stop: 4400, target: 6200 }, { maxLossPerTrade: 500 });
t("size refuses far stop", () => assert.equal(sz2.ok, false));

// risk
const rc = C.riskCheck(sz.order, { budget: 50000 }, { tsNow: ts, journal: [] });
t("risk pass in window", () => assert.equal(rc.verdict, "PASS", JSON.stringify(rc.checks.filter(c=>!c.ok))));
const rc2 = C.riskCheck(sz.order, { budget: 50000 }, { tsNow: Date.UTC(2026, 10, 24, 5, 0) / 1000, journal: [] });
t("risk blocks holiday", () => assert.equal(rc2.verdict, "BLOCK"));
const rc3 = C.riskCheck(sz.order, { maxTradesPerDay: 1 }, { tsNow: ts, journal: [{ date: "2026-11-27", status: "closed", pnl: -100, sym: "TCS" }] });
t("risk blocks trade count", () => assert.equal(rc3.verdict, "BLOCK"));

// charges sanity: ₹1L turnover each side
const ch = C.charges(100, 1000, 1000);
t("charges", () => { assert.ok(ch.total > 70 && ch.total < 95, ch.total); });
console.log("   charges on ₹1L round trip:", ch.total);

// deals csv
const csv = 'Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price,Remarks\n27-NOV-2026,ABC,ABC Ltd,"XYZ FUND, LLP",BUY,"1,00,000",123.45,-\n';
t("deals", () => { const d = C.parseDeals(csv, "bulk"); assert.equal(d[0].client, "XYZ FUND, LLP"); assert.equal(d[0].qty, 100000); assert.equal(d[0].side, "BUY"); });
t("tags", () => assert.deepEqual(C.tagHeadline("Reliance Q2 results: profit rises; brokerage raises target price"), ["results", "analyst"]));
t("alerts", () => { assert.ok(C.evalAlert({ kind: "stop", sym: "A", level: 99 }, { price: 98 })); assert.equal(C.evalAlert({ kind: "above", sym: "A", level: 99 }, { price: 98 }), null); });
const fd = { timeseries: { result: [
  { meta: { type: ["quarterlyTotalRevenue"] }, quarterlyTotalRevenue: [1,2,3,4,5].map((i) => ({ asOfDate: "2025-0" + i + "-30", reportedValue: { raw: 100 * i } })) },
  { meta: { type: ["quarterlyNetIncome"] }, quarterlyNetIncome: [1,2,3,4,5].map((i) => ({ asOfDate: "2025-0" + i + "-30", reportedValue: { raw: 10 * i } })) } ] } };
t("fundamentals", () => { const f = C.parseFundamentals(fd); assert.equal(f.rows.length, 5); assert.equal(Math.round(f.rows[4].revYoY), 400); console.log("   ", C.summarizeEarnings(f)); });
// daily scanner
const daily = []; for (let i = 0; i < 40; i++) daily.push({ date: "d" + i, c: 100 + i * 0.1, v: 1e6 }); daily.push({ date: "dx", c: 120, v: 1e6 });
t("scanner breakout", () => assert.ok(C.scanDailyOne("A", daily).tags.includes("breakout_20d")));
console.log(pass + " tests passed");
