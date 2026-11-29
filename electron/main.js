// SRK Day Trader — Windows 11 desktop shell (Electron).
// The native side does what a web page can't: cross-site HTTP with cookies (NSE),
// the Angel One / HDFC instrument masters, the HDFC login page and live-feed snapshot.
const { app, BrowserWindow, ipcMain, net, shell, Menu, Notification, clipboard, session, protocol } = require("electron");
const { pathToFileURL } = require("url");

// serve the app from app://srk/ so ES modules (the SRK Trading screens) load like on the web
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
const path = require("path");
const fs = require("fs");
const WebSocket = require("ws");

app.setAppUserModelId("com.shazverse.srkdaytrader"); // Windows notifications

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";
const SCRIP_URL = "https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json";
const HDFC_MASTER_URL = "https://developer.hdfcsec.com/oapi/v1/security-master";
let win;

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 900, minWidth: 380, minHeight: 600,
    backgroundColor: "#0b0f14", title: "SRK Day Trader",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith("app://")) { e.preventDefault(); shell.openExternal(url); } });
  win.loadURL("app://srk/index.html");
}

// ---------------------------------------------------------------- HTTP (session cookies kept)
function request({ method = "GET", url, headers = {}, body }) {
  return new Promise((resolve) => {
    if (!/^https:\/\//.test(url)) return resolve({ status: 0, error: "Only https URLs" });
    const req = net.request({ url, method, useSessionCookies: true, redirect: "follow" });
    const h = Object.assign({ "User-Agent": UA, Accept: "*/*" }, headers);
    for (const k of Object.keys(h)) { try { req.setHeader(k, h[k]); } catch (e) { /* restricted header */ } }
    req.on("response", (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", (e) => resolve({ status: res.statusCode || 0, error: String(e.message || e) }));
    });
    req.on("error", (e) => resolve({ status: 0, error: String(e.message || e) }));
    if (body) req.write(typeof body === "string" ? body : JSON.stringify(body));
    req.end();
  });
}
function download(url, file, maxAgeMs) {
  return new Promise((resolve, reject) => {
    try {
      const st = fs.statSync(file);
      if (st.size > 500000 && Date.now() - st.mtimeMs < maxAgeMs) return resolve(file);
    } catch (e) { /* not cached yet */ }
    const tmp = file + ".tmp", out = fs.createWriteStream(tmp);
    const req = net.request({ url, useSessionCookies: true });
    req.setHeader("User-Agent", UA);
    req.on("response", (res) => {
      if (res.statusCode !== 200) { out.close(); return reject(new Error("Download HTTP " + res.statusCode)); }
      res.on("data", (c) => out.write(c));
      res.on("end", () => out.end(() => { fs.renameSync(tmp, file); resolve(file); }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}
const cacheDir = () => { const d = path.join(app.getPath("userData"), "cache"); fs.mkdirSync(d, { recursive: true }); return d; };
const matches = (row, f) => Object.keys(f).every((k) => String(f[k]).toLowerCase() === String(row[k] == null ? "" : row[k]).toLowerCase());

let scripRows = null, scripAt = 0;
async function scripSearch(filter) {
  if (!scripRows || Date.now() - scripAt > 6 * 3600e3) {
    const file = await download(SCRIP_URL, path.join(cacheDir(), "angel_scrip_master.json"), 12 * 3600e3);
    scripRows = JSON.parse(fs.readFileSync(file, "utf8")); scripAt = Date.now();
  }
  const items = [];
  for (const r of scripRows) { if (matches(r, filter)) { items.push(r); if (items.length >= 4000) break; } }
  return { items };
}
function csvLine(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}
async function hdfcMasterSearch(filter) {
  const file = await download(HDFC_MASTER_URL, path.join(cacheDir(), "hdfc_security_master.csv"), 12 * 3600e3);
  const lines = fs.readFileSync(file, "utf8").replace(/^﻿/, "").split(/\r?\n/);
  const head = csvLine(lines[0]).map((x) => x.trim().toLowerCase());
  const items = [];
  for (let i = 1; i < lines.length && items.length < 6000; i++) {
    if (!lines[i]) continue;
    const cells = csvLine(lines[i]), row = {};
    head.forEach((h, j) => (row[h] = (cells[j] || "").trim()));
    if (matches(row, filter)) items.push(row);
  }
  return { items };
}

// broker login page in its own window; returns the redirect URL's query parameters
function brokerLogin({ loginUrl, redirectPrefix }) {
  return new Promise((resolve) => {
    let done = false;
    const w = new BrowserWindow({ width: 520, height: 760, parent: win, modal: true, title: "Broker login", backgroundColor: "#ffffff" });
    w.setMenu(null);
    const capture = (url) => {
      if (done || !url || !url.startsWith(redirectPrefix)) return false;
      done = true;
      const params = {};
      try {
        const u = new URL(url);
        u.searchParams.forEach((v, k) => (params[k] = v));
        new URLSearchParams(u.hash.replace(/^#/, "")).forEach((v, k) => (params[k] = v));
      } catch (e) { /* bad url */ }
      resolve({ params }); setTimeout(() => w.destroy(), 50);
      return true;
    };
    w.webContents.on("will-redirect", (e, url) => { if (capture(url)) e.preventDefault(); });
    w.webContents.on("will-navigate", (e, url) => { if (capture(url)) e.preventDefault(); });
    w.webContents.on("did-start-navigation", (e, url) => capture(url));
    w.on("closed", () => { if (!done) { done = true; resolve({ error: "Login cancelled" }); } });
    w.loadURL(loginUrl);
  });
}

// open a WebSocket, send frames, collect for waitMs, close
function wsSnapshot({ url, headers = {}, frames = [], waitMs = 4000 }) {
  return new Promise((resolve) => {
    const bin = [], texts = []; let err = null, finished = false;
    let ws;
    const finish = () => { if (finished) return; finished = true; try { ws.close(); } catch (e) { /* closed */ } resolve(Object.assign({ frames: bin, texts }, err ? { error: err } : {})); };
    try { ws = new WebSocket(url, { headers }); } catch (e) { return resolve({ frames: [], texts: [], error: String(e.message || e) }); }
    ws.on("open", () => frames.forEach((f) => ws.send(f)));
    ws.on("message", (data, isBinary) => { if (isBinary) bin.push(Buffer.from(data).toString("base64")); else if (texts.length < 50) texts.push(String(data)); });
    ws.on("error", (e) => { err = String(e.message || e); finish(); });
    ws.on("close", finish);
    setTimeout(finish, Math.max(1000, Math.min(waitMs, 20000)));
  });
}

ipcMain.handle("srk-native", async (_e, fn, args) => {
  try {
    switch (fn) {
      case "http": return await request(args);
      case "scripSearch": return await scripSearch(args);
      case "hdfcMasterSearch": return await hdfcMasterSearch(args);
      case "brokerLogin": return await brokerLogin(args);
      case "wsSnapshot": return await wsSnapshot(args);
      case "notify": if (Notification.isSupported()) new Notification({ title: args.title, body: args.body, icon: path.join(__dirname, "..", "build", "icon.png") }).show(); return {};
      case "openUrl": if (/^https?:/.test(args.url)) shell.openExternal(args.url); return {};
      case "share": clipboard.writeText(args.text || ""); return {};
      default: return { error: "Unknown call " + fn };
    }
  } catch (e) { return { error: String(e.message || e) }; }
});

app.whenReady().then(() => {
  const root = path.join(__dirname, "..", "www");
  protocol.handle("app", (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, "") || "index.html";
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  session.defaultSession.setUserAgent(UA);
  createWindow();
});
app.on("window-all-closed", () => app.quit());
