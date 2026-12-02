// node --test android-app/tests  — checks the app's JS logic against the Python skills
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const W = new URL('../../www/st/', import.meta.url);
const core = await import(new URL('core.js', W));
const S = await import(new URL('skills.js', W));
const E = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url)));
const close = (a, b, tol = 0.02, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('charges match Python', () => {
  for (const [k, args] of [['charges', ['options', 100, 110, 65]], ['charges_fut', ['futures', 56200, 56260, 30]]]) {
    const js = core.roundTripCharges(...args);
    for (const f of ['brokerage', 'stt', 'stamp', 'gst', 'total']) close(js[f], E[k][f === 'exchange' ? 'exchange_txn' : f === 'stamp' ? 'stamp_duty' : f], 0.02, `${k}.${f}`);
  }
  close(core.breakevenMove('options', 100, 65), E.breakeven, 0.02, 'breakeven');
});
test('expiry calendar matches Python', () => {
  for (const s of ['NIFTY', 'BANKNIFTY', 'SENSEX'])
    assert.deepEqual(core.upcomingExpiries(s, core.parseISO('2026-11-21'), 4).map((e) => e.expiry), E.expiries[s]);
});
test('iron condor matches Python', () => {
  const r = S.analyzeStrategy(S.presetLegs('iron_condor', [25600, 25800, 26200, 26400]), 26000, 6, 12, 65);
  close(r.netPerUnit, E.ic.net_premium_per_unit, 0.05, 'net');
  close(r.maxProfit, E.ic.max_profit, 5, 'maxProfit'); close(r.maxLoss, E.ic.max_loss, 5, 'maxLoss');
  r.breakevens.forEach((b, i) => close(b, E.ic.breakevens[i], 0.5, 'be'));
  close(r.greeks.theta, E.ic.theta, 0.5, 'theta');
});
test('position sizes match Python', () => {
  assert.equal(S.sizeDerivative('option-buy', 200000, 1, 65, 110, 85).lots, E.sz);
  assert.equal(S.sizeEquity(300000, 0.5, 1450, 1432, true, 5).shares, E.eq);
});
test('option chain matches Python', () => {
  const rows = E.chain_in.map((r) => ({ strike: r.strike, ceOi: r.ce_oi, ceChgOi: r.ce_chg_oi, ceLtp: r.ce_ltp, ceChg: r.ce_chg, ceIv: r.ce_iv, peOi: r.pe_oi, peChgOi: r.pe_chg_oi, peLtp: r.pe_ltp, peChg: r.pe_chg, peIv: r.pe_iv }));
  const a = S.analyzeChain(rows, 26010);
  close(a.pcr, E.chain.pcr, 0.001, 'pcr'); assert.equal(a.maxPain, E.chain.max_pain);
  assert.equal(a.resistance[0].strike, E.chain.res); assert.equal(a.support[0].strike, E.chain.sup);
  assert.equal(a.bias.replace(' ', '_'), E.chain.bias);
});
test('technicals match Python', () => {
  const t = S.technicals(E.ohlc);
  close(t.rsi14, E.tech.rsi, 0.06, 'rsi'); close(t.atr14, E.tech.atr, 0.01, 'atr'); close(t.supertrend.value, E.tech.st, 0.01, 'supertrend');
  close(t.ema[200], E.tech.ema200, 0.01, 'ema200'); assert.equal(t.score, E.tech.score);
});
test('market regime matches Python', () => {
  const r = S.marketRegime({ nifty: E.ohlc, vix: E.vix, global: { gift_nifty_pct: 0.3, nasdaq: 0.5 } });
  assert.equal(r.score, E.regime.score); assert.equal(r.posture, E.regime.posture); close(r.expectedMove, E.regime.move, 0.1, 'move');
});
test('risk guard rules', () => {
  const T = (...p) => p.map((n, i) => ({ time: `10:0${i}`, net: n }));
  assert.equal(S.riskGuard([], 100000).status, 'GO');
  assert.equal(S.riskGuard(T(-1500, -600), 100000).status, 'STOP');
  assert.equal(S.riskGuard(T(500, -100, -100, -100), 100000).status, 'STOP');
  assert.equal(S.riskGuard([], 100000, {}, { now: '15:10' }).status, 'STOP');
});
test('TOTP matches RFC 6238 test vector', async () => {
  globalThis.window = globalThis.window || {};
  const D = await import(new URL('data.js', W));
  // RFC 6238 SHA-1 secret "12345678901234567890" = base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ, T=59s → 94287082 (8 digits) → 287082
  assert.equal(await D.totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59000), '287082');
});
test('INR formatting', () => {
  assert.equal(core.inr(1234567.8, 2), '₹12,34,567.80');
  assert.equal(core.inr(-950), '-₹950');
});
test('HDFC feed decoder reads index and option packets', async () => {
  const pb = await import(new URL('pb.js', W));
  const frame = pb.encodeForTest([
    { instrumentId: 26000, packetType: 2, index: { name: 'NIFTY 50', ltp: 26012.5, high: 26050, low: 25930, open: 25960, close: 25980 } },
    { instrumentId: 4523311, packetType: 3, mbp: { ltp: 112.35, open: 98, high: 120, low: 95, close: 101, volume: 1234567, oi: 8765400 } },
  ]);
  const p = pb.decodeFrame(frame);
  assert.equal(p.length, 2);
  assert.equal(p[0].instrumentId, 26000); assert.equal(pb.PACKET_EXCHANGE[p[0].packetType], 'NSE_INDEX');
  close(p[0].index.ltp, 26012.5, 1e-9, 'index ltp'); assert.equal(p[0].index.name, 'NIFTY 50');
  assert.equal(p[1].mbp.oi, 8765400); close(p[1].mbp.ltp, 112.35, 1e-9, 'opt ltp'); assert.equal(p[1].mbp.volume, 1234567);
  assert.equal(pb.PACKET_EXCHANGE[p[1].packetType], 'NFO');
});
test('participant-wise OI parser and FII positioning', () => {
  // laid out like NSE's fao_participant_oi_DDMMYYYY.csv (quoted title, tab in two headers); numbers are a test fixture
  const csv = [
    '"Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Nov 26, 2026",,,,,,,,,,,,,,',
    'Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short\t,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,Total Long Contracts\t,Total Short Contracts',
    'Client,200000,40000,2500000,300000,4000000,3500000,3800000,3900000,900000,400000,700000,350000,11500000,9090000',
    'DII,80000,10000,150000,2900000,100,0,0,0,0,0,0,0,230100,2910000',
    'FII,37660,126129,1400000,1300000,600000,700000,650000,500000,200000,100000,150000,90000,3037660,2816129',
    'Pro,50000,90000,600000,150000,2000000,1900000,2150000,2200000,400000,300000,450000,360000,5250000,5400000',
    'TOTAL,367660,266129,4650000,4650000,6600100,6100000,6600000,6600000,1500000,800000,1300000,800000,20017760,20216129',
  ].join('\r\n');
  const p = S.parseParticipantOI(csv);
  assert.equal(p.date, '2026-11-26');
  assert.equal(p.fii.futIdxLong, 37660); assert.equal(p.fii.futIdxShort, 126129);
  assert.equal(p.fii.futStkShort, 1300000); assert.equal(p.fii.totalLong, 3037660); assert.equal(p.client.futIdxLong, 200000);
  const older = { date: '2026-11-25', fii: { ...p.fii, futIdxLong: 35000, futIdxShort: 130000 }, client: p.client };
  const a = S.analyzePositioning([p, older]);
  close(a.longPct, 23.0, 0.05, 'long%'); assert.equal(a.net, -88469); assert.equal(a.chg1, -88469 - (35000 - 130000));
  assert.equal(a.band, 'Heavily short'); assert.equal(a.tone, 'bearish');
  assert.ok(a.opt.includes('writing calls + buying puts'));
  assert.equal(a.callNet, -50000); assert.equal(a.putNet, 200000);
  assert.equal(a.series.length, 2); assert.equal(a.series[0].date, '2026-11-25');
  assert.throws(() => S.parseParticipantOI('<html>blocked</html>'));
});
test('strategy advisor: suggestions, monitoring and adjustments', async () => {
  const AD = await import(new URL('advisor.js', W));
  const bull = AD.suggestStrategies({ view: 'bullish', spot: 26010, step: 50, days: 6, iv: 13, lot: 65 });
  assert.equal(bull[0].name, 'bull_call_spread');
  const bps = AD.suggestStrategies({ view: 'mildly bullish', spot: 26010, step: 50, days: 6, iv: 13, lot: 65 })[0];
  assert.equal(bps.name, 'bull_put_spread'); assert.ok(Math.max(...bps.strikes) < 26010, 'put spread sold below spot');
  assert.equal(bps.netType, 'credit'); assert.ok(bps.plan.target > 0 && bps.plan.stop < 0);
  const hi = AD.suggestStrategies({ view: 'neutral', spot: 26010, step: 50, days: 6, iv: 20, lot: 65 });
  assert.deepEqual(hi.map((x) => x.name), ['iron_condor', 'iron_fly', 'short_strangle']);
  assert.ok(!AD.suggestStrategies({ view: 'neutral', spot: 26010, step: 50, days: 0, iv: 20, lot: 65 }).some((x) => x.name === 'short_strangle'), 'no naked selling on expiry day');
  const ic = hi[0]; assert.ok(ic.pop > 50 && ic.pop < 95);
  const pos = { preset: ic.name, legs: ic.legs, lot: 65, lots: 1, entrySpot: 26010, realised: 0, plan: ic.plan };
  const calm = AD.monitorPosition(pos, { spot: 26010, days: 4, iv: 20, step: 50 });
  assert.notEqual(calm.status, 'DANGER');
  const sc = ic.legs.find((L) => L.side === 'sell' && L.kind === 'CE').strike;
  const ctx = { spot: sc + 60, days: 4, iv: 20, step: 50 };
  const hot = AD.monitorPosition(pos, ctx);
  assert.equal(hot.status, 'DANGER'); assert.equal(hot.threat, 'up');
  assert.ok(hot.adjustments.some((a) => a.title.startsWith('Roll the put spread up')));
  assert.ok(hot.adjustments.some((a) => a.title.startsWith('Convert to an iron fly')));
  assert.equal(hot.adjustments.at(-1).title, 'Exit completely');
  for (const a of hot.adjustments) {   // closing/opening at today's prices never changes today's P&L
    const after = AD.positionPnl({ ...pos, legs: a.newLegs, realised: a.newRealised }, ctx).pnl;
    close(after, hot.pnl, 0.01, a.title);
  }
  const fly = hot.adjustments.find((a) => a.title.startsWith('Convert to an iron fly'));
  assert.ok(fly.after.maxLoss > hot.maxLoss, 'iron-fly conversion reduces the maximum loss');
  // every preset produces at least one adjustment both ways
  const { presetLegs } = S;
  const K = { long_call: [26000], long_put: [26000], bull_call_spread: [26000, 26200], bear_put_spread: [25800, 26000], bull_put_spread: [25700, 25850], bear_call_spread: [26150, 26300],
    short_strangle: [25700, 26300], short_straddle: [26000], iron_condor: [25500, 25700, 26300, 26500], iron_fly: [25800, 26000, 26200], long_straddle: [26000], long_strangle: [25850, 26150] };
  for (const [p, ks] of Object.entries(K)) {
    const legs = presetLegs(p, ks).map((L) => ({ ...L, premium: AD.premiumOf(L.kind, L.strike, { spot: 26010, days: 6, iv: 13 }) }));
    for (const spot of [25700, 26350]) {
      const m = AD.monitorPosition({ preset: p, legs, lot: 65, lots: 1, entrySpot: 26010, realised: 0, plan: { target: 3000, stop: -3000 } }, { spot, days: 5, iv: 13, step: 50 });
      assert.ok(m.adjustments.length >= 1, `${p} @ ${spot}`);
    }
  }
});
test('hedging techniques', async () => {
  const AD = await import(new URL('advisor.js', W));
  const c0 = { spot: 26010, days: 6, iv: 13 };
  const mk = (p, ks) => ({ preset: p, legs: S.presetLegs(p, ks).map((L) => ({ ...L, premium: AD.premiumOf(L.kind, L.strike, c0) })), lot: 65, lots: 1, entrySpot: 26010, realised: 0, plan: { target: 3000, stop: -3000 } });
  // naked short strangle: the two-sided wing hedge turns unlimited risk into a fixed max loss
  const ss = mk('short_strangle', [25700, 26300]), ctx = { spot: 26300, days: 5, iv: 13, step: 50 };
  const m = AD.monitorPosition(ss, ctx);
  const wing = m.hedges.find((h) => h.title.startsWith('Wing hedge both sides'));
  assert.ok(wing && m.maxLoss === -Infinity && Number.isFinite(wing.after.maxLoss));
  assert.ok(m.hedges.some((h) => h.title.startsWith('Spike hedge')));
  for (const h of m.hedges) {
    assert.ok(h.worstAfter > h.worstBefore, `${h.title} improves the worst case`);
    close(AD.positionPnl({ ...ss, legs: h.newLegs, realised: h.newRealised }, ctx).pnl, m.pnl, 0.01, h.title);
  }
  // long call in profit: futures lock moves the worst case into profit
  const lc = AD.monitorPosition(mk('long_call', [26000]), ctx);
  const lock = lc.hedges.find((h) => h.title.startsWith('Lock profit with futures'));
  assert.ok(lock && lock.after.maxLoss > 0 && Math.abs(lock.deltaAfter) < Math.abs(lock.deltaBefore));
  // losing long call: no hedge (its loss is already capped — exit or adjust instead)
  assert.equal(AD.monitorPosition(mk('long_call', [26000]), { ...ctx, spot: 25750 }).hedges.length, 0);
  // suggestions carry entry hedges; a short strangle gets wings
  const sug = AD.suggestStrategies({ view: 'neutral', spot: 26010, step: 50, days: 6, iv: 20, lot: 65 });
  assert.ok(sug.find((x) => x.name === 'short_strangle').hedges.some((h) => h.title.startsWith('Wing hedge both sides')));
  assert.equal(sug.find((x) => x.name === 'iron_condor').hedges.length, 0);
});
