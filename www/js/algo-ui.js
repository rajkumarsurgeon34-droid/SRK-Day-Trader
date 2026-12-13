/* SRK Day Trader — Algo lab screen: pick a strategy → backtest → paper trade.
   Paper trading only: this screen never sends an order to any broker. */
(function () {
  "use strict";
  const A = window.SRKApp, AL = window.SRKAlgo, C = window.SRKCore, D = window.SRKData;
  const { esc, inr, pct, cls } = A;
  const $ = (s, el) => (el || document).querySelector(s);
  const S = {
    get(k, d) { try { const v = localStorage.getItem("srk.algo." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("srk.algo." + k, JSON.stringify(v)); } catch (e) { /* storage full */ } },
  };
  const LABEL = { entryTime: "Entry time", slPct: "Stop-loss (% of premium)", exitTime: "Exit time", slToCost: "When one leg is stopped, move the other leg's stop to cost",
    orMinutes: "Opening range (minutes)", tgtPct: "Target (% of premium)", lastEntry: "No new entry after", maxTrades: "Max trades a day",
    fast: "Fast EMA", slow: "Slow EMA", stPeriod: "Supertrend period", stMult: "Supertrend multiplier", startTime: "First entry from" };
  const PERIODS = { d60: ["Last 60 days", 60], y1: ["1 year", 365], y2: ["2 years", 730], y3: ["3 years", 1095] };

  let cfg = Object.assign({ inst: "NIFTY", stock: "RELIANCE", strategy: "straddle", lots: 1, capital: 200000, slipPct: 1, brokerage: 20, period: "d60", lotSize: "", strikeStep: "", params: {} }, S.get("cfg", {}));
  const saveCfg = () => S.set("cfg", cfg);
  let last = null, lastOpt = null, busy = false;

  const waitST = () => window.STApp ? Promise.resolve(window.STApp) : new Promise((r) => window.addEventListener("stapp-ready", () => r(window.STApp), { once: true }));
  function engineCfg(c) {
    c = c || cfg;
    const isIdx = !!AL.INSTR[c.inst];
    return { inst: isIdx ? c.inst : String(c.stock || "").trim().toUpperCase(), strategy: c.strategy, lots: +c.lots || 1, capital: +c.capital || 200000,
      slipPct: +c.slipPct || 0, brokerage: +c.brokerage, lotSize: c.lotSize ? +c.lotSize : (isIdx ? "" : 0), strikeStep: +c.strikeStep || 0,
      params: Object.assign({}, AL.STRATS[c.strategy].defaults, (c.params || {})[c.strategy] || {}) };
  }
  const instLabel = (e) => AL.INSTR[e.inst] ? AL.INSTR[e.inst].label : e.inst;

  // ------------------------------------------------------------ data
  async function vixPrevMap() {
    const cached = S.get("vix", null);
    if (cached && cached.day === C.ist(C.nowSec()).date) return cached.map;
    const st = await waitST();
    const rows = await st.data.yahooCandles("^INDIAVIX", "5y", "1d");
    const map = {};
    for (let i = 1; i < rows.length; i++) map[rows[i].date] = rows[i - 1].close;
    if (rows.length) map["next"] = rows[rows.length - 1].close;
    S.set("vix", { day: C.ist(C.nowSec()).date, map });
    return map;
  }
  async function loadBars(e, days, onProg) {
    const st = await waitST(), d = st.data;
    const angel = d.angelLoggedIn && d.angelLoggedIn();
    if (days > 60 || angel) {
      if (!angel) throw new Error("1–3 year tests need your Angel One login (Rules & Settings → Broker login). Free Yahoo data only has the last 60 days of 5-minute candles.");
      const [ex, tok] = d.ANGEL_ALGO_INDEX[e.inst] || ["NSE", await d.angelFindEquity(e.inst)];
      const bars = await d.angelIntraday(ex, tok, days, "FIVE_MINUTE", onProg);
      if (bars.length) return { bars, source: "Angel One 5-minute candles" };
      if (days > 60) throw new Error("Angel One returned no candles for " + e.inst);
    }
    const y = AL.INSTR[e.inst] ? AL.INSTR[e.inst].y : e.inst + ".NS";
    const c = await D.chart(y, days <= 5 ? "5d" : "60d", "5m");
    return { bars: c.bars.map((b) => ({ t: b.t * 1000, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 })), source: "Yahoo 5-minute candles (free, may lag)" };
  }

  // ------------------------------------------------------------ view
  A.views.algo = (v) => {
    const e = engineCfg(), st = AL.STRATS[cfg.strategy], p = e.params;
    v.innerHTML = `<h1>Algo lab <span class="tag">PAPER</span></h1>
      <p class="muted small">Your rules → backtest → paper trade for 2–3 months → only then think about real money.</p>
      <div class="card">
        <label>Instrument</label>
        <div class="chips">${Object.keys(AL.INSTR).map((k) => `<button class="chip ${cfg.inst === k ? "on" : ""}" data-ainst="${k}">${AL.INSTR[k].label}</button>`).join("")}
          <button class="chip ${AL.INSTR[cfg.inst] ? "" : "on"}" data-ainst="STOCK">F&amp;O stock</button></div>
        ${AL.INSTR[cfg.inst] ? "" : `<div class="row"><div><label>NSE symbol</label><input id="aStock" value="${esc(cfg.stock)}" placeholder="RELIANCE"></div>
          <div><label>Lot size (from NSE)</label><input id="aLot" type="number" value="${esc(cfg.lotSize)}" placeholder="e.g. 500"></div>
          <div><label>Strike gap (blank = auto)</label><input id="aStep" type="number" value="${esc(cfg.strikeStep)}"></div></div>`}
        <label>Strategy</label>
        <div class="seg2">${Object.keys(AL.STRATS).map((k) => `<button class="${cfg.strategy === k ? "on" : ""}" data-astrat="${k}">${esc(AL.STRATS[k].label)}</button>`).join("")}</div>
        <p class="small">${esc(st.help)}</p>
        <div class="row">${Object.keys(st.defaults).filter((k) => typeof st.defaults[k] !== "boolean").map((k) => `<div><label>${esc(LABEL[k] || k)}</label>
          <input data-ap="${k}" type="${typeof st.defaults[k] === "string" ? "time" : "number"}" value="${esc(p[k])}"></div>`).join("")}</div>
        ${Object.keys(st.defaults).filter((k) => typeof st.defaults[k] === "boolean").map((k) => `<label class="chk"><input type="checkbox" data-ap="${k}" ${p[k] ? "checked" : ""}> ${esc(LABEL[k])}</label>`).join("")}
        <div class="row">
          <div><label>Lots</label><input id="aLots" type="number" min="1" value="${esc(cfg.lots)}"></div>
          <div><label>Capital ₹ (for return %)</label><input id="aCap" type="number" value="${esc(cfg.capital)}"></div>
          <div><label>Slippage % per fill</label><input id="aSlip" type="number" step="0.1" value="${esc(cfg.slipPct)}"></div>
          <div><label>Brokerage ₹ per order</label><input id="aBrk" type="number" value="${esc(cfg.brokerage)}"></div>
        </div>
        <label>Backtest period</label>
        <div class="seg2">${Object.keys(PERIODS).map((k) => `<button class="${cfg.period === k ? "on" : ""}" data-aper="${k}">${PERIODS[k][0]}</button>`).join("")}</div>
        <p class="muted small">60 days works free (Yahoo). 1–3 years needs your Angel One login. <b>Optimise + verify</b> tunes the settings on the first two-thirds of the period and then tests them, unchanged, on the last third — use 3 years for it.</p>
        <div class="btns"><button class="b pri" id="aRun">Run backtest</button><button class="b pri" id="aOpt">Optimise + verify</button><button class="b" id="aPaper">Start paper trading this algo</button></div>
        <div id="aProg" class="muted small" style="margin-top:8px"></div>
      </div>
      <div id="aRes"></div>
      <h2>Paper trading</h2>
      <div id="aBots" class="list"></div>
      <div class="note small">Signals use real index or stock candles. In backtests, option premiums are <b>modelled</b> (Black-Scholes with the previous day's India VIX), because prices of expired option contracts are not free to get. Real premiums have a volatility smile and jump around on news, so real results will differ. Slippage and all F&amp;O charges are included. A good backtest does not mean future profit. Not investment advice.</div>`;

    const read = () => {
      v.querySelectorAll("[data-ap]").forEach((i) => {
        const k = i.dataset.ap, pp = (cfg.params[cfg.strategy] = cfg.params[cfg.strategy] || {});
        pp[k] = i.type === "checkbox" ? i.checked : i.type === "time" ? i.value : +i.value;
      });
      cfg.lots = Math.max(1, +$("#aLots", v).value || 1); cfg.capital = +$("#aCap", v).value || 200000;
      cfg.slipPct = +$("#aSlip", v).value || 0; cfg.brokerage = $("#aBrk", v).value === "" ? 20 : +$("#aBrk", v).value;
      if ($("#aStock", v)) { cfg.stock = $("#aStock", v).value.trim().toUpperCase(); cfg.lotSize = $("#aLot", v).value; cfg.strikeStep = $("#aStep", v).value; }
      saveCfg();
    };
    v.querySelectorAll("[data-ainst]").forEach((b) => (b.onclick = () => { read(); cfg.inst = b.dataset.ainst; cfg.lotSize = ""; saveCfg(); last = null; lastOpt = null; A.render(); }));
    v.querySelectorAll("[data-astrat]").forEach((b) => (b.onclick = () => { read(); cfg.strategy = b.dataset.astrat; saveCfg(); last = null; lastOpt = null; A.render(); }));
    v.querySelectorAll("[data-aper]").forEach((b) => (b.onclick = () => { read(); cfg.period = b.dataset.aper; saveCfg(); A.render(); }));
    $("#aRun", v).onclick = async () => {
      read(); if (busy) return;
      const ec = engineCfg();
      if (!AL.INSTR[ec.inst] && !(ec.lotSize > 0)) return A.toast("Enter the lot size for " + ec.inst);
      busy = true; const prog = $("#aProg", v);
      try {
        prog.textContent = "Loading India VIX…";
        const vix = await vixPrevMap().catch(() => null);
        prog.textContent = "Loading candles…";
        const data = await loadBars(ec, PERIODS[cfg.period][1], (a, b) => (prog.textContent = "Loading candles from Angel One… " + a + " / " + b));
        prog.textContent = "Testing " + data.bars.length.toLocaleString("en-IN") + " candles…";
        await new Promise((r) => setTimeout(r, 30));
        last = Object.assign(AL.backtest(data.bars, ec, vix), { source: data.source, vix: !!vix, at: Date.now() });
        prog.textContent = "";
        showResult($("#aRes", v));
      } catch (err) { prog.innerHTML = `<span class="down">${esc(err.message || err)}</span>`; }
      busy = false;
    };
    $("#aOpt", v).onclick = async () => {
      read(); if (busy) return;
      const ec = engineCfg();
      if (!AL.INSTR[ec.inst] && !(ec.lotSize > 0)) return A.toast("Enter the lot size for " + ec.inst);
      busy = true; const prog = $("#aProg", v);
      try {
        prog.textContent = "Loading India VIX…";
        const vix = await vixPrevMap().catch(() => null);
        prog.textContent = "Loading candles…";
        const data = await loadBars(ec, PERIODS[cfg.period][1], (a, b) => (prog.textContent = "Loading candles from Angel One… " + a + " / " + b));
        const o = await AL.optimise(data.bars, ec, vix, { onProgress: (a, b) => (prog.textContent = "Testing settings " + a + " / " + b + "…"), yield: () => new Promise((r) => setTimeout(r, 0)) });
        lastOpt = Object.assign(o, { source: data.source });
        prog.textContent = "";
        showOpt($("#aRes", v));
      } catch (err) { prog.innerHTML = `<span class="down">${esc(err.message || err)}</span>`; }
      busy = false;
    };
    $("#aPaper", v).onclick = () => {
      read(); const ec = engineCfg();
      if (!AL.INSTR[ec.inst] && !(ec.lotSize > 0)) return A.toast("Enter the lot size for " + ec.inst);
      const bots = S.get("bots", []);
      bots.push({ id: "B" + Date.now().toString(36), cfg: ec, started: C.ist(C.nowSec()).date, active: true, days: {}, backtest: last && last.cfg.strategy === ec.strategy && last.cfg.inst === ec.inst ? { perDay: last.stats.total / Math.max(1, last.stats.days), secondHalf: last.stats.secondHalf } : null });
      S.set("bots", bots); A.askNotify(); A.toast("Paper trading started"); paintBots($("#aBots", v)); poll(true);
    };
    if (lastOpt && lastOpt.cfg.strategy === cfg.strategy) showOpt($("#aRes", v)); else if (last) showResult($("#aRes", v));
    paintBots($("#aBots", v));
  };

  // ------------------------------------------------------------ backtest result
  function showResult(el) {
    const r = last, s = r.stats, e = r.cfg;
    const yrs = s.days / 248;
    el.innerHTML = `<div class="card">
      <div class="muted small">${esc(instLabel(e))} · ${esc(AL.STRATS[e.strategy].label)} · ${esc(r.from)} → ${esc(r.to)} · ${s.days} trading days · ${esc(r.source)}${r.vix ? "" : " · VIX unavailable, own volatility used"}</div>
      <div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin:8px 0">
        <div style="font-size:44px;font-weight:900" class="${cls(s.total)}">${pct(s.returnPct, 1)}</div>
        <div class="small">on ${inr(e.capital, 0)} in ${yrs >= 1 ? yrs.toFixed(1) + " years" : s.days + " days"} · <b class="${cls(s.total)}">${inr(s.total, 0)}</b> after charges</div></div>
      <canvas id="aEq" height="220"></canvas>
      <div class="grid" style="margin-top:12px">
        <div class="stat"><span>Trades</span><b>${s.trades}</b></div>
        <div class="stat"><span>Win rate</span><b>${s.winRate.toFixed(0)}%</b></div>
        <div class="stat"><span>Profit factor</span><b>${isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : "∞"}</b></div>
        <div class="stat"><span>Avg win / loss</span><b><span class="up">${inr(s.avgWin, 0)}</span> / <span class="down">${inr(s.avgLoss, 0)}</span></b></div>
        <div class="stat"><span>Max drawdown</span><b class="down">${inr(s.maxDD, 0)} <small>(${s.maxDDPct.toFixed(1)}%)</small></b></div>
        ${s.cagr != null ? `<div class="stat"><span>Yearly (CAGR)</span><b class="${cls(s.cagr)}">${pct(s.cagr, 1)}</b></div>` : ""}
        <div class="stat"><span>Charges paid</span><b>${inr(s.charges, 0)}</b></div>
        <div class="stat"><span>Best / worst day</span><b><span class="up">${inr(s.bestDay && s.bestDay.pnl, 0)}</span> / <span class="down">${inr(s.worstDay && s.worstDay.pnl, 0)}</span></b></div>
      </div>
      <h3>Is it real or luck?</h3>
      ${check(s.trades >= 100, "Enough trades (" + s.trades + ")", "Under 100 trades — too few to trust. Test a longer period.")}
      ${check(s.firstHalf > 0 && s.secondHalf > 0, "Profitable in both halves (" + inr(s.firstHalf, 0) + " · " + inr(s.secondHalf, 0) + ")", (s.firstHalf > 0 || s.secondHalf > 0 ? "Only one half made money" : "Neither half made money") + " (" + inr(s.firstHalf, 0) + " · " + inr(s.secondHalf, 0) + ") — no steady edge.")}
      ${check(s.months.length && s.greenMonths / s.months.length >= 0.6, s.greenMonths + " of " + s.months.length + " months green", "Only " + s.greenMonths + " of " + s.months.length + " months green.")}
      ${check(s.maxDDPct < 20, "Drawdown under 20% of capital", "Drawdown " + s.maxDDPct.toFixed(0) + "% of capital — could you sit through that with real money?")}
      ${check(s.total > s.charges * 0.5, "Profit is well above charges", s.total > 0 ? "Charges eat most of the edge — real slippage could wipe it out." : "Loses money after charges and slippage.")}
      <h3>Months</h3><div class="scroll"><table><tr><th>Month</th><th>P&amp;L</th></tr>${s.months.slice().reverse().map((m) => `<tr><td>${esc(m.month)}</td><td class="${cls(m.pnl)}">${inr(m.pnl, 0)}</td></tr>`).join("")}</table></div>
      <h3>Trades <span class="muted small">(latest 40)</span></h3>
      <div class="scroll"><table><tr><th>Date</th><th>Trade</th><th>Legs</th><th>P&amp;L</th></tr>${r.trades.slice(-40).reverse().map((t) => `<tr><td>${esc(t.date)}<br><span class="muted small">${AL.clock(t.entryMin)}</span></td><td style="text-align:left">${esc(t.tag)}</td>
        <td style="text-align:left" class="small">${t.legs.map((l) => `${l.side === "SELL" ? "S" : "B"} ${l.strike}${l.type} ${n2(l.entry)}→${n2(l.exit)} <span class="muted">${esc(l.reason)} ${AL.clock(l.exitMin)}</span>`).join("<br>")}</td>
        <td class="${cls(t.pnl)}">${inr(t.pnl, 0)}</td></tr>`).join("")}</table></div>
      <div class="btns"><button class="b" id="aCsv">Copy all trades (CSV)</button></div></div>`;
    drawEquity($("#aEq", el), r.daily, e.capital);
    $("#aCsv", el).onclick = () => A.copy("date,entry,trade,legs,gross,charges,pnl\n" + r.trades.map((t) => [t.date, AL.clock(t.entryMin), t.tag,
      t.legs.map((l) => l.side + " " + l.strike + l.type + " " + l.entry + "->" + l.exit + " " + l.reason).join(" | "), t.gross, t.charges, t.pnl].map((x) => '"' + String(x).replace(/"/g, "'") + '"').join(",")).join("\n"));
  }
  // ------------------------------------------------------------ optimise + verify result
  const PLABEL = Object.assign({}, LABEL, { slToCost: "Stop to cost", entryTime: "Entry", orMinutes: "Range min", stMult: "ST mult" });
  const fmtParams = (p) => Object.keys(p).map((k) => (PLABEL[k] || k).replace(/ \(.*\)/, "") + ": " + (typeof p[k] === "boolean" ? (p[k] ? "yes" : "no") : p[k] + (/Pct$/.test(k) ? "%" : ""))).join(" · ");
  function showOpt(el) {
    const o = lastOpt, e = o.cfg, b = o.best;
    const col = o.tone === "good" ? "up" : o.tone === "bad" ? "down" : "warn";
    const row = (lbl, a, z, f) => `<tr><td>${lbl}</td><td>${f(a)}</td><td><b>${f(z)}</b></td></tr>`;
    const ret = (st) => `<span class="${cls(st.total)}">${pct(st.returnPct, 1)}</span>`;
    el.innerHTML = `<div class="card">
      <div class="muted small">${esc(instLabel(e))} · ${esc(AL.STRATS[e.strategy].label)} · ${o.tested} setting combinations · ${esc(o.source)}</div>
      <h3 style="margin-top:10px">Verdict</h3>
      <div class="verdict ${col}" style="font-size:22px;line-height:1.35">${esc(o.verdict)}</div>
      <div style="display:flex;gap:18px;flex-wrap:wrap;margin:14px 0 6px">
        <div><div class="muted small">Tuning period<br>${esc(o.inFrom)} → ${esc(o.inTo)}</div><div style="font-size:30px;font-weight:900">${ret(b.ins)}</div></div>
        <div><div class="muted small">Unseen period (counts)<br>${esc(o.outFrom)} → ${esc(o.outTo)}</div><div style="font-size:30px;font-weight:900">${ret(b.out)}</div></div>
      </div>
      <canvas id="aEq" height="220"></canvas>
      <p class="muted small">Left of the dotted line the settings were tuned; right of it they ran blind.</p>
      <div class="scroll"><table><tr><th>Best settings</th><th>Tuning</th><th>Unseen</th></tr>
        ${row("P&amp;L after charges", b.ins.total, b.out.total, (x) => `<span class="${cls(x)}">${inr(x, 0)}</span>`)}
        ${row("Per trading day", o.inPerDay, o.outPerDay, (x) => `<span class="${cls(x)}">${inr(x, 0)}</span>`)}
        ${row("Trades", b.ins.trades, b.out.trades, (x) => x)}
        ${row("Win rate", b.ins.winRate, b.out.winRate, (x) => x.toFixed(0) + "%")}
        ${row("Max drawdown", b.ins.maxDD, b.out.maxDD, (x) => `<span class="down">${inr(x, 0)}</span>`)}
        ${o.outCagr != null ? `<tr><td>Yearly rate (unseen)</td><td></td><td><b class="${cls(o.outCagr)}">${pct(o.outCagr, 1)}</b></td></tr>` : ""}
      </table></div>
      <p class="small"><b>Best settings:</b> ${esc(fmtParams(b.params))}</p>
      <p class="small muted">Your current settings on the unseen period: <span class="${cls(o.dflt.out.total)}">${inr(o.dflt.out.total, 0)}</span> (tuning period ${inr(o.dflt.ins.total, 0)}).</p>
      <h3>Top 5 settings from tuning — what happened next</h3>
      <div class="scroll"><table><tr><th>Settings</th><th>Tuning</th><th>Unseen</th></tr>${o.top.map((r) => `<tr><td style="text-align:left" class="small">${esc(fmtParams(r.params))}</td>
        <td class="${cls(r.ins.total)}">${inr(r.ins.total, 0)}</td><td class="${cls(r.out.total)}"><b>${inr(r.out.total, 0)}</b></td></tr>`).join("")}</table></div>
      <p class="small">${o.topGreen} of 5 stayed profitable on unseen data. A real edge keeps most of them green; a lucky fit doesn't.</p>
      <div class="btns"><button class="b" id="aUse">Use the best settings</button></div>
      <div class="note small" style="margin-top:12px">Even a "holds up" result is a backtest with modelled premiums. Paper trade it for 2–3 months before any real money.</div></div>`;
    const ins = b.inRun.daily, outD = b.outRun.daily, off = ins.length ? ins[ins.length - 1].equity : 0;
    drawEquity($("#aEq", el), ins.concat(outD.map((d) => Object.assign({}, d, { equity: d.equity + off }))), e.capital, ins.length);
    $("#aUse", el).onclick = () => { cfg.params[e.strategy] = Object.assign({}, b.full); saveCfg(); lastOpt = null; A.toast("Best settings filled in"); A.render(); };
  }
  const n2 = (x) => (x == null ? "—" : Number(x).toFixed(2));
  const check = (ok, yes, no) => `<div class="check"><span class="i">${ok ? "✅" : "⚠️"}</span><div>${esc(ok ? yes : no)}</div></div>`;

  function drawEquity(cv, daily, capital, splitAt) {
    if (!cv || !daily.length) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = 220;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + "px";
    const g = cv.getContext("2d"); g.scale(dpr, dpr);
    const ys = daily.map((d) => capital + d.equity), mn = Math.min(capital, ...ys), mx = Math.max(capital, ...ys), pad = (mx - mn) * 0.08 || 1;
    const L = 8, R = W - 70, T = 12, Bm = H - 26;
    const X = (i) => L + (R - L) * (daily.length > 1 ? i / (daily.length - 1) : 0), Y = (y) => Bm - (Bm - T) * (y - mn + pad) / (mx - mn + 2 * pad);
    g.font = "600 13px system-ui"; g.fillStyle = "#a9b6c6"; g.strokeStyle = "#263142"; g.lineWidth = 1;
    for (let k = 0; k <= 3; k++) { const y = mn - pad + (mx - mn + 2 * pad) * k / 3; g.beginPath(); g.moveTo(L, Y(y)); g.lineTo(R, Y(y)); g.stroke(); g.fillText("₹" + Math.round(y / 1000) + "k", R + 6, Y(y) + 4); }
    g.setLineDash([5, 4]); g.strokeStyle = "#a9b6c6"; g.beginPath(); g.moveTo(L, Y(capital)); g.lineTo(R, Y(capital)); g.stroke(); g.setLineDash([]);
    const up = ys[ys.length - 1] >= capital, col = up ? "#22c55e" : "#f04444";
    g.beginPath(); ys.forEach((y, i) => (i ? g.lineTo(X(i), Y(y)) : g.moveTo(X(i), Y(y))));
    g.strokeStyle = col; g.lineWidth = 2.5; g.stroke();
    g.lineTo(X(ys.length - 1), Bm); g.lineTo(X(0), Bm); g.closePath(); g.fillStyle = up ? "rgba(34,197,94,.14)" : "rgba(240,68,68,.14)"; g.fill();
    if (splitAt) { g.setLineDash([3, 4]); g.strokeStyle = "#f5b301"; g.lineWidth = 2; g.beginPath(); g.moveTo(X(splitAt - 0.5), T); g.lineTo(X(splitAt - 0.5), Bm); g.stroke(); g.setLineDash([]);
      g.fillStyle = "#f5b301"; g.fillText("unseen →", Math.min(X(splitAt - 0.5) + 4, R - 60), T + 12); }
    g.fillStyle = "#a9b6c6"; g.fillText(daily[0].date, L, H - 6); const lt = daily[daily.length - 1].date; g.fillText(lt, R - g.measureText(lt).width, H - 6);
  }

  // ------------------------------------------------------------ paper trading
  function botTotals(b) {
    const ds = Object.keys(b.days).sort(), tr = ds.flatMap((d) => b.days[d].trades);
    const pnl = tr.reduce((a, t) => a + (t.realPnl != null ? t.realPnl : t.pnl), 0);
    return { days: ds.length, trades: tr.length, pnl, win: tr.length ? tr.filter((t) => t.pnl > 0).length / tr.length * 100 : 0, list: tr };
  }
  function paintBots(el) {
    if (!el) return;
    const bots = S.get("bots", []);
    if (!bots.length) { el.innerHTML = `<div class="muted small">No paper algos yet. Set one up above and tap <b>Start paper trading this algo</b>.</div>`; return; }
    const today = C.ist(C.nowSec()).date;
    el.innerHTML = bots.slice().reverse().map((b) => {
      const t = botTotals(b), d = b.days[today], e = b.cfg;
      const openRows = d && d.open.length ? d.open.map((o) => `<div class="small">Open: ${esc(o.tag)} — ${o.legs.filter((l) => l.exit == null).map((l) => `${l.side === "SELL" ? "S" : "B"} ${l.strike}${l.type} @${n2(l.entry)} now ~${n2(l.ltp)}`).join(", ")}</div>`).join("") : "";
      const todayP = d ? d.trades.reduce((a, x) => a + x.pnl, 0) : 0;
      const ready = [[t.days >= 40, "40+ paper days (" + t.days + ")"], [t.pnl > 0, "Paper P&L positive after charges"],
        [!b.backtest || (t.days >= 20 && t.pnl / Math.max(1, t.days) >= b.backtest.perDay * 0.5), "Paper results close to the backtest"]];
      return `<div class="item"><div class="top"><div><b>${esc(instLabel(e))} · ${esc(AL.STRATS[e.strategy].label)}</b> <span class="tag ${b.active ? "g" : ""}">${b.active ? "RUNNING" : "STOPPED"}</span>
        <div class="muted small">${e.lots} lot${e.lots > 1 ? "s" : ""} · since ${esc(b.started)}${d && d.lastBar ? " · last candle " + esc(d.lastBar) : ""}</div></div>
        <div style="text-align:right"><b class="${cls(t.pnl)}">${inr(t.pnl, 0)}</b><div class="muted small">today <span class="${cls(todayP)}">${inr(todayP, 0)}</span></div></div></div>
        <div class="small">${t.days} days · ${t.trades} trades · win ${t.win.toFixed(0)}%</div>${openRows}
        ${d && d.trades.length ? `<div class="small muted">${d.trades.map((x) => `${esc(x.tag)}: <span class="${cls(x.pnl)}">${inr(x.pnl, 0)}</span>${x.real ? " (real LTP " + inr(x.realPnl, 0) + ")" : ""}`).join(" · ")}</div>` : ""}
        <details><summary class="small">Ready for real money?</summary>${ready.map(([ok, txt]) => check(ok, txt, txt)).join("")}
          <p class="small muted">Even when all three are ticked, start with 1 lot and a hard daily loss limit.</p></details>
        <details><summary class="small">Paper trade log</summary><div class="scroll"><table><tr><th>Date</th><th>Trade</th><th>P&amp;L</th></tr>${t.list.slice(-30).reverse().map((x) => `<tr><td>${esc(x.date)}</td><td style="text-align:left">${esc(x.tag)}</td><td class="${cls(x.pnl)}">${inr(x.pnl, 0)}</td></tr>`).join("")}</table></div></details>
        <div class="btns"><button class="b sm" data-bot="${b.id}" data-act="toggle">${b.active ? "Stop" : "Resume"}</button><button class="b sm" data-bot="${b.id}" data-act="now">Check now</button><button class="b sm danger" data-bot="${b.id}" data-act="del">Delete</button></div></div>`;
    }).join("");
    el.querySelectorAll("[data-bot]").forEach((btn) => (btn.onclick = async () => {
      const bs = S.get("bots", []), b = bs.find((x) => x.id === btn.dataset.bot); if (!b) return;
      if (btn.dataset.act === "toggle") b.active = !b.active;
      if (btn.dataset.act === "del") { if (!(await A.ask("Delete this paper algo and its log?", { confirm: true }))) return; bs.splice(bs.indexOf(b), 1); }
      S.set("bots", bs); paintBots(el);
      if (btn.dataset.act === "now") { A.toast("Checking…"); await poll(true); }
    }));
  }

  // real option price from the live chain (Nifty / Bank Nifty with Angel One, HDFC or NSE); null when not available
  async function realLtp(inst, strike, type) {
    const SC = window.SRKScalp;
    if (!SC || !SC.UNDER[inst]) return null;
    try {
      await SC.refresh(inst, { chain: true });
      const ch = SC.M.chains[inst]; if (!ch || ch.modelled) return null;
      const o = Object.values(SC.M.opts).find((x) => x.name === inst && x.expISO === ch.current && x.strike === strike && x.type === type);
      return o && o.ltp > 0 ? o.ltp : null;
    } catch (e) { return null; }
  }

  let polling = false;
  async function poll(force) {
    if (polling) return;
    const ms = C.marketStatus(null, A.extraHolidays());
    const bots = S.get("bots", []).filter((b) => b.active);
    if (!bots.length || (!ms.open && !force) || (!force && ms.t.min < 560)) return;
    polling = true;
    try {
      const vix = await vixPrevMap().catch(() => null);
      const today = ms.t.date;
      for (const b of bots) {
        try {
          const data = await loadBars(b.cfg, 5);
          const r = AL.paperDay(data.bars, b.cfg, vix && (vix[today] || vix.next), Date.now());
          if (r.date !== today || !r.lastBar) continue;   // no completed candle today (holiday, weekend, before 9:20)
          const all = S.get("bots", []), live = all.find((x) => x.id === b.id); if (!live) continue;
          const prev = live.days[today] || { trades: [], open: [] };
          const seenOpen = new Set(prev.open.map((o) => o.tag + o.entryMin)), seenDone = new Set(prev.trades.map((t) => t.id));
          for (const o of r.open) {   // new entry
            const keep = prev.open.find((p) => p.tag + p.entryMin === o.tag + o.entryMin);
            if (keep) { o.legs.forEach((l, k) => { if (keep.legs[k] && keep.legs[k].realEntry != null) l.realEntry = keep.legs[k].realEntry; }); continue; }
            for (const l of o.legs) l.realEntry = await realLtp(b.cfg.inst, l.strike, l.type);
            if (!seenOpen.has(o.tag + o.entryMin)) A.notify("Algo entry (paper)", instLabel(b.cfg) + ": " + o.tag);
          }
          for (const t of r.trades) {   // closed today
            const before = prev.trades.find((x) => x.id === t.id);
            if (before) { Object.assign(t, { real: before.real, realPnl: before.realPnl }); continue; }
            const wasOpen = prev.open.find((p) => p.tag + p.entryMin === t.tag + t.entryMin);
            let real = true, g = 0;
            for (const [k, l] of t.legs.entries()) {
              const re = wasOpen && wasOpen.legs[k] ? wasOpen.legs[k].realEntry : null, rx = await realLtp(b.cfg.inst, l.strike, l.type);
              if (re == null || rx == null) { real = false; break; }
              g += (l.side === "SELL" ? re - rx : rx - re) * t.qty;
            }
            if (real) { t.real = true; t.realPnl = Math.round(g - t.charges); }
            if (!seenDone.has(t.id)) A.notify("Algo exit (paper)", instLabel(b.cfg) + ": " + t.tag + " " + inr(t.pnl, 0));
          }
          live.days[today] = { trades: r.trades, open: r.open, lastBar: r.lastBar, spot: r.spot, source: data.source, at: Date.now() };
          S.set("bots", all);
        } catch (err) { console.warn("paper algo", b.id, err); }
      }
    } finally { polling = false; }
    if (A.current() === "algo") paintBots(document.querySelector("#aBots"));
  }
  setInterval(() => poll(false), 60000);
  setTimeout(() => poll(false), 6000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(false); });

  window.SRKAlgoUI = { poll };
})();
