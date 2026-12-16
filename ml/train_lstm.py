"""SRK Day Trader — train the LSTM AI signal (runs on GitHub Actions, see .github/workflows/ai-model.yml).

1. Downloads 5-minute candles (Yahoo, last 60 days) for Nifty 50, Bank Nifty, Sensex and the
   Nifty 50 stocks, and merges them with the candle archive kept from earlier runs, so the
   history grows every day beyond Yahoo's 60-day limit.
2. Builds the 10 features from ml/srk_lstm.py and labels each candle down / flat / up for the
   next 15 minutes.
3. Splits by DATE (walk-forward): oldest 70% of days train, next 15% pick the stopping point,
   newest 15% are a test the model never saw.
4. Trains a small LSTM, checks it against simple baselines on the test days and writes
   model JSON for the app (srk-lstm.json) with those honest numbers inside.

Usage: python ml/train_lstm.py --out out/ [--archive out/candles.json.gz] [--synthetic]
"""
import argparse
import datetime as dt
import gzip
import json
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import srk_lstm as S  # noqa: E402

INDICES = {"^NSEI": "NIFTY", "^NSEBANK": "BANKNIFTY", "^BSESN": "SENSEX"}
STOCKS = ["ADANIENT", "ADANIPORTS", "APOLLOHOSP", "ASIANPAINT", "AXISBANK", "BAJAJ-AUTO", "BAJFINANCE", "BAJAJFINSV",
          "BEL", "BHARTIARTL", "CIPLA", "COALINDIA", "DRREDDY", "EICHERMOT", "ETERNAL", "GRASIM", "HCLTECH", "HDFCBANK",
          "HDFCLIFE", "HINDALCO", "HINDUNILVR", "ICICIBANK", "INDIGO", "INFY", "ITC", "JIOFIN", "JSWSTEEL", "KOTAKBANK",
          "LT", "M&M", "MARUTI", "MAXHEALTH", "NESTLEIND", "NTPC", "ONGC", "POWERGRID", "RELIANCE", "SBILIFE", "SBIN",
          "SHRIRAMFIN", "SUNPHARMA", "TATACONSUM", "TMPV", "TATASTEEL", "TCS", "TECHM", "TITAN", "TRENT", "ULTRACEMCO", "WIPRO"]
CONF = 0.45            # a "confident" call: up or down probability at least this, and above the other direction
ARCHIVE_DAYS = 400     # keep about 1.5 years of 5-minute candles in the archive


# ---------------------------------------------------------------- data
def download(sym):
    import yfinance as yf
    for attempt in range(3):
        try:
            df = yf.Ticker(sym).history(period="60d", interval="5m", auto_adjust=False, prepost=False)
            if df is not None and len(df):
                return [{"t": int(ts.timestamp() * 1000), "o": float(r.Open), "h": float(r.High), "l": float(r.Low),
                         "c": float(r.Close), "v": float(r.Volume or 0)} for ts, r in df.iterrows()
                        if np.isfinite([r.Open, r.High, r.Low, r.Close]).all() and r.Close > 0]
        except Exception as e:  # network hiccup — retry
            print("  retry", sym, e)
        time.sleep(2 + attempt * 3)
    return []


