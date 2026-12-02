import json, random, datetime as dt, re, sys, os
from urllib.parse import urlparse, parse_qs, unquote
from playwright.sync_api import sync_playwright

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
NOW = dt.datetime(2026, 11, 27, 11, 0, tzinfo=IST)
HOL = {"2026-11-10", "2026-11-24", "2026-10-20", "2026-10-02", "2026-09-14"}
def tdays(n, end):
    out, d = [], end
    while len(out) < n:
        if d.weekday() < 5 and d.isoformat() not in HOL: out.append(d)
        d -= dt.timedelta(days=1)
    return out[::-1]

def series(sym, rng, interval):
    random.seed(sym + rng + interval)
    base = 500 + (sum(map(ord, sym)) % 2000)
    ts, o, h, l, c, v = [], [], [], [], [], []
    p = base
    if interval == "1d":
        for d in tdays(62, NOW.date()):
            op = p; cl = op * (1 + random.uniform(-0.02, 0.022)); 
            ts.append(int(dt.datetime(d.year, d.month, d.day, 9, 15, tzinfo=IST).timestamp()))
            o.append(op); c.append(cl); h.append(max(op, cl) * 1.01); l.append(min(op, cl) * 0.99); v.append(random.randint(300000, 3000000)); p = cl
    else:
        step = 1 if interval == "1m" else 5
        ndays = 1 if rng == "1d" else 5 if rng == "5d" else 60
        for d in tdays(ndays, NOW.date()):
            start = dt.datetime(d.year, d.month, d.day, 9, 15, tzinfo=IST)
            for i in range(375 // step):
                t = start + dt.timedelta(minutes=i * step)
                if t + dt.timedelta(minutes=step) > NOW + dt.timedelta(minutes=step): break
                op = p
                drift = 0.0012 if (d == NOW.date() and 15 <= i * step <= 30) else 0
                cl = op * (1 + random.uniform(-0.002, 0.002) * (step ** .5) + drift)
                ts.append(int(t.timestamp())); o.append(op); c.append(cl); h.append(max(op, cl) * 1.0007); l.append(min(op, cl) * 0.9993); v.append(random.randint(1000, 50000)); p = cl
    return {"chart": {"result": [{"meta": {"symbol": sym, "longName": sym.title() + " Limited", "regularMarketPrice": c[-1], "chartPreviousClose": c[0] * 0.995, "regularMarketTime": ts[-1]},
            "timestamp": ts, "indicators": {"quote": [{"open": o, "high": h, "low": l, "close": c, "volume": v}]}}], "error": None}}

_series = series
def series(sym, rng, interval):
    d = _series(sym, rng, interval)
    if interval == "1m":
        s5 = _series(sym, "5d", "5m")["chart"]["result"][0]
        today = [i for i, t in enumerate(s5["timestamp"]) if dt.datetime.fromtimestamp(t, IST).date() == NOW.date()]
        d["chart"]["result"][0]["meta"]["regularMarketPrice"] = s5["indicators"]["quote"][0]["close"][today[3]]
    return d

def handle(route):
    u = route.request.url; q = parse_qs(urlparse(u).query)
    if "/v8/finance/chart/" in u:
        sym = unquote(urlparse(u).path.split("/")[-1]).replace(".NS", "")
        return route.fulfill(status=200, content_type="application/json", body=json.dumps(series(sym, q["range"][0], q["interval"][0])))
    if "/v1/finance/search" in u:
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"news": [
            {"uuid": "1", "title": "Reliance Q2 results: profit up 9%, brokerage raises target price", "publisher": "Mint", "link": "https://example.com/a", "providerPublishTime": int(NOW.timestamp()) - 3600}]}))
    if "news.google.com" in u:
        return route.fulfill(status=200, content_type="application/xml", body="<rss><channel><item><title>SEBI probe into promoter pledge - ET</title><source>ET</source><link>https://example.com/b</link><guid>g1</guid><pubDate>Fri, 27 Nov 2026 04:00:00 GMT</pubDate></item></channel></rss>")
    if "fundamentals-timeseries" in u:
        res = [{"meta": {"type": ["quarterly" + k]}, "quarterly" + k: [{"asOfDate": f"202{5 + (i // 4)}-{[3,6,9,12][i % 4]:02d}-30", "reportedValue": {"raw": m * (1 + i * 0.03)}} for i in range(7)]}
               for k, m in [("TotalRevenue", 2.3e12), ("NetIncome", 1.9e11), ("OperatingIncome", 3.1e11), ("DilutedEPS", 14)]]
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"timeseries": {"result": res}}))
    if "nseindia.com/api/option-chain-contract-info" in u:
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"expiryDates": ["01-Dec-2026", "08-Dec-2026"]}))
    if "nseindia.com/api/option-chain" in u:
        sym = q.get("symbol", ["NIFTY"])[0]; s5 = _series({"NIFTY": "^NSEI", "BANKNIFTY": "^NSEBANK"}.get(sym, "^NSEI"), "5d", "5m")["chart"]["result"][0]
        spot = s5["indicators"]["quote"][0]["close"][-1]; step = 50 if sym == "NIFTY" else 100; atm = round(spot / step) * step
        data = []
        for k in range(-20, 21):
            K = atm + k * step; d = (K - spot)
            ce = max(0.5, -d if d < 0 else 0) + 60 * 2.718 ** (-abs(d) / (spot * 0.01)); pe = max(0.5, d if d > 0 else 0) + 60 * 2.718 ** (-abs(d) / (spot * 0.01))
            data.append({"strikePrice": K, "expiryDate": "01-Dec-2026", "CE": {"lastPrice": round(ce, 2), "openInterest": int(90000 * 2.718 ** (-abs(K - (atm + 300)) / 400)) + 2000, "changeinOpenInterest": 1500 - 50 * k, "impliedVolatility": 11},
                         "PE": {"lastPrice": round(pe, 2), "openInterest": int(110000 * 2.718 ** (-abs(K - (atm - 250)) / 400)) + 2000, "changeinOpenInterest": 2500 + 40 * k, "impliedVolatility": 12}})
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"records": {"expiryDates": ["01-Dec-2026", "08-Dec-2026"], "underlyingValue": spot, "data": data}}))
    if "nseindia.com/option-chain" in u:
        return route.fulfill(status=200, content_type="text/html", body="<html></html>")
    if "fao_participant_oi_" in u:
        m = re.search(r"fao_participant_oi_(\d{2})(\d{2})(\d{4})", u); day = int(m.group(1))
        fl, fs = 30000 + day * 300, 150000 - day * 900
        mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][int(m.group(2)) - 1]
        hdr = "Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short\t,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,Total Long Contracts\t,Total Short Contracts"
        rows = [f'"Participant wise Open Interest (no. of contracts) in Equity Derivatives as on {mon} {m.group(1)}, {m.group(3)}",,,,,,,,,,,,,,', hdr,
                "Client,200000,40000,2500000,300000,4000000,3500000,3800000,3900000,900000,400000,700000,350000,1,1",
                "DII,80000,10000,150000,2900000,100,0,0,0,0,0,0,0,1,1",
                f"FII,{fl},{fs},1400000,1300000,600000,700000,650000,500000,200000,100000,150000,90000,1,1",
                "Pro,50000,90000,600000,150000,2000000,1900000,2150000,2200000,400000,300000,450000,360000,1,1"]
        return route.fulfill(status=200, content_type="text/csv", body="\r\n".join(rows))
    if "nseindia" in u:
        return route.fulfill(status=200, content_type="text/csv", body='Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price,Remarks\n27-NOV-2026,ABC,ABC Ltd,GOLDMAN SACHS FUND,BUY,"5,00,000",412.5,-\n27-NOV-2026,XYZ,XYZ Ltd,SOME HUF,SELL,120000,88.1,-\n')
    return route.continue_()

