/* SRK Day Trader — core engines (pure functions, no network, no DOM).
   NSE cash market, IST clock. Ported and re-built for India from
   jakeschincariol/day-trader-skill (MIT).                                  */
(function (root) {
  "use strict";

  // ------------------------------------------------------------ NSE clock
  const IST_OFFSET = 19800;               // +05:30 in seconds
  const OPEN_MIN = 9 * 60 + 15;           // 09:15
  const CLOSE_MIN = 15 * 60 + 30;         // 15:30
  const SESSION_BARS_5M = (CLOSE_MIN - OPEN_MIN) / 5; // 75

  // Official NSE capital-market trading holidays 2026 (NSE circular Dec 2025 + Jan 15 addendum).
  // 2027 list is added in Settings once NSE publishes it.
  const NSE_HOLIDAYS = {
    "2026-01-15": "Municipal Corporation Election (Maharashtra)",
    "2026-01-26": "Republic Day",
    "2026-03-03": "Holi",
    "2026-03-26": "Shri Ram Navami",
    "2026-03-31": "Shri Mahavir Jayanti",
    "2026-04-03": "Good Friday",
    "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
    "2026-05-01": "Maharashtra Day",
    "2026-05-28": "Bakri Id",
    "2026-06-26": "Muharram",
    "2026-09-14": "Ganesh Chaturthi",
    "2026-10-02": "Mahatma Gandhi Jayanti",
    "2026-10-20": "Dussehra",
    "2026-11-10": "Diwali Balipratipada",
    "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
    "2026-12-25": "Christmas",
  };

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  // unix seconds -> { date: "YYYY-MM-DD", min: minutes since IST midnight, dow: 0..6 }
  function ist(tsSec) {
    const d = new Date((tsSec + IST_OFFSET) * 1000);
    return {
      date: d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()),
      min: d.getUTCHours() * 60 + d.getUTCMinutes(),
      sec: d.getUTCSeconds(),
      dow: d.getUTCDay(),
    };
  }
  function nowSec() { return Math.floor(Date.now() / 1000); }
  function hhmm(min) { return pad(Math.floor(min / 60)) + ":" + pad(min % 60); }
  function clock12(min) {
    const h = Math.floor(min / 60), m = min % 60;
    return ((h + 11) % 12 + 1) + ":" + pad(m) + (h < 12 ? " AM" : " PM");
  }
  function parseHHMM(s) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "").trim());
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }

  function holidayName(date, extra) {
    if (extra && extra[date]) return extra[date];
    return NSE_HOLIDAYS[date] || null;
  }
  function isTradingDay(date, extra) {
    const [y, mo, d] = date.split("-").map(Number);
    const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    if (dow === 0 || dow === 6) return false;
    return !holidayName(date, extra);
  }
  // market status at a moment
  function marketStatus(tsSec, extra) {
    const t = ist(tsSec == null ? nowSec() : tsSec);
    if (!isTradingDay(t.date, extra)) {
      const h = holidayName(t.date, extra);
      return { open: false, state: "closed", label: h ? "Holiday: " + h : "Weekend — market closed", t };
    }
    if (t.min < 9 * 60) return { open: false, state: "pre", label: "Opens 9:15 AM", t };
    if (t.min < OPEN_MIN) return { open: false, state: "preopen", label: "Pre-open session (9:00–9:15)", t };
    if (t.min < CLOSE_MIN) return { open: true, state: "open", label: "Market open · closes 3:30 PM", t };
    return { open: false, state: "post", label: "Market closed for the day", t };
  }
  function nextTradingDay(date, extra) {
    let [y, mo, d] = date.split("-").map(Number);
    for (let i = 0; i < 15; i++) {
      const x = new Date(Date.UTC(y, mo - 1, d + 1 + i));
      const s = x.getUTCFullYear() + "-" + pad(x.getUTCMonth() + 1) + "-" + pad(x.getUTCDate());
      if (isTradingDay(s, extra)) return s;
    }
    return null;
  }

  // ------------------------------------------------------------ bars
  // Yahoo chart JSON -> { meta, bars:[{t,o,h,l,c,v,date,min}] }
  function parseYahooChart(doc) {
    const r = doc && doc.chart && doc.chart.result && doc.chart.result[0];
    if (!r) {
      const e = doc && doc.chart && doc.chart.error;
      throw new Error(e ? (e.description || e.code) : "no chart data");
    }
    const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
    const ts = r.timestamp || [];
    const bars = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open && q.open[i], h = q.high && q.high[i], l = q.low && q.low[i], c = q.close && q.close[i];
      if (c == null || o == null || h == null || l == null) continue;
      const p = ist(ts[i]);
      bars.push({ t: ts[i], o, h, l, c, v: (q.volume && q.volume[i]) || 0, date: p.date, min: p.min });
    }
    return { meta: r.meta || {}, bars };
  }

  // group intraday bars by IST date, keyed by 5-min slot index from 09:15
  function sessionsOf(bars, interval) {
    interval = interval || 5;
    const by = {};
    for (const b of bars) {
      if (b.min < OPEN_MIN || b.min >= CLOSE_MIN) continue;
      const k = Math.floor((b.min - OPEN_MIN) / interval);
      (by[b.date] = by[b.date] || {})[k] = b;
    }
    return Object.keys(by).sort().map((d) => ({ date: d, slots: by[d] }));
  }
  function fullSessions(sessions, beforeDate, interval) {
    const n = (CLOSE_MIN - OPEN_MIN) / (interval || 5);
    const out = [];
    for (const s of sessions) {
      if (beforeDate && s.date >= beforeDate) continue;
      const arr = [];
      let ok = true;
      for (let i = 0; i < n; i++) { if (!s.slots[i]) { ok = false; break; } arr.push(s.slots[i]); }
      if (ok) out.push({ date: s.date, bars: arr });
    }
    return out;
  }
  // daily closes that are COMPLETE (today's dropped until 15:30)
  function completeDaily(bars, tsNow) {
    const now = ist(tsNow == null ? nowSec() : tsNow);
    const done = now.min >= CLOSE_MIN;
    const by = {};
    for (const b of bars) {
      if (b.date > now.date || (b.date === now.date && !done)) continue;
      by[b.date] = b;
    }
    return Object.keys(by).sort().map((d) => by[d]);
  }

  // ------------------------------------------------------------ indicators
  function rsi(closes, n) {
    n = n || 14;
    if (closes.length < n + 1) return null;
    const g = [], lo = [];
    for (let i = 1; i < closes.length; i++) {
      g.push(Math.max(0, closes[i] - closes[i - 1]));
      lo.push(Math.max(0, closes[i - 1] - closes[i]));
    }
    let ag = g.slice(0, n).reduce((a, b) => a + b, 0) / n;
    let al = lo.slice(0, n).reduce((a, b) => a + b, 0) / n;
    for (let i = n; i < g.length; i++) { ag = (ag * (n - 1) + g[i]) / n; al = (al * (n - 1) + lo[i]) / n; }
    return al ? 100 - 100 / (1 + ag / al) : 100;
  }
  function sma(a, n) { if (a.length < n) return null; let s = 0; for (let i = a.length - n; i < a.length; i++) s += a[i]; return s / n; }
  function atr(bars, n) {
    n = n || 14;
    if (bars.length < n + 1) return null;
    const tr = [];
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i], pc = bars[i - 1].c;
      tr.push(Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc)));
    }
    let a = tr.slice(0, n).reduce((x, y) => x + y, 0) / n;
    for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
    return a;
  }

  // ------------------------------------------------------------ 1. scanner
  const SETUP_LABELS = {
    breakout_20d: "20-day closing-high breakout",
    bull_flag: "Bull flag",
    reclaim_ma20: "Reclaimed 20-day average",
    oversold: "Oversold (RSI < 30)",
    oversold_bounce: "Oversold bounce",
    orb: "Opening-range breakout",
  };
  function findSetups(c) {
    const last = c[c.length - 1];
    const hi20 = Math.max.apply(null, c.slice(-21, -1));
    const ma20 = sma(c, 20), ma20p = sma(c.slice(0, -1), 20);
    const run = c[c.length - 6] / c[c.length - 16] - 1;
    const l5 = c.slice(-5);
    const rng5 = (Math.max.apply(null, l5) - Math.min.apply(null, l5)) / last;
    const r = rsi(c), rp = rsi(c.slice(0, -1));
    const tags = [];
    if (last > hi20) tags.push("breakout_20d");
    if (run > 0.10 && rng5 < 0.05) tags.push("bull_flag");
    if (c[c.length - 2] < ma20p && last > ma20) tags.push("reclaim_ma20");
    if (r != null && r < 30) tags.push("oversold");
    if (rp != null && rp < 30 && last > c[c.length - 2]) tags.push("oversold_bounce");
    return { tags, rsi: r, high20: hi20, ma20, runPct: run * 100, range5Pct: rng5 * 100, last };
  }
  // daily = complete daily bars (oldest first)
  function scanDailyOne(sym, daily, opts) {
    opts = opts || {};
    if (daily.length < 30) return { sym, skip: "short history" };
    const last = daily[daily.length - 1];
    const vol20 = sma(daily.map((b) => b.v), 20) || 0;
    if (last.c < (opts.minPrice || 0)) return { sym, skip: "price" };
    if (vol20 < (opts.minVolume || 0)) return { sym, skip: "illiquid" };
    const f = findSetups(daily.map((b) => b.c));
    const prev = daily[daily.length - 2].c;
    return Object.assign({ sym, date: last.date, chgPct: (last.c / prev - 1) * 100, vol20 }, f);
  }
  // opening-range breakout on today's intraday bars (5m)
  function orbCheck(sym, bars, tsNow, orMinutes) {
    orMinutes = orMinutes || 15;
    const now = ist(tsNow == null ? nowSec() : tsNow);
    const today = bars.filter((b) => b.date === now.date && b.min >= OPEN_MIN && b.min < CLOSE_MIN);
    const done = today.filter((b) => b.min + 5 <= now.min || now.min >= CLOSE_MIN);
    const n = orMinutes / 5;
    if (done.length < n) return { sym, state: "forming" };
    const or = done.slice(0, n);
    const oh = Math.max.apply(null, or.map((b) => b.h)), ol = Math.min.apply(null, or.map((b) => b.l));
    const hit = done.slice(n).find((b) => b.c > oh);
    const last = done[done.length - 1];
    return {
      sym, state: hit ? "breakout" : "inside", orHigh: oh, orLow: ol,
      hitMin: hit ? hit.min : null, hitClose: hit ? hit.c : null, last: last.c,
      overPct: hit ? (hit.c / oh - 1) * 100 : (last.c / oh - 1) * 100,
    };
  }

  // ------------------------------------------------------------ 2. news tagging
  const NEWS_TAGS = [
    ["results", /\b(q[1-4]|quarter|results?|earnings|profit|revenue|ebitda|net loss|pat)\b/i],
    ["analyst", /\b(target price|upgrade|downgrade|rating|buy call|sell call|outperform|underperform|brokerage)\b/i],
    ["deal", /\b(acqui|merger|demerger|stake|takeover|order win|bags order|wins order|contract|jv|joint venture|block deal|bulk deal)\b/i],
    ["corporate action", /\b(dividend|bonus|split|buyback|rights issue|record date|ofs|qip|ipo)\b/i],
    ["regulatory", /\b(sebi|rbi|cci|nclt|penalty|probe|raid|ed |income tax|gst notice|ban period|f&o ban)\b/i],
    ["management", /\b(ceo|md |managing director|chairman|resign|appoint|cfo|board meeting)\b/i],
    ["macro", /\b(nifty|sensex|repo rate|inflation|gdp|fii|dii|rupee|crude|budget|fed)\b/i],
    ["risk", /\b(default|downgrad|fraud|pledge|insolvency|bankrupt|lawsuit|fire|shutdown|strike)\b/i],
  ];
  function tagHeadline(t) {
    const out = [];
    for (const [k, re] of NEWS_TAGS) if (re.test(t)) out.push(k);
    return out;
  }

  // ------------------------------------------------------------ 3. entry timer
  // setup: { type: "orb"|"level", orMinutes, level, interval, volumeCheck, entryAfter, entryBefore }
  function entryTimer(bars, setup, tsNow, extra) {
    const interval = setup.interval || 5;
    const ms = marketStatus(tsNow, extra);
    const now = ms.t;
    if (!isTradingDay(now.date, extra)) return { state: "closed", msg: ms.label };
    if (now.min < OPEN_MIN) return { state: "not_open", msg: "Market opens at 9:15 AM IST." };
    const today = bars.filter((b) => b.date === now.date && b.min >= OPEN_MIN && b.min < CLOSE_MIN);
    const complete = today.filter((b) => b.min + interval <= now.min || now.min >= CLOSE_MIN);
    const forming = today.find((b) => b.min + interval > now.min && now.min < CLOSE_MIN) || null;
    const orN = Math.max(1, Math.round((setup.orMinutes || 15) / interval));
    if (complete.length < orN) {
      return { state: "forming", msg: "Opening range still forming (first " + (setup.orMinutes || 15) + " min).", bars: today };
    }
    const or = complete.slice(0, orN);
    const orHigh = Math.max.apply(null, or.map((b) => b.h));
    const orLow = Math.min.apply(null, or.map((b) => b.l));
    const level = setup.type === "level" && setup.level ? +setup.level : orHigh;
    const after = complete.slice(orN);
    const avgVol = complete.length ? complete.reduce((a, b) => a + b.v, 0) / complete.length : 0;
    const cutoff = parseHHMM(setup.entryBefore || "14:30");
    let trig = null;
    for (const b of after) {
      if (cutoff != null && b.min + interval > cutoff) break;
      if (b.c > level && (!setup.volumeCheck || b.v >= 1.5 * avgVol)) { trig = b; break; }
    }
    const base = { orHigh, orLow, orMid: (orHigh + orLow) / 2, level, bars: today, interval, orBars: orN };
    if (trig) {
      const idx = Math.ceil((trig.min + interval - OPEN_MIN) / 5) - 1;
      return Object.assign(base, {
        state: "triggered", entry: +trig.c.toFixed(2), entryMin: trig.min + interval, entrySlot: idx,
        msg: "Triggered: the " + clock12(trig.min) + " bar closed at ₹" + trig.c.toFixed(2) + " above ₹" + level.toFixed(2) + ".",
      });
    }
    const last = complete[complete.length - 1];
    if (cutoff != null && now.min >= cutoff) {
      return Object.assign(base, { state: "expired", msg: "No close above ₹" + level.toFixed(2) + " before " + clock12(cutoff) + ". Setup expired." });
    }
    const price = forming ? forming.c : last.c;
    const away = level - price;
    return Object.assign(base, {
      state: "waiting", price,
      msg: "Waiting: ₹" + price.toFixed(2) + " is ₹" + away.toFixed(2) + " (" + (away / price * 100).toFixed(2) + "%) below ₹" + level.toFixed(2) + ". Needs a bar to CLOSE above it.",
    });
  }

  // ------------------------------------------------------------ 4. exit planner
  function roundTick(x, tick, mode) {
    tick = tick || 0.05;
    const k = x / tick;
    const r = mode === "down" ? Math.floor(k + 1e-9) : mode === "up" ? Math.ceil(k - 1e-9) : Math.round(k);
    return +(r * tick).toFixed(2);
  }
  // p: { entry, stopRule: "or-mid"|"or-low"|"price"|"pct"|"atr", stopValue, targetRule: "1R"|"2R"|"price", targetValue,
  //      orHigh, orLow, atr, tick }
  function exitPlan(p) {
    const entry = +p.entry, tick = p.tick || 0.05;
    if (!(entry > 0)) return { ok: false, msg: "Need an entry price." };
    let stop;
    switch (p.stopRule) {
      case "or-low": if (p.orLow == null) return { ok: false, msg: "No opening range for this stop rule." }; stop = p.orLow; break;
      case "price": stop = +p.stopValue; break;
      case "pct": stop = entry * (1 - (+p.stopValue || 1) / 100); break;
      case "atr": if (!p.atr) return { ok: false, msg: "ATR not available yet." }; stop = entry - (+p.stopValue || 1) * p.atr; break;
      default: if (p.orHigh == null) return { ok: false, msg: "No opening range: choose % or price stop." }; stop = (p.orHigh + p.orLow) / 2;
    }
    stop = roundTick(stop, tick, "down");
    if (!(stop > 0) || stop >= entry) return { ok: false, msg: "Stop ₹" + stop + " must be below the entry ₹" + entry + " (long only)." };
    const risk = +(entry - stop).toFixed(2);
    if (risk < 2 * tick || risk / entry < 0.001) return { ok: false, msg: "Stop is too tight (₹" + risk + "): a normal spread or one tick could hit it. Widen it." };
    let target;
    if (p.targetRule === "price") target = +p.targetValue;
    else { const R = p.targetRule === "1R" ? 1 : p.targetRule === "3R" ? 3 : 2; target = entry + R * risk; }
    target = roundTick(target, tick, "up");
    if (!(target > entry)) return { ok: false, msg: "Target must be above the entry." };
    return { ok: true, entry, stop, target, risk, reward: +(target - entry).toFixed(2), rr: +((target - entry) / risk).toFixed(2) };
  }

  // ------------------------------------------------------------ 5. time machine
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function buildPool(sessions) {
    const pool = [];
    for (let i = 0; i < SESSION_BARS_5M; i++) pool.push([]);
    for (const s of sessions) {
      const D = s.bars;
      for (let i = 1; i < SESSION_BARS_5M; i++) {
        const pc = D[i - 1].c;
        pool[i].push([D[i].o / pc, D[i].h / pc, D[i].l / pc, D[i].c / pc]);
      }
    }
    return pool;
  }
  function pctile(a, q) { return a[Math.min(a.length - 1, Math.floor(q * a.length))]; }
  // k = index of the entry bar (already closed), last = index of the last bar to hold
  function simulate(pool, entry, stop, target, k, last, replays, seed, window) {
    replays = replays || 10000; seed = seed == null ? 19 : seed; window = window == null ? 2 : window;
    const risk = entry - stop, rT = (target - entry) / risk;
    const rnd = mulberry32(seed);
    const pick = (i) => {
      const j = window === 0 ? i : Math.min(SESSION_BARS_5M - 1, Math.max(1, i + Math.floor(rnd() * (2 * window + 1)) - window));
      const arr = pool[j];
      return arr[Math.floor(rnd() * arr.length)];
    };
    let nT = 0, nS = 0, nC = 0, green = 0, sumR = 0;
    const closes = [];
    const BANDN = 2000, bandCols = [];
    for (let j = 0; j <= last - k; j++) bandCols.push(new Float64Array(BANDN));
    for (let n = 0; n < replays; n++) {
      let p = entry, out = null;
      if (n < BANDN) bandCols[0][n] = entry;
      for (let i = k + 1; i <= last; i++) {
        const b = pick(i);
        const hi = p * b[1], lo = p * b[2], cl = p * b[3];
        if (out === null) { if (lo <= stop) out = "stop"; else if (hi >= target) out = "target"; }
        p = cl;
        if (n < BANDN) bandCols[i - k][n] = p;
      }
      closes.push(p);
      if (out === "target") { nT++; green++; sumR += rT; }
      else if (out === "stop") { nS++; sumR -= 1; }
      else { nC++; if (p > entry) green++; sumR += (p - entry) / risk; }
    }
    closes.sort((a, b) => a - b);
    const bands = bandCols.map((col) => {
      const s = Array.from(col).sort((a, b) => a - b);
      return [0.05, 0.25, 0.5, 0.75, 0.95].map((q) => +pctile(s, q).toFixed(2));
    });
    const lo = pctile(closes, 0.01), hi = pctile(closes, 0.99), bins = new Array(24).fill(0);
    const W = (hi - lo) / 24;
    for (const c of closes) { const b = W > 0 ? Math.floor((c - lo) / W) : 0; if (b >= 0 && b < 24) bins[b]++; }
    return {
      replays, seed, barsLeft: last - k,
      pTarget: nT / replays, pStop: nS / replays, pNeither: nC / replays, pGreen: green / replays,
      avgR: sumR / replays, rAtTarget: rT,
      medianClose: pctile(closes, 0.5), p5: pctile(closes, 0.05), p95: pctile(closes, 0.95),
      bands, hist: { lo, hi, bins },
    };
  }
  function historyReplay(sessions, rule, last) {
    const n = Math.round((rule.orMinutes || 15) / 5);
    const trades = [];
    for (const s of sessions) {
      const D = s.bars;
      const oh = Math.max.apply(null, D.slice(0, n).map((b) => b.h));
      const ol = Math.min.apply(null, D.slice(0, n).map((b) => b.l));
      let kk = -1;
      for (let i = n; i <= Math.min(last, rule.entryLastSlot == null ? last : rule.entryLastSlot); i++) if (D[i].c > oh) { kk = i; break; }
      if (kk < 0) continue;
      const e = D[kk].c;
      let st;
      if (rule.stopRule === "or-low") st = ol;
      else if (rule.stopRule === "pct") st = e * (1 - (rule.stopPct || 1) / 100);
      else st = (oh + ol) / 2;
      st = roundTick(st, 0.05, "down");
      const risk = e - st;
      if (risk <= 0) continue;
      const t = e + (rule.targetR || 2) * risk;
      let oc = null;
      for (let i = kk + 1; i <= last; i++) {
        if (D[i].l <= st) { oc = "stop"; break; }
        if (D[i].h >= t) { oc = "target"; break; }
      }
      const cl = D[last].c;
      const R = oc === "target" ? (t - e) / risk : oc === "stop" ? -1 : (cl - e) / risk;
      trades.push({ date: s.date, time: clock12(OPEN_MIN + 5 * (kk + 1)), entry: +e.toFixed(2), stop: st, target: +t.toFixed(2), outcome: oc || "close", R: +R.toFixed(2) });
    }
    const cnt = (o) => trades.filter((x) => x.outcome === o).length;
    return {
      sessions: sessions.length, triggered: trades.length, target: cnt("target"), stop: cnt("stop"), close: cnt("close"),
      avgR: trades.length ? trades.reduce((a, x) => a + x.R, 0) / trades.length : null, trades,
    };
  }
  function verdict(mc) {
    const pt = mc.pTarget, ps = mc.pStop;
    if (pt + ps <= 0) return "No replay reached the target or the stop before the square-off time: the closing price decides every one.";
    const r = mc.rAtTarget || 1, share = pt / (pt + ps), even = 1 / (1 + r), d = share - even;
    const oneR = Math.abs(r - 1) < 0.005;
    let head;
    if (Math.abs(d) < 0.05) head = oneR ? "Close to a coin flip" : "Close to break-even";
    else if (Math.abs(d) < 0.15) head = d > 0 ? "Leans toward the target" : "Leans toward the stop";
    else head = d > 0 ? "Strongly toward the target" : "Strongly toward the stop";
    const odds = "target first " + (100 * pt).toFixed(1) + "% vs stop first " + (100 * ps).toFixed(1) + "%";
    return oneR ? head + ": " + odds + "." :
      head + ": " + odds + ". At " + r.toFixed(2) + "R you need the target in more than " + (100 * even).toFixed(0) + "% of the trades that hit a side to break even.";
  }

  // ------------------------------------------------------------ charges (estimate, intraday equity, NSE)
  // brokerage: flat ₹/order capped at a % (most discount brokers: ₹20 or 0.03%, whichever is lower)
  function charges(qty, buyPx, sellPx, cfg) {
    cfg = cfg || {};
    const flat = cfg.brokeragePerOrder == null ? 20 : +cfg.brokeragePerOrder;
    const pctCap = cfg.brokeragePct == null ? 0.03 : +cfg.brokeragePct;
    const bt = qty * buyPx, st = qty * sellPx, turnover = bt + st;
    const brk = (v) => Math.min(flat, v * pctCap / 100);
    const brokerage = brk(bt) + brk(st);
    const stt = st * 0.00025;              // 0.025% on sell side (intraday)
    const exch = turnover * 0.0000297;     // NSE transaction charge
    const sebi = turnover * 0.000001;      // ₹10 per crore
    const stamp = bt * 0.00003;            // 0.003% on buy side
    const gst = 0.18 * (brokerage + exch + sebi);
    const total = brokerage + stt + exch + sebi + stamp + gst;
    return { brokerage, stt, exch, sebi, stamp, gst, total: +total.toFixed(2) };
  }

  // index options (NSE): STT 0.15% of sell premium from 1 Apr 2026, exchange 0.03503%, stamp 0.003% buy
  function optionCharges(qty, buyPx, sellPx, cfg) {
    cfg = cfg || {};
    const flat = cfg.brokeragePerOrder == null ? 20 : +cfg.brokeragePerOrder;
    const bt = qty * buyPx, st = qty * sellPx, turnover = bt + st;
    const brokerage = 2 * flat, stt = st * 0.0015, exch = turnover * 0.0003503, sebi = turnover * 0.000001, stamp = bt * 0.00003;
    const gst = 0.18 * (brokerage + exch + sebi);
    return { brokerage, stt, exch, sebi, stamp, gst, total: +(brokerage + stt + exch + sebi + stamp + gst).toFixed(2) };
  }

  // ------------------------------------------------------------ 6. budget / sizing
  const DEFAULT_RULES = {
    budget: 50000, cashBufferPct: 10, maxPositionPct: 75, maxOrder: 40000, minOrder: 500,
    maxLossPerTrade: 500, maxDailyLoss: 1500, maxTradesPerDay: 3, minRR: 1.0, requireStop: true,
    entryAfter: "09:30", entryBefore: "14:30", flatBy: "15:10", misLeverage: 1,
    blocked: [], brokeragePerOrder: 20, brokeragePct: 0.03, tick: 0.05,
  };
  // plan {sym, entry, stop, target}; openValue = value of open positions today
  function sizePosition(plan, rules, openValue) {
    const r = Object.assign({}, DEFAULT_RULES, rules || {});
    const risk = plan.entry - plan.stop;
    if (!(risk > 0)) return { ok: false, msg: "The stop must be below the entry." };
    const lev = Math.max(1, +r.misLeverage || 1);
    const usable = r.budget * (1 - r.cashBufferPct / 100) * lev - (openValue || 0);
    const lim = [
      ["max loss per trade (₹" + r.maxLossPerTrade + ")", Math.floor(r.maxLossPerTrade / risk + 1e-9)],
      ["position cap (" + r.maxPositionPct + "% of ₹" + r.budget + (lev > 1 ? " × " + lev + " MIS" : "") + ")", Math.floor(r.budget * lev * r.maxPositionPct / 100 / plan.entry)],
      ["max order (₹" + r.maxOrder + ")", Math.floor(r.maxOrder / plan.entry)],
      ["cash after " + r.cashBufferPct + "% buffer", Math.floor(Math.max(0, usable) / plan.entry)],
    ];
    let best = lim[0];
    for (const l of lim) if (l[1] < best[1]) best = l;
    const qty = best[1];
    if (qty < 1) {
      if (best === lim[0]) return { ok: false, msg: "Stop is ₹" + risk.toFixed(2) + " away; one share already risks more than your ₹" + r.maxLossPerTrade + " max loss. Skip this trade or tighten the plan — it is not shrunk for you." };
      return { ok: false, msg: "Not even 1 share fits the " + best[0] + "." };
    }
    const value = qty * plan.entry;
    const chStop = charges(qty, plan.entry, plan.stop, r), chTgt = charges(qty, plan.entry, plan.target, r);
    return {
      ok: true, qty, decidedBy: best[0], limits: lim, value: +value.toFixed(2),
      lossAtStop: +(qty * risk).toFixed(2), gainAtTarget: +(qty * (plan.target - plan.entry)).toFixed(2),
      netLossAtStop: +(qty * risk + chStop.total).toFixed(2), netGainAtTarget: +(qty * (plan.target - plan.entry) - chTgt.total).toFixed(2),
      chargesStop: chStop, chargesTarget: chTgt,
      order: { sym: plan.sym, side: "BUY", product: lev > 1 ? "MIS (intraday)" : "MIS (intraday)", type: "LIMIT", qty, price: plan.entry, stopLoss: plan.stop, target: plan.target },
    };
  }

  // ------------------------------------------------------------ 7. risk manager
  // ctx: { tsNow, freshPrice, journal: [...], extraHolidays }
  function riskCheck(order, rules, ctx) {
    const r = Object.assign({}, DEFAULT_RULES, rules || {});
    ctx = ctx || {};
    const ms = marketStatus(ctx.tsNow, ctx.extraHolidays);
    const today = ms.t.date;
    const js = (ctx.journal || []).filter((j) => j.date === today && j.kind !== "scalp");
    const entriesToday = js.length;
    // one daily loss limit: when the app passes today's net realised P&L (day trades + scalps + logged trades) use it
    const realizedLoss = ctx.dayRealised != null ? Math.max(0, -ctx.dayRealised) : js.filter((j) => j.status === "closed" && j.pnl < 0).reduce((a, j) => a - j.pnl, 0);
    const openRisk = js.filter((j) => j.status === "open").reduce((a, j) => a + (j.maxLoss || 0), 0);
    const checks = [];
    const add = (name, ok, msg) => checks.push({ name, ok, msg });
    const ref = Math.max(order.price, ctx.freshPrice || 0);
    const hasStop = order.stopLoss > 0 && order.stopLoss < order.price;
    add("Stop-loss", !r.requireStop || hasStop, hasStop ? "Stop at ₹" + order.stopLoss : "No valid stop below the entry.");
    const loss = hasStop ? order.qty * (ref - order.stopLoss) : Infinity;
    add("Max loss per trade", loss <= r.maxLossPerTrade + 0.005,
      "₹" + (isFinite(loss) ? loss.toFixed(2) : "∞") + " at the stop (from ₹" + ref.toFixed(2) + ") vs limit ₹" + r.maxLossPerTrade);
    const rr = hasStop && order.target ? (order.target - order.price) / (order.price - order.stopLoss) : 0;
    add("Reward : risk", rr >= r.minRR - 1e-9, rr.toFixed(2) + " vs minimum " + r.minRR);
    const dayRisk = realizedLoss + openRisk + (isFinite(loss) ? loss : 0);
    add("Daily loss limit", dayRisk <= r.maxDailyLoss + 0.005,
      "Today: ₹" + realizedLoss.toFixed(0) + " net loss (all trades) + ₹" + openRisk.toFixed(0) + " open risk + this ₹" + (isFinite(loss) ? loss.toFixed(0) : "∞") + " = ₹" + dayRisk.toFixed(0) + " vs ₹" + r.maxDailyLoss);
    add("Trades per day", entriesToday < r.maxTradesPerDay, entriesToday + " taken today, limit " + r.maxTradesPerDay);
    const a = parseHHMM(r.entryAfter), b = parseHHMM(r.entryBefore);
    const inWin = ms.open && ms.t.min >= a && ms.t.min < b;
    add("Market open & entry window", inWin, ms.open ? "Now " + clock12(ms.t.min) + "; entries allowed " + clock12(a) + "–" + clock12(b) : ms.label);
    const blocked = (r.blocked || []).map((s) => String(s).toUpperCase());
    add("Not a blocked stock", blocked.indexOf(String(order.sym).toUpperCase()) < 0, blocked.length ? "Blocked: " + blocked.join(", ") : "No blocked list");
    const value = order.qty * order.price;
    add("Order size", value <= r.maxOrder + 0.005 && value >= r.minOrder, "₹" + value.toFixed(0) + " (min ₹" + r.minOrder + ", max ₹" + r.maxOrder + ")");
    const lev = Math.max(1, +r.misLeverage || 1);
    const openVal = js.filter((j) => j.status === "open").reduce((s, j) => s + j.qty * j.entry, 0);
    const cash = r.budget * (1 - r.cashBufferPct / 100) * lev - openVal;
    add("Cash after buffer", value <= cash + 0.005, "Needs ₹" + value.toFixed(0) + ", available ₹" + cash.toFixed(0));
    const dup = js.some((j) => j.status === "open" && j.sym === order.sym);
    add("No duplicate position", !dup, dup ? "Already holding " + order.sym + " today." : "None open in " + order.sym);
    const pass = checks.every((c) => c.ok);
    return { verdict: pass ? "PASS" : "BLOCK", checks, maxLoss: isFinite(loss) ? +loss.toFixed(2) : null, date: today };
  }

  // ------------------------------------------------------------ 9. alerts
  // alert: {id, sym, kind: above|below|stop|target|pctUp|pctDown|time, level, fired}
  function evalAlert(a, quote, tsNow) {
    if (a.fired) return null;
    const t = ist(tsNow == null ? nowSec() : tsNow);
    if (a.kind === "time") { const m = parseHHMM(a.level); return m != null && t.min >= m && t.min < m + 15 ? "It is " + clock12(m) + (a.note ? " — " + a.note : "") : null; }
    if (!quote || quote.price == null) return null;
    const p = quote.price;
    switch (a.kind) {
      case "above": return p >= a.level ? a.sym + " is at ₹" + p.toFixed(2) + " (above ₹" + a.level + ")" : null;
      case "target": return p >= a.level ? a.sym + " reached the target ₹" + a.level + " (now ₹" + p.toFixed(2) + ")" : null;
      case "below": return p <= a.level ? a.sym + " is at ₹" + p.toFixed(2) + " (below ₹" + a.level + ")" : null;
      case "stop": return p <= a.level ? a.sym + " hit the stop ₹" + a.level + " (now ₹" + p.toFixed(2) + ")" : null;
      case "pctUp": return quote.prevClose && (p / quote.prevClose - 1) * 100 >= a.level ? a.sym + " is up " + ((p / quote.prevClose - 1) * 100).toFixed(2) + "% today" : null;
      case "pctDown": return quote.prevClose && (1 - p / quote.prevClose) * 100 >= a.level ? a.sym + " is down " + ((1 - p / quote.prevClose) * 100).toFixed(2) + "% today" : null;
    }
    return null;
  }

  // ------------------------------------------------------------ 10. earnings
  // Yahoo fundamentals-timeseries -> rows by quarter
  function parseFundamentals(doc) {
    const res = (doc && doc.timeseries && doc.timeseries.result) || [];
    const by = {};
    for (const s of res) {
      const type = s.meta && s.meta.type && s.meta.type[0];
      if (!type || !s[type]) continue;
      for (const pt of s[type]) {
        if (!pt || !pt.asOfDate || !pt.reportedValue) continue;
        (by[pt.asOfDate] = by[pt.asOfDate] || { date: pt.asOfDate })[type] = pt.reportedValue.raw;
      }
    }
    const rows = Object.keys(by).sort().map((d) => by[d]);
    const pref = rows.some((r) => Object.keys(r).some((k) => k.indexOf("quarterly") === 0)) ? "quarterly" : "annual";
    const g = (r, k) => r[pref + k];
    const out = rows.map((r) => {
      const rev = g(r, "TotalRevenue"), ni = g(r, "NetIncome"), op = g(r, "OperatingIncome"), gp = g(r, "GrossProfit");
      return {
        date: r.date, revenue: rev, netIncome: ni, eps: g(r, "DilutedEPS"),
        opMargin: rev && op != null ? op / rev * 100 : null, netMargin: rev && ni != null ? ni / rev * 100 : null,
        grossMargin: rev && gp != null ? gp / rev * 100 : null,
      };
    }).filter((r) => r.revenue != null || r.netIncome != null);
    const lag = pref === "quarterly" ? 4 : 1;
    out.forEach((r, i) => {
      const p = out[i - lag];
      if (p) {
        r.revYoY = p.revenue ? (r.revenue / p.revenue - 1) * 100 : null;
        r.niYoY = p.netIncome ? (r.netIncome / Math.abs(p.netIncome) - 1) * 100 * Math.sign(p.netIncome) : null;
      }
    });
    return { period: pref, rows: out };
  }
  function summarizeEarnings(f) {
    const rows = f.rows;
    if (!rows.length) return "No reported numbers found for this company.";
    const L = rows[rows.length - 1];
    const cr = (x) => x == null ? "—" : "₹" + (x / 1e7).toLocaleString("en-IN", { maximumFractionDigits: 0 }) + " Cr";
    const parts = ["Latest " + (f.period === "quarterly" ? "quarter" : "year") + " (" + L.date + "): revenue " + cr(L.revenue)];
    if (L.revYoY != null) parts.push((L.revYoY >= 0 ? "up " : "down ") + Math.abs(L.revYoY).toFixed(1) + "% year on year");
    parts.push("net profit " + cr(L.netIncome) + (L.niYoY != null ? " (" + (L.niYoY >= 0 ? "+" : "") + L.niYoY.toFixed(1) + "% YoY)" : ""));
    if (L.netMargin != null) parts.push("net margin " + L.netMargin.toFixed(1) + "%");
    return parts.join(", ") + ".";
  }

  // ------------------------------------------------------------ 11. bulk / block deals (NSE CSV)
  function parseCSV(text) {
    const rows = [];
    let row = [], cur = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cur.trim()); cur = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur.trim()); if (row.some((x) => x)) rows.push(row); row = []; cur = ""; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur.trim()); if (row.some((x) => x)) rows.push(row); }
    return rows;
  }
  function parseDeals(text, kind) {
    const rows = parseCSV(text);
    if (rows.length < 2) return [];
    const h = rows[0].map((x) => x.toLowerCase());
    const col = (re) => h.findIndex((x) => re.test(x));
    const iD = col(/date/), iS = col(/^symbol/), iN = col(/security/), iC = col(/client/), iB = col(/buy/), iQ = col(/quantity/), iP = col(/price/);
    return rows.slice(1).map((r) => ({
      kind, date: r[iD], sym: r[iS], name: r[iN], client: r[iC], side: /buy/i.test(r[iB] || "") ? "BUY" : "SELL",
      qty: +String(r[iQ] || "0").replace(/,/g, ""), price: +String(r[iP] || "0").replace(/,/g, ""),
    })).filter((d) => d.sym).map((d) => Object.assign(d, { value: d.qty * d.price }));
  }

  const SRK = {
    IST_OFFSET, OPEN_MIN, CLOSE_MIN, SESSION_BARS_5M, NSE_HOLIDAYS, SETUP_LABELS, DEFAULT_RULES,
    ist, nowSec, hhmm, clock12, parseHHMM, holidayName, isTradingDay, marketStatus, nextTradingDay,
    parseYahooChart, sessionsOf, fullSessions, completeDaily, rsi, sma, atr,
    findSetups, scanDailyOne, orbCheck, tagHeadline, entryTimer, roundTick, exitPlan,
    mulberry32, buildPool, simulate, historyReplay, verdict, charges, sizePosition, riskCheck,
    evalAlert, optionCharges, parseFundamentals, summarizeEarnings, parseCSV, parseDeals,
  };
  root.SRKCore = SRK;
  if (typeof module !== "undefined" && module.exports) module.exports = SRK;
})(typeof window !== "undefined" ? window : globalThis);
