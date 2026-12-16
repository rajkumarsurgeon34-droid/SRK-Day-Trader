/* SRK Day Trader — LSTM AI signal (on-device). ShazVerse Technologies.
   The model is trained every weekday on GitHub Actions (ml/train_lstm.py) and published as
   srk-lstm.json on the "ai-model" release. This file:
     • downloads and caches that model,
     • builds the same 10 features as ml/srk_lstm.py from 5-minute candles,
     • runs the LSTM in plain JavaScript (24 units — a few milliseconds per call),
     • keeps a live scorecard of its calls and switches itself off when it stops working.
   Output per candle: probabilities that the next 15 minutes are down / flat / up.
   It is a filter for the Algo lab, never an order.                                      */
(function (root) {
  "use strict";
  const IST = 19800000, OPEN = 555, CLOSE = 930;
  const MODEL_URL = "https://github.com/rajkumarsurgeon34-droid/SRK-Day-Trader/releases/download/ai-model/srk-lstm.json";
  const REFRESH_MS = 6 * 3600 * 1000, STALE_DAYS = 14, LIVE_MIN_CALLS = 40, LIVE_MIN_HIT = 50, LOG_MAX = 800;

  const store = {
    get(k, d) { try { const v = root.localStorage && root.localStorage.getItem("srk.ai." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { root.localStorage && root.localStorage.setItem("srk.ai." + k, JSON.stringify(v)); } catch (e) { /* storage full or unavailable */ } },
  };

  // ------------------------------------------------------------ candles → features (mirror of ml/srk_lstm.py)
  function stamp(t) { const d = new Date(t + IST); return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; }
  function prepare(bars) {
    return bars.slice().sort((a, b) => a.t - b.t).map((b) => Object.assign({}, b, stamp(b.t))).filter((b) => b.min >= OPEN && b.min < CLOSE && b.c > 0);
  }
  const dayKey = (b) => (b.day != null ? b.day : b.date);

  function features(B) {
    const n = B.length, X = new Array(n);
    if (!n) return X;
    const kf = 2 / 10, ks = 2 / 22;
    let ef = null, es = null, atr = null, ub = null, lb = null, dir = 1, pv = 0, vv = 0, day = null, ag = 0, al = 0;
    const r1s = new Array(n);
    for (let i = 0; i < n; i++) {
      const b = B[i], c = b.c, pc = i ? B[i - 1].c : c;
      ef = ef == null ? c : c * kf + ef * (1 - kf);
      es = es == null ? c : c * ks + es * (1 - ks);
      // Supertrend(10, 3)
      const tr = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
      atr = atr == null ? tr : (atr * 9 + tr) / 10;
      const mid = (b.h + b.l) / 2, bu = mid + 3 * atr, bl = mid - 3 * atr;
      ub = ub == null || bu < ub || pc > ub ? bu : ub;
      lb = lb == null || bl > lb || pc < lb ? bl : lb;
      if (dir === 1 && c < lb) dir = -1; else if (dir === -1 && c > ub) dir = 1;
      // session VWAP (equal weights when there is no volume)
      if (dayKey(b) !== day) { day = dayKey(b); pv = 0; vv = 0; }
      const w = b.v > 0 ? b.v : 1;
      pv += (b.h + b.l + c) / 3 * w; vv += w;
      const vw = pv / vv;
      // RSI(14), Wilder
      const diff = i ? c - pc : 0;
      ag += (Math.max(diff, 0) - ag) / 14; al += (Math.max(-diff, 0) - al) / 14;
      const rsi = ag + al === 0 ? 0 : (ag / (ag + al) - 0.5) * 2;
      const r1 = i ? Math.log(c / pc) * 100 : 0;
      r1s[i] = r1;
      let s = 0, m = 0, cnt = 0;
      for (let k = Math.max(0, i - 19); k <= i; k++) { s += r1s[k]; cnt++; }
      m = s / cnt; s = 0;
      for (let k = Math.max(0, i - 19); k <= i; k++) s += (r1s[k] - m) * (r1s[k] - m);
      X[i] = [r1, (b.h - b.l) / c * 100, (c - b.o) / c * 100, (c - vw) / vw * 100, (ef - es) / c * 100, dir, rsi,
        (b.min - OPEN) / 375, Math.log(c / B[Math.max(0, i - 6)].c) * 100, Math.sqrt(s / cnt)];
    }
    return X;
  }
  function normalise(model, X) {
    return X.map((row) => row.map((v, j) => Math.max(-5, Math.min(5, (v - model.mean[j]) / model.std[j]))));
  }

  // ------------------------------------------------------------ LSTM forward (Keras gate order i, f, c, o)
  const sig = (x) => 1 / (1 + Math.exp(-x));
  function forward(model, Z) {
    const K = model.lstm.kernel, R = model.lstm.recurrent, bias = model.lstm.bias, U = R.length, F = K.length;
    let h = new Float64Array(U), c = new Float64Array(U);
    const z = new Float64Array(4 * U);
    for (const x of Z) {
      for (let j = 0; j < 4 * U; j++) z[j] = bias[j];
      for (let f = 0; f < F; f++) { const xf = x[f], row = K[f]; if (xf) for (let j = 0; j < 4 * U; j++) z[j] += xf * row[j]; }
      for (let u = 0; u < U; u++) { const hu = h[u], row = R[u]; if (hu) for (let j = 0; j < 4 * U; j++) z[j] += hu * row[j]; }
      const h2 = new Float64Array(U), c2 = new Float64Array(U);
      for (let u = 0; u < U; u++) {
        const ig = sig(z[u]), fg = sig(z[U + u]), g = Math.tanh(z[2 * U + u]), og = sig(z[3 * U + u]);
        c2[u] = fg * c[u] + ig * g; h2[u] = og * Math.tanh(c2[u]);
      }
      h = h2; c = c2;
    }
    const DK = model.dense.kernel, logits = model.dense.bias.slice();
    for (let u = 0; u < U; u++) for (let k = 0; k < logits.length; k++) logits[k] += h[u] * DK[u][k];
    const mx = Math.max.apply(null, logits), e = logits.map((v) => Math.exp(v - mx)), s = e.reduce((a, v) => a + v, 0);
    return e.map((v) => v / s);   // [down, flat, up]
  }

  // predictor over prepared candles B (algo.js P.B works too): aiAt(i) → [down, flat, up] or null, cached
  function predictor(model, B) {
    const Xn = normalise(model, features(B)), W = model.window, cache = new Array(B.length);
    return function (i) {
      if (i < W - 1 || i >= B.length) return null;
      if (!cache[i]) cache[i] = forward(model, Xn.slice(i - W + 1, i + 1));
      return cache[i];
    };
  }
  // call on the latest COMPLETED candle (drops a candle still forming when nowMs is given)
  function latest(model, bars, nowMs) {
    let B = prepare(bars);
    if (nowMs) { const n = stamp(nowMs); B = B.filter((b) => !(b.date === n.date && b.min + model.interval > n.min)); }
    if (B.length < model.window) return null;
    const i = B.length - 1, p = predictor(model, B)(i), b = B[i];
    return { p, call: callOf(model, p), t: b.t, date: b.date, min: b.min, close: b.c, B, i };
  }
  function callOf(model, p, conf) {
    conf = conf == null ? (model.conf || 0.45) : conf;
    if (!p) return 0;
    if (p[2] >= conf && p[2] > p[0]) return 1;
    if (p[0] >= conf && p[0] > p[2]) return -1;
    return 0;
  }
  // a direction is named only when it is a confident call (same rule as the filter); otherwise "No clear call"
  function describe(p, model) {
    if (!p) return { label: "No signal", tone: "" };
    const call = callOf(model || {}, p);
    if (call === 1) return { label: "Bullish " + Math.round(p[2] * 100) + "%", tone: "up" };
    if (call === -1) return { label: "Bearish " + Math.round(p[0] * 100) + "%", tone: "down" };
    if (p[1] >= 0.5) return { label: "Sideways " + Math.round(p[1] * 100) + "%", tone: "" };
    return { label: "No clear call", tone: "muted" };
  }

  // ------------------------------------------------------------ model download + cache
  function valid(m) {
    return m && m.format === "srk-lstm/1" && m.lstm && m.dense && Array.isArray(m.mean) && m.mean.length === m.features.length &&
      m.lstm.kernel.length === m.features.length && m.lstm.recurrent.length === m.lstm.units;
  }
  let mem = null;
  function cached() { if (!mem) { const c = store.get("model", null); if (c && valid(c.model)) mem = c; } return mem; }
  async function load(force) {
    const c = cached();
    if (!force && c && Date.now() - c.fetchedAt < REFRESH_MS) return c.model;
    try {
      const get = root.SRKData && root.SRKData.get;
      const m = get ? await get(MODEL_URL + "?t=" + Date.now(), "json") : await (await fetch(MODEL_URL, { cache: "no-store" })).json();
      if (!valid(m)) throw new Error("Model file is not in the expected format");
      if (!c || c.model.trainedAt !== m.trainedAt) store.set("model", { model: m, fetchedAt: Date.now() }); else { c.fetchedAt = Date.now(); store.set("model", c); }
      mem = store.get("model", null) || { model: m, fetchedAt: Date.now() };
      return m;
    } catch (e) {
      if (c) return c.model;   // offline — keep using the cached model
      throw new Error("Could not download the AI model (" + (e.message || e) + "). It is published by the 'Train AI model' GitHub Action.");
    }
  }

  // ------------------------------------------------------------ live scorecard
  // log(sym, res): remember a call; resolve(sym, bars): score earlier calls once 15 minutes have passed
  function log(sym, res) {
    if (!res || !res.p) return;
    const L = store.get("log", []), key = sym + "@" + res.t;
    if (L.some((x) => x.k === key)) return;
    L.push({ k: key, sym, t: res.t, date: res.date, c: res.close, p: res.p.map((v) => Math.round(v * 1000) / 1000), call: res.call, at: Date.now() });
    store.set("log", L.slice(-LOG_MAX));
  }
  function resolve(sym, bars, model) {
    const L = store.get("log", []); let changed = false;
    const B = prepare(bars), pos = new Map(B.map((b, i) => [b.t, i])), H = (model && model.horizon) || 3;
    for (const x of L) {
      if (x.sym !== sym || x.fwd != null) continue;
      const i = pos.get(x.t);
      if (i == null || i + H >= B.length) continue;
      if (B[i + H].date !== B[i].date) { x.fwd = 0; x.void = true; changed = true; continue; }
      x.fwd = Math.round(Math.log(B[i + H].c / B[i].c) * 1e6) / 1e4;   // %
      x.hit = x.call ? x.call * x.fwd > 0 : null;
      changed = true;
    }
    if (changed) store.set("log", L);
  }
  function live() {
    const L = store.get("log", []).filter((x) => x.fwd != null && !x.void);
    const calls = L.filter((x) => x.call), recent = calls.slice(-100), hits = recent.filter((x) => x.hit).length;
    return { logged: store.get("log", []).length, scored: L.length, calls: calls.length, recent: recent.length,
      hitRate: recent.length ? hits / recent.length * 100 : null,
      edgeBps: recent.length ? recent.reduce((a, x) => a + x.call * x.fwd, 0) / recent.length * 100 : null, list: L.slice(-40).reverse() };
  }

  // can the Algo lab use the model right now? { ok, why, model }
  function status() {
    const c = cached();
    if (!c) return { ok: false, why: "AI model not downloaded yet" };
    const m = c.model, ageDays = (Date.now() - Date.parse(m.trainedAt)) / 864e5, lv = live();
    if (m.data && m.data.synthetic) return { ok: false, why: "This model was trained on test data only", model: m, live: lv, ageDays };
    if (m.quality !== "pass") return { ok: false, why: "Training test failed: " + (m.reasons || []).join("; "), model: m, live: lv, ageDays };
    if (ageDays > STALE_DAYS) return { ok: false, why: "Model is " + Math.floor(ageDays) + " days old — the daily training has stopped", model: m, live: lv, ageDays };
    if (lv.recent >= LIVE_MIN_CALLS && lv.hitRate < LIVE_MIN_HIT)
      return { ok: false, why: "Switched off: right on only " + lv.hitRate.toFixed(0) + "% of its last " + lv.recent + " live calls", model: m, live: lv, ageDays };
    return { ok: true, why: "", model: m, live: lv, ageDays };
  }

  const api = { MODEL_URL, stamp, prepare, features, normalise, forward, predictor, latest, callOf, describe, valid, load, cached, log, resolve, live, status,
    _reset() { mem = null; } };
  root.SRKAI = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
