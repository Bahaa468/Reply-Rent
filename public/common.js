/* ReplyRent shared helpers (vanilla JS, no CDN). Text via textContent/value only. Styling via classes only. */
(function () {
  var csrfToken = "";
  var toastTimer = null;

  function setText(id, text) {
    var n = document.getElementById(id);
    if (n) n.textContent = text;
  }

  function clearChildren(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function el(tag, text, attrs) {
    var n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, attrs[k]);
      }
    }
    return n;
  }

  function toast(message, kind) {
    var box = document.getElementById("toast");
    if (!box) return;
    box.textContent = message;
    box.className = "toast show" + (kind ? " " + kind : "");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      box.className = "toast";
    }, 2600);
  }

  var csrfDiag = { status: 0, tokenLen: 0, error: "" };

  async function ensureCsrf(fresh) {
    if (csrfToken && !fresh) return csrfToken;
    try {
      var res = await fetch("/api/csrf", { credentials: "same-origin", cache: "no-store" });
      csrfDiag.status = res.status;
      var data = null;
      try { data = await res.json(); } catch (_e) { data = null; }
      csrfToken = (data && data.csrfToken) || "";
      csrfDiag.tokenLen = csrfToken.length;
      csrfDiag.error = csrfToken ? "" : "empty-token";
    } catch (e) {
      csrfDiag.status = "FETCH-FAILED";
      csrfDiag.tokenLen = 0;
      csrfDiag.error = (e && e.message) || "network";
      csrfToken = "";
    }
    return csrfToken;
  }

  async function csrfEchoText() {
    try {
      var probe = "p" + Math.random().toString(36).slice(2, 10);
      var res = await doFetch("POST", "/api/diag-csrf", { probe: probe }, csrfToken);
      var data = res.data;
      if (!data) return "srv: no-json(status " + res.status + ")";
      var docHas = false;
      try { docHas = (document.cookie || "").indexOf("rr_csrf=") !== -1; } catch (_e) { docHas = false; }
      return "srv: http " + res.status
        + " cookie=" + (data.cookiePresent ? "yes/" + data.cookieLen : "no")
        + " header=" + (data.headerPresent ? "yes/" + data.headerLen : "no")
        + " match=" + (data.cookieMatchesHeader ? "yes" : "no")
        + " hmac=" + (data.hmacValid ? "yes" : "no")
        + " auth=" + (data.authHeaderPresent ? "yes" : "no")
        + " body=" + (data.bodyProbe === probe ? "ok" : "MISSING")
        + " docCookie=" + (docHas ? "yes" : "no")
        + " accepted=" + (data.accepted ? "yes" : "no");
    } catch (e) {
      return "srv: FETCH-FAILED(" + ((e && e.message) || "network") + ")";
    }
  }

  function csrfDiagText() {
    var parts = [
      "csrf-endpoint: " + csrfDiag.status,
      "token-length: " + csrfDiag.tokenLen,
      "origin: " + (window.location && window.location.origin ? window.location.origin : "?"),
      "agent: " + (navigator && navigator.userAgent ? navigator.userAgent.slice(0, 80) : "?")
    ];
    if (csrfDiag.error) parts.push("error: " + csrfDiag.error);
    return parts.join(" | ");
  }

  function isStateChanging(method) {
    return ["POST", "PUT", "PATCH", "DELETE"].indexOf(method) >= 0;
  }

  var bearerToken = ""; // memory only, never localStorage

  function noteSession(data, path) {
    if (data && typeof data.sessionToken === "string" && data.sessionToken.length >= 32) {
      bearerToken = data.sessionToken;
    }
    if (path === "/api/logout") bearerToken = "";
  }

  function clearAuth() { bearerToken = ""; csrfToken = ""; }

  async function doFetch(method, path, body, token) {
    var opts = { method: method, credentials: "same-origin", headers: {} };
    // Send the CSRF token in the JSON body too: filtering proxies may strip
    // custom headers but cannot strip the body. (Header stays primary.)
    var payload = body;
    if (isStateChanging(method) && token) {
      if (payload === undefined || payload === null) payload = {};
      if (typeof payload === "object" && !payload._csrf) {
        payload = Object.assign({}, payload, { _csrf: token });
      }
    }
    if (payload !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(payload);
    }
    if (isStateChanging(method) && token) {
      opts.headers["x-csrf-token"] = token;
    }
    // Bearer fallback for environments whose proxy strips cookies. The server
    // prefers the httpOnly cookie; this only kicks in when cookies don't arrive.
    if (bearerToken) {
      opts.headers["Authorization"] = "Bearer " + bearerToken;
    }
    var res = await fetch(path, opts);
    var data = null;
    try { data = await res.json(); } catch (_e) { data = null; }
    noteSession(data, path);
    return { status: res.status, data: data };
  }

  async function api(method, path, body) {
    if (isStateChanging(method)) {
      await ensureCsrf(false);
    }
    var out = await doFetch(method, path, body, csrfToken);
    // Stale token (e.g. server restarted, old tab): fetch a fresh one and retry once.
    if (out.status === 403 && out.data && out.data.error === "Invalid CSRF token." && isStateChanging(method)) {
      await ensureCsrf(true);
      out = await doFetch(method, path, body, csrfToken);
    }
    return out;
  }

  var configCache = null;
  async function loadConfig() {
    if (configCache) return configCache;
    var res = await fetch("/api/public-config", { credentials: "same-origin" });
    configCache = await res.json();
    return configCache;
  }

  /* Wordmark + contact emails come from the APP_NAME / CONTACT_EMAIL constants. */
  async function applyBrand() {
    try {
      var cfg = await loadConfig();
      var names = document.querySelectorAll("[data-app-name]");
      for (var i = 0; i < names.length; i++) names[i].textContent = cfg.appName || "ReplyRent";
      var emails = document.querySelectorAll("[data-contact-email]");
      for (var j = 0; j < emails.length; j++) emails[j].textContent = cfg.contactEmail || "";
      if (cfg.appName) document.title = document.title.replace("ReplyRent", cfg.appName);
    } catch (_e) { /* keep static fallback text */ }
  }

  function planCard(plan, popular) {
    var d = el("div", null, { class: "plan card" + (popular ? " popular" : "") });
    if (popular) {
      var tag = el("span", "Most Popular", { class: "badge popular-tag" });
      d.appendChild(tag);
    }
    d.appendChild(el("h3", plan.name));
    var price = plan.priceEUR === 0 ? "Free" : "\u20AC" + plan.priceEUR + "/mo";
    d.appendChild(el("p", price, { class: "price" }));
    var limit = plan.id === "TRIAL" ? "10 lifetime replies" : plan.repliesPerMonth + " replies / month";
    d.appendChild(el("p", limit, { class: "muted small" }));
    var cta = el("a", plan.priceEUR === 0 ? "Start free" : "Choose Starter", { class: popular ? "btn btn-primary btn-block" : "btn btn-secondary btn-block", href: "/signup" });
    d.appendChild(cta);
    return d;
  }

  async function wireLogout(btnId) {
    var btn = document.getElementById(btnId || "logout-btn");
    if (!btn) return;
    btn.addEventListener("click", async function () {
      await api("POST", "/api/logout");
      clearAuth();
      window.location.href = "/login";
    });
  }

  window.ReplyRent = {
    api: api,
    ensureCsrf: ensureCsrf,
    csrfDiagText: csrfDiagText,
    csrfEchoText: csrfEchoText,
    clearAuth: clearAuth,
    loadConfig: loadConfig,
    applyBrand: applyBrand,
    planCard: planCard,
    setText: setText,
    clearChildren: clearChildren,
    el: el,
    toast: toast,
    wireLogout: wireLogout,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", applyBrand);
  else applyBrand();
})();