def synthetic(n_syms=8, days=90, seed=1):
    """Offline test data: random walks with a little momentum so there is something to learn."""
    rng = np.random.default_rng(seed)
    out = {}
    start = dt.datetime(2026, 6, 1, 3, 45, tzinfo=dt.timezone.utc)   # 09:15 IST
    for s in range(n_syms):
        px, mom, bars = 1000.0 * (s + 1), 0.0, []
        d = 0
        for day in range(days * 7 // 5 + 5):
            date = start + dt.timedelta(days=day)
            if date.weekday() >= 5:
                continue
            d += 1
            if d > days:
                break
            px *= np.exp(rng.normal(0, 0.006))
            for k in range(75):
                mom = 0.6 * mom + rng.normal(0, 0.0008)
                o = px
                px *= np.exp(mom + rng.normal(0, 0.0012))
                hi, lo = max(o, px) * (1 + abs(rng.normal(0, 0.0005))), min(o, px) * (1 - abs(rng.normal(0, 0.0005)))
                bars.append({"t": int((date + dt.timedelta(minutes=5 * k)).timestamp() * 1000), "o": o, "h": hi, "l": lo, "c": px, "v": 0})
        out["SYN%d" % s] = bars
    return out


def load_archive(path):
    if path and os.path.exists(path):
        with gzip.open(path, "rt") as f:
            return json.load(f)
    return {}


def merge(old, new):
    by_t = {b["t"]: b for b in old}
    by_t.update({b["t"]: b for b in new})
    cutoff = (time.time() - ARCHIVE_DAYS * 86400) * 1000
    return [by_t[t] for t in sorted(by_t) if t >= cutoff]


# ---------------------------------------------------------------- dataset
def build(candles):
    per = {}
    for sym, bars in candles.items():
        B = S.prepare(bars)
        if len(B) < S.WINDOW + 200:
            continue
        X = S.features(B)
        y, fwd = S.labels(B, X)
        per[sym] = (B, X, y, fwd)
    return per


def windows(Xn, idx):
    W = S.WINDOW
    return np.stack([Xn[i - W + 1: i + 1] for i in idx]).astype(np.float32)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="out")
    ap.add_argument("--archive", default=None, help="candle archive from the previous run (json.gz)")
    ap.add_argument("--synthetic", action="store_true", help="offline test run on made-up candles")
    ap.add_argument("--epochs", type=int, default=40)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)

    # 1. candles
    if a.synthetic:
        candles = synthetic()
    else:
        candles = load_archive(a.archive)
        print("archive:", len(candles), "symbols")
        for ysym in list(INDICES) + [s + ".NS" for s in STOCKS]:
            key = INDICES.get(ysym, ysym.replace(".NS", ""))
            new = download(ysym)
            print("  %-12s %5d new candles" % (key, len(new)))
            candles[key] = merge(candles.get(key, []), new)
        with gzip.open(os.path.join(a.out, "candles.json.gz"), "wt") as f:
            json.dump(candles, f, separators=(",", ":"))

    per = build(candles)
    if not per:
        sys.exit("No usable candles")
    all_days = sorted({b["day"] for B, *_ in per.values() for b in B})
    if len(all_days) < 30:
        sys.exit("Need at least 30 trading days of candles, have %d" % len(all_days))
    d_train = all_days[int(len(all_days) * 0.70)]
    d_test = all_days[int(len(all_days) * 0.85)]
    iso = lambda d: (dt.date(1970, 1, 1) + dt.timedelta(days=int(d))).isoformat()
    print("days %s..%s | train < %s | val < %s | test >= %s" % (iso(all_days[0]), iso(all_days[-1]), iso(d_train), iso(d_test), iso(d_test)))

    # 2. normalisation from TRAINING days only
    tr_rows = np.concatenate([X[[b["day"] < d_train for b in B]] for B, X, _, _ in per.values()])
    mean, std = tr_rows.mean(0), tr_rows.std(0)
    std[std < 1e-9] = 1.0

    parts = {"train": [], "val": [], "test": []}
    for sym, (B, X, y, fwd) in per.items():
        Xn = S.normalise(X, mean, std)
        idx = np.where(y >= 0)[0]
        days = np.array([B[i]["day"] for i in idx])
        for name, m in (("train", days < d_train), ("val", (days >= d_train) & (days < d_test)), ("test", days >= d_test)):
            sel = idx[m]
            if len(sel):
                parts[name].append((sym, windows(Xn, sel), y[sel], fwd[sel]))
    cat = lambda name, k: np.concatenate([p[k] for p in parts[name]])
    Xtr, ytr = cat("train", 1), cat("train", 2)
    Xva, yva = cat("val", 1), cat("val", 2)
    Xte, yte, fte = cat("test", 1), cat("test", 2), cat("test", 3)
    print("samples train %d  val %d  test %d" % (len(ytr), len(yva), len(yte)))

    # 3. model
    import tensorflow as tf
    tf.keras.utils.set_random_seed(7)
    model = tf.keras.Sequential([
        tf.keras.Input((S.WINDOW, len(S.FEATURES))),
        tf.keras.layers.LSTM(24),
        tf.keras.layers.Dense(3, activation="softmax"),
    ])
    model.compile(optimizer=tf.keras.optimizers.Adam(1e-3), loss="sparse_categorical_crossentropy", metrics=["accuracy"])
    counts = np.bincount(ytr, minlength=3)
    cw = {k: len(ytr) / (3 * max(1, counts[k])) for k in range(3)}
    model.fit(Xtr, ytr, validation_data=(Xva, yva), epochs=a.epochs, batch_size=512, class_weight=cw, verbose=2,
              callbacks=[tf.keras.callbacks.EarlyStopping(patience=4, restore_best_weights=True)])

    # 4. honest test on unseen days
    def evaluate(P, yy, ff):
        pred = P.argmax(1)
        acc = float((pred == yy).mean())
        base = float(np.bincount(yy, minlength=3).max() / len(yy))      # "always the most common answer"
        up = (P[:, 2] >= CONF) & (P[:, 2] > P[:, 0])
        dn = (P[:, 0] >= CONF) & (P[:, 0] > P[:, 2])
        sig = np.where(up, 1, np.where(dn, -1, 0))
        n_conf = int((sig != 0).sum())
        hits = ((sig * ff) > 0)[sig != 0]
        edge = float((sig * ff)[sig != 0].mean() * 100) if n_conf else 0.0     # basis points per call, before costs
        return {"n": int(len(yy)), "accuracy": round(acc * 100, 2), "baseline": round(base * 100, 2),
                "confident": n_conf, "confidentShare": round(n_conf / len(yy) * 100, 1),
                "hitRate": round(float(hits.mean()) * 100, 2) if n_conf else None, "edgeBps": round(edge, 2)}
    Pte = model.predict(Xte, batch_size=2048, verbose=0)
    metrics = evaluate(Pte, yte, fte)
    per_index = {}
    off = 0
    for sym, Xs, ys, fs in parts["test"]:
        if sym in INDICES.values():
            per_index[sym] = evaluate(Pte[off: off + len(ys)], ys, fs)
        off += len(ys)
    reasons = []
    if metrics["accuracy"] < metrics["baseline"] + 1:
        reasons.append("accuracy %.1f%% is not clearly above the %.1f%% you get by always giving the most common answer" % (metrics["accuracy"], metrics["baseline"]))
    if metrics["confident"] < 200:
        reasons.append("only %d confident calls on the test days — too few to judge" % metrics["confident"])
    elif (metrics["hitRate"] or 0) < 52:
        reasons.append("confident calls were right only %.1f%% of the time (coin flip = 50%%)" % (metrics["hitRate"] or 0))
    if metrics["edgeBps"] < 1:
        reasons.append("average move in the called direction is %.1f bps — smaller than trading costs" % metrics["edgeBps"])
    quality = "pass" if not reasons else "weak"
    print(json.dumps({"test": metrics, "indices": per_index, "quality": quality, "reasons": reasons}, indent=1))

    # 5. export + check that the plain-maths forward pass (= the app's) matches Keras
    k, r, b = model.layers[0].get_weights()
    dk, db = model.layers[1].get_weights()
    rnd = lambda arr: np.round(arr.astype(np.float64), 6).tolist()
    out = {
        "format": "srk-lstm/1", "name": "SRK LSTM 15-min direction",
        "trainedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "interval": 5, "window": S.WINDOW, "horizon": S.HORIZON, "labelK": S.LABEL_K, "features": S.FEATURES, "classes": S.CLASSES,
        "mean": rnd(mean), "std": rnd(std), "conf": CONF,
        "lstm": {"units": int(r.shape[0]), "kernel": rnd(k), "recurrent": rnd(r), "bias": rnd(b)},
        "dense": {"kernel": rnd(dk), "bias": rnd(db)},
        "data": {"symbols": len(per), "from": iso(all_days[0]), "to": iso(all_days[-1]), "trainTo": iso(all_days[all_days.index(d_train) - 1]), "valFrom": iso(d_train),
                 "testFrom": iso(d_test), "days": len(all_days), "synthetic": bool(a.synthetic)},
        "test": metrics, "indices": per_index, "quality": quality, "reasons": reasons,
    }
    pick = np.random.default_rng(0).choice(len(Xte), size=min(200, len(Xte)), replace=False)
    diff = max(float(np.abs(S.forward(out, Xte[i].astype(np.float64)) - Pte[i]).max()) for i in pick)
    print("app-maths vs Keras max difference: %.2e" % diff)
    if diff > 2e-3:
        sys.exit("Exported weights do not reproduce Keras — not publishing")
    with open(os.path.join(a.out, "srk-lstm.json"), "w") as f:
        json.dump(out, f, separators=(",", ":"))
    with open(os.path.join(a.out, "summary.md"), "w") as f:
        f.write("## SRK LSTM model — %s\n\n" % out["trainedAt"])
        f.write("Quality: **%s**%s\n\n" % (quality.upper(), "" if not reasons else " — " + "; ".join(reasons)))
        f.write("Data: %d symbols, %s → %s (%d days); test days from %s (never seen in training).\n\n" % (len(per), out["data"]["from"], out["data"]["to"], len(all_days), out["data"]["testFrom"]))
        f.write("| | Accuracy | Always-same baseline | Confident calls | Hit rate | Edge (bps) |\n|---|---|---|---|---|---|\n")
        for name, m in [("All test", metrics)] + list(per_index.items()):
            f.write("| %s | %.1f%% | %.1f%% | %d (%.0f%%) | %s | %.1f |\n" % (name, m["accuracy"], m["baseline"], m["confident"], m["confidentShare"],
                    "%.1f%%" % m["hitRate"] if m["hitRate"] is not None else "—", m["edgeBps"]))
    print("wrote", os.path.join(a.out, "srk-lstm.json"))


if __name__ == "__main__":
    main()
