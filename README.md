# SRK Day Trader

**One Indian-market trading app for Android and Windows 11** — by Dr. M. Rajkumar, ShazVerse Technologies.

Version 1.3 adds the **LSTM AI signal** (Algo lab filter). Version 1.2 added the **Algo lab** (backtest + paper trading). Version 1.1 merged three SRK projects into SRK Day Trader:

| Section | From | What it does |
| --- | --- | --- |
| Day trade | day-trader-skill (India rebuild) | Scanner, news, entry timer, exit plan, Time Machine, sizing, risk check, order ticket, alerts, earnings, bulk & block deals |
| Scalp desk + Market Read | ScalpDesk | Nifty / Bank Nifty / Fin Nifty / Midcap Nifty option chain with greeks, sizer, regime, circuit breaker, pre-trade gate, breadth, breakout plans, rule-based (and optional Claude) market read, coach — paper trades on real prices |
| Options, Markets & flows, Screener & sectors, Size & charges | SRK Trading | Option-chain analysis, strategy builder, expiry calendar, market regime with FII/DII, sector rotation, screener, technicals, position sizer, F&O charges, pre-trade checklist, risk guard |

Live data: log in with **Angel One SmartAPI** or **HDFC Securities** (Rules & Settings → Broker login). Without a broker, free delayed data (Yahoo, NSE website) is used. **One journal and one daily loss limit** cover all three sections.

The Android app uses SRK Trading's native WebView shell (bridge `SRKNative`); Windows uses Electron with the same bridge (`www/js/native.js`).

Rebuilt for the Indian market from the open-source [Day Trader skill pack](https://github.com/jakeschincariol/day-trader-skill) (MIT). Same eleven tools, now for NSE stocks, IST market hours, NSE holidays, ₹ sizing and Indian intraday charges.

> **Analysis only.** SRK Day Trader never places an order. Every order ticket is placed by you, in Angel One, HDFC Securities or any broker app.

## Download

Open **Releases** → latest:

- `SRK-DayTrader.apk` — Android (install on the phone; updates install over the old app)
- `SRK-DayTrader-Setup.exe` — Windows 11 installer

Every push to `main` builds both and publishes a new release (GitHub Actions, `.github/workflows/build.yml`).

## The eleven tools

| Tool | What it does (India version) |
| --- | --- |
| Chart Scanner | Nifty 50 / Nifty 100-style universe: 20-day breakout, bull flag, reclaimed 20-DMA, oversold, oversold bounce; 15-min opening-range breakout scan |
| News Monitor | Yahoo Finance + Google News (India) headlines per stock, tagged (results, analyst, deal, SEBI/RBI, corporate action…), only what is new |
| Entry Timer | Waits for a 1- or 5-min bar to **close** above the opening range or your level, with optional volume check |
| Exit Planner | Stop at OR midpoint / OR low / % / ATR / price, rounded to the ₹0.05 tick; target 1R, 2R, 3R or price |
| Time Machine | 10,000 replays of the rest of the session from the stock's own 60 days of 5-min bars, plus the same rule on every past session |
| Budget Manager | Shares from your ₹ capital, max loss per trade, position cap, max order, cash buffer, optional MIS leverage — with brokerage, STT, exchange, SEBI, stamp duty and GST |
| Risk Manager | PASS/BLOCK: stop, max loss, reward:risk, daily loss limit, trades per day, entry window, NSE open/holiday, blocked stocks, size, cash, duplicates |
| Order Ticket | Plain-words ticket to copy into your broker; type **yes** to record it in the journal |
| Price Alerts | Stop, target, above/below, % move, time; opening bell and flat-by (square-off) reminder |
| Earnings Analyst | Quarterly revenue, profit, margins, EPS, year-on-year |
| Bulk & Block Deals | NSE's daily big-investor deals, with a "follow these investors" list (India's answer to the Pelosi tracker) |

## Algo lab (More → Algo lab) — new in 1.2

Strategy → backtest → paper trade, the same path as building an algo by hand:

- **Instruments:** Nifty 50, Bank Nifty, Sensex, or any F&O stock (enter its lot size).
- **Three algos, all settings editable:** 9:20 short straddle (stop-loss per leg, optional stop-to-cost), opening-range breakout (buy ATM CE/PE), and EMA / VWAP + Supertrend trend (buy ATM CE/PE).
- **Backtest:** last 60 days free (Yahoo 5-minute candles), or 1, 2 or 3 years with your Angel One login. Shows return %, equity curve, win rate, profit factor, drawdown, monthly P&L, every trade, and an "Is it real or luck?" check (enough trades, both halves profitable, green months, drawdown, charges).
- **Optimise + verify (walk-forward):** tries 18–24 setting combinations on the first two-thirds of the period, picks the best, then runs it unchanged on the last third it has never seen. The verdict (Holds up / Weakened / Failed) and the top-5 table are judged only on that unseen period, so a big backtest number that came from curve-fitting shows up as a failure. *Use the best settings* fills them in.
- **Paper trading:** start any tested algo; during market hours the app checks it every minute on live candles, records entries and exits, notifies you, and for Nifty / Bank Nifty also notes the real option LTP from the live chain. A "Ready for real money?" checklist tracks 40+ paper days. The app must be open (or in the background) for paper trading to run.
- **Honest limits:** option premiums in backtests are modelled with Black-Scholes from the previous day's India VIX (prices of expired contracts are not free). Slippage and all F&O charges are included. No real orders are ever placed.

