const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("srkDesktop", { fetch: (url) => ipcRenderer.invoke("srk-fetch", url), platform: "windows" });