out = "/home/claude/srk-day-trader/tests/shots"; os.makedirs(out, exist_ok=True)
errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for name, vp in [("phone", {"width": 412, "height": 900}), ("desktop", {"width": 1280, "height": 860})]:
        pg = b.new_page(viewport=vp, device_scale_factor=2 if name == "phone" else 1)
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
        pg.clock.install(time=NOW.timestamp())
        pg.route(re.compile(r"https://.*"), handle)
        pg.goto("http://127.0.0.1:8765/index.html")
        pg.wait_for_timeout(1500)
        pg.screenshot(path=f"{out}/{name}-today.png", full_page=name == "desktop")
        if name == "phone":
            pg.click("#bottom [data-go=more]"); pg.click("#view [data-go=scan]"); pg.click("#daily"); pg.wait_for_timeout(2500); pg.screenshot(path=f"{out}/phone-scan.png")
            pg.click("#orb"); pg.wait_for_timeout(2500); pg.screenshot(path=f"{out}/phone-orb.png")
            pg.click("#bottom [data-go=trade]"); pg.fill("#sym", "RELIANCE"); pg.click("#check"); pg.wait_for_timeout(1500)
            print("entry:", pg.inner_text("#s1")[:200].replace("\n", " | "))
            if pg.query_selector("#tm"):
                pg.click("#tm"); pg.wait_for_selector("#go4", timeout=30000); pg.wait_for_timeout(300)
                print("tm:", pg.inner_text("#s3")[:400].replace("\n", " | "))
                pg.click("#go4"); pg.wait_for_timeout(300); print("size:", pg.inner_text("#s4")[:250].replace("\n", " | "))
                if pg.query_selector("#go5"):
                    pg.click("#go5"); pg.wait_for_timeout(1200); print("risk:", pg.inner_text("#s5")[:120].replace("\n", " | "))
                    if pg.query_selector("#go6"):
                        pg.click("#go6"); pg.wait_for_timeout(300); pg.fill("#yes", "yes"); 
                        pg.screenshot(path=f"{out}/phone-desk.png", full_page=True)
                        pg.click("#rec"); pg.wait_for_timeout(1500); pg.screenshot(path=f"{out}/phone-journal.png")
                        pg.click("[data-close]"); pg.fill("#askv", "1500"); pg.click("#asky"); pg.wait_for_timeout(400)
                        print("journal:", pg.inner_text("#view")[:200].replace("\n", " | "))
            # scalp desk
            pg.click("#bottom [data-go=scalp]"); pg.wait_for_timeout(2500)
            print("scalp src:", pg.inner_text("#srcLine")[:120].replace("\n", " | "))
            pg.screenshot(path=f"{out}/phone-scalp.png", full_page=True)
            toks = pg.query_selector_all("#chain [data-tok]"); toks[len(toks)//2 - 1].click(); pg.wait_for_timeout(400)
            pg.fill("#sl", "8"); pg.dispatch_event("#sl", "change"); pg.wait_for_timeout(200)
            pg.fill("#tg", "14"); pg.dispatch_event("#tg", "change"); pg.wait_for_timeout(300)
            print("ticket:", pg.inner_text("#ticket")[:300].replace("\n", " | "))
            pg.screenshot(path=f"{out}/phone-ticket.png", full_page=True)
            pg.click("#place"); pg.wait_for_timeout(800)
            print("positions:", pg.inner_text("#pos")[:200].replace("\n", " | "))
            if pg.query_selector("[data-x]"): pg.click("[data-x]"); pg.wait_for_timeout(500)
            print("after exit:", pg.inner_text("#pos")[:200].replace("\n", " | "))
            for k in ["market", "options", "markets", "stscan", "tools", "news", "alerts", "earnings", "deals", "settings", "about"]:
                pg.click("#bottom [data-go=more]"); pg.wait_for_timeout(200)
                pg.click(f"#view [data-go={k}]"); pg.wait_for_timeout(2500 if k in ("market", "options", "markets") else 700)
                if k == "earnings": pg.click("#eg"); pg.wait_for_timeout(800)
                if k == "deals": pg.click("#dg"); pg.wait_for_timeout(800)
                print(k + ":", pg.inner_text("#view")[:160].replace("\n", " | "))
                pg.screenshot(path=f"{out}/phone-{k}.png", full_page=k in ("market", "markets"))
            pg.click("#bottom [data-go=journal]"); pg.wait_for_timeout(500)
            print("journal:", pg.inner_text("#view")[:260].replace("\n", " | ")); pg.screenshot(path=f"{out}/phone-journal2.png")
            for sub in ["coach", "log", "review"]:
                pg.click(f"[data-jt={sub}]"); pg.wait_for_timeout(700); print("journal-" + sub + ":", pg.inner_text("#jv")[:180].replace("\n", " | "))
                pg.screenshot(path=f"{out}/phone-journal-{sub}.png")
        else:
            pg.click("#sidenav [data-go=scalp]"); pg.wait_for_timeout(2500)
            pg.screenshot(path=f"{out}/desktop-scalp.png")
            pg.click("#sidenav [data-go=options]"); pg.wait_for_timeout(2500)
            pg.screenshot(path=f"{out}/desktop-options.png")
    b.close()
print("ERRORS:", errors)
