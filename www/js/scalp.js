/* SRK Day Trader — Scalp desk (merged from ScalpDesk).
   Index options on NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY with ScalpDesk's engines
   (window.SK: greeks, sizer, regime, circuit breaker, pre-trade gate, breadth,
   breakout plans, coach) fed with REAL market data:
     • option chain: Angel One / HDFC Securities live (when logged in) → NSE website → modelled from India VIX
     • index 1-min candles: Yahoo Finance, patched with the broker's live price
     • India VIX, global cues, Nifty 50 breadth, headlines
   Trades are PAPER trades (no static-IP server here, which SEBI requires for API orders).
   Closed scalps go into the shared SRK journal and count toward the one daily loss limit. */
(function (root) {
  "use strict";
  const C = root.SRKCore, D = root.SRKData, SK = root.SK;
  const IST = 5.5 * 3600e3;
  const r2 = (x) => Math.round(x * 100) / 100;
  const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
  const roundTick = (p, tick = 0.05, mode) => { const n = p / tick; const k = mode === "up" ? Math.ceil(n - 1e-9) : mode === "down" ? Math.floor(n + 1e-9) : Math.round(n); return Number((k * tick).toFixed(2)); };
  const istDay = (t) => new Date(t + IST).toISOString().slice(0, 10);
  const store = {
    get(k, d) { try { const v = localStorage.getItem("srk.scalp." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("srk.scalp." + k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } },
  };
  const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const isoToExp = (iso) => { const [y, m, d] = iso.split("-"); return d + MON[+m - 1] + y; };   // 2026-12-01 → 01DEC2026

  // ---------------------------------------------------------------- instruments
  const LOTS = () => Object.assign({ NIFTY: 65, BANKNIFTY: 30, FINNIFTY: 60, MIDCPNIFTY: 120 }, store.get("lots", {}));
  const UNDER = {
    NIFTY: { y: "^NSEI", step: 50, weekly: true, label: "Nifty 50" },
    BANKNIFTY: { y: "^NSEBANK", step: 100, label: "Bank Nifty" },
    FINNIFTY: { y: "NIFTY_FIN_SERVICE.NS", step: 50, label: "Fin Nifty" },
    MIDCPNIFTY: { y: "NIFTY_MID_SELECT.NS", step: 25, label: "Midcap Nifty" },
  };
  // NSE: NIFTY weekly Tuesday; all four monthly on the last Tuesday; a holiday moves it to the day before
  function expiries(name, nowMs, n) {
    n = n || 3;
    const out = [], extra = (root.SRKApp && root.SRKApp.extraHolidays && root.SRKApp.extraHolidays()) || {};
    const shift = (d) => { let x = new Date(d); while (!C.isTradingDay(x.toISOString().slice(0, 10), extra)) x = new Date(x.getTime() - 864e5); return x.toISOString().slice(0, 10); };
    const today = istDay(nowMs || Date.now());
    const start = new Date(today + "T00:00:00Z");
    const cand = new Set();
    for (let i = 0; i < 120 && cand.size < 12; i++) {
      const d = new Date(start.getTime() + i * 864e5);
      if (d.getUTCDay() !== 2) continue;
      const next = new Date(d.getTime() + 7 * 864e5), last = next.getUTCMonth() !== d.getUTCMonth();
      if (UNDER[name].weekly || last) cand.add(shift(d));
    }
    for (const e of Array.from(cand).sort()) if (e >= today && out.indexOf(e) < 0) out.push(e);
    return out.slice(0, n);
  }

  // ---------------------------------------------------------------- market state
  const M = { u: {}, chains: {}, opts: {}, vix: null, global: null, news: null, breadth: {}, err: {}, at: {} };
  const ST = () => root.STApp;

  async function loadIndex(name) {
    const cfg = UNDER[name];
    const c = await D.chart(cfg.y, "5d", "1m");
    const candles = c.bars.map((b) => ({ t: b.t * 1000, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 }));
    const sess = SK.pat.session(candles);
    let spot = c.meta.regularMarketPrice || (candles.length ? candles[candles.length - 1].c : null), live = false;
    try {   // broker live price, when Angel One / HDFC is logged in
      if (ST() && ST().data.liveBroker() && (name === "NIFTY" || name === "BANKNIFTY")) {
        const q = await ST().data.liveIndexQuotes();
        const lv = q && q[name] ? +q[name].ltp : 0;
        if (lv > 0) { spot = lv; live = true; }
      }
    } catch (e) { /* keep Yahoo price */ }
    const last = candles[candles.length - 1];
    if (last && spot && live) { last.c = spot; last.h = Math.max(last.h, spot); last.l = Math.min(last.l, spot); }
    M.u[name] = { name, spot, close: sess.pdc || c.meta.chartPreviousClose || spot, candles, step: cfg.step, lot: LOTS()[name], live, at: Date.now() };
    return M.u[name];
  }

  function ivFor(u, strike, ei) {
    const vix = (M.vix && M.vix.ltp) || 14;
    const base = (vix / 100) * (1 + ei * 0.04), m = (strike - u.spot) / u.spot;
    return Math.max(0.06, base * (1 + (m < 0 ? -m * 6 : m * 1.5)));
  }
  function register(name, expISO, strike, type, ltp, oi, oiChg, lot, ei) {
    const exp = isoToExp(expISO);
    const token = name + "|" + expISO + "|" + strike + "|" + type;
    const o = M.opts[token] || (M.opts[token] = { token, name, expISO, exp, strike, type, ei: ei || 0, lot, tick: 0.05, symbol: name + exp.slice(0, 5) + exp.slice(7) + strike + type, oi0: oi });
    o.ltp = ltp; o.oi = oi; o.oiChg = oiChg; o.lot = lot; o.at = Date.now();
    return o;
  }
  // option chain: broker live → NSE → modelled
  async function loadChain(name, expISO) {
    const u = M.u[name] || (await loadIndex(name));
    const exps = expiries(name);
    let res = null, source = "modelled";
    try {
      if (ST()) res = await ST().data.optionChain(name, expISO || null, u.spot);
      if (res && res.rows && res.rows.length) source = res.source;
    } catch (e) { M.err.chain = e.message; res = null; }
    const lot = (res && res.lot) || LOTS()[name];
    const ch = { name, source, expiries: res && res.expiries && res.expiries.length ? res.expiries.filter((e) => e >= istDay(Date.now())).slice(0, 4) : exps, rows: {}, at: Date.now(), modelled: source === "modelled", note: res && res.note };
    if (res && res.rows && res.rows.length) {
      const e = res.expiry;
      ch.rows[e] = res.rows.filter((r) => Math.abs(r.strike - u.spot) <= u.step * 15).sort((a, b) => a.strike - b.strike).map((r) => ({
        strike: r.strike,
        CE: register(name, e, r.strike, "CE", r.ceLtp, r.ceOi, r.ceChgOi, lot, 0).token,
        PE: register(name, e, r.strike, "PE", r.peLtp, r.peOi, r.peChgOi, lot, 0).token,
      }));
      ch.current = e;
    } else {
      const e = expISO && exps.indexOf(expISO) >= 0 ? expISO : exps[0];
      const atm = Math.round(u.spot / u.step) * u.step, ei = exps.indexOf(e);
      const rows = [];
      for (let k = -15; k <= 15; k++) {
        const strike = atm + k * u.step, row = { strike };
        for (const type of ["CE", "PE"]) {
          const T = Math.max(5 * 60e3, SK.expiryMs(isoToExp(e)) - Date.now()) / (365 * 864e5);
          const px = Math.max(0.05, Math.round(SK.bs(type, u.spot, strike, T, ivFor(u, strike, ei)).price * 20) / 20);
          row[type] = register(name, e, strike, type, px, null, null, lot, ei).token;
        }
        rows.push(row);
      }
      ch.rows[e] = rows; ch.current = e;
    }
    M.chains[name] = ch;
    return ch;
  }
  // refresh modelled premiums from a new spot (no chain feed)
  function remodel(name) {
    const ch = M.chains[name], u = M.u[name];
    if (!ch || !ch.modelled || !u) return;
    for (const tok of Object.keys(M.opts)) {
      const o = M.opts[tok]; if (o.name !== name) continue;
      const T = Math.max(5 * 60e3, SK.expiryMs(o.exp) - Date.now()) / (365 * 864e5);
      o.ltp = Math.max(0.05, Math.round(SK.bs(o.type, u.spot, o.strike, T, ivFor(u, o.strike, o.ei)).price * 20) / 20);
    }
  }
  function chainRows(name, expISO) {
    const ch = M.chains[name]; if (!ch) return [];
    const e = expISO || ch.current, rows = ch.rows[e] || [];
    return rows.map((r) => {
      const side = (tok) => { const o = M.opts[tok]; return { token: tok, ltp: o.ltp, oi: o.oi, oiChg: o.oiChg, lot: o.lot, symbol: o.symbol }; };
      return { strike: r.strike, CE: side(r.CE), PE: side(r.PE) };
    });
  }

  async function loadVix() {
    try {
      if (ST() && ST().data.liveBroker()) {
        const q = await ST().data.liveIndexQuotes();
        if (q && q.INDIAVIX && +q.INDIAVIX.ltp) { const yq = await D.quote("^INDIAVIX").catch(() => null); M.vix = { ltp: +q.INDIAVIX.ltp, close: yq ? yq.prevClose : null }; return M.vix; }
      }
    } catch (e) { /* fall back */ }
    const q = await D.quote("^INDIAVIX");
    M.vix = { ltp: q.price, close: q.prevClose };
    return M.vix;
  }

  // global cues: [key, name, group, yahoo, rel (+1 good for Nifty when up), scale %, weight]
  const GLOBAL = [
    ["spx", "S&P 500", "US", "^GSPC", 1, 0.8, 2], ["ixic", "Nasdaq", "US", "^IXIC", 1, 1, 1.5], ["dji", "Dow Jones", "US", "^DJI", 1, 0.8, 1],
    ["esf", "US futures (S&P)", "US", "ES=F", 1, 0.6, 2], ["nikkei", "Nikkei 225", "Asia", "^N225", 1, 1, 0.5], ["hsi", "Hang Seng", "Asia", "^HSI", 1, 1.2, 0.5],
    ["dax", "DAX", "Europe", "^GDAXI", 1, 0.8, 1], ["ftse", "FTSE 100", "Europe", "^FTSE", 1, 0.8, 0.5], ["usdinr", "USD/INR", "Currency", "INR=X", -1, 0.25, 1.5],
    ["dxy", "Dollar index", "Currency", "DX-Y.NYB", -1, 0.4, 0.5], ["brent", "Brent crude", "Commodity", "BZ=F", -1, 2, 1.5], ["us10y", "US 10Y yield", "Rates", "^TNX", -1, 1.5, 0.5],
  ];
  async function loadGlobal() {
    const qs = await D.pool(GLOBAL, 6, (g) => D.quote(g[3]));
    let num = 0, den = 0;
    const items = GLOBAL.map((g, i) => {
      const q = qs[i];
      if (!q || q.error || !q.price || !q.prevClose) return { key: g[0], name: g[1], group: g[2], na: "not available" };
      const pct = (q.price / q.prevClose - 1) * 100, eff = clamp((pct / g[5]) * g[4]);
      num += eff * g[6]; den += g[6];
      return { key: g[0], name: g[1], group: g[2], price: q.price >= 100 ? r2(q.price) : Math.round(q.price * 1e4) / 1e4, changePct: r2(pct), effect: r2(eff) };
    });
    const gift = (ST() && ST().settings().giftNiftyPct);
    if (gift !== undefined && gift !== null && gift !== "") { const eff = clamp(+gift / 0.6); num += eff * 3; den += 3; items.unshift({ key: "gift", name: "GIFT Nifty (you entered)", group: "India", price: null, changePct: +gift, effect: r2(eff) }); }
    else items.unshift({ key: "gift", name: "GIFT Nifty", group: "India", na: "no free feed — enter its % in SRK Trading settings" });
    M.global = { ready: den > 0, score: den ? Math.round((num / den) * 100) : 0, items, at: Date.now() };
    return M.global;
  }

  const POS = /\b(rall|surge|jump|gain|soar|record high|climb|rebound|upbeat|bull|rise|rises|rose|higher|strong|recover)/i;
  const NEG = /\b(fall|falls|fell|slump|plunge|crash|sell-?off|drop|decline|weak|bear|tumble|slide|lower|loss|fear|tension|war|sinks?)/i;
  async function loadNews() {
    const lists = await Promise.all([
      D.googleNews("Nifty Sensex stock market", "MARKET").catch(() => []),
      D.googleNews("Bank Nifty", "BANKNIFTY").catch(() => []),
      D.googleNews("Wall Street stocks", "GLOBAL").catch(() => []),
    ]);
    const seen = {}, items = [];
    [].concat.apply([], lists).sort((a, b) => b.ts - a.ts).forEach((n) => {
      const k = n.title.toLowerCase().slice(0, 60); if (seen[k]) return; seen[k] = 1;
      const s = (POS.test(n.title) ? 1 : 0) - (NEG.test(n.title) ? 1 : 0);
      items.push({ title: n.title, source: n.source, link: n.link, at: n.ts * 1000, sentiment: s });
    });
    const top = items.slice(0, 24);
    const w = top.map((x, i) => x.sentiment * Math.exp(-i / 12)), d = top.reduce((s, _, i) => s + Math.exp(-i / 12), 0);
    M.news = { ready: top.length > 0, score: d ? Math.round((w.reduce((a, b) => a + b, 0) / d) * 100) : 0, items: top, at: Date.now() };
    return M.news;
  }

  async function loadBreadth(name) {
    const list = name === "BANKNIFTY" ? SK.BANKNIFTY : SK.NIFTY50;
    const qs = await D.pool(list, 8, D.quote);
    M.breadth[name] = SK.analyzeBreadth(name === "BANKNIFTY" ? "BANKNIFTY" : "NIFTY", qs.map((q, i) => (q && !q.error ? { symbol: list[i], ltp: q.price, close: q.prevClose } : null)));
    return M.breadth[name];
  }

  // ---------------------------------------------------------------- analysis (ported from ScalpDesk)
  const I = SK.ind, P = SK.pat;
  const sg = (name, dir, weight, value) => ({ name, dir: clamp(dir), weight, value });
  function analyzeTechnical(c1, tf) {
    tf = tf || 5;
    if (!c1 || c1.length < 30) return { ready: false, reason: "Collecting price history…", signals: [], score: 0 };
    const c5 = SK.resample(c1, tf), cl5 = c5.map((x) => x.c), cl1 = c1.map((x) => x.c), spot = cl1[cl1.length - 1], s = [];
    const e9 = I.ema(cl5, 9), e21 = I.ema(cl5, 21), e9v = I.last(e9), e21v = I.last(e21);
    if (e9v !== null && e21v !== null) { s.push(sg("EMA 9/21 (" + tf + "m)", e9v > e21v ? 1 : -1, 2, e9v.toFixed(1) + " / " + e21v.toFixed(1))); s.push(sg("Price vs EMA21 (" + tf + "m)", spot > e21v ? 1 : -1, 1, (spot - e21v).toFixed(1) + " pts")); }
    const st = I.last(I.supertrend(c5)); if (st) s.push(sg("Supertrend 10,3 (" + tf + "m)", st.dir, 2, (st.dir > 0 ? "up" : "down") + ", line " + st.line.toFixed(1)));
    const rs = I.last(I.rsi(cl5)); if (rs !== null) { let d = rs > 60 ? 1 : rs < 40 ? -1 : (rs - 50) / 20, note = rs.toFixed(1); if (rs > 75) { d = 0.3; note += " overbought — pullback risk"; } else if (rs < 25) { d = -0.3; note += " oversold — bounce risk"; } s.push(sg("RSI 14 (" + tf + "m)", d, 1, note)); }
    const hi = I.macd(cl5).hist.filter((x) => x !== null); if (hi.length > 2) { const rising = hi[hi.length - 1] > hi[hi.length - 2]; s.push(sg("MACD histogram (" + tf + "m)", hi[hi.length - 1] > 0 ? (rising ? 1 : 0.4) : rising ? -0.4 : -1, 1, hi[hi.length - 1].toFixed(2) + (rising ? " rising" : " falling"))); }
    const e91 = I.ema(cl1, 9), a = I.last(e91), b = e91[e91.length - 6]; if (a !== null && b != null) { const sl = a - b, at = I.last(I.atr(c1)) || 1; s.push(sg("1-min momentum (EMA9 slope)", sl / (at * 1.5), 1, (sl > 0 ? "+" : "") + sl.toFixed(1) + " pts / 5 min")); }
    const stc = P.structure(c5); s.push(sg("Structure (" + tf + "m swings)", stc.trend === "up" ? 1 : stc.trend === "down" ? -1 : 0, 2, stc.detail));
    const br = P.rangeBreak(c5); if (br) s.push(sg("Range breakout (20 bars)", br.dir, 1.5, br.name));
    const dt = P.doubleTopBottom(c5); if (dt) s.push(sg("Double top/bottom", dt.dir, 1.5, dt.name));
    const cs = P.candlestick(c5); if (cs) s.push(sg("Candle (" + tf + "m)", cs.dir, 1, cs.name));
    const ss = P.session(c1);
    if (ss.orHigh) { const d = spot > ss.orHigh ? 1 : spot < ss.orLow ? -1 : 0; s.push(sg("Opening range (9:15–9:30)", d, 1.5, d > 0 ? "above ORH " + r2(ss.orHigh) : d < 0 ? "below ORL " + r2(ss.orLow) : "inside " + r2(ss.orLow) + "–" + r2(ss.orHigh))); }
    if (ss.pdc) s.push(sg("vs previous close", spot > ss.pdc ? 0.5 : -0.5, 0.5, (((spot - ss.pdc) / ss.pdc) * 100).toFixed(2) + "%"));
    const tw = s.reduce((x, y) => x + y.weight, 0);
    const score = tw ? Math.round((s.reduce((x, y) => x + y.dir * y.weight, 0) / tw) * 100) : 0;
    const atr5 = I.last(I.atr(c5)), bb = I.last(I.bollinger(cl5));
    const lv = P.levels(c5, spot);
    return {
      ready: true, spot, tf, score, signals: s, atr: atr5 ? r2(atr5) : null,
      volatility: bb ? (bb.width < 0.003 ? "squeeze (breakout likely soon)" : bb.width > 0.008 ? "expanded" : "normal") : null,
      levels: Object.assign({}, lv, ss), candles: c5.slice(-48),
    };
  }
  function analyzeChain(rows, spot) {
    const v = rows.filter((r) => r.CE && r.PE && r.CE.oi != null && r.PE.oi != null && (r.CE.oi || r.PE.oi));
    if (v.length < 5 || !spot) return { ready: false, reason: "Open interest needs a live chain (Angel One / HDFC login, or NSE website)", signals: [], score: 0 };
    const ceOi = v.reduce((s, r) => s + r.CE.oi, 0), peOi = v.reduce((s, r) => s + r.PE.oi, 0), pcr = ceOi ? peOi / ceOi : null;
    let maxPain = null, best = Infinity;
    for (const k of v.map((r) => r.strike)) { let pay = 0; for (const r of v) pay += r.CE.oi * Math.max(0, k - r.strike) + r.PE.oi * Math.max(0, r.strike - k); if (pay < best) { best = pay; maxPain = k; } }
    const ceWall = v.filter((r) => r.strike >= spot).reduce((m, r) => (!m || r.CE.oi > m.CE.oi ? r : m), null);
    const peWall = v.filter((r) => r.strike <= spot).reduce((m, r) => (!m || r.PE.oi > m.PE.oi ? r : m), null);
    const ai = v.reduce((bi, r, i) => (Math.abs(r.strike - spot) < Math.abs(v[bi].strike - spot) ? i : bi), 0);
    const near = v.slice(Math.max(0, ai - 5), ai + 6);
    const ceAdd = near.reduce((s, r) => s + (r.CE.oiChg || 0), 0), peAdd = near.reduce((s, r) => s + (r.PE.oiChg || 0), 0);
    const atm = v[ai], straddle = (atm.CE.ltp || 0) + (atm.PE.ltp || 0);
    const k = (x) => { const a = Math.abs(x); return (x < 0 ? "−" : "+") + (a >= 1e7 ? (a / 1e7).toFixed(1) + "Cr" : a >= 1e5 ? (a / 1e5).toFixed(1) + "L" : a >= 1e3 ? (a / 1e3).toFixed(0) + "K" : Math.round(a)); };
    const s = [];
    if (pcr !== null) { let d = pcr > 1.2 ? 1 : pcr < 0.7 ? -1 : (pcr - 0.95) / 0.25, note = pcr.toFixed(2); if (pcr > 1.7) { d = 0.2; note += " — very high, put writers crowded"; } else if (pcr < 0.5) { d = -0.2; note += " — very low, call writers crowded"; } s.push(sg("Put-call ratio (OI)", d, 1.5, note)); }
    if (ceAdd || peAdd) { const tot = Math.abs(ceAdd) + Math.abs(peAdd) || 1, d = (peAdd - ceAdd) / tot; s.push(sg("Fresh OI near ATM", d * 1.5, 2, "puts " + k(peAdd) + " vs calls " + k(ceAdd) + " (" + (d > 0.15 ? "put writing = support" : d < -0.15 ? "call writing = resistance" : "balanced") + ")")); }
    if (ceWall && peWall) { const room = ceWall.strike - peWall.strike || 1, pos = (spot - peWall.strike) / room; s.push(sg("Position between OI walls", pos < 0.25 ? 0.6 : pos > 0.75 ? -0.6 : 0, 1, "support " + peWall.strike + " · resistance " + ceWall.strike + " (" + Math.round(pos * 100) + "% of the way up)")); }
    if (maxPain) { const g = (maxPain - spot) / spot; s.push(sg("Max pain pull", g * 200, 0.5, maxPain + " (" + (g >= 0 ? "+" : "") + (g * 100).toFixed(2) + "% from spot)")); }
    const tw = s.reduce((a, b) => a + b.weight, 0);
    return {
      ready: true, score: tw ? Math.round((s.reduce((a, b) => a + b.dir * b.weight, 0) / tw) * 100) : 0, signals: s,
      pcr: pcr === null ? null : r2(pcr), maxPain, ceWall: ceWall ? { strike: ceWall.strike, oi: ceWall.CE.oi } : null, peWall: peWall ? { strike: peWall.strike, oi: peWall.PE.oi } : null,
      atmStrike: atm.strike, straddle: r2(straddle), impliedMovePct: r2((straddle / spot) * 100), totals: { ceAdd: Math.round(ceAdd), peAdd: Math.round(peAdd) },
    };
  }
  const WEIGHTS = { technical: 0.45, optionChain: 0.25, global: 0.2, news: 0.1 };
  function snapshot(name) {
    const u = M.u[name]; if (!u) return null;
    const technical = analyzeTechnical(u.candles);
    const optionChain = analyzeChain(chainRows(name), u.spot);
    const global = M.global || { ready: false, score: 0, items: [] }, news = M.news || { ready: false, score: 0, items: [] };
    const parts = { technical, optionChain, global, news };
    let num = 0, den = 0;
    for (const k of Object.keys(WEIGHTS)) if (parts[k].ready) { num += parts[k].score * WEIGHTS[k]; den += WEIGHTS[k]; }
    return { name, spot: u.spot, at: Date.now(), composite: { score: den ? Math.round(num / den) : 0, parts: Object.fromEntries(Object.keys(parts).map((k) => [k, parts[k].ready ? parts[k].score : null])) }, technical, optionChain, global, news };
  }
  function topGlobal(g) { const t = (g.items || []).filter((x) => x.effect != null).sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))[0]; return t ? t.name + " " + (t.changePct > 0 ? "+" : "") + t.changePct + "%" : "score " + g.score; }
  function ruleView(snap) {
    const s = snap.composite.score;
    const bias = s >= 45 ? "strong_bullish" : s >= 15 ? "bullish" : s <= -45 ? "strong_bearish" : s <= -15 ? "bearish" : "neutral";
    const parts = [snap.technical, snap.optionChain, snap.global, snap.news].filter((x) => x.ready);
    const agree = parts.filter((p) => Math.sign(p.score) === Math.sign(s) && Math.abs(p.score) > 10).length / (parts.length || 1);
    const t = snap.technical, oc = snap.optionChain;
    const names = { technical: "Chart & indicators", optionChain: "Option chain", global: "Global cues", news: "Headlines" };
    const drivers = Object.keys(names).filter((k) => snap[k].ready).map((k) => { const p = snap[k]; const top = (p.signals || []).slice().sort((a, b) => Math.abs(b.dir * b.weight) - Math.abs(a.dir * a.weight))[0]; return { factor: names[k], effect: p.score > 10 ? "bullish" : p.score < -10 ? "bearish" : "neutral", note: top ? top.name + ": " + top.value : k === "global" ? topGlobal(p) : "score " + p.score }; });
    const sup = [oc.peWall && oc.peWall.strike].concat(((t.levels && t.levels.support) || []).map((x) => x.price)).filter(Boolean).slice(0, 3);
    const res = [oc.ceWall && oc.ceWall.strike].concat(((t.levels && t.levels.resistance) || []).map((x) => x.price)).filter(Boolean).slice(0, 3);
    const label = { strong_bullish: "Strongly bullish", bullish: "Mildly bullish", neutral: "Neutral / range-bound", bearish: "Mildly bearish", strong_bearish: "Strongly bearish" }[bias];
    const f = (x) => (x === null || x === undefined ? "n/a" : (x > 0 ? "+" : "") + x);
    return {
      bias, confidence: Math.round(Math.min(90, Math.abs(s) * 0.6 + agree * 40)), headline: label + " (composite " + (s > 0 ? "+" : "") + s + ")",
      summary: "Rule-based read: technicals " + f(t.ready ? t.score : null) + ", option chain " + f(oc.ready ? oc.score : null) + ", global " + f(snap.global.ready ? snap.global.score : null) + ", news " + f(snap.news.ready ? snap.news.score : null) + "." + (oc.impliedMovePct ? " ATM straddle implies about ±" + oc.impliedMovePct + "% to expiry." : ""),
      drivers, levels: { support: sup, resistance: res },
      scenarios: { bullish: res[0] ? "Sustained trade above " + Math.round(res[0]) + " opens upside; wait for a 5-min close above it." : "Wait for a 5-min close above the recent swing high.", bearish: sup[0] ? "A break below " + Math.round(sup[0]) + " favours downside scalps; confirm on a 5-min close." : "Wait for a 5-min close below the recent swing low." },
      cautions: [t.volatility && t.volatility.indexOf("squeeze") === 0 ? "Volatility squeeze — expect a sharp move, direction unconfirmed." : null, agree < 0.5 ? "Signals disagree — smaller size or wait." : null, !oc.ready ? "No open-interest data: the option-chain part is left out." : null].filter(Boolean),
      model: "rules",
    };
  }
  function compactForAI(snap) {
    const t = snap.technical, oc = snap.optionChain;
    return {
      index: snap.name, spot: r2(snap.spot), composite: snap.composite, vix: M.vix,
      technical: t.ready ? { score: t.score, signals: t.signals.map((x) => x.name + ": " + x.value), atr5m: t.atr, volatility: t.volatility, levels: t.levels } : { note: t.reason },
      optionChain: oc.ready ? { score: oc.score, pcr: oc.pcr, maxPain: oc.maxPain, ceWall: oc.ceWall, peWall: oc.peWall, atm: oc.atmStrike, straddle: oc.straddle, impliedMovePct: oc.impliedMovePct, freshOi: oc.totals } : { note: oc.reason },
      global: snap.global.items ? snap.global.items.filter((x) => x.changePct != null).map((x) => ({ n: x.name, chgPct: x.changePct })) : [],
      news: snap.news.items ? snap.news.items.slice(0, 12).map((x) => x.title) : [],
    };
  }
  const AI_RULES = "You are the market-analysis assistant inside SRK Day Trader's Scalp desk, for intraday Indian index options (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY).\n" +
    "Weigh the evidence in the snapshot (technicals and chart patterns, option-chain OI, global cues, India VIX, headlines). Say when signals conflict; a conflicted market is neutral with low confidence.\n" +
    "Horizon: next 15–60 minutes. Ground every level in the snapshot (OI walls, swing levels, previous-day high/low, opening range). Do not invent prices or news.\n" +
    "Probabilistic language only. No personal investment advice, no instruction to buy or sell. Be concise — it is read on a phone. Under 170 words.";
  async function aiRead(name, apiKey, question) {
    const snap = snapshot(name);
    const body = JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 700, system: AI_RULES,
      messages: [{ role: "user", content: "Market snapshot (JSON):\n" + JSON.stringify(compactForAI(snap)) + "\n\n" + (question || "Give the market read for the next 15–60 minutes: bias, key levels, what would change your mind.") }] });
    const j = await D.request("https://api.anthropic.com/v1/messages", "json", { method: "POST", headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }, body });
    return (j.content || []).map((c) => c.text || "").join("\n").trim();
  }

  // ---------------------------------------------------------------- events (RBI, Fed, expiries, yours)
  const BUILT_IN_EVENTS = [
    ["2026-12-04T10:00:00+05:30", "RBI monetary policy decision"], ["2027-02-05T10:00:00+05:30", "RBI monetary policy decision"],
    ["2026-12-10T00:30:00+05:30", "US Fed (FOMC) rate decision"], ["2027-01-28T00:30:00+05:30", "US Fed (FOMC) rate decision"],
    ["2027-03-17T23:30:00+05:30", "US Fed (FOMC) rate decision"], ["2027-04-28T23:30:00+05:30", "US Fed (FOMC) rate decision"],
    ["2027-06-09T23:30:00+05:30", "US Fed (FOMC) rate decision"], ["2027-07-28T23:30:00+05:30", "US Fed (FOMC) rate decision"],
  ].map(([at, title], i) => ({ id: "b" + i, at: new Date(at).toISOString(), title, impact: "high" }));
  const Events = {
    custom() { return store.get("events", []); },
    all(now, days) {
      now = now || Date.now(); days = days || 21;
      const until = now + days * 864e5, exp = [];
      for (const name of Object.keys(UNDER)) for (const e of expiries(name, now, 2)) exp.push({ id: "x_" + name + "_" + e, at: new Date(e + "T15:30:00+05:30").toISOString(), title: name + " options expiry", impact: "medium", expiry: true, underlying: name });
      return BUILT_IN_EVENTS.concat(this.custom(), exp).filter((e) => Date.parse(e.at) >= now - 6 * 3600e3 && Date.parse(e.at) <= until).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    },
    blackout(win, now) { now = now || Date.now(); return win > 0 ? this.all(now, 2).find((e) => e.impact === "high" && Math.abs(Date.parse(e.at) - now) <= win * 60e3) || null : null; },
    expiryToday(name, now) { now = now || Date.now(); const today = istDay(now); const e = this.all(now, 1).find((x) => x.expiry && x.underlying === name && istDay(Date.parse(x.at)) === today); return e ? Math.round((Date.parse(e.at) - now) / 60e3) : null; },
    add(at, title, impact) { const t = Date.parse(at); if (!Number.isFinite(t)) throw new Error("Use a date like 2026-12-11 19:00"); if (!String(title).trim()) throw new Error("Give the event a title"); const l = this.custom(); l.push({ id: "ev" + Date.now(), at: new Date(t).toISOString(), title: String(title).trim().slice(0, 80), impact, custom: true }); store.set("events", l); },
    remove(id) { store.set("events", this.custom().filter((e) => e.id !== id)); },
  };

  // ---------------------------------------------------------------- engine: paper trades + risk guard
  const DEFAULT_RISK = { maxDailyProfit: 0, maxTradesPerDay: 20, maxLotsPerOrder: 2, maxOpenTrades: 1, maxConsecLosses: 3, cooldownMin: 15, autoFlatten: true,
    weeklyLossLimit: 0, monthlyLossLimit: 0, giveBackPct: 0, giveBackMinPeak: 2000, capital: 100000, riskPerTradePct: 1, maxRiskPerTrade: 1500,
    minRR: 1, revengeMin: 5, againstBias: "warn", regimeGate: "warn", eventBlackoutMin: 15, expiryLastMin: 0, requireRuleCheck: false };
  const LOOSER = ["maxDailyProfit", "maxTradesPerDay", "maxLotsPerOrder", "maxOpenTrades", "maxConsecLosses", "weeklyLossLimit", "monthlyLossLimit", "giveBackPct", "giveBackMinPeak", "riskPerTradePct", "maxRiskPerTrade"];
  const LOOSER_LOW = ["minRR", "revengeMin", "eventBlackoutMin", "expiryLastMin", "cooldownMin"];
  const RANK = { off: 0, warn: 1, block: 2 };
  const newDay = () => ({ date: istDay(Date.now()), trades: 0, consec: 0, cooldownUntil: 0, locked: null, peak: 0 });
  const app = () => root.SRKApp || {};

  const Engine = {
    trades: store.get("trades", []),
    risk: Object.assign({}, DEFAULT_RISK, store.get("risk", {})),
    pending: store.get("pending", null),
    day: store.get("day", null) || newDay(),
    track: store.get("track", []),
    lastRecord: 0,
    save() { store.set("trades", this.trades.filter((t) => t.state === "OPEN" || t.state === "PENDING" || Date.now() - (t.closedAt || t.createdAt) < 864e5).slice(-60)); store.set("risk", this.risk); store.set("pending", this.pending); store.set("day", this.day); store.set("track", this.track.slice(-300)); },
    maxDailyLoss() { return +(app().rules ? app().rules().maxDailyLoss : 1500) || 0; },
    open() { return this.trades.filter((t) => t.state === "PENDING" || t.state === "OPEN"); },
    ltp(t) { const o = M.opts[t.token]; return o ? o.ltp : t.lastLtp || t.entry; },
    unreal(t) { return t.entry ? (t.side === "BUY" ? this.ltp(t) - t.entry : t.entry - this.ltp(t)) * t.qty : 0; },
    // one daily P&L across day trades, SRK Trading log and scalps (realised, after charges) + open scalps
    dayPnl() { const realised = app().dayRealised ? app().dayRealised() : 0; return r2(realised + this.open().reduce((s, t) => s + this.unreal(t), 0)); },
    log(t, m) { (t.events = t.events || []).push({ at: Date.now(), m }); },
    buffer(ltp) { return Math.max(0.1, roundTick(ltp * 0.004, 0.05, "up")); },
    rollDay() { if (this.day.date !== istDay(Date.now())) { this.day = newDay(); if (this.pending) { Object.assign(this.risk, this.pending); this.pending = null; } this.save(); } },

    canEnter(lots) {
      this.rollDay();
      const r = this.risk, d = this.day, pnl = this.dayPnl(), ml = this.maxDailyLoss();
      const ms = C.marketStatus(null, app().extraHolidays ? app().extraHolidays() : {});
      if (!ms.open) return "Market is closed — " + ms.label;
      if (d.locked) return "Locked for today: " + d.locked;
      if (ml > 0 && pnl <= -ml) return "Daily loss limit ₹" + ml + " reached (all trades today)";
      if (r.maxDailyProfit > 0 && pnl >= r.maxDailyProfit) return "Daily profit target reached";
      if (d.trades >= r.maxTradesPerDay) return "Max " + r.maxTradesPerDay + " scalps/day reached";
      if (lots > r.maxLotsPerOrder) return "Max " + r.maxLotsPerOrder + " lots per order";
      if (this.open().length >= r.maxOpenTrades) return "Max " + r.maxOpenTrades + " open trade(s)";
      if (Date.now() < d.cooldownUntil) return "Cooling off after " + r.maxConsecLosses + " losses — " + Math.ceil((d.cooldownUntil - Date.now()) / 60000) + " min left";
      return null;
    },
    enter({ token, side, lots, slPts, tgtPts, trail, ack, rulesAck, tag }) {
      const o = M.opts[token]; if (!o) throw new Error("Pick a strike from the chain");
      if (!(slPts > 0)) throw new Error("Set a stop-loss — every scalp needs one");
      const block = this.canEnter(lots); if (block) throw new Error(block);
      const gate = Hub.gate({ token, side, lots, slPts, tgtPts, rulesAck });
      if (gate.decision === "NO_GO") { const e = new Error("Blocked by your rules: " + gate.checks.filter((c) => c.status === "block").map((c) => c.detail).join("; ")); e.code = "NO_GO"; throw e; }
      if (gate.decision === "REVIEW" && !ack) { const e = new Error(gate.checks.filter((c) => c.status === "warn").map((c) => c.label).join(" · ")); e.code = "REVIEW"; e.gate = gate; throw e; }
      const ltp = o.ltp, buf = this.buffer(ltp);
      const limit = side === "BUY" ? roundTick(ltp + buf, 0.05, "up") : Math.max(0.05, roundTick(ltp - buf, 0.05, "down"));
      const t = { id: "S" + Date.now().toString(36), token, symbol: o.symbol, side, lots, qty: lots * o.lot, slPts, tgtPts, trail, state: "PENDING", limit, createdAt: Date.now(), events: [], tag: tag || "",
        underlying: o.name, optionType: o.type, riskRs: Math.round(slPts * lots * o.lot), regime: gate.regime, source: M.chains[o.name] ? M.chains[o.name].source : "",
        gate: { decision: gate.decision, flags: gate.checks.filter((c) => c.status !== "pass").map((c) => c.label) } };
      this.log(t, "Entry " + side + " " + t.qty + " @ ≤" + limit + " (LTP " + ltp + ")");
      if (gate.decision === "REVIEW") this.log(t, "Sent over gate warning: " + t.gate.flags.join(", "));
      this.trades.push(t);
      this.tryFill(t);
      this.save();
      return t;
    },
    tryFill(t) {
      if (t.state !== "PENDING") return;
      const ltp = this.ltp(t);
      if (!(t.side === "BUY" ? ltp <= t.limit : ltp >= t.limit)) { if (Date.now() - t.createdAt > 20000) { t.state = "CANCELLED"; t.reason = "Not filled in 20 s — cancelled"; this.log(t, t.reason); } return; }
      t.entry = t.side === "BUY" ? Math.min(t.limit, ltp) : Math.max(t.limit, ltp);
      t.filledAt = Date.now(); t.state = "OPEN";
      const long = t.side === "BUY";
      t.sl = long ? Math.max(0.05, roundTick(t.entry - t.slPts, 0.05, "down")) : roundTick(t.entry + t.slPts, 0.05, "up");
      t.tgt = t.tgtPts ? (long ? roundTick(t.entry + t.tgtPts) : Math.max(0.05, roundTick(t.entry - t.tgtPts))) : 0;
      this.rollDay(); this.day.trades += 1;
      this.log(t, "Filled " + t.qty + " @ " + t.entry + "; stop " + t.sl + (t.tgt ? ", target " + t.tgt : ""));
    },
    onTick() {
      for (const t of this.trades) {
        if (t.state === "PENDING") this.tryFill(t);
        if (t.state !== "OPEN") continue;
        const ltp = this.ltp(t), long = t.side === "BUY"; t.lastLtp = ltp;
        if (t.tgt && (long ? ltp >= t.tgt : ltp <= t.tgt)) { this.close(t, ltp, "TARGET"); continue; }
        if (long ? ltp <= t.sl : ltp >= t.sl) { this.close(t, ltp, (long ? t.sl > t.entry : t.sl < t.entry) ? "TRAIL" : "SL"); continue; }
        if (t.trail) { const c = long ? roundTick(ltp - t.slPts, 0.05, "down") : roundTick(ltp + t.slPts, 0.05, "up"); if (long ? c >= t.sl + 0.1 : c <= t.sl - 0.1) t.sl = c; }
      }
      const r = this.risk, pnl = this.dayPnl(), ml = this.maxDailyLoss();
      if (pnl > (this.day.peak || 0)) this.day.peak = Math.round(pnl);
      if (!this.day.locked) {
        const peak = this.day.peak || 0;
        if (r.giveBackPct > 0 && peak >= r.giveBackMinPeak && pnl <= peak * (1 - r.giveBackPct / 100)) { this.day.locked = "gave back " + r.giveBackPct + "% of the day's ₹" + peak + " peak"; app().notify && app().notify("Give-back lock", "Scalping locked for today"); }
        else if (ml > 0 && pnl <= -ml) { this.day.locked = "daily loss limit ₹" + ml + " hit"; app().notify && app().notify("Daily loss limit", "₹" + ml + " hit across today's trades — trading locked"); }
        else if (r.maxDailyProfit > 0 && pnl >= r.maxDailyProfit) { this.day.locked = "daily profit target ₹" + r.maxDailyProfit + " hit"; app().notify && app().notify("Profit target", "Reached — scalping locked for today"); }
      }
      if (this.day.locked && r.autoFlatten && this.open().length) this.exitAll("RISK_LIMIT");
      // squaring off before the close
      const ms = C.marketStatus(null, {});
      if (ms.open && ms.t.min >= 15 * 60 + 20 && this.open().length) this.exitAll("SQUARE_OFF");
      // prediction ledger: one rule-based call per loaded index every 5 minutes, scored after 15 and 30
      const now = Date.now();
      if (ms.open && now - this.lastRecord >= 5 * 60000) { this.lastRecord = now; for (const n of Object.keys(M.u)) { const sn = snapshot(n); if (sn) this.track.push({ at: now, name: n, spot: sn.spot, bias: ruleView(sn).bias, source: "rules" }); } }
      for (const rec of this.track) for (const m of [15, 30]) {
        const key = "r" + m; if (rec[key] !== undefined || now - rec.at < m * 60000) continue;
        const u = M.u[rec.name]; if (!u || now - rec.at > (m + 10) * 60000) { rec[key] = null; continue; }
        const move = (u.spot - rec.spot) / rec.spot, dir = rec.bias.indexOf("bullish") >= 0 ? 1 : rec.bias.indexOf("bearish") >= 0 ? -1 : 0;
        rec[key] = { move: r2(move * 100), hit: dir === 0 ? Math.abs(move) < 0.001 : dir * move > 0.0003 };
      }
      this.save();
    },
    close(t, px, reason) {
      if (t.state !== "OPEN") return;
      t.state = "CLOSED"; t.exit = px; t.exitReason = reason; t.closedAt = Date.now();
      t.pnlPts = r2(t.side === "BUY" ? px - t.entry : t.entry - px);
      const gross = r2(t.pnlPts * t.qty);
      const ch = C.optionCharges(t.qty, t.side === "BUY" ? t.entry : px, t.side === "BUY" ? px : t.entry, app().rules ? app().rules() : {});
      t.gross = gross; t.charges = ch.total; t.pnl = r2(gross - ch.total);
      this.log(t, "Closed @ " + px + " (" + reason + ") gross ₹" + gross + ", net ₹" + t.pnl);
      const d = this.day;
      if (t.pnl < 0) { d.lastLossAt = Date.now(); d.consec += 1; if (this.risk.maxConsecLosses > 0 && d.consec >= this.risk.maxConsecLosses) { d.cooldownUntil = Date.now() + this.risk.cooldownMin * 60000; d.consec = 0; app().notify && app().notify("Losing streak", this.risk.maxConsecLosses + " losses in a row — pausing new scalps for " + this.risk.cooldownMin + " min"); } }
      else if (t.pnl > 0) d.consec = 0;
      if (app().addScalpToJournal) app().addScalpToJournal(t);
      this.save();
      if (app().toast) app().toast(reason + ": " + t.symbol + " ₹" + t.pnl.toFixed(0) + " net");
    },
    exit(id, reason) {
      const t = this.trades.find((x) => x.id === id); if (!t) return;
      if (t.state === "PENDING") { t.state = "CANCELLED"; t.reason = "Cancelled by you"; this.log(t, t.reason); this.save(); return; }
      if (t.state !== "OPEN") return;
      const ltp = this.ltp(t), buf = this.buffer(ltp) * 0.5;
      this.close(t, t.side === "BUY" ? Math.max(0.05, roundTick(ltp - buf, 0.05, "down")) : roundTick(ltp + buf, 0.05, "up"), reason || "MANUAL");
    },
    exitAll(reason) { for (const t of this.open()) this.exit(t.id, reason); },
    moveToCost(id) { const t = this.trades.find((x) => x.id === id); if (!t || t.state !== "OPEN") return; const ltp = this.ltp(t); if (t.side === "BUY" ? t.entry >= ltp : t.entry <= ltp) throw new Error("Price is at or past cost (LTP " + ltp + ") — exit instead"); t.sl = t.entry; this.log(t, "Stop moved to cost " + t.entry); this.save(); },
    // tightening applies now; loosening mid-day waits until tomorrow (ScalpDesk rule)
    updateRisk(input) {
      const later = {}, now = {};
      for (const k of Object.keys(DEFAULT_RISK)) {
        const def = DEFAULT_RISK[k]; if (input[k] === undefined) continue;
        const v = typeof def === "boolean" ? Boolean(input[k]) : typeof def === "string" ? String(input[k]) : Number(input[k]);
        if (typeof def === "number" && (!Number.isFinite(v) || v < 0)) throw new Error(k + " must be a positive number");
        const cur = this.risk[k]; if (v === cur) continue;
        const looser = this.day.trades > 0 && ((LOOSER.indexOf(k) >= 0 && ((v === 0 && cur > 0) || (cur > 0 && v > cur))) || (LOOSER_LOW.indexOf(k) >= 0 && v < cur) || (typeof def === "string" && RANK[v] < RANK[cur]) || ((k === "autoFlatten" || k === "requireRuleCheck") && v === false));
        (looser ? later : now)[k] = v;
      }
      Object.assign(this.risk, now);
      if (Object.keys(later).length) this.pending = Object.assign({}, this.pending || {}, later);
      this.save();
      return later;
    },
    trackStats() { const st = (k) => { const s = this.track.filter((r) => r[k]); return { n: s.length, hit: s.length ? Math.round((s.filter((r) => r[k].hit).length / s.length) * 100) : null }; }; return { r15: st("r15"), r30: st("r30") }; },
  };

  // ---------------------------------------------------------------- hub: skills fed with live state
  const Hub = {
    vix() { return M.vix || { ltp: null, close: null }; },
    indexAtr(name) { const u = M.u[name]; if (!u) return null; return I.last(I.atr(SK.resample(u.candles, 5), 14)) || null; },
    greeks(token) { const o = M.opts[token]; if (!o || !M.u[o.name]) return null; return SK.greeks({ type: o.type, ltp: o.ltp, spot: M.u[o.name].spot, strike: o.strike, expiry: o.exp, now: Date.now() }); },
    regime(name) { const u = M.u[name]; if (!u) return { ready: false, reason: "Loading…" }; const sn = snapshot(name); return SK.detectRegime({ c1: u.candles, vix: this.vix(), globalScore: sn.global.score || 0, compositeScore: sn.composite.score }); },
    vol(name) { const ch = M.chains[name], u = M.u[name]; if (!ch || !u) return { ready: false }; return SK.volSummary(chainRows(name).filter((r) => Math.abs(r.strike - u.spot) <= u.step * 12), u.spot, isoToExp(ch.current), Date.now()); },
    journalRows() { return (app().scalpJournal ? app().scalpJournal() : []).map((j) => Object.assign({}, j, { state: "CLOSED" })); },
    breaker() {
      const cool = Math.max(0, Math.ceil((Engine.day.cooldownUntil - Date.now()) / 1000));
      const settings = Object.assign({}, Engine.risk, { maxDailyLoss: Engine.maxDailyLoss() });
      return SK.evaluateBreaker({ trades: this.journalRows(), risk: { settings, day: { locked: Engine.day.locked, peak: Engine.day.peak || 0 }, cooldownLeftSec: cool }, dayPnl: Engine.dayPnl() });
    },
    sizing(token, slPts, tgtPts) {
      const o = M.opts[token], g = this.greeks(token), reg = this.regime(o.name);
      const out = SK.size({ settings: Engine.risk, lot: o.lot, ltp: o.ltp, slPts, tgtPts, delta: g ? g.delta : null, indexAtr: this.indexAtr(o.name), maxLots: Engine.risk.maxLotsPerOrder });
      if (reg.ready && reg.sizeMult < 1 && out.lots) { out.regimeLots = Math.max(1, Math.floor(out.lots * reg.sizeMult)); out.regimeNote = reg.label + ": " + Math.round(reg.sizeMult * 100) + "% size → " + out.regimeLots + " lot" + (out.regimeLots === 1 ? "" : "s"); }
      return out;
    },
    gate({ token, side, lots, slPts, tgtPts, rulesAck }) {
      const o = M.opts[token], reg = this.regime(o.name), sn = snapshot(o.name);
      const res = SK.evaluateGate({
        settings: Engine.risk, order: { side, lots, slPts, tgtPts, optionType: o.type, greeks: this.greeks(token), rulesAck },
        sizing: this.sizing(token, slPts, tgtPts), breaker: this.breaker(), regime: reg, compositeScore: sn ? sn.composite.score : 0,
        blackoutEvent: Events.blackout(Engine.risk.eventBlackoutMin), expiryMinsLeft: Events.expiryToday(o.name), rules: store.get("rules", []), lastLossAt: Engine.day.lastLossAt,
      });
      res.regime = reg.ready ? reg.regime : null;
      return res;
    },
    plans(name) {
      const u = M.u[name], ch = M.chains[name]; if (!u || !ch) return { ready: false, plans: [], reason: "Loading…" };
      const rows = chainRows(name), exp = isoToExp(ch.current);
      const pickOption = (type) => { const b = SK.strikeForDelta(rows, u.spot, exp, type, 0.5, Date.now()); if (!b) return null; const o = M.opts[b.token]; return Object.assign({}, b, { symbol: o.symbol, lot: o.lot }); };
      return SK.planBreakouts({ name, c1: u.candles, spot: u.spot, pickOption, settings: Engine.risk, sizeFn: (opt, sl, tgt) => SK.size({ settings: Engine.risk, lot: opt.lot, ltp: opt.ltp, slPts: sl, tgtPts: tgt, maxLots: Engine.risk.maxLotsPerOrder }) });
    },
    coach(days) { return SK.coach(this.journalRows(), { days, revengeMin: Engine.risk.revengeMin || 5 }); },
  };

  // ---------------------------------------------------------------- refresh loop
  let busy = false;
  async function refresh(name, opts) {
    opts = opts || {};
    if (busy) return; busy = true;
    try {
      await loadIndex(name);
      const ch = M.chains[name];
      if (!ch || opts.chain || Date.now() - ch.at > 15000 || (opts.expiry && opts.expiry !== ch.current)) await loadChain(name, opts.expiry || (ch && ch.current));
      else remodel(name);
      if (!M.vix || Date.now() - (M.at.vix || 0) > 60000) { await loadVix().catch(() => null); M.at.vix = Date.now(); }
      // positions in other indices still need prices
      for (const t of Engine.open()) if (t.underlying !== name) { await loadIndex(t.underlying).catch(() => null); const o = M.opts[t.token]; await loadChain(t.underlying, o && o.expISO).catch(() => null); }
      Engine.onTick();
      M.err.refresh = null;
    } catch (e) { M.err.refresh = e.message; }
    finally { busy = false; }
  }
  async function refreshSlow(name) {
    const jobs = [];
    if (!M.global || Date.now() - M.global.at > 5 * 60000) jobs.push(loadGlobal().catch((e) => (M.err.global = e.message)));
    if (!M.news || Date.now() - M.news.at > 5 * 60000) jobs.push(loadNews().catch((e) => (M.err.news = e.message)));
    if (!M.breadth[name] || Date.now() - (M.at["b" + name] || 0) > 3 * 60000) { M.at["b" + name] = Date.now(); jobs.push(loadBreadth(name).catch((e) => (M.err.breadth = e.message))); }
    await Promise.all(jobs);
  }

  root.SRKScalp = { UNDER, LOTS, M, Engine, Hub, Events, DEFAULT_RISK, expiries, isoToExp, chainRows, snapshot, ruleView, aiRead, refresh, refreshSlow, loadIndex, loadChain, loadGlobal, loadNews, loadBreadth, loadVix, analyzeTechnical, analyzeChain, store, roundTick, AI_COACH_PROMPT: SK.AI_COACH_PROMPT };
  if (typeof module !== "undefined" && module.exports) module.exports = root.SRKScalp;
})(typeof window !== "undefined" ? window : globalThis);
