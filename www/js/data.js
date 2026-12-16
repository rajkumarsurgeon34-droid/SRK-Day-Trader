/* SRK Day Trader — data layer. Free public sources only, no API keys:
   Yahoo Finance (NSE ".NS" charts, headlines, reported financials),
   Google News RSS (Indian business headlines) and NSE archives (bulk/block deals).
   On Android the app shell's native bridge (SRKNative) and on Windows the Electron
   shell let these requests through without browser CORS limits.            */
(function (root) {
  "use strict";
  const C = root.SRKCore;

  // Nifty 50 (late-2026 composition; edit the list in Settings any time)
  const NIFTY50 = ["ADANIENT","ADANIPORTS","APOLLOHOSP","ASIANPAINT","AXISBANK","BAJAJ-AUTO","BAJFINANCE","BAJAJFINSV",
    "BEL","BHARTIARTL","CIPLA","COALINDIA","DRREDDY","EICHERMOT","ETERNAL","GRASIM","HCLTECH","HDFCBANK","HDFCLIFE",
    "HINDALCO","HINDUNILVR","ICICIBANK","INDIGO","INFY","ITC","JIOFIN","JSWSTEEL","KOTAKBANK","LT","M&M","MARUTI",
    "MAXHEALTH","NESTLEIND","NTPC","ONGC","POWERGRID","RELIANCE","SBILIFE","SBIN","SHRIRAMFIN","SUNPHARMA","TATACONSUM",
    "TMPV","TATASTEEL","TCS","TECHM","TITAN","TRENT","ULTRACEMCO","WIPRO"];
  // a second set of liquid F&O names for a wider scan
  const NEXT50 = ["ABB","ADANIGREEN","ADANIPOWER","AMBUJACEM","BAJAJHLDNG","BANKBARODA","BPCL","BRITANNIA","CANBK",
    "CHOLAFIN","DABUR","DIVISLAB","DLF","DMART","GAIL","GODREJCP","HAL","HAVELLS","HINDZINC","ICICIGI","ICICIPRULI",
    "INDHOTEL","IOC","IRFC","JINDALSTEL","LICI","LODHA","LTIM","MOTHERSON","NAUKRI","PIDILITIND","PFC","PNB","RECLTD",
    "SHREECEM","SIEMENS","SOLARINDS","TATAPOWER","TORNTPHARM","TVSMOTOR","UNITDSPR","VBL","VEDL","ZYDUSLIFE",
    "BHEL","IDFCFIRSTB","INDUSINDBK","POLYCAB","PERSISTENT","COFORGE"];

  const isElectron = !!(root.srkDesktop);
  const H = { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36", "Accept": "*/*" };

  // opts: { method, headers, body } — body is a string.
  // On Android and Windows every request goes through the native bridge (no CORS, NSE cookies kept),
  // shared with the SRK Trading data layer; in a plain browser it falls back to fetch.
  let stWait = null;
  function stReady() {
    if (root.STApp) return Promise.resolve(root.STApp);
    if (!stWait) stWait = new Promise((res) => root.addEventListener("stapp-ready", () => res(root.STApp), { once: true }));
    return stWait;
  }
  async function request(url, type, opts) {
    opts = opts || {};
    const headers = Object.assign({}, opts.method === "POST" ? {} : H, opts.headers || {});
    if (root.SRKNative) {
      const st = await stReady();
      const r = await st.data.http(opts.method || "GET", url, { headers, body: opts.body || null });
      if (r.status < 200 || r.status >= 300) throw new Error("HTTP " + r.status + (r.text ? ": " + String(r.text).slice(0, 160) : ""));
      return type === "json" ? JSON.parse(r.text) : r.text;
    }
    const res = await fetch(url, { method: opts.method || "GET", headers, body: opts.body, cache: "no-store", credentials: "include" });
    if (!res.ok) { let t = ""; try { t = await res.text(); } catch (e) { /* no body */ } throw new Error("HTTP " + res.status + (t ? ": " + t.slice(0, 160) : "")); }
    return type === "json" ? res.json() : res.text();
  }
  const get = (url, type) => request(url, type);
  const ysym = (s) => encodeURIComponent(/[.^=]/.test(s) ? s : s + ".NS");

  async function chart(sym, range, interval) {
    let last;
    for (const host of ["query1", "query2"]) {
      try {
        const doc = await get("https://" + host + ".finance.yahoo.com/v8/finance/chart/" + ysym(sym) + "?range=" + range + "&interval=" + interval + "&includePrePost=false", "json");
        return C.parseYahooChart(doc);
      } catch (e) { last = e; }
    }
    if (/resolve host|UnknownHost|ENOTFOUND|EAI_AGAIN|could not find/i.test(String(last && last.message)))
      throw new Error("Can't reach Yahoo Finance — your network could not find it (DNS). Switch between Wi-Fi and mobile data, or turn off Private DNS / ad-blocker, then try again.");
    throw last;
  }
  async function quote(sym) {
    const c = await chart(sym, "1d", "1m");
    const m = c.meta, lastBar = c.bars[c.bars.length - 1];
    return {
      sym, price: m.regularMarketPrice != null ? m.regularMarketPrice : lastBar && lastBar.c,
      prevClose: m.chartPreviousClose != null ? m.chartPreviousClose : m.previousClose,
      name: m.longName || m.shortName || sym, time: m.regularMarketTime, dayHigh: m.regularMarketDayHigh, dayLow: m.regularMarketDayLow,
    };
  }
  async function pool(items, n, fn, onProgress) {
    const out = new Array(items.length);
    let i = 0, done = 0;
    async function worker() {
      while (i < items.length) {
        const k = i++;
        try { out[k] = await fn(items[k]); } catch (e) { out[k] = { error: String(e.message || e) }; }
        done++;
        if (onProgress) onProgress(done, items.length);
      }
    }
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
    return out;
  }

  async function yahooNews(sym) {
    const doc = await get("https://query2.finance.yahoo.com/v1/finance/search?q=" + ysym(sym) + "&quotesCount=0&newsCount=12", "json");
    return (doc.news || []).map((n) => ({ id: "y:" + n.uuid, title: n.title, source: n.publisher, link: n.link, ts: n.providerPublishTime, sym }));
  }
  async function googleNews(query, sym) {
    const xml = await get("https://news.google.com/rss/search?q=" + encodeURIComponent(query) + "+when:2d&hl=en-IN&gl=IN&ceid=IN:en", "text");
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    return Array.from(doc.querySelectorAll("item")).slice(0, 12).map((it) => {
      const t = (it.querySelector("title") || {}).textContent || "";
      const src = (it.querySelector("source") || {}).textContent || "";
      return {
        id: "g:" + ((it.querySelector("guid") || {}).textContent || t), title: src && t.endsWith(" - " + src) ? t.slice(0, -(src.length + 3)) : t,
        source: src || "Google News", link: (it.querySelector("link") || {}).textContent, ts: Math.floor(Date.parse((it.querySelector("pubDate") || {}).textContent || "") / 1000) || 0, sym,
      };
    });
  }

  async function fundamentals(sym) {
    const types = ["TotalRevenue", "NetIncome", "DilutedEPS", "OperatingIncome", "GrossProfit"];
    const t = types.map((x) => "quarterly" + x).concat(types.map((x) => "annual" + x)).join(",");
    const p2 = Math.floor(Date.now() / 1000), p1 = p2 - 6 * 365 * 86400;
    const doc = await get("https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/" + ysym(sym) + "?symbol=" + ysym(sym) + "&type=" + t + "&period1=" + p1 + "&period2=" + p2, "json");
    return C.parseFundamentals(doc);
  }

  async function deals(kind) {
    const file = kind === "block" ? "block.csv" : "bulk.csv";
    let last;
    for (const host of ["https://nsearchives.nseindia.com/content/equities/", "https://archives.nseindia.com/content/equities/"]) {
      try { return C.parseDeals(await get(host + file, "text"), kind); } catch (e) { last = e; }
    }
    throw last;
  }

  root.SRKData = { NIFTY50, NEXT50, get, request, chart, quote, pool, yahooNews, googleNews, fundamentals, deals, isElectron };
})(typeof window !== "undefined" ? window : globalThis);
