/* SRK Day Trader — one native bridge on every platform.
   Android: the app shell (MainActivity) injects window.SRKNative.
   Windows: Electron's preload exposes srkDesktop; this file builds the same
   SRKNative API on top of it, so the SRK Trading data layer runs unchanged.
   Results come back through window.__srkHttp / __srkScrip / __srkLogin / __srkWs. */
(function () {
  "use strict";
  if (window.SRKNative || !window.srkDesktop || !window.srkDesktop.call) return;
  const D = window.srkDesktop;
  const back = (fn, id) => (res) => { const f = window[fn]; if (f) f(id, res); };
  const fail = (fn, id) => (e) => { const f = window[fn]; if (f) f(id, { error: String((e && e.message) || e) }); };
  window.SRKNative = {
    http(id, method, url, headersJson, body) {
      D.call("http", { method, url, headers: headersJson ? JSON.parse(headersJson) : {}, body }).then(back("__srkHttp", id), fail("__srkHttp", id));
    },
    scripSearch(id, filterJson) { D.call("scripSearch", JSON.parse(filterJson)).then(back("__srkScrip", id), fail("__srkScrip", id)); },
    hdfcMasterSearch(id, filterJson) { D.call("hdfcMasterSearch", JSON.parse(filterJson)).then(back("__srkScrip", id), fail("__srkScrip", id)); },
    brokerLogin(id, loginUrl, redirectPrefix) { D.call("brokerLogin", { loginUrl, redirectPrefix }).then(back("__srkLogin", id), fail("__srkLogin", id)); },
    wsSnapshot(id, url, headersJson, framesJson, waitMs) {
      D.call("wsSnapshot", { url, headers: headersJson ? JSON.parse(headersJson) : {}, frames: JSON.parse(framesJson), waitMs }).then(back("__srkWs", id), fail("__srkWs", id));
    },
    showAlert(title, body) { D.call("notify", { title, body }); },
    openUrl(url) { D.call("openUrl", { url }); },
    share(text) { D.call("share", { text }); },
    version() { return D.version || "1.1"; },
  };
})();
