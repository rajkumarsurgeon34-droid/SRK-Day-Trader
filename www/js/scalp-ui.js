/* SRK Day Trader — Scalp desk and Market Read screens (ScalpDesk merged in). */
(function () {
  "use strict";
  const A = window.SRKApp, SC = window.SRKScalp, C = window.SRKCore;
  const { esc, inr, pct, cls } = A;
  const $ = (s, el) => (el || document).querySelector(s);
  const st = { name: SC.store.get("ui.name", "NIFTY"), expiry: null, token: null, side: "BUY", lots: 1, slPts: "", tgtPts: "", trail: false, rulesAck: false, timer: null };
  const save = () => SC.store.set("ui.name", st.name);
  const n2 = (x) => (x == null || isNaN(x) ? "—" : Number(x).toFixed(2));
  const oi = (v) => { if (v == null) return ""; if (v >= 1e7) return (v / 1e7).toFixed(1) + "Cr"; if (v >= 1e5) return (v / 1e5).toFixed(1) + "L"; if (v >= 1e3) return (v / 1e3).toFixed(0) + "K"; return String(v); };
  const live = () => !!(window.STApp && window.STApp.data.liveBroker());

  function idxChips() {
    return `<div class="chips">${Object.keys(SC.UNDER).map((k) => `<button class="chip ${k === st.name ? "on" : ""}" data-idx="${k}">${SC.UNDER[k].label}</button>`).join("")}</div>`;
  }
  function sourceLine(ch) {
    const u = SC.M.u[st.name];
    const src = ch ? ch.source : "loading";
    const tag = ch && ch.modelled ? `<span class="tag y">Modelled premiums</span>` : `<span class="tag g">${esc(src)}</span>`;
    return `${tag} <span class="muted small">Index ${u && u.live ? "live from your broker" : "from Yahoo (may lag a few minutes)"} · ${live() ? "" : `<a href="#" data-broker class="up">Connect Angel One / HDFC for live chain</a>`}</span>`;
  }

  // ============================================================ SCALP
  A.views.scalp = (v) => {
    v.innerHTML = `<h1>Scalp desk <span class="tag">PAPER</span></h1>
      ${idxChips()}
      <div class="card" id="spotCard"><div class="muted">Loading ${esc(SC.UNDER[st.name].label)}…</div></div>
      <div id="breaker"></div>
      <div class="card"><div class="row" style="align-items:center"><div><label>Expiry</label><select id="exp"></select></div><div id="srcLine" class="small" style="flex:3"></div></div>
        <div class="scroll"><table class="chain" id="chain"></table></div></div>
      <div id="ticket"></div>
      <h2>Positions</h2><div id="pos" class="list"></div>
      <div class="note small">Paper trading on real prices. Live orders through the Angel One API need a fixed (static-IP) server under SEBI's rules, so this app never sends real orders. Square-off of open scalps is automatic at 3:20 PM.</div>`;
    v.querySelectorAll("[data-idx]").forEach((b) => (b.onclick = () => { st.name = b.dataset.idx; st.token = null; st.expiry = null; save(); A.render(); }));
    $("#exp", v).onchange = (e) => { st.expiry = e.target.value; st.token = null; load(true); };
    v.addEventListener("click", (e) => { if (e.target.closest("[data-broker]")) { e.preventDefault(); window.STApp && window.STApp.openSettings(); } });
    async function load(chain) {
      await SC.refresh(st.name, { chain: !!chain, expiry: st.expiry || undefined });
      if (A.current() !== "scalp") return;
      paint();
    }
    function paint() {
      const u = SC.M.u[st.name], ch = SC.M.chains[st.name];
      if (!u) { $("#spotCard", v).innerHTML = `<div class="down">Could not load ${esc(st.name)}: ${esc(SC.M.err.refresh || "")}</div>`; return; }
      const chg = (u.spot / u.close - 1) * 100, ms = C.marketStatus(null, A.extraHolidays());
      const dp = SC.Engine.dayPnl();
      $("#spotCard", v).innerHTML = `<div class="row" style="align-items:center">
          <div><div class="muted small">${esc(SC.UNDER[st.name].label)}</div><div class="verdict">${u.spot.toLocaleString("en-IN", { maximumFractionDigits: 2 })} <span class="${cls(chg)}" style="font-size:18px">${pct(chg)}</span></div>
          <div class="muted small">${esc(ms.label)} · VIX ${SC.M.vix ? n2(SC.M.vix.ltp) : "—"} · lot ${u.lot}</div></div>
          <div style="text-align:right"><div class="muted small">Today (all trades)</div><div class="verdict ${cls(dp)}">${inr(dp, 0)}</div><div class="muted small">limit ${inr(-SC.Engine.maxDailyLoss(), 0)}</div></div></div>`;
      const br = SC.Hub.breaker();
      $("#breaker", v).innerHTML = br.decision === "TRADING_ALLOWED" && !SC.Engine.day.locked ? "" : `<div class="note" style="border-color:var(--red);color:#ffb3b3">${br.decision === "COOLDOWN" ? "Cooling off" : "Trading halted"} — ${esc(br.rules.map((r) => r.message).join("; ") || SC.Engine.day.locked)}</div>`;
      if (ch) {
        $("#exp", v).innerHTML = ch.expiries.map((e) => `<option value="${e}" ${e === ch.current ? "selected" : ""}>${e}${e === C.ist(C.nowSec()).date ? " (today)" : ""}</option>`).join("");
        $("#srcLine", v).innerHTML = sourceLine(ch) + (ch.note ? `<div class="muted small">${esc(ch.note)}</div>` : "");
        const rows = SC.chainRows(st.name), maxOi = Math.max(1, ...rows.map((r) => Math.max(r.CE.oi || 0, r.PE.oi || 0)));
        const atm = rows.reduce((b, r) => (Math.abs(r.strike - u.spot) < Math.abs(b.strike - u.spot) ? r : b), rows[0] || { strike: 0 });
        $("#chain", v).innerHTML = `<tr><th style="text-align:left">CALL · OI</th><th style="text-align:right">LTP</th><th style="text-align:center">Strike</th><th style="text-align:left">LTP</th><th style="text-align:right">OI · PUT</th></tr>` +
          rows.map((r) => {
            const itmC = r.strike < u.spot, itmP = r.strike > u.spot;
            const bar = (x, side) => x ? `<i style="display:block;height:4px;border-radius:2px;background:${side === "c" ? "var(--red)" : "var(--green)"};width:${Math.round((x / maxOi) * 100)}%;${side === "c" ? "" : "margin-left:auto"}"></i>` : "";
            return `<tr class="${r.strike === atm.strike ? "atmrow" : ""}">
              <td class="${itmC ? "itm" : ""}" style="text-align:left">${oi(r.CE.oi)}${r.CE.oiChg ? `<div class="small ${cls(r.CE.oiChg)}">${(r.CE.oiChg < 0 ? "−" : "+") + oi(Math.abs(r.CE.oiChg))}</div>` : ""}${bar(r.CE.oi, "c")}</td>
              <td class="pick ${itmC ? "itm" : ""} ${st.token === r.CE.token ? "sel" : ""}" data-tok="${r.CE.token}">${n2(r.CE.ltp)}</td>
              <td style="text-align:center;font-weight:800" class="${r.strike === atm.strike ? "warn" : "muted"}">${r.strike}</td>
              <td class="pick ${itmP ? "itm" : ""} ${st.token === r.PE.token ? "sel" : ""}" data-tok="${r.PE.token}" style="text-align:left">${n2(r.PE.ltp)}</td>
              <td class="${itmP ? "itm" : ""}">${oi(r.PE.oi)}${r.PE.oiChg ? `<div class="small ${cls(r.PE.oiChg)}">${(r.PE.oiChg < 0 ? "−" : "+") + oi(Math.abs(r.PE.oiChg))}</div>` : ""}${bar(r.PE.oi, "p")}</td></tr>`;
          }).join("");
        $("#chain", v).querySelectorAll("[data-tok]").forEach((td) => (td.onclick = () => { st.token = td.dataset.tok; st.slPts = ""; st.tgtPts = ""; paint(); setTimeout(() => { const t = $("#ticket", v); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50); }));
      }
      ticket(); positions();
    }
    function ticket() {
      const box = $("#ticket", v), o = st.token && SC.M.opts[st.token];
      if (!o) { box.innerHTML = `<div class="card muted">Tap a call or put premium in the chain to open the order ticket.</div>`; return; }
      const sl = +st.slPts || 0, tg = +st.tgtPts || 0;
      const g = SC.Hub.greeks(o.token), sz = SC.Hub.sizing(o.token, sl, tg);
      let gate = null; try { gate = sl > 0 ? SC.Hub.gate({ token: o.token, side: st.side, lots: st.lots, slPts: sl, tgtPts: tg, rulesAck: st.rulesAck }) : null; } catch (e) { gate = null; }
      const D = { GO: ["GO", "up"], REVIEW: ["REVIEW", "warn"], NO_GO: ["NO GO", "down"] };
      const rules = SC.store.get("rules", []);
      box.innerHTML = `<div class="card step ${gate ? (gate.decision === "GO" ? "done" : gate.decision === "NO_GO" ? "bad" : "wait") : "wait"}">
        <div class="row" style="align-items:center"><div><b style="font-size:19px">${esc(o.symbol)}</b><div class="muted small">LTP ₹${n2(o.ltp)} · lot ${o.lot}${g ? ` · Δ ${g.delta} · IV ${g.iv == null ? "–" : g.iv + "%"} · θ ${g.theta}/day · ${g.dte < 1 ? Math.round(g.dte * 24) + " h" : g.dte.toFixed(1) + " d"} left` : ""}</div></div>
          <div class="btns" style="margin:0;justify-content:flex-end"><button class="b sm ${st.side === "BUY" ? "pri" : ""}" data-side="BUY">BUY</button><button class="b sm ${st.side === "SELL" ? "danger" : ""}" data-side="SELL">SELL</button></div></div>
        <div class="row">
          <div><label>Lots (max ${SC.Engine.risk.maxLotsPerOrder})</label><input id="lots" type="number" min="1" value="${st.lots}"></div>
          <div><label>Stop (premium pts)</label><input id="sl" type="number" step="0.5" value="${esc(st.slPts)}" placeholder="e.g. 8"></div>
          <div><label>Target (pts)</label><input id="tg" type="number" step="0.5" value="${esc(st.tgtPts)}" placeholder="e.g. 12"></div></div>
        <label class="chk"><input type="checkbox" id="trail" ${st.trail ? "checked" : ""}> Trail the stop by the same points</label>
        <div class="small muted">${sz.lots != null ? `Size: <b class="${sz.lots === 0 ? "down" : ""}">${sz.lots} lot${sz.lots === 1 ? "" : "s"}</b> · ${esc(sz.reason)}${sz.regimeNote ? " · " + esc(sz.regimeNote) : ""}` : esc(sz.reason)}${sz.warning ? ` · <span class="warn">${esc(sz.warning)}</span>` : ""}</div>
        <div class="btns" style="margin-top:6px">${(sz.regimeLots || sz.lots) > 0 && (sz.regimeLots || sz.lots) !== st.lots ? `<button class="b sm" id="useLots">Use ${sz.regimeLots || sz.lots} lot(s)</button>` : ""}${sz.suggestedSlPts ? `<button class="b sm" id="atrStop">ATR stop ${sz.suggestedSlPts} / target ${sz.suggestedTgtPts}</button>` : ""}</div>
        ${gate ? `<div style="margin-top:10px"><b class="${D[gate.decision][1]}">${D[gate.decision][0]}</b> <span class="small">${esc(gate.summary)}</span>
          ${gate.checks.map((c) => `<div class="check"><span class="i ${c.status === "block" ? "down" : c.status === "warn" ? "warn" : "up"}">${c.status === "block" ? "✖" : c.status === "warn" ? "!" : "✔"}</span><div class="small"><b>${esc(c.label)}</b> — ${esc(c.detail)}</div></div>`).join("")}</div>` : ""}
        ${rules.length && SC.Engine.risk.requireRuleCheck ? `<div class="small" style="margin-top:6px">${rules.map((r) => "• " + esc(r)).join("<br>")}</div><label class="chk"><input type="checkbox" id="rack" ${st.rulesAck ? "checked" : ""}> I'm following my rules on this trade</label>` : ""}
        <div class="btns"><button class="b pri" id="place" ${gate && gate.decision === "NO_GO" ? "disabled" : ""}>${gate && gate.decision === "REVIEW" ? "Place paper order anyway" : "Place paper order"}</button><button class="b" id="cancelTk">Close ticket</button></div></div>`;
      box.querySelectorAll("[data-side]").forEach((b) => (b.onclick = () => { st.side = b.dataset.side; ticket(); }));
      const upd = () => { st.lots = Math.max(1, Math.round(+$("#lots", box).value || 1)); st.slPts = $("#sl", box).value; st.tgtPts = $("#tg", box).value; st.trail = $("#trail", box).checked; const r = $("#rack", box); if (r) st.rulesAck = r.checked; };
      ["#lots", "#sl", "#tg"].forEach((s) => ($(s, box).onchange = () => { upd(); setTimeout(ticket, 0); }));
      $("#trail", box).onchange = upd; const rk = $("#rack", box); if (rk) rk.onchange = () => { upd(); setTimeout(ticket, 0); };
      const ul = $("#useLots", box); if (ul) ul.onclick = () => { st.lots = sz.regimeLots || sz.lots; ticket(); };
      const as = $("#atrStop", box); if (as) as.onclick = () => { st.slPts = String(sz.suggestedSlPts); st.tgtPts = String(sz.suggestedTgtPts); ticket(); };
      $("#cancelTk", box).onclick = () => { st.token = null; ticket(); };
      $("#place", box).onclick = () => {
        upd();
        try {
          SC.Engine.enter({ token: o.token, side: st.side, lots: st.lots, slPts: +st.slPts, tgtPts: +st.tgtPts || 0, trail: st.trail, rulesAck: st.rulesAck, ack: gate && gate.decision === "REVIEW" });
          A.toast("Paper order placed"); A.askNotify(); st.token = null; paint();
        } catch (e) { A.toast(e.message, 5000); }
      };
    }
    function positions() {
      const list = SC.Engine.trades.slice().reverse().filter((t) => t.state !== "CANCELLED" || Date.now() - t.createdAt < 600000).slice(0, 12);
      $("#pos", v).innerHTML = list.map((t) => {
        const ltp = SC.Engine.ltp(t), un = t.state === "OPEN" ? SC.Engine.unreal(t) : t.pnl;
        return `<div class="item" style="border-color:${t.state === "OPEN" ? (un >= 0 ? "var(--green)" : "var(--red)") : "var(--line)"}"><div class="top"><b>${esc(t.side)} ${esc(t.symbol)} · ${t.qty}</b><b class="${cls(un)}">${t.state === "PENDING" ? "pending" : t.state === "CANCELLED" ? "cancelled" : inr(un)}</b></div>
          <div class="muted small">${t.entry ? "in ₹" + n2(t.entry) : "limit ₹" + n2(t.limit)} · LTP ₹${n2(ltp)}${t.sl ? " · stop ₹" + n2(t.sl) : ""}${t.tgt ? " · target ₹" + n2(t.tgt) : ""}${t.state === "CLOSED" ? " · " + esc(t.exitReason) + " @ ₹" + n2(t.exit) + " (charges ₹" + n2(t.charges) + ")" : ""}${t.reason ? " · " + esc(t.reason) : ""}</div>
          ${t.state === "OPEN" || t.state === "PENDING" ? `<div class="btns"><button class="b sm danger" data-x="${t.id}">${t.state === "PENDING" ? "Cancel" : "Exit now"}</button>${t.state === "OPEN" ? `<button class="b sm" data-cost="${t.id}">Stop to cost</button>` : ""}</div>` : ""}</div>`;
      }).join("") || `<div class="muted">No scalps yet today.</div>`;
      $("#pos", v).querySelectorAll("[data-x]").forEach((b) => (b.onclick = () => { SC.Engine.exit(b.dataset.x, "MANUAL"); paint(); }));
      $("#pos", v).querySelectorAll("[data-cost]").forEach((b) => (b.onclick = () => { try { SC.Engine.moveToCost(b.dataset.cost); paint(); } catch (e) { A.toast(e.message); } }));
    }
    load(true);
    clearInterval(st.timer);
    st.timer = setInterval(() => {
      if (A.current() !== "scalp") { clearInterval(st.timer); return; }
      const ms = C.marketStatus(null, A.extraHolidays());
      if (ms.open || SC.Engine.open().length) load(false);
    }, 5000);
  };

  // ============================================================ MARKET READ (ScalpDesk AI tab)
  A.views.market = (v) => {
    v.innerHTML = `<h1>Market Read</h1>${idxChips()}<div id="mr"><div class="card muted">Reading the market…</div></div>`;
    v.querySelectorAll("[data-idx]").forEach((b) => (b.onclick = () => { st.name = b.dataset.idx; save(); A.render(); }));
    (async () => {
      await SC.refresh(st.name, { chain: true });
      await SC.refreshSlow(st.name);
      if (A.current() !== "market") return;
      paint();
    })();
    function bar(score) { const x = Math.round(50 + score / 2); return `<div class="bar" style="position:relative;margin:8px 0"><i style="width:50%;background:#3a1717"></i><i style="width:50%;background:#123d25"></i><b style="position:absolute;top:-4px;left:calc(${x}% - 7px);width:14px;height:18px;border-radius:5px;background:#fff"></b></div>`; }
    function paint() {
      const sn = SC.snapshot(st.name); if (!sn) { $("#mr", v).innerHTML = `<div class="card down">${esc(SC.M.err.refresh || "No data")}</div>`; return; }
      const rv = SC.ruleView(sn), reg = SC.Hub.regime(st.name), b = SC.M.breadth[st.name] || SC.M.breadth.NIFTY, vol = SC.Hub.vol(st.name), plans = SC.Hub.plans(st.name);
      const tr = SC.Engine.trackStats(), key = SC.store.get("aiKey", "");
      const POST = { NEW_ENTRIES_ALLOWED: ["Entries allowed", "up"], REDUCED_SIZE: ["Reduce size", "warn"], STAND_ASIDE: ["Stand aside", "down"] };
      $("#mr", v).innerHTML = `
        <div class="card"><div class="muted small">${esc(SC.UNDER[st.name].label)} ${sn.spot.toLocaleString("en-IN")} · next 15–60 min</div>
          <div class="verdict ${rv.bias.indexOf("bull") >= 0 ? "up" : rv.bias.indexOf("bear") >= 0 ? "down" : ""}">${esc(rv.headline)}</div>${bar(sn.composite.score)}
          <div class="small">Confidence ${rv.confidence}% · ${esc(rv.summary)}</div>
          ${rv.drivers.map((d) => `<div class="check"><span class="i ${d.effect === "bullish" ? "up" : d.effect === "bearish" ? "down" : "muted"}">${d.effect === "bullish" ? "▲" : d.effect === "bearish" ? "▼" : "•"}</span><div class="small"><b>${esc(d.factor)}</b> — ${esc(d.note)}</div></div>`).join("")}
          <p class="small"><b>Support</b> ${rv.levels.support.map((x) => Math.round(x)).join(" · ") || "—"} &nbsp; <b>Resistance</b> ${rv.levels.resistance.map((x) => Math.round(x)).join(" · ") || "—"}</p>
          <p class="small up">▲ ${esc(rv.scenarios.bullish)}</p><p class="small down">▼ ${esc(rv.scenarios.bearish)}</p>
          ${rv.cautions.map((c) => `<p class="small warn">⚠ ${esc(c)}</p>`).join("")}
          <div class="muted small">Track record of these calls: ${tr.r15.n ? tr.r15.hit + "% right after 15 min (" + tr.r15.n + ")" : "building…"}${tr.r30.n ? " · " + tr.r30.hit + "% after 30 min" : ""}</div></div>
        <div class="card"><h3>AI written outlook</h3>${key ? `<div class="btns" style="margin-top:0"><button class="b pri" id="ai">Ask Claude for the read</button></div><div class="row"><div><input id="aiq" placeholder="Or ask a question about this market"></div></div><div id="aiOut" class="small" style="white-space:pre-wrap;margin-top:8px"></div>` : `<p class="small muted">Add your own Anthropic API key in Rules &amp; Settings → Scalp to get a written outlook from Claude. The rule-based read above works without it.</p>`}</div>
        <div class="card"><h3>Regime & posture</h3>${reg.ready ? `<div class="row" style="align-items:center"><b style="font-size:20px">${esc(reg.label)}</b><span class="tag ${POST[reg.posture][1] === "up" ? "g" : POST[reg.posture][1] === "down" ? "r" : "y"}">${POST[reg.posture][0]} · ${Math.round(reg.sizeMult * 100)}% size</span></div><p class="small">${esc(reg.style)}</p>${reg.evidence.map((e) => `<div class="small muted">• ${esc(e)}</div>`).join("")}` : `<p class="muted small">${esc(reg.reason)}</p>`}</div>
        <div class="card"><h3>Breakout plans</h3>${plans.ready ? plans.plans.slice(0, 4).map((p) => `<div class="item" style="margin:6px 0"><div class="top"><b>${p.direction === "long" ? "▲ Long (calls)" : "▼ Short (puts)"} · ${esc(p.setup)}</b><span class="tag ${p.status === "TRIGGERED" ? "g" : p.status === "WAITING" ? "" : "y"}">${p.status}</span></div>
          <div class="small">Trigger ${p.trigger} · stop ${p.stop} · target ${p.target1} / ${p.target2} (index)</div>${p.option ? `<div class="small muted">${esc(p.option.symbol)} ₹${n2(p.option.ltp)} · stop ${p.option.slPts} pts · target ${p.option.tgtPts} pts${p.option.sizing && p.option.sizing.lots != null ? " · " + p.option.sizing.lots + " lot(s)" : ""}</div><div class="btns"><button class="b sm" data-plan="${esc(p.option.token)}" data-sl="${p.option.slPts}" data-tg="${p.option.tgtPts}">Open ticket</button></div>` : ""}<div class="small muted">${esc(p.note)}</div></div>`).join("") : `<p class="muted small">${esc(plans.reason || "")}</p>`}</div>
        <div class="card"><h3>Volatility</h3>${vol.ready ? `<p class="small">ATM IV <b>${vol.atmIv}%</b> · expected move today ±${vol.expectedMoveToday} pts · to expiry ±${vol.expectedMoveExpiry} pts · skew ${vol.skew == null ? "—" : vol.skew} (${esc(vol.skewNote || "")})</p>` : `<p class="muted small">Needs option premiums.</p>`}</div>
        <div class="card"><h3>Breadth${b && b.name ? " — " + esc(b.name) : ""}</h3>${b && b.ready ? `<p class="small"><b class="up">${b.advances} up</b> · <b class="down">${b.declines} down</b> · A/D ${b.adRatio} · heavyweights ${pct(b.heavyAvgPct)} vs rest ${pct(b.restAvgPct)}</p><p class="small">${esc(b.note || "")}</p><p class="small muted">Leaders: ${b.leaders.map((x) => esc(x.symbol) + " " + pct(x.chgPct)).join(", ")}<br>Laggards: ${b.laggards.map((x) => esc(x.symbol) + " " + pct(x.chgPct)).join(", ")}</p>` : `<p class="muted small">${esc((b && b.reason) || "Loading constituents…")}</p>`}</div>
        <div class="card"><h3>Global cues ${SC.M.global ? `<span class="${cls(SC.M.global.score)}">${SC.M.global.score > 0 ? "+" : ""}${SC.M.global.score}</span>` : ""}</h3><table>${(SC.M.global ? SC.M.global.items : []).map((g) => `<tr><td>${esc(g.name)}</td><td>${g.na ? `<span class="muted small">${esc(g.na)}</span>` : (g.price == null ? "" : g.price.toLocaleString("en-IN"))}</td><td class="${g.na ? "" : cls(g.effect)}">${g.na ? "" : pct(g.changePct)}</td></tr>`).join("")}</table><p class="muted small">Green = good for Nifty (e.g. crude or the dollar falling).</p></div>
        <div class="card"><h3>Headlines ${SC.M.news ? `<span class="${cls(SC.M.news.score)}">${SC.M.news.score > 0 ? "+" : ""}${SC.M.news.score}</span>` : ""}</h3>${(SC.M.news ? SC.M.news.items.slice(0, 10) : []).map((n) => `<div class="small" style="margin:6px 0"><span class="${n.sentiment > 0 ? "up" : n.sentiment < 0 ? "down" : "muted"}">${n.sentiment > 0 ? "▲" : n.sentiment < 0 ? "▼" : "•"}</span> <a href="${esc(n.link)}" target="_blank" rel="noopener" style="color:var(--text)">${esc(n.title)}</a> <span class="muted">· ${esc(n.source)}</span></div>`).join("") || `<p class="muted small">No headlines.</p>`}</div>
        <div class="card"><h3>Event calendar</h3>${SC.Events.all().slice(0, 10).map((e) => `<div class="small" style="margin:4px 0"><b class="${e.impact === "high" ? "down" : "warn"}">${e.impact === "high" ? "●" : "○"}</b> ${new Date(Date.parse(e.at) + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} IST — ${esc(e.title)}${e.custom ? ` <a href="#" data-evdel="${e.id}" class="down">remove</a>` : ""}</div>`).join("")}
          <div class="row"><div><input id="evAt" placeholder="2026-12-11 19:00"></div><div style="flex:2"><input id="evT" placeholder="Event (e.g. US CPI)"></div></div><div class="btns"><button class="b sm" id="evAdd">Add high-impact event</button></div></div>
        <div class="note small">Not investment advice. The read weighs the chart, option chain, global cues and headlines by fixed rules; it is a probability, not a prediction.</div>`;
      v.querySelectorAll("[data-plan]").forEach((b) => (b.onclick = () => { st.token = b.dataset.plan; st.slPts = b.dataset.sl; st.tgtPts = b.dataset.tg; st.side = "BUY"; A.go("scalp"); }));
      v.querySelectorAll("[data-evdel]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); SC.Events.remove(a.dataset.evdel); paint(); }));
      $("#evAdd", v).onclick = () => { try { SC.Events.add($("#evAt", v).value.replace(" ", "T") + ":00+05:30", $("#evT", v).value, "high"); paint(); } catch (e) { A.toast(e.message); } };
      const ai = $("#ai", v);
      if (ai) ai.onclick = async () => {
        $("#aiOut", v).textContent = "Asking Claude…";
        try { $("#aiOut", v).textContent = await SC.aiRead(st.name, key, $("#aiq", v).value.trim()); }
        catch (e) { $("#aiOut", v).textContent = "Could not get the AI read: " + e.message; }
      };
    }
  };

  // ============================================================ settings block (inside Rules & Settings)
  A.scalpSettings = (box) => {
    const r = SC.Engine.risk, lots = SC.LOTS();
    const F = (k, label, unit) => `<div><label>${label}${unit ? " (" + unit + ")" : ""}</label><input data-sk="${k}" type="number" step="any" value="${r[k]}"></div>`;
    const SEL = (k, label) => `<div><label>${label}</label><select data-sk="${k}">${["off", "warn", "block"].map((x) => `<option ${r[k] === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>`;
    box.innerHTML = `<h3>Scalp desk (index options)</h3>
      <p class="small muted">The daily loss limit above covers scalps too. Tightening applies now; loosening a rule after today's first scalp waits until tomorrow.</p>
      <div class="row">${F("capital", "Scalp capital", "₹")}${F("riskPerTradePct", "Risk per trade", "%")}${F("maxRiskPerTrade", "Max risk per trade", "₹")}${F("maxLotsPerOrder", "Max lots per order")}</div>
      <div class="row">${F("maxTradesPerDay", "Max scalps per day")}${F("maxOpenTrades", "Max open at once")}${F("maxConsecLosses", "Pause after losses in a row")}${F("cooldownMin", "…for minutes")}</div>
      <div class="row">${F("maxDailyProfit", "Lock after profit", "₹, 0 = off")}${F("giveBackPct", "Give-back lock", "% of peak")}${F("giveBackMinPeak", "…once peak reaches", "₹")}${F("weeklyLossLimit", "Weekly loss limit", "₹")}${F("monthlyLossLimit", "Monthly loss limit", "₹")}</div>
      <div class="row">${F("minRR", "Minimum reward : risk")}${F("revengeMin", "Revenge cooldown", "min")}${F("eventBlackoutMin", "Event blackout", "± min")}${F("expiryLastMin", "Expiry-day cut-off", "min")}</div>
      <div class="row">${SEL("againstBias", "Trading against the market read")}${SEL("regimeGate", "Regime says stand aside")}</div>
      <label class="chk"><input type="checkbox" data-sk="autoFlatten" ${r.autoFlatten ? "checked" : ""}> Exit open scalps when a daily limit is hit</label>
      <label class="chk"><input type="checkbox" data-sk="requireRuleCheck" ${r.requireRuleCheck ? "checked" : ""}> Ask me to confirm my written rules before each scalp</label>
      <label>My written rules (one per line)</label><textarea id="myRules" rows="3">${esc(SC.store.get("rules", []).join("\n"))}</textarea>
      <h3>Lot sizes</h3><div class="row">${Object.keys(lots).map((k) => `<div><label>${k}</label><input data-lot="${k}" type="number" value="${lots[k]}"></div>`).join("")}</div>
      <h3>AI outlook (optional)</h3><label>Your Anthropic API key — stays on this device, sent only to Anthropic</label><input id="aiKey" type="password" value="${esc(SC.store.get("aiKey", ""))}" autocomplete="off">
      ${SC.Engine.pending ? `<p class="small warn">Waiting until tomorrow: ${esc(Object.keys(SC.Engine.pending).join(", "))}</p>` : ""}
      <div class="btns"><button class="b pri" id="scSave">Save scalp settings</button></div>`;
    $("#scSave", box).onclick = () => {
      const inp = {};
      box.querySelectorAll("[data-sk]").forEach((el) => (inp[el.dataset.sk] = el.type === "checkbox" ? el.checked : el.tagName === "SELECT" ? el.value : +el.value));
      try {
        const later = SC.Engine.updateRisk(inp);
        const lt = {}; box.querySelectorAll("[data-lot]").forEach((el) => { if (+el.value > 0) lt[el.dataset.lot] = +el.value; }); SC.store.set("lots", lt);
        SC.store.set("rules", $("#myRules", box).value.split("\n").map((x) => x.trim()).filter(Boolean));
        SC.store.set("aiKey", $("#aiKey", box).value.trim());
        A.toast(Object.keys(later).length ? "Saved. Looser rules start tomorrow: " + Object.keys(later).join(", ") : "Scalp settings saved", 4000);
      } catch (e) { A.toast(e.message); }
    };
  };
})();
