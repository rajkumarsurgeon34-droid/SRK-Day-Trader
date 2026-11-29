# SRK Day Trader

**NSE intraday trading desk for Android and Windows 11** — by Dr. M. Rajkumar, ShazVerse Technologies.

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

Plus a trade **Journal** (P&L after charges, win rate, CSV export) and **Rules & Settings** (all limits in ₹, watchlist, custom scan list, extra holidays, backup/restore).

## Data

Free and keyless: Yahoo Finance (`.NS` symbols; prices may be a few minutes delayed), Google News RSS, NSE archives. 2026 NSE holidays are built in; add 2027 dates in Settings when NSE publishes them.

## Build it yourself

```bash
npm install
npm test                      # engine tests
npx cap add android && npx cap sync android && node scripts/android.js && node scripts/signing.js
cd android && ./gradlew assembleDebug
npm run dist:win              # on Windows: installer in dist/
```

## Disclaimer

Not investment advice. Most individual intraday traders lose money. Sizing to a max loss keeps each loss small; it does not make a trade win.

Original work © Jake Schincariol (MIT). SRK Day Trader © 2026 ShazVerse Technologies (MIT).
