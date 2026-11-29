const { contextBridge, ipcRenderer } = require("electron");
const pkg = require("../package.json");
contextBridge.exposeInMainWorld("srkDesktop", {
  platform: "windows",
  version: pkg.version,
  call: (fn, args) => ipcRenderer.invoke("srk-native", fn, args),
});