## LSTM AI signal (More → Algo lab) — new in 1.3

A small LSTM neural network that reads the last 2 hours of 5-minute candles and gives the odds that the **next 15 minutes** are down / sideways / up.

- **Trained every weekday at 7:47 AM** by GitHub Actions (`.github/workflows/ai-model.yml`, code in `ml/`): Nifty 50, Bank Nifty, Sensex and the Nifty 50 stocks. A candle archive is kept on the `ai-model` release, so the training history grows past Yahoo's 60-day limit.
- **Honest test built in:** days are split in time order — oldest 70% train, next 15% stop training, newest 15% are a test the model never saw. The model must beat "always give the most common answer", be right on more than 52% of its confident calls and show an edge above costs, or it is marked **weak** and the app will not use it.
- **Runs on the phone / PC** in plain JavaScript (`www/js/ai.js`) — no extra library, works offline once downloaded. `tests/ai.test.js` checks that the app computes exactly the same features and probabilities as the Python training code.
- **AI filter in the Algo lab:** ORB and trend buys are taken only when the AI calls that direction with your chosen confidence (default 45%); the 9:20 short straddle is skipped on days the AI expects a big move. The backtest shows **AI on vs AI off**, and separately on the days after the model's training data — the only fair comparison.
- **Live scorecard:** during market hours the app logs a call for each index every 5 minutes and scores it 15 minutes later. If it is right on fewer than 50% of its last 40+ confident calls, the AI filter **switches itself off**. Also off if the model is more than 14 days old.
- **AI signal card** shows the current odds for Nifty, Bank Nifty and Sensex, plus the model's report card.

> Markets are close to random over 15 minutes. Expect a small edge at best, and only trust what paper trading shows.

## Strategy advisor and position watch (Options → Advisor / Positions)

- **Advisor** — pick Nifty / Bank Nifty / Fin Nifty / Midcap Nifty and a view (or *Auto* from the option chain). It suggests 2–3 strategies for that view and the current IV, with strikes placed around support/resistance and the expected move, live premiums, max profit/loss, breakevens, chance of profit and an exit plan (target + stop).
- **Track this trade** (Advisor or Builder) — after you place the order in your broker app, the app checks the position every minute in market hours and sends an alert when the market moves against it (short strike tested, breakeven crossed, wrong-way move, stop or target hit).
- **Hedging** — wing hedges that turn unlimited-risk shorts into capped trades, crash (put) / spike (call) tail hedges, delta hedges with index futures (shown as a synthetic) or an ATM option, futures profit-locks and gamma scalping for long options and straddles, collars, and debit-spread hedges for spreads and condors under pressure. Each hedge shows its cost, the worst case if the index moves ±3 expected moves (before → after), new max loss and delta. Hedge ideas also appear on every Advisor suggestion.
- **How to adjust** — for all 12 strategies: rolls, conversions (e.g. iron condor → iron fly, long call → bull call spread), hedges, profit locks and exit — each re-priced at today's premiums with the new max loss, max profit, breakeven and chance of profit. Tap *I did this* to update the tracked position.

Plus a trade **Journal** (P&L after charges, win rate, CSV export) and **Rules & Settings** (all limits in ₹, watchlist, custom scan list, extra holidays, backup/restore).

## Data

Free and keyless: Yahoo Finance (`.NS` symbols; prices may be a few minutes delayed), Google News RSS, NSE archives. 2026 NSE holidays are built in; add 2027 dates in Settings when NSE publishes them.

## Build it yourself

```bash
npm install
npm test                      # day-trade, scalp, SRK Trading, algo and AI tests
python ml/train_lstm.py --synthetic --out out   # offline check of the AI training pipeline
cp -r www android/app/src/main/assets/www && cd android && gradle assembleRelease
npm run dist:win              # on Windows: installer in dist/
```

## Disclaimer

Not investment advice. Most individual intraday traders lose money. Sizing to a max loss keeps each loss small; it does not make a trade win.

Original work © Jake Schincariol (MIT). SRK Day Trader © 2026 ShazVerse Technologies (MIT).
