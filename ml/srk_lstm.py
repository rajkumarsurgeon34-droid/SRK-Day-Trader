"""SRK Day Trader — LSTM AI signal: shared reference code.

Everything the app computes on the phone / PC (www/js/ai.js) is defined here first:
the candle filter, the 10 features, the labels and the LSTM forward pass. The JS
test (tests/ai.test.js) checks that the app gives the same numbers as this file,
so a model trained here behaves the same inside the app.

Candles: list of dicts {t: epoch ms, o, h, l, c, v} — 5-minute bars.
"""
import math
import numpy as np

IST_MS = 19800000
OPEN_MIN, CLOSE_MIN = 555, 930          # 09:15 .. 15:30 IST
WINDOW = 24                              # 24 x 5 min = 2 hours of context
HORIZON = 3                              # predict the next 3 candles = 15 minutes
LABEL_K = 0.43                           # move threshold in units of expected 15-min volatility (~1/3 per class)
FEATURES = ["ret1", "range", "body", "vwap_dist", "ema_gap", "st_dir", "rsi", "time_of_day", "ret6", "vol20"]
CLASSES = ["down", "flat", "up"]


def stamp(t_ms):
    s = (int(t_ms) + IST_MS) // 1000
    days, rem = divmod(s, 86400)
    return days, rem // 60                 # day number, minute of day (IST)


def prepare(bars):
    """Sort and keep only regular-session candles (same rule as algo.js prepare)."""
    out = []
    for b in sorted(bars, key=lambda x: x["t"]):
        d, m = stamp(b["t"])
        if OPEN_MIN <= m < CLOSE_MIN and b["c"] > 0:
            out.append(dict(b, day=d, min=m))
    return out


def _ema(vals, n):
    k = 2.0 / (n + 1)
    out, e = [], None
    for v in vals:
        e = v if e is None else v * k + e * (1 - k)
        out.append(e)
    return out


def _supertrend(B, n=10, mult=3.0):
    dirs = []
    atr = ub = lb = None
    d = 1
    for i, b in enumerate(B):
        pc = B[i - 1]["c"] if i else b["c"]
        tr = max(b["h"] - b["l"], abs(b["h"] - pc), abs(b["l"] - pc))
        atr = tr if atr is None else (atr * (n - 1) + tr) / n
        mid = (b["h"] + b["l"]) / 2
        bu, bl = mid + mult * atr, mid - mult * atr
        ub = bu if (ub is None or bu < ub or pc > ub) else ub
        lb = bl if (lb is None or bl > lb or pc < lb) else lb
        if d == 1 and b["c"] < lb:
            d = -1
        elif d == -1 and b["c"] > ub:
            d = 1
        dirs.append(d)
    return dirs


def _vwap(B):
    out, pv, vv, day = [], 0.0, 0.0, None
    for b in B:
        if b["day"] != day:
            day, pv, vv = b["day"], 0.0, 0.0
        w = b["v"] if (b.get("v") or 0) > 0 else 1.0
        tp = (b["h"] + b["l"] + b["c"]) / 3
        pv += tp * w
        vv += w
        out.append(pv / vv)
    return out


def features(B):
    """B = prepare(bars). Returns an (n, 10) float64 array of raw (un-normalised) features."""
    n = len(B)
    X = np.zeros((n, len(FEATURES)))
    if not n:
        return X
    closes = [b["c"] for b in B]
    ef, es = _ema(closes, 9), _ema(closes, 21)
    st = _supertrend(B)
    vw = _vwap(B)
    ag = al = 0.0
    r1s = []
    for i, b in enumerate(B):
        c = b["c"]
        r1 = math.log(c / closes[i - 1]) * 100 if i else 0.0
        r1s.append(r1)
        diff = c - closes[i - 1] if i else 0.0
        ag = ag + (max(diff, 0.0) - ag) / 14
        al = al + (max(-diff, 0.0) - al) / 14
        rsi = 0.0 if ag + al == 0 else (ag / (ag + al) - 0.5) * 2      # = (RSI-50)/50
        w = r1s[max(0, i - 19): i + 1]
        m = sum(w) / len(w)
        vol = math.sqrt(sum((x - m) ** 2 for x in w) / len(w))
        X[i] = [
            r1,
            (b["h"] - b["l"]) / c * 100,
            (c - b["o"]) / c * 100,
            (c - vw[i]) / vw[i] * 100,
            (ef[i] - es[i]) / c * 100,
            st[i],
            rsi,
            (b["min"] - OPEN_MIN) / 375.0,
            math.log(c / closes[max(0, i - 6)]) * 100,
            vol,
        ]
    return X


def labels(B, X):
    """Class per candle (0 down, 1 flat, 2 up) for the move over the next HORIZON candles
    of the SAME day; -1 where there is no answer (end of day, warm-up). Also returns the forward return %."""
    n = len(B)
    y = np.full(n, -1, dtype=np.int64)
    fwd = np.full(n, np.nan)
    for i in range(n - HORIZON):
        if B[i + HORIZON]["day"] != B[i]["day"] or i < WINDOW:
            continue
        f = math.log(B[i + HORIZON]["c"] / B[i]["c"]) * 100
        thr = LABEL_K * max(X[i, 9], 1e-4) * math.sqrt(HORIZON)
        y[i] = 2 if f > thr else 0 if f < -thr else 1
        fwd[i] = f
    return y, fwd


def normalise(X, mean, std):
    return np.clip((X - mean) / std, -5, 5)


# ---------------------------------------------------------------- LSTM forward (Keras gate order i, f, c, o)
def _sig(x):
    return 1.0 / (1.0 + np.exp(-x))


def forward(model, Z):
    """model: exported JSON dict. Z: (WINDOW, F) normalised window. Returns [p_down, p_flat, p_up]."""
    Wk = np.asarray(model["lstm"]["kernel"])          # (F, 4U)
    Wr = np.asarray(model["lstm"]["recurrent"])       # (U, 4U)
    bb = np.asarray(model["lstm"]["bias"])            # (4U,)
    U = Wr.shape[0]
    h = np.zeros(U)
    c = np.zeros(U)
    for x in Z:
        z = x @ Wk + h @ Wr + bb
        i, f, g, o = _sig(z[:U]), _sig(z[U:2 * U]), np.tanh(z[2 * U:3 * U]), _sig(z[3 * U:])
        c = f * c + i * g
        h = o * np.tanh(c)
    logits = h @ np.asarray(model["dense"]["kernel"]) + np.asarray(model["dense"]["bias"])
    e = np.exp(logits - logits.max())
    return e / e.sum()


def predict_at(model, Xn, i):
    if i < WINDOW - 1:
        return None
    return forward(model, Xn[i - WINDOW + 1: i + 1])
