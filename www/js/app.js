/* SRK Day Trader — app UI. ShazVerse Technologies.
   Flow for one trade:  Scan → News → Entry → Exit → Time Machine → Size → Risk → Ticket
   This app never places an order: the ticket is copied into your broker app by you. */
(function () {
  "use strict";
  const C = window.SRKCore, D = window.SRKData, CH = window.SRKChart;
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inr = (x, d) => x == null || isNaN(x) ? "—" : "₹" + Number(x).toLocaleString("en-IN", { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d });
  const pct = (x, d) => x == null || isNaN(x) ? "—" : (x >= 0 ? "+" : "") + x.toFixed(d == null ? 2 : d) + "%";
  const cls = (x) => (x > 0 ? "up" : x < 0 ? "down" : "");

  // ------------------------------------------------------------ storage
  const S = {
    get(k, d) { try { const v = localStorage.getItem("srk." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("srk." + k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
  };
  const rules = () => Object.assign({}, C.DEFAULT_RULES, S.get("rules", {}));
  const extraHolidays = () => S.get("holidays", {});
  const watchlist = () => S.get("watchlist", ["RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "SBIN"]);
  const journal = () => S.get("journal", []);
  const alerts = () => S.get("alerts", []);
  let desk = S.get("desk", { sym: "RELIANCE", setup: "orb", orMinutes: 15, interval: 5, level: "", volumeCheck: false, stopRule: "or-mid", stopValue: "", targetRule: "2R", targetValue: "" });
  const saveDesk = () => S.set("desk", desk);

  function toast(msg, ms) {
    const t = $("#toast"); t.textContent = msg; t.style.display = "block";
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.style.display = "none"), ms || 2600);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast("Copied"); }
    catch (e) { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); toast("Copied"); }
  }

  // in-app dialog (Electron has no window.prompt)
  function ask(label, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const w = document.createElement("div");
      w.className = "modal";
      w.innerHTML = `<div class="sheet"><p><b>${esc(label)}</b></p>${opts.confirm ? "" : `<${opts.area ? "textarea rows=5" : 'input type="' + (opts.type || "number") + '" step="0.05"'} id="askv">${opts.area ? "</textarea>" : ""}`}
        <div class="btns"><button class="b" id="askn">Cancel</button><button class="b pri" id="asky">OK</button></div></div>`;
      document.body.appendChild(w);
      const inp = w.querySelector("#askv"); if (inp) setTimeout(() => inp.focus(), 50);
      const done = (val) => { w.remove(); resolve(val); };
      w.querySelector("#askn").onclick = () => done(null);
      w.querySelector("#asky").onclick = () => done(opts.confirm ? true : (inp.value.trim() || null));
    });
  }

  // ------------------------------------------------------------ notifications
  async function askNotify() {
    try {
      if (window.SRKNative && window.SRKNative.showAlert) return true;   // Android asks at start-up; Windows needs no permission
      if (window.Notification) return (await Notification.requestPermission()) === "granted";
    } catch (e) { /* ignore */ }
    return false;
  }
  function notify(title, body) {
    toast(title + ": " + body, 5000);
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) { /* no vibration */ }
    try {
      if (window.SRKNative && window.SRKNative.showAlert) window.SRKNative.showAlert(title, body);
      else if (window.Notification && Notification.permission === "granted") new Notification(title, { body });
    } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------ navigation
  const TABS = [
    ["today", "Today", "◉"], ["scalp", "Scalp desk", "⚡"], ["algo", "Algo lab", "∿"], ["market", "Market Read", "◎"], ["scan", "Scanner", "⌕"], ["trade", "Trade Desk", "⇅"],
    ["options", "Options", "⛓"], ["markets", "Markets & flows", "▲"], ["stscan", "Screener & sectors", "▦"], ["tools", "Size & charges", "⚖"], ["journal", "Journal", "▤"],
    ["news", "News", "✉"], ["alerts", "Alerts", "⏰"], ["earnings", "Earnings", "₹"], ["deals", "Bulk & Block", "⛁"],
    ["settings", "Rules & Settings", "⚙"], ["about", "About", "ⓘ"],
  ];
  const BOTTOM = ["today", "scalp", "trade", "journal", "more"];
  let current = "today";
  function nav() {
    $("#sidenav").innerHTML = TABS.map(([k, l, i]) => `<button data-go="${k}" class="${k === current ? "on" : ""}"><span>${i}</span>${l}</button>`).join("");
    const more = BOTTOM.indexOf(current) < 0;
    $("#bottom").innerHTML = BOTTOM.map((k) => {
      const t = TABS.find((x) => x[0] === k) || ["more", "More", "☰"];
      const on = k === current || (k === "more" && more);
      return `<button data-go="${k}" class="${on ? "on" : ""}"><span class="ic">${t[2]}</span>${k === "trade" ? "Day trade" : t[1].split(" ")[0]}</button>`;
    }).join("");
  }
  function go(k) { current = k; nav(); render(); window.scrollTo(0, 0); }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-go]"); if (b) go(b.dataset.go); });

  function render() {
    const v = $("#view");
    const fn = VIEWS[current] || VIEWS.today;
    v.innerHTML = "";
    fn(v);
  }

  // ------------------------------------------------------------ clock
  function tickClock() {
    const ms = C.marketStatus(null, extraHolidays());
    const el = $("#clock");
    el.textContent = C.clock12(ms.t.min) + " IST · " + (ms.open ? "Market open" : ms.state === "preopen" ? "Pre-open" : "Closed");
    el.className = "pill" + (ms.open ? " open" : "");
  }

  // ============================================================ VIEWS
  const VIEWS = {};

  // ---------------------------------------------------------- Today
  VIEWS.today = (v) => {
    const ms = C.marketStatus(null, extraHolidays());
    const r = rules();
    const j = journal().filter((x) => x.date === ms.t.date && x.kind !== "scalp");
    const realized = dayRealised();
    const openRisk = j.filter((x) => x.status === "open").reduce((a, x) => a + (x.maxLoss || 0), 0);
    const nextHol = Object.keys(Object.assign({}, C.NSE_HOLIDAYS, extraHolidays())).sort().find((d) => d >= ms.t.date);
    v.innerHTML = `
      <h1>Namaste, Dr. Rajkumar</h1>
      <div class="card">
        <div class="row" style="align-items:center">
          <div><div class="verdict ${ms.open ? "up" : ""}">${esc(ms.label)}</div>
          <div class="muted small">${esc(ms.t.date)} · ${C.clock12(ms.t.min)} IST · Next holiday: ${nextHol ? esc(nextHol + " (" + (C.holidayName(nextHol, extraHolidays())) + ")") : "—"}</div></div>
        </div>
        <div class="grid" style="margin-top:12px">
          <div class="stat"><span>Day trades today</span><b>${j.length} / ${r.maxTradesPerDay}</b></div>
          <div class="stat"><span>Scalps today</span><b>${scalpJournal().filter((x) => x.date === ms.t.date).length}</b></div>
          <div class="stat"><span>Realised P&amp;L (all, after charges)</span><b class="${cls(realized)}">${inr(realized, 0)}</b></div>
          <div class="stat"><span>Open risk</span><b>${inr(openRisk, 0)}</b></div>
          <div class="stat"><span>Daily loss limit</span><b>${inr(r.maxDailyLoss, 0)}</b></div>
        </div>
      </div>
      <h2>Watchlist</h2><div id="wl" class="list"><div class="muted">Loading prices…</div></div>
      <div class="btns"><button class="b" data-go="settings">Edit watchlist</button><button class="b" id="refreshWl">Refresh</button></div>
      <h2>One trade, step by step</h2>
      <div class="card small">
        <p><b>8:45</b> — <a href="#" data-go="markets" class="up">Markets &amp; flows</a> (regime, FII/DII) and <a href="#" data-go="market" class="up">Market Read</a> for Nifty / Bank Nifty.</p>
        <p><b>9:00</b> — <a href="#" data-go="scan" class="up">Scanner</a>: daily setups across Nifty stocks, then <a href="#" data-go="news" class="up">News</a> on what it found.</p>
        <p><b>9:30</b> — Opening-range breakout scan (first 15 min high).</p>
        <p><b>Algo lab</b> — <a href="#" data-go="algo" class="up">backtest</a> a straddle, ORB or trend algo on Nifty / Bank Nifty / Sensex / F&amp;O stocks, then paper trade it.</p>
        <p><b>Scalp desk</b> — option chain, gate, sizing and paper scalps on Nifty / Bank Nifty options.</p>
        <p><b>Day trade</b> — Entry timer → Exit plan → Time Machine odds → Size in ₹ → Risk check → Order ticket.</p>
        <p><b>${esc(r.flatBy)}</b> — Be flat. MIS positions are auto-squared off by brokers around 3:15–3:20 PM.</p>
      </div>
      <div class="note">Day trading loses most people money. This app finds and checks setups; it does not predict, and it never places an order.</div>`;
    async function loadWl() {
      const list = watchlist();
      const qs = await D.pool(list, 6, D.quote);
      $("#wl", v).innerHTML = qs.map((q, i) => q.error ? `<div class="item"><b>${esc(list[i])}</b> <span class="muted small">— ${esc(q.error)}</span></div>` : `
        <div class="item"><div class="top"><div><b>${esc(q.sym)}</b> <span class="muted small">${esc(q.name)}</span></div>
        <div><b>${inr(q.price)}</b> <span class="${cls(q.price - q.prevClose)}">${pct((q.price / q.prevClose - 1) * 100)}</span></div></div>
        <div class="btns" style="margin-top:6px"><button class="b sm" data-desk="${esc(q.sym)}">Trade Desk</button><button class="b sm" data-newsym="${esc(q.sym)}">News</button></div></div>`).join("");
    }
    $("#refreshWl", v).onclick = loadWl;
    loadWl();
  };
  document.addEventListener("click", (e) => {
    const d = e.target.closest("[data-desk]"); if (d) { desk.sym = d.dataset.desk; desk.result = null; saveDesk(); go("trade"); }
    const n = e.target.closest("[data-newsym]"); if (n) { newsSym = n.dataset.newsym; go("news"); }
    const a = e.target.closest("[data-addwl]"); if (a) { const w = watchlist(); if (w.indexOf(a.dataset.addwl) < 0) { w.push(a.dataset.addwl); S.set("watchlist", w); } toast(a.dataset.addwl + " added to watchlist"); }
  });

  // ---------------------------------------------------------- Scanner
  let lastScan = null;
  VIEWS.scan = (v) => {
    v.innerHTML = `
      <h1>Chart Scanner</h1>
      <p class="muted small">Scans NSE charts for setups. A match is a chart to look at, not a stock to buy.</p>
      <div class="card">
        <div class="row">
          <div><label>Universe</label><select id="uni">
            <option value="n50">Nifty 50</option><option value="n100">Nifty 50 + 50 liquid F&amp;O stocks</option><option value="wl">My watchlist</option><option value="custom">My custom list (Settings)</option></select></div>
          <div><label>Min price ₹</label><input id="minp" type="number" value="${S.get("scanMinPrice", 50)}"></div>
          <div><label>Min avg volume (20 day)</label><input id="minv" type="number" value="${S.get("scanMinVol", 200000)}"></div>
        </div>
        <div class="btns"><button class="b pri" id="daily">Daily setups scan</button><button class="b pri" id="orb">Opening-range breakout scan</button></div>
        <div id="prog" class="muted small" style="margin-top:8px"></div>
      </div>
      <div id="out"></div>`;
    $("#uni", v).value = S.get("scanUni", "n50");
    const universe = () => {
      const u = $("#uni", v).value; S.set("scanUni", u);
      if (u === "n100") return D.NIFTY50.concat(D.NEXT50);
      if (u === "wl") return watchlist();
      if (u === "custom") return S.get("customUniverse", D.NIFTY50);
      return D.NIFTY50;
    };
    const prog = (a, b) => ($("#prog", v).textContent = "Reading charts… " + a + " / " + b);
    $("#daily", v).onclick = async () => {
      const minPrice = +$("#minp", v).value || 0, minVolume = +$("#minv", v).value || 0;
      S.set("scanMinPrice", minPrice); S.set("scanMinVol", minVolume);
      const syms = universe();
      const res = await D.pool(syms, 6, async (s) => {
        const c = await D.chart(s, "3mo", "1d");
        return C.scanDailyOne(s, C.completeDaily(c.bars), { minPrice, minVolume });
      }, prog);
      lastScan = { kind: "daily", res, syms, at: Date.now() };
      showScan(v);
    };
    $("#orb", v).onclick = async () => {
      const syms = universe();
      const res = await D.pool(syms, 6, async (s) => C.orbCheck(s, (await D.chart(s, "1d", "5m")).bars, null, 15), prog);
      lastScan = { kind: "orb", res, syms, at: Date.now() };
      showScan(v);
    };
    if (lastScan) showScan(v);
  };
  function showScan(v) {
    const { kind, res, syms } = lastScan;
    const errs = res.filter((r) => r && r.error).length;
    let html = "";
    if (kind === "daily") {
      const hits = res.filter((r) => r && r.tags && r.tags.length);
      const sk = res.filter((r) => r && r.skip).length;
      $("#prog", v).textContent = syms.length + " charts · " + hits.length + " with a setup · " + sk + " skipped (price/volume/history) · " + errs + " not available";
      const groups = {};
      hits.forEach((h) => h.tags.forEach((t) => (groups[t] = groups[t] || []).push(h)));
      html = Object.keys(C.SETUP_LABELS).filter((k) => groups[k]).map((k) => `<h2>${C.SETUP_LABELS[k]} <span class="muted small">(${groups[k].length})</span></h2><div class="list">` +
        groups[k].map((h) => `<div class="item"><div class="top"><b>${esc(h.sym)}</b><span>${inr(h.last)} <span class="${cls(h.chgPct)}">${pct(h.chgPct)}</span></span></div>
          <div class="muted small">RSI ${h.rsi == null ? "—" : h.rsi.toFixed(0)} · 20d high ${inr(h.high20)} · 20d avg ${inr(h.ma20)} · 10-day run ${pct(h.runPct, 1)}</div>
          <div class="btns"><button class="b sm" data-desk="${esc(h.sym)}">Trade Desk</button><button class="b sm" data-newsym="${esc(h.sym)}">News</button><button class="b sm" data-addwl="${esc(h.sym)}">+ Watchlist</button></div></div>`).join("") + "</div>").join("") || `<div class="card muted">No setups in this universe today.</div>`;
    } else {
      const bo = res.filter((r) => r && r.state === "breakout").sort((a, b) => a.hitMin - b.hitMin);
      const forming = res.filter((r) => r && r.state === "forming").length;
      $("#prog", v).textContent = syms.length + " charts · " + bo.length + " closed above the 15-min opening range · " + (forming ? forming + " still forming · " : "") + errs + " not available";
      html = `<div class="list">` + bo.map((h) => `<div class="item"><div class="top"><b>${esc(h.sym)}</b><span>${inr(h.last)}</span></div>
        <div class="muted small">Range ${inr(h.orLow)}–${inr(h.orHigh)} · first close above at ${C.clock12(h.hitMin)} (${inr(h.hitClose)}, ${pct(h.overPct)})</div>
        <div class="btns"><button class="b sm" data-desk="${esc(h.sym)}">Trade Desk</button><button class="b sm" data-newsym="${esc(h.sym)}">News</button><button class="b sm" data-addwl="${esc(h.sym)}">+ Watchlist</button></div></div>`).join("") + `</div>` +
        (bo.length ? "" : `<div class="card muted">${forming ? "Opening range still forming — run again after 9:30 AM." : "No breakouts yet."}</div>`);
    }
    $("#out", v).innerHTML = html;
  }

  // ---------------------------------------------------------- Trade desk
  VIEWS.trade = (v) => {
    v.innerHTML = `
      <h1>Trade Desk</h1>
      <div class="card">
        <div class="row">
          <div><label>NSE symbol</label><input id="sym" value="${esc(desk.sym)}" autocapitalize="characters" list="symlist"></div>
          <div><label>Setup</label><select id="setup"><option value="orb">Opening-range breakout</option><option value="level">Close above my level</option></select></div>
          <div><label>Opening range</label><select id="orm"><option value="5">5 min</option><option value="15">15 min</option><option value="30">30 min</option></select></div>
          <div><label>Bars</label><select id="intv"><option value="5">5-minute</option><option value="1">1-minute</option></select></div>
          <div id="lvlBox"><label>Level ₹</label><input id="lvl" type="number" step="0.05" value="${esc(desk.level)}"></div>
        </div>
        <label class="chk"><input type="checkbox" id="volc" ${desk.volumeCheck ? "checked" : ""}> Trigger bar volume ≥ 1.5× session average</label>
        <datalist id="symlist">${D.NIFTY50.concat(D.NEXT50).map((s) => `<option value="${s}">`).join("")}</datalist>
        <div class="btns"><button class="b pri" id="check">1 · Check entry</button><button class="b" id="manual">Use my own entry price</button></div>
      </div>
      <div id="s1"></div><div id="s2"></div><div id="s3"></div><div id="s4"></div><div id="s5"></div><div id="s6"></div>`;
    $("#setup", v).value = desk.setup; $("#orm", v).value = String(desk.orMinutes); $("#intv", v).value = String(desk.interval);
    const lv = () => ($("#lvlBox", v).style.display = $("#setup", v).value === "level" ? "" : "none"); lv();
    $("#setup", v).onchange = lv;
    const read = () => {
      desk.sym = $("#sym", v).value.trim().toUpperCase().replace(/\.NS$/, "");
      desk.setup = $("#setup", v).value; desk.orMinutes = +$("#orm", v).value; desk.interval = +$("#intv", v).value;
      desk.level = $("#lvl", v).value; desk.volumeCheck = $("#volc", v).checked; saveDesk();
    };
    $("#check", v).onclick = async () => { read(); await stepEntry(v); };
    $("#manual", v).onclick = async () => {
      read();
      const p = await ask("Entry price for " + desk.sym + " (₹)"); if (!p) return;
      desk.entry = { state: "manual", entry: +p, msg: "Manual entry at ₹" + (+p).toFixed(2) + "." };
      await stepEntry(v, true);
    };
    if (desk.entry && desk.entrySym === desk.sym && desk.entryDate === C.ist(C.nowSec()).date) stepEntry(v, true, true);
  };

  let deskBars = null, deskSessions = null;
  async function stepEntry(v, keep, cachedOnly) {
    const box = $("#s1", v);
    box.innerHTML = `<div class="card step wait"><div class="step-h"><span class="num">1</span><b>Entry timer — ${esc(desk.sym)}</b></div><div class="muted">Reading bars…</div></div>`;
    try {
      const iv = desk.interval === 1 ? "1m" : "5m";
      const c = await D.chart(desk.sym, iv === "1m" ? "1d" : "5d", iv);
      deskBars = c.bars; desk.name = c.meta.longName || c.meta.shortName || desk.sym;
      const today = C.ist(C.nowSec()).date;
      let e = C.entryTimer(c.bars, { type: desk.setup, orMinutes: desk.orMinutes, interval: desk.interval, level: desk.level, volumeCheck: desk.volumeCheck, entryBefore: rules().entryBefore }, null, extraHolidays());
      if (keep && desk.entry && (desk.entry.state === "manual" || cachedOnly)) e = Object.assign({}, e, desk.entry.state === "manual" ? { state: "manual", entry: desk.entry.entry, msg: desk.entry.msg } : {});
      desk.entry = { state: e.state, entry: e.entry, msg: e.msg, orHigh: e.orHigh, orLow: e.orLow, entrySlot: e.entrySlot, entryMin: e.entryMin };
      desk.entrySym = desk.sym; desk.entryDate = today; saveDesk();
      const ok = e.state === "triggered" || e.state === "manual";
      const bars = (e.bars || c.bars.filter((b) => b.date === today)).slice();
      const shown = bars.length ? bars : c.bars.filter((b) => b.date === (c.bars[c.bars.length - 1] || {}).date);
      box.innerHTML = `<div class="card step ${ok ? "done" : e.state === "expired" || e.state === "closed" ? "bad" : "wait"}">
        <div class="step-h"><span class="num">1</span><b>Entry timer — ${esc(desk.sym)}</b> <span class="muted small">${esc(desk.name)}</span></div>
        <p class="${ok ? "up" : ""}"><b>${esc(e.state.replace("_", " ").toUpperCase())}</b> — ${esc(e.msg)}</p>
        ${e.orHigh ? `<p class="muted small">Opening range ${inr(e.orLow)} – ${inr(e.orHigh)} (midpoint ${inr((e.orHigh + e.orLow) / 2)})</p>` : ""}
        <canvas id="cv1"></canvas>
        ${!ok ? `<div class="btns"><button class="b" id="again">Check again</button><button class="b" id="al">Alert me at ${esc(inr(e.level || desk.level || 0))}</button></div>` : ""}
      </div>`;
      const lv = []; if (e.orHigh) { lv.push({ y: e.orHigh, label: "OR high", color: "#4ea1ff", dash: true }); lv.push({ y: e.orLow, label: "OR low", color: "#4ea1ff", dash: true }); }
      if (e.level && e.level !== e.orHigh) lv.push({ y: e.level, label: "Level", color: "#f5b301", dash: true });
      if (ok) lv.push({ y: e.entry, label: "Entry " + e.entry, color: "#f5b301" });
      CH.candles($("#cv1", box), shown, lv, { slots: desk.interval === 1 ? 375 : 75 });
      if (!ok) {
        $("#again", box).onclick = () => stepEntry(v);
        $("#al", box).onclick = () => { addAlert({ sym: desk.sym, kind: "above", level: +(e.level || desk.level) }); toast("Alert set"); };
        ["#s2", "#s3", "#s4", "#s5", "#s6"].forEach((s) => ($(s, v).innerHTML = ""));
        return;
      }
      stepExit(v);
    } catch (err) {
      box.innerHTML = `<div class="card step bad"><div class="step-h"><span class="num">1</span><b>Entry timer</b></div><p class="down">Could not read ${esc(desk.sym)}: ${esc(err.message)}</p><p class="muted small">Check the NSE symbol (e.g. RELIANCE, M&amp;M, BAJAJ-AUTO) and your internet.</p></div>`;
    }
  }

  function stepExit(v) {
    const box = $("#s2", v), e = desk.entry, r = rules();
    box.innerHTML = `<div class="card step wait"><div class="step-h"><span class="num">2</span><b>Exit plan — stop and target before you enter</b></div>
      <div class="row">
        <div><label>Entry ₹</label><input id="ent" type="number" step="0.05" value="${e.entry}"></div>
        <div><label>Stop rule</label><select id="sr"><option value="or-mid">Opening-range midpoint</option><option value="or-low">Opening-range low</option><option value="pct">% below entry</option><option value="atr">× ATR (5-min)</option><option value="price">My price</option></select></div>
        <div id="svBox"><label id="svL">Value</label><input id="sv" type="number" step="0.05" value="${esc(desk.stopValue)}"></div>
        <div><label>Target</label><select id="tr"><option value="1R">1R</option><option value="2R">2R</option><option value="3R">3R</option><option value="price">My price</option></select></div>
        <div id="tvBox"><label>Target ₹</label><input id="tv" type="number" step="0.05" value="${esc(desk.targetValue)}"></div>
      </div>
      <div id="exOut"></div></div>`;
    $("#sr", box).value = desk.stopRule; $("#tr", box).value = desk.targetRule;
    const run = () => {
      desk.stopRule = $("#sr", box).value; desk.stopValue = $("#sv", box).value; desk.targetRule = $("#tr", box).value; desk.targetValue = $("#tv", box).value; saveDesk();
      $("#svBox", box).style.display = ["pct", "atr", "price"].indexOf(desk.stopRule) >= 0 ? "" : "none";
      $("#svL", box).textContent = desk.stopRule === "pct" ? "% below" : desk.stopRule === "atr" ? "ATR multiple" : "Stop ₹";
      $("#tvBox", box).style.display = desk.targetRule === "price" ? "" : "none";
      const today = deskBars ? deskBars.filter((b) => b.date === C.ist(C.nowSec()).date) : [];
      const p = C.exitPlan({ entry: +$("#ent", box).value, stopRule: desk.stopRule, stopValue: desk.stopValue, targetRule: desk.targetRule, targetValue: desk.targetValue,
        orHigh: e.orHigh, orLow: e.orLow, atr: C.atr(today.length > 15 ? today : (deskBars || []).slice(-60), 14), tick: r.tick });
      const card = box.firstElementChild;
      if (!p.ok) { card.className = "card step bad"; $("#exOut", box).innerHTML = `<p class="down">${esc(p.msg)}</p>`; ["#s3", "#s4", "#s5", "#s6"].forEach((s) => ($(s, v).innerHTML = "")); desk.plan = null; return; }
      card.className = "card step done";
      desk.plan = { sym: desk.sym, entry: p.entry, stop: p.stop, target: p.target, entrySlot: e.entrySlot, orMinutes: desk.orMinutes };
      saveDesk();
      $("#exOut", box).innerHTML = `<div class="grid" style="margin-top:10px">
        <div class="stat"><span>Stop</span><b class="down">${inr(p.stop)}</b></div><div class="stat"><span>Target</span><b class="up">${inr(p.target)}</b></div>
        <div class="stat"><span>Risk / share</span><b>${inr(p.risk)}</b></div><div class="stat"><span>Reward : risk</span><b>${p.rr}</b></div></div>
        <p class="muted small">Flat by ${esc(r.flatBy)} either way. A stop is a plan, not a guarantee — a fast market can fill past it.</p>
        <div class="btns"><button class="b pri" id="tm">3 · Run the Time Machine</button><button class="b" id="skip">Skip to sizing</button></div>`;
      $("#tm", box).onclick = () => stepTM(v);
      $("#skip", box).onclick = () => { $("#s3", v).innerHTML = ""; stepSize(v); };
    };
    box.querySelectorAll("input,select").forEach((el) => (el.oninput = el.onchange = run));
    run();
  }

  async function stepTM(v) {
    const box = $("#s3", v), p = desk.plan, r = rules();
    box.innerHTML = `<div class="card step wait"><div class="step-h"><span class="num">3</span><b>Time Machine — 10,000 replays</b></div><p class="muted">Reading 60 days of 5-minute bars…</p></div>`;
    try {
      const c = await D.chart(desk.sym, "60d", "5m");
      const today = C.ist(C.nowSec()).date;
      const sessions = C.fullSessions(C.sessionsOf(c.bars), today);
      if (sessions.length < 15) throw new Error("only " + sessions.length + " full past sessions available");
      const flat = C.parseHHMM(r.flatBy) || 910;
      const last = Math.min(C.SESSION_BARS_5M - 1, Math.floor((flat - C.OPEN_MIN) / 5) - 1);
      let k = p.entrySlot;
      if (k == null) { const nm = C.ist(C.nowSec()).min; k = Math.max(0, Math.min(last - 1, Math.floor((nm - C.OPEN_MIN) / 5) - 1)); }
      if (k >= last) throw new Error("the entry is at or after your flat-by time " + r.flatBy);
      const pool = C.buildPool(sessions);
      await new Promise((res) => setTimeout(res, 30));
      const mc = C.simulate(pool, p.entry, p.stop, p.target, k, last, 10000, 19, 2);
      const hr = C.historyReplay(sessions, { orMinutes: p.orMinutes || 15, stopRule: desk.stopRule === "or-low" ? "or-low" : desk.stopRule === "pct" ? "pct" : "or-mid", stopPct: +desk.stopValue || 1, targetR: Math.round(mc.rAtTarget * 100) / 100, entryLastSlot: Math.floor((C.parseHHMM(r.entryBefore) - C.OPEN_MIN) / 5) - 1 }, last);
      const w = (x) => (x * 100).toFixed(1) + "%";
      box.innerHTML = `<div class="card step done"><div class="step-h"><span class="num">3</span><b>Time Machine — ${esc(desk.sym)}</b></div>
        <p>Replayed the rest of the session (${mc.barsLeft} five-minute bars, to ${esc(r.flatBy)}) 10,000 times, each bar drawn from ${esc(desk.sym)}'s own bars at that time of day over the last ${sessions.length} sessions. Seed 19 — same inputs give the same numbers.</p>
        <div class="bar" style="margin:10px 0"><i style="width:${mc.pTarget * 100}%;background:var(--green)"></i><i style="width:${mc.pNeither * 100}%;background:#56657a"></i><i style="width:${mc.pStop * 100}%;background:var(--red)"></i></div>
        <div class="grid"><div class="stat"><span>Target first</span><b class="up">${w(mc.pTarget)}</b></div><div class="stat"><span>Stop first</span><b class="down">${w(mc.pStop)}</b></div>
        <div class="stat"><span>Neither by ${esc(r.flatBy)}</span><b>${w(mc.pNeither)}</b></div><div class="stat"><span>Average R</span><b class="${cls(mc.avgR)}">${mc.avgR.toFixed(2)}</b></div></div>
        <h3 class="warn">${esc(C.verdict(mc))}</h3>
        <canvas id="fan"></canvas><p class="muted small">Blue bands: middle 50% and 90% of the replays. Price at square-off: median ${inr(mc.medianClose)}, 5–95% ${inr(mc.p5)} – ${inr(mc.p95)}.</p>
        <canvas id="hist"></canvas>
        <h3>The same rule on the last ${hr.sessions} real sessions</h3>
        <p>It fired <b>${hr.triggered}</b> times: <span class="up">${hr.target} hit the target</span>, <span class="down">${hr.stop} the stop</span>, ${hr.close} neither. Average ${hr.avgR == null ? "—" : hr.avgR.toFixed(2) + "R"}.</p>
        <div class="btns"><button class="b pri" id="go4">4 · Size the position</button></div></div>`;
      CH.fan($("#fan", box), mc.bands, p.entry, p.stop, p.target);
      CH.hist($("#hist", box), mc.hist, p.entry);
      $("#go4", box).onclick = () => stepSize(v);
    } catch (err) {
      box.innerHTML = `<div class="card step bad"><div class="step-h"><span class="num">3</span><b>Time Machine</b></div><p class="down">${esc(err.message)}</p><div class="btns"><button class="b" id="go4">Continue to sizing</button></div></div>`;
      $("#go4", box).onclick = () => stepSize(v);
    }
  }

  function stepSize(v) {
    const box = $("#s4", v), p = desk.plan, r = rules();
    const openVal = journal().filter((j) => j.date === C.ist(C.nowSec()).date && j.status === "open").reduce((a, j) => a + j.qty * j.entry, 0);
    const s = C.sizePosition(p, r, openVal);
    if (!s.ok) { box.innerHTML = `<div class="card step bad"><div class="step-h"><span class="num">4</span><b>Budget</b></div><p class="down">${esc(s.msg)}</p></div>`; $("#s5", v).innerHTML = $("#s6", v).innerHTML = ""; return; }
    desk.order = s.order; saveDesk();
    box.innerHTML = `<div class="card step done"><div class="step-h"><span class="num">4</span><b>Budget — ${s.qty} shares</b></div>
      <p>Decided by your <b>${esc(s.decidedBy)}</b>.</p>
      <div class="grid"><div class="stat"><span>Quantity</span><b>${s.qty}</b></div><div class="stat"><span>Order value</span><b>${inr(s.value, 0)}</b></div>
      <div class="stat"><span>Loss at stop (incl. charges)</span><b class="down">${inr(s.netLossAtStop)}</b></div><div class="stat"><span>Gain at target (after charges)</span><b class="up">${inr(s.netGainAtTarget)}</b></div></div>
      <p class="muted small">Charges estimate at target: brokerage ${inr(s.chargesTarget.brokerage)}, STT ${inr(s.chargesTarget.stt)}, exchange+SEBI ${inr(s.chargesTarget.exch + s.chargesTarget.sebi)}, stamp ${inr(s.chargesTarget.stamp)}, GST ${inr(s.chargesTarget.gst)}.</p>
      <details class="small"><summary class="muted">All four limits</summary>${s.limits.map((l) => `<div>${esc(l[0])}: <b>${l[1]}</b> shares</div>`).join("")}</details>
      <div class="btns"><button class="b pri" id="go5">5 · Risk check</button></div></div>`;
    $("#go5", box).onclick = () => stepRisk(v);
  }

  async function stepRisk(v) {
    const box = $("#s5", v), o = desk.order;
    box.innerHTML = `<div class="card step wait"><div class="step-h"><span class="num">5</span><b>Risk manager</b></div><p class="muted">Getting a fresh price…</p></div>`;
    let fresh = null; try { fresh = (await D.quote(o.sym)).price; } catch (e) { /* fresh price optional */ }
    const rc = C.riskCheck(o, rules(), { freshPrice: fresh, journal: journal(), extraHolidays: extraHolidays(), dayRealised: dayRealised() });
    desk.risk = rc; saveDesk();
    const pass = rc.verdict === "PASS";
    box.innerHTML = `<div class="card step ${pass ? "done" : "bad"}"><div class="step-h"><span class="num">5</span><b>Risk manager</b></div>
      <div class="verdict ${pass ? "up" : "down"}">${rc.verdict}</div>
      ${fresh ? `<p class="muted small">Fresh price ${inr(fresh)}</p>` : ""}
      ${rc.checks.map((c) => `<div class="check"><span class="i ${c.ok ? "up" : "down"}">${c.ok ? "✔" : "✖"}</span><div><b>${esc(c.name)}</b><div class="muted small">${esc(c.msg)}</div></div></div>`).join("")}
      ${pass ? `<div class="btns"><button class="b pri" id="go6">6 · Order ticket</button></div>` : `<p class="down">Blocked. A BLOCK is final for this order — fix the plan or your rules, then run it again.</p>`}</div>`;
    if (pass) $("#go6", box).onclick = () => stepTicket(v); else $("#s6", v).innerHTML = "";
  }

  function stepTicket(v) {
    const box = $("#s6", v), o = desk.order, r = rules();
    const text = `BUY ${o.qty} ${o.sym} (NSE) — Intraday / MIS
Order type : LIMIT @ ₹${o.price.toFixed(2)}
Stop-loss  : ₹${o.stopLoss.toFixed(2)}  (SL-M or bracket/GTT leg)
Target     : ₹${o.target.toFixed(2)}
Max loss   : ₹${(o.qty * (o.price - o.stopLoss)).toFixed(2)} + charges
Square off : by ${r.flatBy} IST`;
    box.innerHTML = `<div class="card step wait"><div class="step-h"><span class="num">6</span><b>Order ticket</b></div>
      <p>This app does not place orders. Place it yourself in Angel One or HDFC Securities, exactly as below.</p>
      <div class="ticket">${esc(text)}</div>
      <div class="btns"><button class="b" id="cp">Copy ticket</button></div>
      <label>Type <b>yes</b> once you have placed this exact order, to record it and set the stop, target and square-off alerts</label>
      <div class="row"><div><input id="yes" placeholder="yes" autocomplete="off"></div><div><input id="fill" type="number" step="0.05" placeholder="Fill price (optional)"></div></div>
      <div class="btns"><button class="b pri" id="rec">Record in journal</button></div></div>`;
    $("#cp", box).onclick = () => copy(text);
    $("#rec", box).onclick = () => {
      if ($("#yes", box).value.trim().toLowerCase() !== "yes") { toast("Type yes to confirm"); return; }
      const fill = +$("#fill", box).value || o.price;
      const j = journal();
      const id = "t" + Date.now();
      j.push({ id, date: C.ist(C.nowSec()).date, time: C.clock12(C.ist(C.nowSec()).min), sym: o.sym, qty: o.qty, entry: fill, stop: o.stopLoss, target: o.target,
        maxLoss: +(o.qty * (fill - o.stopLoss)).toFixed(2), status: "open", confirmed: "yes", ticket: text });
      S.set("journal", j);
      addAlert({ sym: o.sym, kind: "stop", level: o.stopLoss, trade: id });
      addAlert({ sym: o.sym, kind: "target", level: o.target, trade: id });
      addAlert({ sym: o.sym, kind: "time", level: r.flatBy, note: "square off " + o.sym, trade: id });
      askNotify();
      box.firstElementChild.className = "card step done";
      toast("Recorded. Stop, target and square-off alerts set.");
      desk.entry = null; saveDesk();
      setTimeout(() => go("journal"), 900);
    };
  }

  // ---------------------------------------------------------- Journal (day trades + scalps + SRK Trading log)
  let jTab = "trades";
  VIEWS.journal = (v) => {
    const subs = [["trades", "All trades"], ["coach", "Scalp coach"], ["log", "Log a trade"], ["review", "Review"]];
    v.innerHTML = `<h1>Journal</h1><div class="seg2">${subs.map(([k, l]) => `<button data-jt="${k}" class="${jTab === k ? "on" : ""}">${l}</button>`).join("")}</div><div id="jv"></div>`;
    v.querySelectorAll("[data-jt]").forEach((b) => (b.onclick = () => { jTab = b.dataset.jt; render(); }));
    const box = $("#jv", v);
    if (jTab === "log" || jTab === "review") {
      box.className = "st";
      whenST((st) => st.mount(box, "journal", jTab === "log" ? "today" : "review"));
      return;
    }
    if (jTab === "coach") return coachView(box);
    const j = journal(), today = C.ist(C.nowSec()).date, r = rules();
    const own = window.STApp ? window.STApp.ownJournal().map((t) => window.STApp.enrichTrade(t)) : [];
    const open = j.filter((x) => x.status === "open");
    const closed = j.filter((x) => x.status === "closed").map((x) => Object.assign({ src: x.kind === "scalp" ? "Scalp" : "Day trade" }, x))
      .concat(own.map((t) => ({ id: t.id, date: t.date, time: t.time, sym: t.symbol, qty: t.qty, entry: t.entry, exit: t.exit, pnl: t.net, charges: t.charges, src: "Logged", setup: t.setup })))
      .sort((a, b) => ((b.date || "") + (b.time || "")).localeCompare((a.date || "") + (a.time || "")));
    const todayPnl = dayRealised();
    const all = closed.reduce((a, x) => a + (x.pnl || 0), 0), wins = closed.filter((x) => x.pnl > 0).length;
    box.innerHTML = `
      <div class="grid"><div class="stat"><span>Today (net)</span><b class="${cls(todayPnl)}">${inr(todayPnl, 0)}</b></div><div class="stat"><span>All time (net)</span><b class="${cls(all)}">${inr(all, 0)}</b></div>
      <div class="stat"><span>Win rate</span><b>${closed.length ? (wins / closed.length * 100).toFixed(0) + "%" : "—"}</b></div><div class="stat"><span>Closed trades</span><b>${closed.length}</b></div></div>
      <h2>Open day trades (${open.length})</h2><div class="list">${open.map((x) => `<div class="item"><div class="top"><b>${esc(x.sym)} · ${x.qty} @ ${inr(x.entry)}</b><span class="muted small">${esc(x.date)} ${esc(x.time || "")}</span></div>
        <div class="muted small">Stop ${inr(x.stop)} · Target ${inr(x.target)} · Max loss ${inr(x.maxLoss)}</div>
        <div class="btns"><button class="b sm" data-close="${x.id}">Close trade</button><button class="b sm" data-flat="${x.id}">Sell ticket</button></div></div>`).join("") || `<div class="muted">No open day trades. Open scalps are on the Scalp desk.</div>`}</div>
      <h2>Closed</h2><div class="list">${closed.slice(0, 80).map((x) => `<div class="item"><div class="top"><b>${esc(x.sym)} · ${x.qty} <span class="tag ${x.src === "Scalp" ? "y" : x.src === "Logged" ? "" : "g"}">${x.src}</span></b><b class="${cls(x.pnl)}">${inr(x.pnl)}</b></div>
        <div class="muted small">${esc(x.date)} ${esc(x.time || "")} · in ${inr(x.entry)} → out ${inr(x.exit)} · ${esc(x.outcome || x.exitReason || x.setup || "")} · charges ${inr(x.charges)}${x.R == null ? "" : " · " + x.R.toFixed(2) + "R"}</div></div>`).join("") || `<div class="muted">No closed trades yet.</div>`}</div>
      <div class="btns"><button class="b" id="exp">Export CSV</button></div>`;
    box.querySelectorAll("[data-close]").forEach((b) => (b.onclick = async () => {
      const jj = journal(), x = jj.find((t) => t.id === b.dataset.close);
      const p = await ask("Exit price for " + x.sym + " (₹)"); if (!p) return;
      const exit = +p, ch = C.charges(x.qty, x.entry, exit, r).total;
      x.exit = exit; x.charges = ch; x.pnl = +(x.qty * (exit - x.entry) - ch).toFixed(2); x.status = "closed";
      x.R = (exit - x.entry) / (x.entry - x.stop); x.outcome = exit <= x.stop ? "stop" : exit >= x.target ? "target" : "manual";
      S.set("journal", jj);
      S.set("alerts", alerts().filter((a) => a.trade !== x.id));
      toast("Closed: " + inr(x.pnl)); render();
    }));
    box.querySelectorAll("[data-flat]").forEach((b) => (b.onclick = () => {
      const x = journal().find((t) => t.id === b.dataset.flat);
      copy("SELL " + x.qty + " " + x.sym + " (NSE) — Intraday / MIS — MARKET (square off). Cancel the open stop-loss and target orders first.");
    }));
    $("#exp", box).onclick = () => {
      const rows = [["date", "time", "type", "symbol", "qty", "entry", "exit", "charges", "net_pnl"]].concat(closed.map((x) => [x.date, x.time || "", x.src, x.sym, x.qty, x.entry, x.exit || "", x.charges || "", x.pnl || ""]));
      copy(rows.map((r) => r.join(",")).join("\n")); toast("Journal CSV copied — paste into SRK Sheets or Excel");
    };
  };
  function coachView(box) {
    const SC = window.SRKScalp; if (!SC) { box.innerHTML = ""; return; }
    const days = S.get("coachDays", 30), c = SC.Hub.coach(days);
    box.innerHTML = `<div class="seg2">${[7, 30, 90].map((d) => `<button data-cd="${d}" class="${d === days ? "on" : ""}">${d} days</button>`).join("")}</div>` +
      (!c.ready ? `<div class="card muted">${esc(c.reason)}</div>` : `
      <div class="grid"><div class="stat"><span>Scalps</span><b>${c.overall.trades}</b></div><div class="stat"><span>Net</span><b class="${cls(c.overall.net)}">${inr(c.overall.net, 0)}</b></div>
        <div class="stat"><span>Win rate</span><b>${c.overall.winRate}%</b></div><div class="stat"><span>Expectancy</span><b class="${cls(c.overall.expectancy)}">${inr(c.overall.expectancy, 0)}</b></div>
        <div class="stat"><span>Profit factor</span><b>${c.overall.profitFactor == null ? "—" : c.overall.profitFactor}</b></div><div class="stat"><span>Average R</span><b>${c.overall.avgR == null ? "—" : c.overall.avgR}</b></div></div>
      <h2>What the numbers say</h2>${c.findings.map((f) => `<div class="item"><div class="${f.kind === "leak" ? "down" : "up"}"><b>${f.kind === "leak" ? "Leak" : "Edge"} · ${esc(f.area)}</b></div><div class="small">${esc(f.text)}</div><div class="small warn">Rule: ${esc(f.rule)}</div></div>`).join("") || `<div class="muted small">Need at least 4 scalps in a group for findings.</div>`}
      <h2>By time of day</h2><div class="card scroll"><table><tr><th>Time</th><th>Trades</th><th>Net</th><th>Win %</th></tr>${c.byTime.map((g) => `<tr><td>${esc(g.key)}</td><td>${g.trades}</td><td class="${cls(g.net)}">${inr(g.net, 0)}</td><td>${g.winRate}%</td></tr>`).join("")}</table></div>
      <h2>Discipline</h2><div class="card small">Revenge trades: ${c.discipline.revengeTrades.trades} (${inr(c.discipline.revengeTrades.net, 0)}) · over a gate warning: ${c.discipline.gateOverrides.trades} (${inr(c.discipline.gateOverrides.net, 0)}) · size-up after a loss: ${c.discipline.sizeUpAfterLoss.trades} · stops hit: ${c.discipline.stopsHit} · manual exits: ${c.discipline.manualExits}</div>
      <p class="muted small">${esc(c.note)}</p>`);
    box.querySelectorAll("[data-cd]").forEach((b) => (b.onclick = () => { S.set("coachDays", +b.dataset.cd); coachView(box); }));
  }

  // ---------------------------------------------------------- News
  let newsSym = null;
  VIEWS.news = (v) => {
    const seen = new Set(S.get("newsSeen", []));
    v.innerHTML = `<h1>News Monitor</h1>
      <div class="card"><div class="row"><div><label>Stocks</label><input id="ns" value="${esc(newsSym || watchlist().join(", "))}"></div></div>
      <label class="chk"><input type="checkbox" id="onlyNew" checked> Only show what is new since my last check</label>
      <div class="btns"><button class="b pri" id="nget">Check news</button><button class="b" id="nreset">Show everything again</button></div><div id="np" class="muted small"></div></div>
      <div id="nout" class="list"></div>`;
    newsSym = null;
    $("#nreset", v).onclick = () => { S.set("newsSeen", []); seen.clear(); toast("Cleared"); };
    $("#nget", v).onclick = async () => {
      const syms = $("#ns", v).value.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
      $("#np", v).textContent = "Reading headlines…";
      const qs = await D.pool(syms, 4, D.quote);
      const lists = await D.pool(syms, 4, async (s, i) => {
        const q = qs[syms.indexOf(s)] || {};
        const name = (q.name || s).replace(/\b(Limited|Ltd\.?)\b/gi, "").trim();
        const [a, b] = await Promise.all([D.yahooNews(s).catch(() => []), D.googleNews('"' + name + '"', s).catch(() => [])]);
        return a.concat(b);
      });
      let items = [].concat.apply([], lists.filter(Array.isArray));
      const dedup = {}; items.forEach((it) => { const k = it.title.toLowerCase().slice(0, 70); if (!dedup[k]) dedup[k] = it; });
      items = Object.values(dedup).sort((a, b) => b.ts - a.ts);
      const onlyNew = $("#onlyNew", v).checked;
      const shown = onlyNew ? items.filter((it) => !seen.has(it.id)) : items;
      const moves = syms.map((s, i) => qs[i] && !qs[i].error ? `<span class="tag ${qs[i].price >= qs[i].prevClose ? "g" : "r"}">${esc(s)} ${pct((qs[i].price / qs[i].prevClose - 1) * 100)}</span>` : "").join("");
      $("#np", v).innerHTML = shown.length + " " + (onlyNew ? "new " : "") + "headlines · " + moves;
      $("#nout", v).innerHTML = shown.slice(0, 120).map((it) => {
        const tags = C.tagHeadline(it.title);
        const t = it.ts ? C.ist(it.ts) : null;
        return `<div class="item"><a href="${esc(it.link)}" target="_blank" rel="noopener">${esc(it.title)}</a>
          <div class="muted small"><b>${esc(it.sym)}</b> · ${esc(it.source)} · ${t ? esc(t.date + " " + C.clock12(t.min)) + " IST" : ""}</div>
          <div>${tags.map((g) => `<span class="tag ${g === "risk" || g === "regulatory" ? "r" : g === "results" ? "y" : ""}">${g}</span>`).join("")}</div></div>`;
      }).join("") || `<div class="card muted">Nothing new.</div>`;
      items.forEach((it) => seen.add(it.id)); S.set("newsSeen", Array.from(seen).slice(-3000));
    };
    if ($("#ns", v).value) $("#nget", v).click();
  };

  // ---------------------------------------------------------- Alerts
  function addAlert(a) { const l = alerts(); l.push(Object.assign({ id: "a" + Date.now() + Math.random().toString(36).slice(2, 5), fired: false }, a)); S.set("alerts", l); }
  const KIND = { above: "rises to", below: "falls to", stop: "hits stop", target: "hits target", pctUp: "up % today", pctDown: "down % today", time: "at time" };
  VIEWS.alerts = (v) => {
    const l = alerts();
    v.innerHTML = `<h1>Price Alerts</h1>
      <div class="note">Alerts ring while SRK Day Trader is open (on screen or in the background for a while). Android may pause it when closed — keep it open during market hours. An alert is information, never an order.</div>
      <div class="card"><div class="row">
        <div><label>Symbol</label><input id="as" value="${esc(desk.sym || "")}"></div>
        <div><label>When</label><select id="ak">${Object.keys(KIND).map((k) => `<option value="${k}">${KIND[k]}</option>`).join("")}</select></div>
        <div><label>Price / % / HH:MM</label><input id="al"></div></div>
        <label class="chk"><input type="checkbox" id="bell" ${S.get("bell", true) ? "checked" : ""}> Ring at the 9:15 opening bell and at my flat-by time (${esc(rules().flatBy)})</label>
        <div class="btns"><button class="b pri" id="aadd">Add alert</button><button class="b" id="aperm">Allow notifications</button></div></div>
      <div class="list">${l.map((a) => `<div class="item"><div class="top"><b>${esc(a.sym || "Clock")} ${KIND[a.kind]} ${esc(a.kind === "time" ? a.level : a.kind.indexOf("pct") === 0 ? a.level + "%" : inr(a.level))}</b>
        <span>${a.fired ? `<span class="tag g">rang ${esc(a.firedAt || "")}</span>` : `<span class="tag">watching</span>`}</span></div>
        ${a.note ? `<div class="muted small">${esc(a.note)}</div>` : ""}<div class="btns"><button class="b sm danger" data-del="${a.id}">Delete</button></div></div>`).join("") || `<div class="muted">No alerts.</div>`}</div>
      ${l.some((a) => a.fired) ? `<div class="btns"><button class="b" id="aclr">Clear rung alerts</button></div>` : ""}`;
    $("#bell", v).onchange = (e) => S.set("bell", e.target.checked);
    $("#aperm", v).onclick = async () => toast((await askNotify()) ? "Notifications allowed" : "Notifications not allowed");
    $("#aadd", v).onclick = () => {
      const kind = $("#ak", v).value, raw = $("#al", v).value.trim(), sym = $("#as", v).value.trim().toUpperCase();
      if (kind === "time" ? C.parseHHMM(raw) == null : !(+raw > 0)) { toast("Enter a valid value"); return; }
      addAlert({ sym: kind === "time" ? "" : sym, kind, level: kind === "time" ? raw : +raw }); askNotify(); render();
    };
    v.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => { S.set("alerts", alerts().filter((a) => a.id !== b.dataset.del)); render(); }));
    const c = $("#aclr", v); if (c) c.onclick = () => { S.set("alerts", alerts().filter((a) => !a.fired)); render(); };
  };
  let polling = false;
  async function pollAlerts() {
    if (polling) return; polling = true;
    try {
      const ms = C.marketStatus(null, extraHolidays()), r = rules();
      const day = ms.t.date, rang = S.get("bellRang", {});
      if (S.get("bell", true) && C.isTradingDay(day, extraHolidays())) {
        const fb = C.parseHHMM(r.flatBy);
        if (ms.t.min >= C.OPEN_MIN && ms.t.min < C.OPEN_MIN + 10 && rang.open !== day) { rang.open = day; notify("Opening bell", "NSE is open. Run the opening-range scan after 9:30."); }
        if (fb && ms.t.min >= fb && ms.t.min < fb + 10 && rang.flat !== day) { rang.flat = day; const n = journal().filter((x) => x.status === "open").length; notify("Flat-by time", n ? "You have " + n + " open trade(s). Square off now." : "Flat-by time reached."); }
        S.set("bellRang", rang);
      }
      const list = alerts(), live = list.filter((a) => !a.fired);
      if (!live.length) return;
      const syms = Array.from(new Set(live.filter((a) => a.sym).map((a) => a.sym)));
      const qs = {};
      if (ms.open || ms.state === "post") (await D.pool(syms, 4, D.quote)).forEach((q, i) => { if (q && !q.error) qs[syms[i]] = q; });
      let changed = false;
      for (const a of live) {
        const msg = C.evalAlert(a, qs[a.sym]);
        if (msg) { a.fired = true; a.firedAt = C.clock12(ms.t.min); changed = true; notify("SRK alert", msg); }
      }
      if (changed) { S.set("alerts", list); if (current === "alerts") render(); }
    } catch (e) { /* network hiccup: try again next minute */ }
    finally { polling = false; }
  }

  // ---------------------------------------------------------- Earnings
  VIEWS.earnings = (v) => {
    v.innerHTML = `<h1>Earnings Analyst</h1><p class="muted small">Reported results, quarter by quarter, each against the same quarter a year earlier.</p>
      <div class="card"><div class="row"><div><label>NSE symbol</label><input id="es" value="${esc(desk.sym || "RELIANCE")}"></div></div>
      <div class="btns"><button class="b pri" id="eg">Analyse</button></div></div><div id="eo"></div>`;
    $("#eg", v).onclick = async () => {
      const s = $("#es", v).value.trim().toUpperCase();
      $("#eo", v).innerHTML = `<div class="card muted">Reading reported numbers…</div>`;
      try {
        const f = await D.fundamentals(s);
        const cr = (x) => x == null ? "—" : (x / 1e7).toLocaleString("en-IN", { maximumFractionDigits: 0 });
        const rows = f.rows.slice(-10).reverse();
        $("#eo", v).innerHTML = `<div class="card"><h3>${esc(s)}</h3><p>${esc(C.summarizeEarnings(f))}</p>
          <div class="scroll"><table><tr><th>${f.period === "quarterly" ? "Quarter" : "Year"} end</th><th>Revenue ₹Cr</th><th>YoY</th><th>Net profit ₹Cr</th><th>YoY</th><th>Op. margin</th><th>Net margin</th><th>EPS</th></tr>
          ${rows.map((r) => `<tr><td>${esc(r.date)}</td><td>${cr(r.revenue)}</td><td class="${cls(r.revYoY)}">${pct(r.revYoY, 1)}</td><td>${cr(r.netIncome)}</td><td class="${cls(r.niYoY)}">${pct(r.niYoY, 1)}</td>
          <td>${r.opMargin == null ? "—" : r.opMargin.toFixed(1) + "%"}</td><td>${r.netMargin == null ? "—" : r.netMargin.toFixed(1) + "%"}</td><td>${r.eps == null ? "—" : r.eps.toFixed(2)}</td></tr>`).join("")}</table></div>
          <p class="muted small">Source: company filings as compiled by Yahoo Finance. For the board-meeting date of the next results, check NSE corporate announcements — a day trade is flat before it.</p></div>`;
      } catch (e) { $("#eo", v).innerHTML = `<div class="card down">Could not read results: ${esc(e.message)}</div>`; }
    };
  };

  // ---------------------------------------------------------- Bulk & block deals (India's "Pelosi tracker")
  VIEWS.deals = (v) => {
    const follow = S.get("followClients", ["Goldman", "Morgan Stanley", "Societe Generale", "Rakesh", "Damani", "Kacholia", "Vanguard", "Nomura"]);
    v.innerHTML = `<h1>Bulk &amp; Block Deals</h1>
      <p class="muted small">Big-investor trades NSE publishes every evening (bulk deal = 0.5%+ of a company's shares in a day; block deal = ₹10 Cr+ in the block window). India's version of tracking what the big names buy. Published after the trade, so it is news, not a head start.</p>
      <div class="card"><label>Investors I follow (comma separated, part of the name is enough)</label><input id="fc" value="${esc(follow.join(", "))}">
      <div class="row"><div><label>Show</label><select id="fk"><option value="bulk">Bulk deals</option><option value="block">Block deals</option></select></div>
      <div><label>Filter</label><select id="ff"><option value="all">All</option><option value="follow">Investors I follow</option><option value="wl">My watchlist stocks</option></select></div></div>
      <div class="btns"><button class="b pri" id="dg">Load latest</button></div><div id="dp" class="muted small"></div></div><div id="do" class="list"></div>`;
    $("#dg", v).onclick = async () => {
      const fl = $("#fc", v).value.split(",").map((s) => s.trim()).filter(Boolean); S.set("followClients", fl);
      $("#dp", v).textContent = "Reading NSE…";
      try {
        const all = await D.deals($("#fk", v).value);
        const f = $("#ff", v).value, wl = watchlist();
        const isF = (d) => fl.some((n) => d.client && d.client.toLowerCase().indexOf(n.toLowerCase()) >= 0);
        const rows = all.filter((d) => f === "all" || (f === "follow" ? isF(d) : wl.indexOf(d.sym) >= 0)).sort((a, b) => b.value - a.value);
        const lastSeen = S.get("dealsSeen", "");
        const date = all[0] ? all[0].date : "";
        $("#dp", v).textContent = (date ? "Deals of " + date + " · " : "") + rows.length + " shown of " + all.length + (date && date !== lastSeen ? " · NEW since last check" : "");
        S.set("dealsSeen", date);
        $("#do", v).innerHTML = rows.slice(0, 200).map((d) => `<div class="item"><div class="top"><b>${esc(d.sym)} <span class="tag ${d.side === "BUY" ? "g" : "r"}">${d.side}</span>${isF(d) ? '<span class="tag y">following</span>' : ""}</b><b>₹${(d.value / 1e7).toFixed(2)} Cr</b></div>
          <div class="muted small">${esc(d.client)} · ${d.qty.toLocaleString("en-IN")} sh @ ${inr(d.price)} · ${esc(d.name)}</div></div>`).join("") || `<div class="card muted">No deals match.</div>`;
        const hits = all.filter(isF).length; if (hits) notify("Bulk/block deals", hits + " deal(s) by investors you follow");
      } catch (e) { $("#dp", v).innerHTML = `<span class="down">NSE did not answer (${esc(e.message)}). NSE sometimes blocks automated reads — try again in a minute.</span>`; }
    };
  };

  // ---------------------------------------------------------- Settings
  VIEWS.settings = (v) => {
    const r = rules();
    const F = (k, label, type, step) => `<div><label>${label}</label><input data-k="${k}" type="${type || "number"}" ${step ? `step="${step}"` : ""} value="${esc(Array.isArray(r[k]) ? r[k].join(", ") : r[k])}"></div>`;
    v.innerHTML = `<h1>Rules &amp; Settings</h1>
      <div class="card"><h3>Money</h3><div class="row">${F("budget", "Trading capital ₹")}${F("cashBufferPct", "Cash buffer %")}${F("maxPositionPct", "Max position % of capital")}${F("maxOrder", "Max order ₹")}${F("minOrder", "Min order ₹")}
        <div><label>MIS leverage</label><select data-k="misLeverage"><option value="1">None (cash only)</option><option value="2">2×</option><option value="3">3×</option><option value="5">5×</option></select></div></div>
      <h3>Risk</h3><div class="row">${F("maxLossPerTrade", "Max loss per trade ₹")}${F("maxDailyLoss", "Daily loss limit ₹")}${F("maxTradesPerDay", "Trades per day")}${F("minRR", "Min reward : risk", "number", "0.1")}</div>
      <h3>Time (IST)</h3><div class="row">${F("entryAfter", "No entries before", "text")}${F("entryBefore", "No entries after", "text")}${F("flatBy", "Flat by", "text")}</div>
      <h3>Costs</h3><div class="row">${F("brokeragePerOrder", "Brokerage ₹ per order")}${F("brokeragePct", "…or % if lower", "number", "0.01")}${F("tick", "Tick size ₹", "number", "0.01")}</div>
      <div class="row">${F("blocked", "Blocked stocks (never trade)", "text")}</div>
      <div class="btns"><button class="b pri" id="save">Save rules</button><button class="b" id="reset">Reset to defaults</button></div></div>
      <div class="card"><h3>Watchlist</h3><textarea id="wl" rows="3">${esc(watchlist().join(", "))}</textarea>
        <h3>Custom scan list</h3><textarea id="cu" rows="3" placeholder="Leave empty to use Nifty 50">${esc(S.get("customUniverse", []).join(", "))}</textarea>
        <h3>Extra market holidays</h3><p class="muted small">2026 NSE holidays are built in. Add 2027 dates when NSE publishes them, one per line: <code>2027-01-26 Republic Day</code></p>
        <textarea id="hol" rows="4">${esc(Object.keys(extraHolidays()).map((d) => d + " " + extraHolidays()[d]).join("\n"))}</textarea>
        <div class="btns"><button class="b pri" id="save2">Save lists</button></div></div>
      <div class="card"><h3>Live data — Angel One / HDFC Securities</h3><p class="small muted">Log in with your broker's API (keys stay on this device) for a live option chain and index prices on the Scalp desk, Options and Markets screens. Without it, free delayed data is used.</p>
        <div class="btns"><button class="b pri" id="brokerSet">Broker login &amp; SRK Trading settings</button></div></div>
      <div class="card" id="scalpSet"></div>
      <div class="card"><h3>Backup</h3><p class="muted small">Copy all your rules, journal and alerts as text, or restore from a copy.</p>
        <div class="btns"><button class="b" id="bk">Copy backup</button><button class="b" id="rs">Restore</button></div></div>`;
    $('[data-k="misLeverage"]', v).value = String(r.misLeverage || 1);
    $("#brokerSet", v).onclick = () => whenST((st) => st.openSettings());
    if (SRKApp.scalpSettings) SRKApp.scalpSettings($("#scalpSet", v));
    $("#save", v).onclick = () => {
      const o = {};
      v.querySelectorAll("[data-k]").forEach((el) => {
        const k = el.dataset.k;
        if (k === "blocked") o[k] = el.value.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
        else if (["entryAfter", "entryBefore", "flatBy"].indexOf(k) >= 0) { if (C.parseHHMM(el.value) != null) o[k] = el.value.trim(); }
        else o[k] = +el.value;
      });
      S.set("rules", o); toast("Rules saved");
    };
    $("#reset", v).onclick = async () => { if (await ask("Reset all rules to defaults?", { confirm: true })) { S.set("rules", {}); render(); } };
    $("#save2", v).onclick = () => {
      const list = (s) => s.split(/[,\s]+/).map((x) => x.trim().toUpperCase().replace(/\.NS$/, "")).filter(Boolean);
      S.set("watchlist", list($("#wl", v).value));
      const cu = list($("#cu", v).value); S.set("customUniverse", cu.length ? cu : D.NIFTY50);
      const h = {}; $("#hol", v).value.split("\n").forEach((ln) => { const m = /^(\d{4}-\d{2}-\d{2})\s*(.*)$/.exec(ln.trim()); if (m) h[m[1]] = m[2] || "Holiday"; });
      S.set("holidays", h); toast("Saved");
    };
    $("#bk", v).onclick = () => { const o = {}; ["rules", "watchlist", "journal", "alerts", "customUniverse", "holidays", "followClients"].forEach((k) => (o[k] = S.get(k, null))); copy(JSON.stringify(o)); };
    $("#rs", v).onclick = async () => {
      const t = await ask("Paste your backup text", { area: true }); if (!t) return;
      try { const o = JSON.parse(t); Object.keys(o).forEach((k) => o[k] != null && S.set(k, o[k])); toast("Restored"); render(); } catch (e) { toast("That is not a valid backup"); }
    };
  };

  // ---------------------------------------------------------- More + About
  VIEWS.more = (v) => {
    v.innerHTML = `<h1>More</h1><div class="menu">
      ${[["algo", "∿", "Algo lab", "Backtest + paper-trade algos"], ["market", "◎", "Market Read", "Bias, regime, breadth, global cues"], ["options", "⛓", "Options", "Chain, strategies, expiry"], ["markets", "▲", "Markets & flows", "Regime score, FII/DII"],
        ["stscan", "▦", "Screener & sectors", "VCP, breakouts, sector rotation"], ["tools", "⚖", "Size & charges", "Lots, F&O charges, checklist"], ["scan", "⌕", "Day-trade scanner", "Nifty setups, opening range"],
        ["news", "✉", "News Monitor", "Headlines that move your stocks"], ["alerts", "⏰", "Price Alerts", "Stop, target, square-off"], ["earnings", "₹", "Earnings Analyst", "What changed this quarter"],
        ["deals", "⛁", "Bulk & Block Deals", "Follow the big investors"], ["settings", "⚙", "Rules & Settings", "Capital, limits, watchlist"], ["about", "ⓘ", "About", "How SRK Day Trader works"]]
        .map(([k, i, t, s]) => `<button data-go="${k}"><span>${i}</span>${t}<small>${s}</small></button>`).join("")}</div>`;
  };
  VIEWS.about = (v) => {
    v.innerHTML = `<h1>SRK Day Trader</h1><div class="card">
      <p><b>Version 1.1</b> · by Dr. M. Rajkumar · ShazVerse Technologies</p>
      <p>One app for the Indian market, merged from three SRK projects:</p>
      <p><b>Day trade</b> — eleven tools for the NSE cash market, rebuilt for India from the open-source Day Trader skill pack (MIT, Jake Schincariol): Chart Scanner, News Monitor, Entry Timer, Exit Planner, Time Machine, Risk Manager, Budget Manager, Order Ticket, Price Alerts, Earnings Analyst and Bulk &amp; Block Deals.</p>
      <p><b>Scalp desk</b> — ScalpDesk's engines for Nifty, Bank Nifty, Fin Nifty and Midcap Nifty options: option chain with greeks, position sizer, market regime, circuit breaker, pre-trade gate, breadth, breakout plans, market read and coach. Paper trades on real prices.</p>
      <p><b>Options, Markets, Screener, Tools</b> — the SRK Trading skills: option chain analysis, strategy builder, expiry calendar, market regime with FII/DII, sector rotation, stock screener, technicals, position sizer, F&amp;O charges, pre-trade checklist and risk guard, with live Angel One or HDFC Securities data.</p>
      <p>One journal and one daily loss limit cover all three.</p>
      <p>Data: Angel One SmartAPI or HDFC Securities (when you log in), Yahoo Finance (NSE prices, may be delayed a few minutes; reported results), Google News, NSE archives. No sign-up, no API key.</p>
      <p class="warn"><b>It never places a real order.</b> Day-trade tickets are copied into your broker app by you; scalps are paper trades.</p>
      <p class="muted small">Not investment advice. Most intraday traders lose money; sizing to a max loss keeps each loss small, it does not make a trade win. SEBI's study found 7 in 10 individual intraday traders made losses.</p></div>`;
  };

  // ---------------------------------------------------------- SRK Trading sections
  function whenST(fn) {
    if (window.STApp) return fn(window.STApp);
    window.addEventListener("stapp-ready", () => fn(window.STApp), { once: true });
  }
  const ST_SECTION = { home: "markets", options: "options", scan: "stscan", tools: "tools", journal: "journal" };
  const ST_TAB = { markets: "home", options: "options", stscan: "scan", tools: "tools" };
  Object.keys(ST_TAB).forEach((sec) => {
    VIEWS[sec] = (v) => {
      v.innerHTML = `<div class="st" id="stv"><div class="card"><span class="spin"></span> Loading…</div></div>`;
      whenST((st) => { if (current === sec) st.mount($("#stv", v), ST_TAB[sec]); });
    };
  });

  // ---------------------------------------------------------- shared journal + one daily P&L
  const scalpJournal = () => journal().filter((x) => x.kind === "scalp");
  function addScalpToJournal(t) {
    const j = journal(), ti = C.ist(Math.floor(t.closedAt / 1000));
    j.push({ id: t.id, kind: "scalp", status: "closed", date: ti.date, time: C.hhmm(ti.min), sym: t.symbol, symbol: t.symbol, side: t.side, qty: t.qty, lots: t.lots,
      entry: t.entry, exit: t.exit, gross: t.gross, charges: t.charges, pnl: t.pnl, exitReason: t.exitReason, slPts: t.slPts, riskRs: t.riskRs,
      underlying: t.underlying, optionType: t.optionType, regime: t.regime, gate: t.gate, tag: t.tag, createdAt: t.createdAt, filledAt: t.filledAt, closedAt: t.closedAt });
    S.set("journal", j);
  }
  // net realised P&L today: day trades + scalps + trades logged in the SRK Trading journal
  function dayRealised(date) {
    date = date || C.ist(C.nowSec()).date;
    let n = journal().filter((x) => x.date === date && x.status === "closed").reduce((a, x) => a + (x.pnl || 0), 0);
    if (window.STApp) n += window.STApp.ownJournal().filter((t) => t.date === date).reduce((a, t) => a + window.STApp.enrichTrade(t).net, 0);
    return Math.round(n * 100) / 100;
  }
  // what the SRK Trading journal/risk guard sees from the other two
  function sharedTrades() {
    return journal().filter((x) => x.status === "closed").map((x) => ({
      id: (x.kind === "scalp" ? "sc:" : "dt:") + x.id, date: x.date, time: x.kind === "scalp" ? x.time : x.time && /M$/.test(x.time) ? C.hhmm(C.parseHHMM(x.time.replace(/\s?[AP]M$/, "")) + (/PM$/.test(x.time) && !/^12:/.test(x.time) ? 720 : 0)) : x.time || "",
      symbol: x.sym, segment: x.kind === "scalp" ? "options" : "equity_intraday", side: x.side || "BUY", qty: x.qty, entry: x.entry, exit: x.exit,
      setup: x.kind === "scalp" ? x.tag || "Scalp" : "Day trade", shared: x.kind === "scalp" ? "Scalp" : "Day trade",
    }));
  }
  const SRKApp = window.SRKApp = {
    views: VIEWS, render, go, current: () => current, toast, notify, askNotify, ask, copy, esc, inr, pct, cls,
    rules, extraHolidays, journal, scalpJournal, addScalpToJournal, dayRealised, sharedTrades,
    goST: (tab, sub) => { const sec = ST_SECTION[tab] || "markets"; if (sec === "journal") { jTab = sub === "review" ? "review" : "log"; } go(sec); },
  };
  whenST(() => { if (ST_TAB[current]) render(); });

  // ------------------------------------------------------------ boot
  nav(); render(); tickClock();
  setInterval(tickClock, 20000);
  setInterval(pollAlerts, 60000);
  setTimeout(pollAlerts, 4000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { tickClock(); pollAlerts(); } });
  // Android back button (the app shell calls window.srkBack; false = leave the app)
  window.srkBack = () => {
    const m = document.querySelector(".modal"); if (m) { m.remove(); return true; }
    if (window.STApp && window.STApp.closeSheet()) return true;
    if (current !== "today") { go(BOTTOM.indexOf(current) >= 0 ? "today" : "more"); return true; }
    return false;
  };
})();
