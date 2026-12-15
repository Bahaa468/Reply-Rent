// Phase 3 gate: every page + endpoint, CSRF block, strict CSP, design-system hygiene.
const fs = require("fs");
const path = require("path");

process.env.DB_PATH = "/tmp/replyrent-routes-" + process.pid + ".db";
process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef-routes";
process.env.NODE_ENV = "test";
for (const s of ["", "-wal", "-shm"]) {
  try { fs.unlinkSync(process.env.DB_PATH + s); } catch (_e) {}
}

const { createApp } = require("../src/server");

async function main() {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = "http://127.0.0.1:" + server.address().port;
  let pass = 0;
  let fail = 0;
  function ok(name, cond, extra) {
    if (cond) { pass++; console.log("PASS " + name); }
    else { fail++; console.log("FAIL " + name + (extra ? " — " + extra : "")); }
  }

  // 1. Pages return HTML
  const pages = ["/", "/signup", "/login", "/app", "/app/profile", "/admin", "/legal"];
  const htmlCache = {};
  for (const p of pages) {
    const res = await fetch(base + p);
    const text = await res.text();
    htmlCache[p] = text;
    ok("GET " + p + " -> 200 html", res.status === 200 && /<html/i.test(text), "status=" + res.status);
  }

  // 2. Design system stylesheet
  let res = await fetch(base + "/app.css");
  const css = await res.text();
  ok("GET /app.css -> 200", res.status === 200 && css.includes(":root"), "status=" + res.status);
  for (const token of ["--color-bg", "--color-accent", "--space-4", "--radius-md", "--shadow-md", "--duration-fast", "--container-max"]) {
    ok("app.css token " + token, css.includes(token));
  }
  ok("app.css dark mode", css.includes("prefers-color-scheme: dark"));
  ok("app.css reduced motion", css.includes("prefers-reduced-motion"));
  ok("app.css skeleton + toast + owner-check", css.includes(".skeleton") && css.includes(".toast") && css.includes(".owner-check"));

  // 3. Every page uses app.css (not styles.css), has footer note + labels
  for (const p of pages) {
    const t = htmlCache[p];
    ok(p + " links /app.css", t.includes('href="/app.css"'), "missing app.css link");
    ok(p + " no styles.css", !t.includes("styles.css"));
    ok(p + " footer note", t.includes("Generated replies must be reviewed before posting."));
  }
  // labels for every input/select/textarea id
  for (const p of ["/signup", "/login", "/app", "/app/profile", "/admin"]) {
    const t = htmlCache[p];
    const ids = [...t.matchAll(/<(input|select|textarea)[^>]*\sid="([^"]+)"/g)].map((m) => m[2]);
    const labels = [...t.matchAll(/<label[^>]*for="([^"]+)"/g)].map((m) => m[1]);
    const missing = ids.filter((id) => !labels.includes(id) && id !== "copy-label");
    // stars radios have labels; fieldset legend covers group
    ok(p + " labelled inputs", missing.length === 0, "missing labels for: " + missing.join(","));
  }
  // all buttons have explicit type
  for (const p of pages) {
    const t = htmlCache[p];
    const btns = [...t.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    ok(p + " buttons typed (" + btns.length + ")", btns.every((b) => /type="(button|submit)"/.test(b)));
  }
  // legal review comment + no GDPR claims
  ok("/legal review comment", htmlCache["/legal"].includes("NEEDS LEGAL REVIEW BEFORE LAUNCH"));
  ok("/legal no GDPR-compliance claims", !/GDPR-?compliant/i.test(htmlCache["/legal"]));
  ok("/legal review text not stored", /not stored/i.test(htmlCache["/legal"]));
  // inline SVG icons present, no emoji icons in markup
  ok("landing inline SVG icons", (htmlCache["/"].match(/<svg/g) || []).length >= 8);
  ok("app inline SVG icons", (htmlCache["/app"].match(/<svg/g) || []).length >= 5);

  // 4. Public config + CSRF
  res = await fetch(base + "/api/public-config");
  const cfg = await res.json();
  ok("GET /api/public-config", res.status === 200 && Array.isArray(cfg.plans) && cfg.plans.length === 2, JSON.stringify(cfg).slice(0, 120));
  res = await fetch(base + "/api/csrf");
  const csrfData = await res.json();
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie().join(";") : (res.headers.get("set-cookie") || "");
  const m = setCookie.match(/rr_csrf=([^;]+)/);
  const csrfCookie = m ? m[1] : csrfData.csrfToken;
  ok("GET /api/csrf sets token", !!csrfData.csrfToken && !!csrfCookie);

  // 5. CSRF blocks state-changing without token
  res = await fetch(base + "/api/signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "x@y.zz", password: "password123" }) });
  ok("CSRF blocks POST without token (403)", res.status === 403, "status=" + res.status);

  // 5b. CSRF fallback: header token issued by the server works even with NO cookies
  // (browsers/frames that block cookies), garbage token still blocked.
  res = await fetch(base + "/api/csrf");
  const csrfOnly = await res.json();
  res = await fetch(base + "/api/signup", { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": csrfOnly.csrfToken }, body: JSON.stringify({ email: "nocookie@y.zz", password: "password123" }) });
  ok("CSRF header-only token accepted (no cookies)", res.status === 201, "status=" + res.status);
  res = await fetch(base + "/api/signup", { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": "deadbeef".repeat(8) }, body: JSON.stringify({ email: "fake@y.zz", password: "password123" }) });
  ok("CSRF garbage token blocked (403)", res.status === 403, "status=" + res.status);
  res = await fetch(base + "/api/diag-csrf", { method: "POST", headers: { "x-csrf-token": csrfOnly.csrfToken } });
  var echo = await res.json().catch(() => ({}));
  ok("diag-csrf echo sees header + hmac + accepted", res.status === 200 && echo.headerPresent === true && echo.hmacValid === true && echo.accepted === true, JSON.stringify(echo).slice(0, 160));

  function client() {
    const jar = { rr_csrf: decodeURIComponent(csrfCookie) };
    const token = csrfData.csrfToken;
    return {
      async req(method, p, body, useToken) {
        const headers = { "Content-Type": "application/json", Cookie: Object.entries(jar).map(([k, v]) => k + "=" + encodeURIComponent(v)).join("; ") };
        if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && useToken !== false) headers["x-csrf-token"] = token;
        const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
        const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
        for (const c of sc) {
          const mm = c.match(/^\s*([^=;]+)=([^;]*)/);
          if (mm) jar[mm[1].trim()] = decodeURIComponent(mm[2].trim());
        }
        let json = null;
        try { json = await r.json(); } catch (_e) {}
        return { status: r.status, json };
      },
    };
  }
  const c = client();
  let r = await c.req("POST", "/api/signup", { email: "routes@example.com", password: "password123" });
  ok("POST /api/signup 201", r.status === 201, JSON.stringify(r.json));
  r = await c.req("GET", "/api/me");
  ok("GET /api/me 200", r.status === 200 && r.json.plan === "TRIAL");
  r = await c.req("GET", "/api/profile");
  ok("GET /api/profile 200", r.status === 200 && r.json.profile);
  r = await c.req("PUT", "/api/profile", { company_name: "Route Rentals", default_language: "en", default_tone: "friendly" });
  ok("PUT /api/profile 200", r.status === 200 && r.json.profile.company_name === "Route Rentals", JSON.stringify(r.json));
  r = await c.req("GET", "/api/approved-lines");
  ok("GET /api/approved-lines 200", r.status === 200 && Array.isArray(r.json.lines));
  r = await c.req("POST", "/api/approved-lines", { topic: "booking", text: "We look forward to welcoming you." });
  ok("POST /api/approved-lines 201", r.status === 201, JSON.stringify(r.json));
  const lineId = r.json && r.json.line ? r.json.line.id : 1;
  r = await c.req("PUT", "/api/approved-lines/" + lineId, { topic: "booking", text: "Updated line." });
  ok("PUT /api/approved-lines/:id 200", r.status === 200);
  r = await c.req("POST", "/api/generate", { review: "Great service, clean car, friendly staff!", stars: 5, language: "en", tone: "friendly" });
  ok("POST /api/generate 200", r.status === 200 && r.json.reply && r.json.reply.length > 20, JSON.stringify(r.json).slice(0, 200));
  ok("generate has safety fields", r.json && typeof r.json.needsOwnerCheck === "boolean" && Array.isArray(r.json.topics));
  r = await c.req("DELETE", "/api/approved-lines/" + lineId);
  ok("DELETE /api/approved-lines/:id 200", r.status === 200);
  r = await c.req("POST", "/api/logout");
  ok("POST /api/logout 200", r.status === 200);
  r = await c.req("GET", "/api/me");
  ok("GET /api/me after logout 401", r.status === 401);

  const store = require("../src/db-sqlite");
  const bcrypt = require("bcryptjs");
  const hash = await bcrypt.hash("AdminPass123!", 10);
  let admin = store.findUserByEmail("routes-admin@example.com");
  if (!admin) admin = store.createUser("routes-admin@example.com", hash, "admin");
  store.setUserRole(admin.id, "admin");
  const ca = client();
  r = await ca.req("POST", "/api/login", { email: "routes-admin@example.com", password: "AdminPass123!" });
  ok("admin login 200", r.status === 200, JSON.stringify(r.json));
  r = await ca.req("GET", "/api/admin/stats");
  ok("GET /api/admin/stats 200", r.status === 200 && typeof r.json.totalUsers === "number", JSON.stringify(r.json));
  r = await ca.req("GET", "/api/admin/users?search=routes");
  ok("GET /api/admin/users?search= 200", r.status === 200 && Array.isArray(r.json.users));

  // 6. No innerHTML with user data in public JS/HTML
  const pubDir = path.join(__dirname, "..", "public");
  const files = fs.readdirSync(pubDir).filter((f) => f.endsWith(".js") || f.endsWith(".html"));
  let foundInner = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(pubDir, f), "utf8");
    if (/\.innerHTML\s*=/.test(src)) foundInner.push(f);
  }
  ok("no innerHTML assignments in public/", foundInner.length === 0, foundInner.join(","));

  // 7. No inline scripts or style attributes, no inline event handlers
  let inlineScript = [];
  let inlineStyle = [];
  let inlineHandler = [];
  for (const f of files.filter((f) => f.endsWith(".html"))) {
    const src = fs.readFileSync(path.join(pubDir, f), "utf8");
    const tags = src.match(/<script[^>]*>/g) || [];
    for (const t of tags) {
      if (!/src=/.test(t)) inlineScript.push(f + ":" + t);
    }
    const styles = src.match(/<[^>]+\sstyle\s*=/g) || [];
    for (const s of styles) inlineStyle.push(f + ":" + s.slice(0, 60));
    const handlers = src.match(/<[^>]+\son(click|load|submit|input|change|focus|blur|keydown|keyup)\s*=/gi) || [];
    for (const h of handlers) inlineHandler.push(f + ":" + h.slice(0, 60));
  }
  ok("no inline scripts in HTML", inlineScript.length === 0, inlineScript.join(","));
  ok("no inline style attributes in HTML", inlineStyle.length === 0, inlineStyle.join(","));
  ok("no inline event handlers in HTML", inlineHandler.length === 0, inlineHandler.join(","));
  // JS must not set styles directly (classes only) and must not use inline event props
  let jsStyle = [];
  for (const f of files.filter((f) => f.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(pubDir, f), "utf8");
    if (/(^|[^.\w])\.style\s*\./.test(src) || /setAttribute\(\s*["']style["']/.test(src)) jsStyle.push(f);
  }
  ok("no element.style in public JS (classes only)", jsStyle.length === 0, jsStyle.join(","));
  // No CDN / external resources (no http(s) URLs except data: URIs in CSS)
  let external = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(pubDir, f), "utf8");
    const urls = src.match(/https?:\/\/[^\s"'<>)]+/g) || [];
    for (const u of urls) {
      if (!u.startsWith("http://localhost") && !u.includes("w3.org")) external.push(f + ":" + u.slice(0, 60));
    }
  }
  ok("no external CDN URLs in public/", external.length === 0, external.join(","));

  // 8. CSP header strict: no 'unsafe-inline' anywhere
  res = await fetch(base + "/app");
  const csp = res.headers.get("content-security-policy") || "";
  ok("CSP header present", csp.length > 0);
  ok("CSP has no unsafe-inline", !/unsafe-inline/.test(csp), csp.slice(0, 200));
  ok("CSP script-src self", /script-src[^;]*'self'/.test(csp), csp.slice(0, 200));
  ok("CSP style-src self", /style-src[^;]*'self'/.test(csp), csp.slice(0, 200));

  console.log(`\nROUTES GATE: ${pass} passed, ${fail} failed`);
  await new Promise((resolve) => server.close(resolve));
  for (const s of ["", "-wal", "-shm"]) {
    try { fs.unlinkSync(process.env.DB_PATH + s); } catch (_e) {}
  }
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error("routes test error:", e.message); process.exit(1); });
