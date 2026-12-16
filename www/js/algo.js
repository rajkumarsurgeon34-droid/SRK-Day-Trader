/* SRK Day Trader — Algo lab engine. ShazVerse Technologies.
   Three option algos, one engine for both the backtest and paper trading:
     straddle  — 9:20 short ATM straddle, stop-loss on each leg
     orb       — opening-range breakout: buy ATM CE / PE on a close outside the range
     trend     — EMA cross + VWAP + Supertrend: buy ATM CE / PE with the trend
   Signals come from real index / stock candles. Option premiums are MODELLED with
   Black-Scholes from India VIX (or the stock's own volatility), because prices of
   expired option contracts are not available for free. Slippage and Indian F&O
   charges (brokerage, STT, exchange, SEBI, stamp duty, GST) are taken off every trade.
   Pure functions, no network: the UI (algo-ui.js) fetches the candles.            */
(function (root) {
  "use strict";
  const IST = 19800000, OPEN = 555;   // 09:15 in minutes
  // optional LSTM AI signal (www/js/ai.js) — used only when cfg.aiFilter is on and a model is passed in
  const AIM = root.SRKAI || (typeof require !== "undefined" ? (() => { try { return require("./ai.js"); } catch (e) { return null; } })() : null);

  const stamp = (t) => { const d = new Date(t + IST); return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
  const hm = (s) => { const m = /^(\d{1,2}):(\d{2})/.exec(s || ""); return m ? +m[1] * 60 + +m[2] : null; };
  const clock = (min) => { const h = Math.floor(min / 60), m = min % 60; return ((h + 11) % 12 + 1) + ":" + String(m).padStart(2, "0") + (h < 12 ? " AM" : " PM"); };
  const r05 = (x) => Math.max(0.05, Math.round(x * 20) / 20);

  // ------------------------------------------------------------ instruments
  const INSTR = {
    NIFTY: { label: "Nifty 50", step: 50, lot: 65, expiry: "weekly", dow: 2, ivMult: 1, y: "^NSEI" },
    BANKNIFTY: { label: "Bank Nifty", step: 100, lot: 30, expiry: "monthly", dow: 2, ivMult: 1.2, y: "^NSEBANK" },
    SENSEX: { label: "Sensex", step: 100, lot: 20, expiry: "weekly", dow: 4, ivMult: 1, y: "^BSESN" },
  };
  function stockStep(p) { return p < 100 ? 1 : p < 250 ? 2.5 : p < 500 ? 5 : p < 1000 ? 10 : p < 2500 ? 20 : p < 5000 ? 50 : 100; }
  function instrument(cfg) {
    if (INSTR[cfg.inst]) return Object.assign({ key: cfg.inst }, INSTR[cfg.inst], cfg.lotSize ? { lot: +cfg.lotSize } : {});
    return { key: cfg.inst, label: cfg.inst, step: +cfg.strikeStep || 0, lot: +cfg.lotSize || 1, expiry: "monthly", dow: 2, ivMult: 1, stock: true };
  }
  // next expiry on or after `date` (today's rules: Nifty weekly Tue, Sensex weekly Thu, the rest monthly last Tue)
  function expiryFor(date, ins) {
    const d0 = new Date(date + "T00:00:00Z");
    for (let i = 0; i < 70; i++) {
      const d = new Date(d0.getTime() + i * 864e5);
      if (d.getUTCDay() !== ins.dow) continue;
      if (ins.expiry === "weekly") return d.toISOString().slice(0, 10);
      const nx = new Date(d.getTime() + 7 * 864e5);
      if (nx.getUTCMonth() !== d.getUTCMonth()) return d.toISOString().slice(0, 10);
    }
    return date;
  }
  function years(date, min, exp) {
    const days = (Date.parse(exp) - Date.parse(date)) / 864e5;
    return Math.max(15 / 525600, (days * 1440 + Math.max(0, 930 - min)) / 525600);
  }

  // ------------------------------------------------------------ Black-Scholes
  function ncdf(x) {   // Abramowitz-Stegun
    const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - p : p;
  }
  function bs(type, S, K, T, v, r) {
    r = r == null ? 0.065 : r;
    if (!(T > 0) || !(v > 0)) return Math.max(0, type === "CE" ? S - K : K - S);
    const sq = v * Math.sqrt(T), d1 = (Math.log(S / K) + (r + v * v / 2) * T) / sq, d2 = d1 - sq;
    return type === "CE" ? S * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d2) : K * Math.exp(-r * T) * ncdf(-d2) - S * ncdf(-d1);
  }

  // ------------------------------------------------------------ indicators
  function ema(vals, n) {
    const k = 2 / (n + 1), out = new Array(vals.length); let e = null;
    for (let i = 0; i < vals.length; i++) { e = e == null ? vals[i] : vals[i] * k + e * (1 - k); out[i] = e; }
    return out;
  }
  function supertrend(bars, n, mult) {
    const dir = new Array(bars.length), line = new Array(bars.length);
    let atr = null, ub = null, lb = null, d = 1;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i], pc = i ? bars[i - 1].c : b.c;
      const tr = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
      atr = atr == null ? tr : (atr * (n - 1) + tr) / n;
      const mid = (b.h + b.l) / 2, bu = mid + mult * atr, bl = mid - mult * atr;
      ub = ub == null || bu < ub || pc > ub ? bu : ub;
      lb = lb == null || bl > lb || pc < lb ? bl : lb;
      if (d === 1 && b.c < lb) d = -1; else if (d === -1 && b.c > ub) d = 1;
      dir[i] = d; line[i] = d === 1 ? lb : ub;
    }
    return { dir, line };
  }
  // session VWAP; index candles carry no volume, so those use an equal-weight typical-price average
  function vwap(bars, days) {
    const out = new Array(bars.length); let pv = 0, vv = 0, day = null;
    for (let i = 0; i < bars.length; i++) {
      if (days[i] !== day) { day = days[i]; pv = 0; vv = 0; }
      const w = bars[i].v > 0 ? bars[i].v : 1, tp = (bars[i].h + bars[i].l + bars[i].c) / 3;
      pv += tp * w; vv += w; out[i] = pv / vv;
    }
    return out;
  }

  // ------------------------------------------------------------ costs
  function charges(qty, buyPx, sellPx, perOrder) {
    const flat = perOrder == null ? 20 : +perOrder, bt = qty * buyPx, st = qty * sellPx, to = bt + st;
    const brk = 2 * flat, stt = st * 0.0015, exch = to * 0.0003503, sebi = to * 0.000001, stamp = bt * 0.00003;
    return +(brk + stt + exch + sebi + stamp + 0.18 * (brk + exch + sebi)).toFixed(2);
  }

  // ------------------------------------------------------------ strategies
  const STRATS = {
    straddle: { label: "9:20 short straddle", short: true,
      defaults: { entryTime: "09:20", slPct: 25, exitTime: "15:15", slToCost: true, combinedSl: false },
      help: "Sells the ATM call and put at the entry time. Each leg has its own stop-loss (% above its sell price). Optional: when one leg is stopped, move the other leg's stop to its cost. Or tick the combined stop-loss: both legs exit together only when call + put together are worth the stop-loss % more than you sold them for — a move that reverses no longer stops out both legs." },
    orb: { label: "Opening range breakout",
      defaults: { orMinutes: 15, slPct: 30, tgtPct: 60, lastEntry: "14:30", exitTime: "15:15", maxTrades: 1 },
      help: "Marks the high and low of the first minutes. A candle closing above the high buys the ATM call; below the low buys the ATM put. Stop and target are % of the premium paid." },
    trend: { label: "EMA / VWAP + Supertrend",
      defaults: { fast: 9, slow: 21, stPeriod: 10, stMult: 3, slPct: 30, tgtPct: 60, startTime: "09:30", lastEntry: "14:30", exitTime: "15:15", maxTrades: 2 },
      help: "Buys the ATM call when price is above VWAP, the fast EMA is above the slow EMA and Supertrend is green — at the moment one of them turns. The put on the opposite. Exits on a Supertrend flip, stop, target or the exit time." },
  };

  // prepare candles once: sort, stamp, indicators, per-day volatility
  function prepare(bars, opts) {
    opts = opts || {};
    const B = bars.slice().sort((a, b) => a.t - b.t).map((b) => Object.assign({}, b, stamp(b.t)))
      .filter((b) => b.min >= OPEN && b.min < 930);
    const interval = (() => { for (let i = 1; i < B.length; i++) if (B[i].date === B[i - 1].date) return B[i].min - B[i - 1].min; return 5; })();
    const days = B.map((b) => b.date);
    const closes = B.map((b) => b.c);
    const p = opts.params || {};
    const st = supertrend(B, +p.stPeriod || 10, +p.stMult || 3);
    const ind = { emaF: ema(closes, +p.fast || 9), emaS: ema(closes, +p.slow || 21), stDir: st.dir, stLine: st.line, vwap: vwap(B, days) };
    // daily close series → 20-day historical volatility known before each day opens
    const dayList = [], dayClose = {};
    B.forEach((b) => { if (!(b.date in dayClose)) dayList.push(b.date); dayClose[b.date] = b.c; });
    const hv = {};
    dayList.forEach((d, i) => {
      const w = dayList.slice(Math.max(0, i - 21), i).map((x) => dayClose[x]);
      if (w.length < 6) return;
      const rets = w.slice(1).map((c, k) => Math.log(c / w[k])), m = rets.reduce((a, x) => a + x, 0) / rets.length;
      hv[d] = Math.sqrt(rets.reduce((a, x) => a + (x - m) * (x - m), 0) / (rets.length - 1) * 252);
    });
    const byDay = {};
    B.forEach((b, i) => { (byDay[b.date] = byDay[b.date] || []).push(i); });
    const aiAt = opts.ai && AIM && opts.ai.interval === interval ? AIM.predictor(opts.ai, B) : null;
    return { B, interval, ind, dayList, byDay, hv, aiAt, aiModel: aiAt ? opts.ai : null };
  }

  // volatility for one day: yesterday's India VIX close (no look-ahead), else the stock's own 20-day vol × 1.1
  function ivFor(date, P, ins, vixPrev) {
    if (!ins.stock && vixPrev && vixPrev[date]) return (vixPrev[date] / 100) * ins.ivMult;
    if (P.hv[date]) return Math.max(0.08, P.hv[date] * 1.1);
    return ins.stock ? 0.3 : 0.14 * ins.ivMult;
  }

  // run ONE trading day. Returns { trades, open } — trades closed that day, and legs still open (paper trading mid-day).
  function runDay(P, date, cfg, ctx) {
    const ins = ctx.ins, s = Object.assign({}, STRATS[cfg.strategy].defaults, cfg.params || {});
    const idx = P.byDay[date] || [], B = P.B, I = P.ind, iv = ctx.iv, exp = expiryFor(date, ins);
    const step = ins.step || stockStep(B[idx[0]] ? B[idx[0]].o : 100);
    const qty = Math.max(1, +cfg.lots || 1) * ins.lot, slip = (+cfg.slipPct || 0) / 100;
    const prem = (type, spot, K, min) => bs(type, spot, K, years(date, min, exp), iv);
    const trades = [], open = [];
    let pos = null, count = 0, aiSkipped = 0, aiVetoDay = false, entryAi = null;
    // AI filter: a buy needs the model to agree on direction; the short straddle is skipped when it expects a big move
    const aiAt = cfg.aiFilter && P.aiAt ? P.aiAt : null, aiConf = (cfg.aiConf == null || cfg.aiConf === "" ? 45 : +cfg.aiConf) / 100;
    const aiAgrees = (i, want) => {
      if (!aiAt) return true;
      const p = aiAt(i); entryAi = p;
      const ok = p && (want === "up" ? p[2] >= aiConf && p[2] > p[0] : want === "down" ? p[0] >= aiConf && p[0] > p[2] : !(p[0] >= aiConf || p[2] >= aiConf));   // no opinion yet (first 2 hours of data) = no trade
      if (!ok) aiSkipped++;
      return ok;
    };
    const end = (b) => b.min + P.interval;   // a candle is acted on when it closes
    const exitT = hm(s.exitTime) || 915, lastE = hm(s.lastEntry) || 870;

    function openLegs(legs, b, tag) {
      pos = { tag, entryMin: end(b), spot: b.c, legs: legs.map((l) => {
        const px = r05(prem(l.type, b.c, l.strike, end(b)));
        const fill = r05(l.side === "SELL" ? px * (1 - slip) : px * (1 + slip));
        return { type: l.type, strike: l.strike, side: l.side, entry: fill, model: px,
          sl: l.side === "SELL" ? r05(px * (1 + s.slPct / 100)) : r05(px * (1 - s.slPct / 100)),
          tgt: l.side === "BUY" && s.tgtPct ? r05(px * (1 + s.tgtPct / 100)) : null, exit: null };
      }) };
      if (entryAi) pos.ai = entryAi.map((x) => Math.round(x * 100));
      if (cfg.strategy === "straddle" && s.combinedSl) pos.comboStop = r05(pos.legs.reduce((a, l) => a + l.model, 0) * (1 + s.slPct / 100));
      count++;
    }
    function closeLeg(l, px, min, reason) {
      l.exit = r05(l.side === "SELL" ? px * (1 + slip) : Math.max(0.05, px * (1 - slip)));
      l.exitMin = min; l.reason = reason;
    }
    function finish() {
      let gross = 0, cost = 0;
      pos.legs.forEach((l) => {
        const g = (l.side === "SELL" ? l.entry - l.exit : l.exit - l.entry) * qty;
        l.pnl = Math.round(g * 100) / 100; gross += g;
        cost += charges(qty, l.side === "SELL" ? l.exit : l.entry, l.side === "SELL" ? l.entry : l.exit, cfg.brokerage);
      });
      trades.push({ id: date + "-" + cfg.strategy + "-" + count, date, strategy: cfg.strategy, tag: pos.tag, entryMin: pos.entryMin,
        exitMin: Math.max.apply(null, pos.legs.map((l) => l.exitMin)), spot: pos.spot, expiry: exp, qty, legs: pos.legs, ai: pos.ai || null,
        gross: Math.round(gross * 100) / 100, charges: Math.round(cost * 100) / 100, pnl: Math.round((gross - cost) * 100) / 100 });
      pos = null;
    }
    // stops and targets inside one candle — the worse price is assumed to come first
    function manage(b) {
      const t = end(b);
      if (pos.comboStop) {
        // combined stop: the straddle's value is highest at one of the candle's extremes — check both
        let worst = null;
        for (const spot of [b.h, b.l]) {
          const px = pos.legs.map((l) => (l.exit == null ? prem(l.type, spot, l.strike, t) : 0));
          const sum = px.reduce((a, v) => a + v, 0);
          if (!worst || sum > worst.sum) worst = { sum, px };
        }
        if (worst.sum >= pos.comboStop) {
          const k = pos.comboStop / worst.sum;   // exit at the stop level, split between the legs as at that moment
          pos.legs.forEach((l, j) => { if (l.exit == null) closeLeg(l, Math.max(0.05, worst.px[j] * k), t, "Combined stop-loss"); });
        }
        return;
      }
      for (const l of pos.legs) {
        if (l.exit != null) continue;
        const hiSpot = l.type === "CE" ? b.h : b.l, loSpot = l.type === "CE" ? b.l : b.h;
        const pHi = prem(l.type, hiSpot, l.strike, t), pLo = prem(l.type, loSpot, l.strike, t);
        if (l.side === "SELL") {
          if (pHi >= l.sl) {
            closeLeg(l, l.sl, t, "Stop-loss");
            if (s.slToCost) pos.legs.forEach((o) => { if (o !== l && o.exit == null) o.sl = Math.min(o.sl, o.model); });
          }
        } else {
          if (pLo <= l.sl) closeLeg(l, l.sl, t, "Stop-loss");
          else if (l.tgt && pHi >= l.tgt) closeLeg(l, l.tgt, t, "Target");
        }
      }
    }
    function exitAll(b, reason) {
      pos.legs.forEach((l) => { if (l.exit == null) closeLeg(l, prem(l.type, b.c, l.strike, end(b)), end(b), reason); });
      finish();
    }

    let orHi = -Infinity, orLo = Infinity;
    const orEnd = OPEN + (+s.orMinutes || 15);
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k], b = B[i], t = end(b);
      if (pos) {
        manage(b);
        if (pos.legs.every((l) => l.exit != null)) { finish(); }
        else if (cfg.strategy === "trend" && I.stDir[i] !== I.stDir[i - 1] && i > 0) { exitAll(b, "Supertrend flip"); continue; }
        else if (t >= exitT) { exitAll(b, "Exit time"); continue; }
      }
      if (t >= exitT) continue;
      const atm = Math.round(b.c / step) * step;
      if (cfg.strategy === "straddle") {
        if (!pos && !count && !aiVetoDay && t >= (hm(s.entryTime) || 560)) {
          if (!aiAgrees(i, "calm")) { aiVetoDay = true; continue; }
          openLegs([{ type: "CE", strike: atm, side: "SELL" }, { type: "PE", strike: atm, side: "SELL" }], b, "Straddle " + atm);
        }
      } else if (cfg.strategy === "orb") {
        if (b.min < orEnd) { orHi = Math.max(orHi, b.h); orLo = Math.min(orLo, b.l); continue; }
        if (pos || count >= (+s.maxTrades || 1) || t > lastE || !isFinite(orHi)) continue;
        const pc = k ? B[idx[k - 1]].c : b.o, fresh = (pc <= orHi && pc >= orLo) || k === 0 || B[idx[k - 1]].min < orEnd;
        if (b.c > orHi && fresh) { if (aiAgrees(i, "up")) openLegs([{ type: "CE", strike: atm, side: "BUY" }], b, "ORB up " + atm + " CE"); }
        else if (b.c < orLo && fresh && aiAgrees(i, "down")) openLegs([{ type: "PE", strike: atm, side: "BUY" }], b, "ORB down " + atm + " PE");
      } else if (cfg.strategy === "trend") {
        if (pos || count >= (+s.maxTrades || 2) || t < (hm(s.startTime) || 570) || t > lastE || i < 1) continue;
        const up = b.c > I.vwap[i] && I.emaF[i] > I.emaS[i] && I.stDir[i] === 1;
        const dn = b.c < I.vwap[i] && I.emaF[i] < I.emaS[i] && I.stDir[i] === -1;
        const turnUp = I.stDir[i - 1] === -1 || I.emaF[i - 1] <= I.emaS[i - 1] || B[i - 1].c <= I.vwap[i - 1];
        const turnDn = I.stDir[i - 1] === 1 || I.emaF[i - 1] >= I.emaS[i - 1] || B[i - 1].c >= I.vwap[i - 1];
        if (up && turnUp) { if (aiAgrees(i, "up")) openLegs([{ type: "CE", strike: atm, side: "BUY" }], b, "Trend up " + atm + " CE"); }
        else if (dn && turnDn && aiAgrees(i, "down")) openLegs([{ type: "PE", strike: atm, side: "BUY" }], b, "Trend down " + atm + " PE");
      }
    }
    if (pos) {   // day not finished (live paper trading) — mark open legs at the last candle
      const b = B[idx[idx.length - 1]];
      if (ctx.complete) exitAll(b, "Data ended");
      else open.push({ tag: pos.tag, entryMin: pos.entryMin, qty, expiry: exp, legs: pos.legs.map((l) => Object.assign({}, l, { ltp: r05(prem(l.type, b.c, l.strike, end(b))) })) });
    }
    return { trades, open, aiSkipped };
  }

  // ------------------------------------------------------------ backtest
  // range (optional): { from, to } ISO dates — test only those days; candles before them still warm the indicators
  // ai (optional): LSTM model for cfg.aiFilter
  function backtest(bars, cfg, vixPrev, range, P0, ai) {
    const ins = instrument(cfg);
    const P = P0 || prepare(bars, { params: cfg.params, ai });
    if (!P.dayList.length) throw new Error("No candles to test on");
    const capital = +cfg.capital || 200000;
    const trades = [], daily = [];
    let eq = 0, peak = 0, maxDD = 0, aiSkipped = 0;
    const days = P.dayList.filter((d, i) => !(i === 0 && cfg.strategy === "trend") && (!range || ((!range.from || d >= range.from) && (!range.to || d <= range.to))));
    if (!days.length) throw new Error("No trading days in that range");
    days.forEach((d) => {
      const r = runDay(P, d, cfg, { ins, iv: ivFor(d, P, ins, vixPrev), complete: true });
      const dp = r.trades.reduce((a, t) => a + t.pnl, 0);
      trades.push.apply(trades, r.trades); aiSkipped += r.aiSkipped;
      eq += dp; peak = Math.max(peak, eq); maxDD = Math.max(maxDD, peak - eq);
      daily.push({ date: d, pnl: Math.round(dp * 100) / 100, equity: Math.round(eq * 100) / 100 });
    });
    return { cfg, ins, interval: P.interval, from: days[0], to: days[days.length - 1], trades, daily, stats: stats(trades, daily, capital, maxDD),
      ai: cfg.aiFilter && P.aiAt ? { skipped: aiSkipped, trainedAt: P.aiModel.trainedAt } : null };
  }

  function stats(trades, daily, capital, maxDD) {
    const wins = trades.filter((t) => t.pnl > 0), losses = trades.filter((t) => t.pnl <= 0);
    const sum = (a) => a.reduce((x, t) => x + t.pnl, 0);
    const total = sum(trades), gw = sum(wins), gl = -sum(losses);
    const yrs = daily.length / 248;
    const end = capital + total;
    const half = Math.floor(trades.length / 2);
    const monthly = {};
    trades.forEach((t) => { const m = t.date.slice(0, 7); monthly[m] = (monthly[m] || 0) + t.pnl; });
    const months = Object.keys(monthly).sort().map((m) => ({ month: m, pnl: Math.round(monthly[m]) }));
    const dsorted = daily.slice().sort((a, b) => a.pnl - b.pnl);
    return {
      trades: trades.length, days: daily.length, total: Math.round(total), returnPct: total / capital * 100,
      cagr: yrs > 0.25 && end > 0 ? (Math.pow(end / capital, 1 / yrs) - 1) * 100 : null,
      winRate: trades.length ? wins.length / trades.length * 100 : 0,
      avgWin: wins.length ? gw / wins.length : 0, avgLoss: losses.length ? -gl / losses.length : 0,
      profitFactor: gl > 0 ? gw / gl : gw > 0 ? Infinity : 0,
      maxDD: Math.round(maxDD), maxDDPct: maxDD / capital * 100,
      charges: Math.round(trades.reduce((a, t) => a + t.charges, 0)),
      bestDay: dsorted[dsorted.length - 1] || null, worstDay: dsorted[0] || null,
      firstHalf: Math.round(sum(trades.slice(0, half))), secondHalf: Math.round(sum(trades.slice(half))),
      greenMonths: months.filter((m) => m.pnl > 0).length, months,
    };
  }

  // ------------------------------------------------------------ optimise + verify (walk-forward)
  // Tune the settings on the first part of the history (in-sample), then run the winner, untouched,
  // on the later part it has never seen (out-of-sample). Only out-of-sample results count.
  const GRID = {
    straddle: { entryTime: ["09:20", "09:30", "09:45"], slPct: [20, 25, 30, 40], slToCost: [true, false], combinedSl: [false, true] },
    orb: { orMinutes: [15, 30], slPct: [25, 35, 50], tgtPct: [50, 80, 120] },
    trend: { emas: [[9, 21], [5, 13], [13, 34]], stMult: [2, 3], slPct: [25, 40], tgtPct: [60, 100] },
  };
  function combos(strategy) {
    const g = GRID[strategy]; let out = [{}];
    for (const k of Object.keys(g)) out = out.flatMap((o) => g[k].map((v) => Object.assign({}, o, k === "emas" ? { fast: v[0], slow: v[1] } : { [k]: v })));
    // "stop to cost" means nothing with a combined stop — test that case once, not twice
    if (strategy === "straddle") out = out.filter((o) => !(o.combinedSl && o.slToCost)).map((o) => (o.combinedSl ? Object.assign({}, o, { slToCost: false }) : o));
    return out;
  }
  const score = (st) => st.total - 0.5 * st.maxDD;   // reward profit, punish deep drawdowns
  // yields between combos so the screen stays responsive; onProgress(done, total)
  async function optimise(bars, cfg, vixPrev, opts) {
    opts = opts || {};
    const split = opts.split || 2 / 3;
    const base = prepare(bars, { params: cfg.params });
    const days = base.dayList;
    if (days.length < 60) throw new Error("Need at least 60 trading days — pick a longer period (1–3 years).");
    const cut = days[Math.floor(days.length * split)];
    const inR = { to: days[Math.floor(days.length * split) - 1] }, outR = { from: cut };
    const list = combos(cfg.strategy), results = [];
    const prepFor = (params) => cfg.strategy === "trend" ? prepare(bars, { params }) : base;   // only the trend algo's indicators depend on the settings
    for (let i = 0; i < list.length; i++) {
      const params = Object.assign({}, cfg.params, list[i]), c = Object.assign({}, cfg, { params }), P = prepFor(params);
      const ins = backtest(bars, c, vixPrev, inR, P), out = backtest(bars, c, vixPrev, outR, P);
      results.push({ params: list[i], full: params, ins: ins.stats, out: out.stats, inScore: ins.stats.trades >= 20 ? score(ins.stats) : -Infinity, outRun: out, inRun: ins });
      if (opts.onProgress) opts.onProgress(i + 1, list.length);
      if (opts.yield) await opts.yield();
    }
    results.sort((a, b) => b.inScore - a.inScore);
    const best = results[0];
    const dflt = (() => { const P = prepFor(cfg.params); return { ins: backtest(bars, cfg, vixPrev, inR, P).stats, out: backtest(bars, cfg, vixPrev, outR, P).stats }; })();
    const perDay = (st) => st.days ? st.total / st.days : 0;
    const top = results.slice(0, 5), topGreen = top.filter((r) => r.out.total > 0).length;
    let verdict, tone;
    if (best.ins.total <= 0) { verdict = "FAILED — no setting made money even in the tuning period. There is no edge here to verify."; tone = "bad"; }
    else if (best.out.total <= 0) { verdict = "FAILED — the best settings lost money on the unseen period. The backtest profit was curve-fitting."; tone = "bad"; }
    else if (perDay(best.out) < 0.5 * perDay(best.ins)) { verdict = "WEAKENED — still profitable on unseen data, but earned less than half as much per day as in the tuning period."; tone = "warn"; }
    else { verdict = "HOLDS UP — on unseen data it earned at least half as much per day as in the tuning period."; tone = "good"; }
    if (tone !== "bad" && topGreen < 3) { verdict += " But only " + topGreen + " of the top 5 settings stayed profitable — fragile."; tone = "warn"; }
    const yrsOut = best.out.days / 248, capital = +cfg.capital || 200000;
    return { cfg, split, inFrom: days[0], inTo: inR.to, outFrom: cut, outTo: days[days.length - 1], tested: list.length, best, top, topGreen, dflt, verdict, tone,
      outCagr: yrsOut > 0.25 && capital + best.out.total > 0 ? (Math.pow((capital + best.out.total) / capital, 1 / yrsOut) - 1) * 100 : null,
      inPerDay: perDay(best.ins), outPerDay: perDay(best.out) };
  }

  // ------------------------------------------------------------ paper trading (one live day)
  // bars: recent candles including today (a few days, so the indicators are warm). Only completed candles are used.
  function paperDay(bars, cfg, vixPrevClose, nowMs, ai) {
    const ins = instrument(cfg), now = nowMs || Date.now(), today = stamp(now).date;
    const P = prepare(bars, { params: cfg.params, ai: cfg.aiFilter ? ai : null });
    const nowMin = stamp(now).min;
    // drop the candle that is still forming
    const idx = (P.byDay[today] || []).filter((i) => P.B[i].min + P.interval <= nowMin);
    P.byDay[today] = idx;
    const vix = vixPrevClose ? { [today]: vixPrevClose } : null;
    const r = runDay(P, today, cfg, { ins, iv: ivFor(today, P, ins, vix), complete: false });
    const last = idx.length ? P.B[idx[idx.length - 1]] : null;
    return Object.assign(r, { aiUsed: !!(cfg.aiFilter && P.aiAt), date: today, lastBar: last ? clock(last.min + P.interval) : null, spot: last ? last.c : null });
  }

  const api = { INSTR, STRATS, stamp, hm, clock, bs, ncdf, ema, supertrend, vwap, charges, expiryFor, years, instrument, stockStep, prepare, runDay, backtest, paperDay, optimise, combos, GRID };
  root.SRKAlgo = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
