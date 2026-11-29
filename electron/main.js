// SRK Day Trader — Windows 11 desktop shell (Electron)
const { app, BrowserWindow, ipcMain, net, shell, Menu } = require("electron");
const path = require("path");

app.setAppUserModelId("com.shazverse.srkdaytrader"); // Windows notifications

function createWindow() {
  const win = new BrowserWindow({
    width: 1320, height: 900, minWidth: 380, minHeight: 600,
    backgroundColor: "#0b0f14", title: "SRK Day Trader",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.loadFile(path.join(__dirname, "..", "www", "index.html"));
}

// network reads go through the main process, so no browser CORS limits
ipcMain.handle("srk-fetch", async (_e, url) => {
  if (!/^https:\/\//.test(url)) return { ok: false, status: 0, text: "" };
  const res = await net.fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36", "Accept": "*/*" } });
  return { ok: res.ok, status: res.status, text: await res.text() };
});

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
