/* SRK Day Trader — small canvas charts (candles with levels, Time Machine fan, histogram) */
(function (root) {
  "use strict";
  function setup(cv, h) {
    const dpr = root.devicePixelRatio || 1, w = cv.clientWidth || 600;
    cv.width = w * dpr; cv.height = h * dpr; cv.style.height = h + "px";
    const g = cv.getContext("2d"); g.scale(dpr, dpr);
    g.font = "13px system-ui"; return { g, w, h };
  }
  const COL = { up: "#22c55e", down: "#f04444", grid: "#223044", text: "#a9b6c6", accent: "#f5b301", blue: "#4ea1ff" };

  // bars: [{o,h,l,c,min}], levels: [{y, label, color, dash}]
  function candles(cv, bars, levels, opts) {
    opts = opts || {};
    const { g, w, h } = setup(cv, opts.height || 280);
    if (!bars.length) { g.fillStyle = COL.text; g.fillText("No bars yet", 12, 24); return; }
    const pad = { l: 8, r: 62, t: 12, b: 22 };
    let lo = Infinity, hi = -Infinity;
    bars.forEach((b) => { lo = Math.min(lo, b.l); hi = Math.max(hi, b.h); });
    (levels || []).forEach((L) => { if (L.y) { lo = Math.min(lo, L.y); hi = Math.max(hi, L.y); } });
    const span = (hi - lo) || 1; lo -= span * 0.04; hi += span * 0.04;
    const Y = (v) => pad.t + (hi - v) / (hi - lo) * (h - pad.t - pad.b);
    const n = Math.max(bars.length, opts.slots || 0), cw = (w - pad.l - pad.r) / n;
    g.strokeStyle = COL.grid; g.fillStyle = COL.text; g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const v = lo + (hi - lo) * i / 4, y = Y(v);
      g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke();
      g.fillText(v.toFixed(v > 1000 ? 0 : 1), w - pad.r + 6, y + 4);
    }
    bars.forEach((b, i) => {
      const x = pad.l + i * cw + cw / 2, up = b.c >= b.o;
      g.strokeStyle = g.fillStyle = up ? COL.up : COL.down;
      g.beginPath(); g.moveTo(x, Y(b.h)); g.lineTo(x, Y(b.l)); g.stroke();
      const bw = Math.max(1, cw * 0.7), y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c));
      g.fillRect(x - bw / 2, y1, bw, Math.max(1, y2 - y1));
    });
    g.fillStyle = COL.text;
    const C = root.SRKCore;
    [0, Math.floor(bars.length / 2), bars.length - 1].forEach((i) => {
      if (bars[i] && bars[i].min != null) g.fillText(C.clock12(bars[i].min).replace(" ", ""), Math.min(w - pad.r - 50, pad.l + i * cw), h - 6);
    });
    (levels || []).forEach((L) => {
      if (!L.y) return;
      const y = Y(L.y);
      g.strokeStyle = L.color || COL.accent; g.setLineDash(L.dash ? [6, 4] : []); g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke(); g.setLineDash([]);
      g.fillStyle = L.color || COL.accent; g.fillText(L.label, pad.l + 4, y - 4);
    });
  }

  // bands: [[p5,p25,p50,p75,p95] per bar]
  function fan(cv, bands, entry, stop, target) {
    const { g, w, h } = setup(cv, 240);
    const pad = { l: 8, r: 62, t: 12, b: 16 };
    let lo = stop, hi = target;
    bands.forEach((b) => { lo = Math.min(lo, b[0]); hi = Math.max(hi, b[4]); });
    const span = hi - lo || 1; lo -= span * .05; hi += span * .05;
    const Y = (v) => pad.t + (hi - v) / (hi - lo) * (h - pad.t - pad.b);
    const X = (i) => pad.l + i / Math.max(1, bands.length - 1) * (w - pad.l - pad.r);
    const area = (a, b, col) => {
      g.fillStyle = col; g.beginPath();
      bands.forEach((q, i) => (i ? g.lineTo(X(i), Y(q[a])) : g.moveTo(X(i), Y(q[a]))));
      for (let i = bands.length - 1; i >= 0; i--) g.lineTo(X(i), Y(bands[i][b]));
      g.closePath(); g.fill();
    };
    area(0, 4, "rgba(78,161,255,.16)"); area(1, 3, "rgba(78,161,255,.30)");
    g.strokeStyle = COL.blue; g.lineWidth = 2; g.beginPath();
    bands.forEach((q, i) => (i ? g.lineTo(X(i), Y(q[2])) : g.moveTo(X(i), Y(q[2])))); g.stroke();
    [[target, "Target ₹" + target, COL.up, -4], [entry, "Entry ₹" + entry, COL.accent, -4], [stop, "Stop ₹" + stop, COL.down, 14]].forEach(([v, t, c, dy]) => {
      g.strokeStyle = g.fillStyle = c; g.setLineDash([6, 4]); g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(pad.l, Y(v)); g.lineTo(w - pad.r, Y(v)); g.stroke(); g.setLineDash([]);
      g.fillText(t, w - pad.r - 110, Y(v) + dy);
    });
  }

  function hist(cv, H, entry) {
    const { g, w, h } = setup(cv, 150);
    const max = Math.max.apply(null, H.bins) || 1, n = H.bins.length, bw = (w - 16) / n;
    H.bins.forEach((v, i) => {
      const x0 = H.lo + (H.hi - H.lo) * (i + .5) / n;
      g.fillStyle = x0 >= entry ? COL.up : COL.down;
      const bh = (h - 30) * v / max; g.fillRect(8 + i * bw + 1, h - 20 - bh, bw - 2, bh);
    });
    g.fillStyle = COL.text; g.fillText("₹" + H.lo.toFixed(1), 8, h - 4); g.fillText("₹" + H.hi.toFixed(1), w - 70, h - 4);
    g.fillText("Price at square-off", w / 2 - 60, h - 4);
  }
  root.SRKChart = { candles, fan, hist };
})(window);
