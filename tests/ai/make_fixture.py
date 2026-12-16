"""Writes tests/ai/fixture.json: candles, a small random LSTM, and the features + probabilities
ml/srk_lstm.py computes for them. tests/ai.test.js checks www/js/ai.js gives the same numbers.
Run again after changing the features: python tests/ai/make_fixture.py"""
import json, math, os, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "ml"))
import srk_lstm as S

rng = np.random.default_rng(42)
bars, px = [], 24000.0
t0 = 1764560700000            # 2025-12-01 09:15 IST
for d in range(4):
    for k in range(76):       # 76 → includes a 15:30 candle that must be dropped
        o = px
        px *= math.exp(rng.normal(0, 0.0015))
        bars.append({"t": t0 + d * 86400000 + k * 300000, "o": round(o, 2), "h": round(max(o, px) * 1.0006, 2),
                     "l": round(min(o, px) * 0.9994, 2), "c": round(px, 2), "v": int(rng.integers(0, 5000)) if d % 2 else 0})
bars.insert(5, {"t": t0 - 3600000, "o": 1, "h": 1, "l": 1, "c": 1, "v": 0})   # pre-open candle, must be dropped
U, F = 6, len(S.FEATURES)
model = {"format": "srk-lstm/1", "trainedAt": "2026-12-14T00:00:00Z", "interval": 5, "window": S.WINDOW, "horizon": S.HORIZON,
         "features": S.FEATURES, "conf": 0.45, "quality": "pass", "reasons": [], "data": {"synthetic": False},
         "mean": rng.normal(0, 0.2, F).round(6).tolist(), "std": (rng.uniform(0.5, 2, F)).round(6).tolist(),
         "lstm": {"units": U, "kernel": rng.normal(0, 0.4, (F, 4 * U)).round(6).tolist(), "recurrent": rng.normal(0, 0.4, (U, 4 * U)).round(6).tolist(),
                  "bias": rng.normal(0, 0.2, 4 * U).round(6).tolist()},
         "dense": {"kernel": rng.normal(0, 0.6, (U, 3)).round(6).tolist(), "bias": rng.normal(0, 0.2, 3).round(6).tolist()}}
B = S.prepare(bars)
X = S.features(B)
Xn = S.normalise(X, np.array(model["mean"]), np.array(model["std"]))
check = [S.WINDOW - 1, 40, 75, 76, 150, 225, len(B) - 1]
out = {"bars": bars, "model": model, "n": len(B), "features": X.tolist(),
       "probs": {str(i): S.predict_at(model, Xn, i).tolist() for i in check}}
y, fwd = S.labels(B, X)
out["labels"] = y.tolist()
json.dump(out, open(os.path.join(os.path.dirname(__file__), "fixture.json"), "w"))
print("fixture:", len(B), "candles, checked", check)
