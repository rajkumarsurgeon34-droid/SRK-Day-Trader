# SRK Day Trader

**One Indian-market trading app for Android and Windows 11** — by Dr. M. Rajkumar, ShazVerse Technologies.

Version 1.1 merges three SRK projects into SRK Day Trader:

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
npm test                      # day-trade, scalp and SRK Trading engine tests
cp -r www android/app/src/main/assets/www && cd android && gradle assembleRelease
npm run dist:win              # on Windows: installer in dist/
```

## Disclaimer

Not investment advice. Most individual intraday traders lose money. Sizing to a max loss keeps each loss small; it does not make a trade win.

Original work © Jake Schincariol (MIT). SRK Day Trader © 2026 ShazVerse Technologies (MIT).
