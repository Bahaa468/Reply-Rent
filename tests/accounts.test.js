// Phase 2 gates: real DB + HTTP integration (no extra deps, uses global fetch).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const TEST_DB = "/tmp/replyrent-test-" + process.pid + ".db";
process.env.DB_PATH = TEST_DB;
process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef-test";
process.env.NODE_ENV = "test";
try { fs.unlinkSync(TEST_DB); } catch (_e) {}
try { fs.unlinkSync(TEST_DB + "-wal"); } catch (_e) {}
try { fs.unlinkSync(TEST_DB + "-shm"); } catch (_e) {}

const config = require("../src/config");
const store = require("../src/db-sqlite");
const { createApp, clearRegenForTests } = require("../src/server");

let server;
let base;

function parseSetCookies(res) {
  const out = [];
  if (typeof res.headers.getSetCookie === "function") {
    return res.headers.getSetCookie();
  }
  const h = res.headers.get("set-cookie");
  return h ? [h] : [];
}

function makeClient() {
  const jar = {};
  let csrfToken = "";
  async function csrf() {
    const res = await fetch(base + "/api/csrf", { headers: cookieHeader() });
    storeCookies(res);
    const data = await res.json();
    csrfToken = data.csrfToken;
    const m = (parseSetCookies(res).join(";").match(/rr_csrf=([^;]+)/) || [])[1];
    if (m) jar.rr_csrf = decodeURIComponent(m);
    else jar.rr_csrf = csrfToken;
    return csrfToken;
  }
  function cookieHeader() {
    const parts = Object.entries(jar).map(([k, v]) => k + "=" + encodeURIComponent(v));
    return parts.length ? { Cookie: parts.join("; ") } : {};
  }
  function storeCookies(res) {
    for (const c of parseSetCookies(res)) {
      const m = c.match(/^\s*([^=;]+)=([^;]*)/);
      if (m) {
        const k = m[1].trim();
        const v = decodeURIComponent(m[2].trim());
        if (/Max-Age=0/i.test(c)) delete jar[k];
        else jar[k] = v;
      }
    }
  }
  async function req(method, p, body) {
    const headers = { "Content-Type": "application/json", ...cookieHeader() };
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) headers["x-csrf-token"] = csrfToken;
    const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    storeCookies(res);
    let json = null;
    try { json = await res.json(); } catch (_e) {}
    return { status: res.status, json, headers: res.headers };
  }
  return { jar, req, csrf, getCsrf: () => csrfToken };
}

before(async () => {
  store.getDb();
  const app = createApp();
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = "http://127.0.0.1:" + server.address().port;
});

after(async () => {
  await new Promise((r) => server.close(r));
  try { fs.unlinkSync(TEST_DB); } catch (_e) {}
  try { fs.unlinkSync(TEST_DB + "-wal"); } catch (_e) {}
  try { fs.unlinkSync(TEST_DB + "-shm"); } catch (_e) {}
});

test("signup, login, logout, invalid credentials", async () => {
  const c = makeClient();
  await c.csrf();
  let r = await c.req("POST", "/api/signup", { email: "alice@example.com", password: "password123" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.user.email, "alice@example.com");
  r = await c.req("GET", "/api/me");
  assert.equal(r.status, 200);
  assert.equal(r.json.plan, "TRIAL");
  assert.equal(r.json.used, 0);
  r = await c.req("POST", "/api/logout");
  assert.equal(r.status, 200);
  r = await c.req("GET", "/api/me");
  assert.equal(r.status, 401);
  // login ok
  await c.csrf();
  r = await c.req("POST", "/api/login", { email: "alice@example.com", password: "password123" });
  assert.equal(r.status, 200);
  // invalid credentials (wrong password + unknown email both generic)
  const c2 = makeClient();
  await c2.csrf();
  r = await c2.req("POST", "/api/login", { email: "alice@example.com", password: "wrongpass1" });
  assert.equal(r.status, 401);
  assert.equal(r.json.error, "Invalid credentials.");
  r = await c2.req("POST", "/api/login", { email: "nobody@example.com", password: "whatever12" });
  assert.equal(r.status, 401);
  assert.equal(r.json.error, "Invalid credentials.");
});

test("disabled account cannot log in", async () => {
  const c = makeClient();
  await c.csrf();
  await c.req("POST", "/api/signup", { email: "bob@example.com", password: "password123" });
  const bob = store.findUserByEmail("bob@example.com");
  store.setUserActive(bob.id, false);
  const c2 = makeClient();
  await c2.csrf();
  const r = await c2.req("POST", "/api/login", { email: "bob@example.com", password: "password123" });
  assert.equal(r.status, 401);
  assert.equal(r.json.error, "Invalid credentials.");
  store.setUserActive(bob.id, true);
});

test("user isolation for approved lines", async () => {
  const a = makeClient(); await a.csrf();
  await a.req("POST", "/api/signup", { email: "isoA@example.com", password: "password123" });
  const b = makeClient(); await b.csrf();
  await b.req("POST", "/api/signup", { email: "isoB@example.com", password: "password123" });
  let r = await a.req("POST", "/api/approved-lines", { topic: "booking", text: "Private line of A" });
  assert.equal(r.status, 201);
  const lineId = r.json.line.id;
  r = await b.req("GET", "/api/approved-lines");
  assert.equal(r.status, 200);
  assert.equal(r.json.lines.length, 0);
  r = await b.req("PUT", "/api/approved-lines/" + lineId, { topic: "booking", text: "hijack" });
  assert.equal(r.status, 404);
  r = await b.req("DELETE", "/api/approved-lines/" + lineId);
  assert.equal(r.status, 404);
});

test("trial limit: 10 lifetime, 11th is 402 with plans + contact", async () => {
  clearRegenForTests();
  const c = makeClient(); await c.csrf();
  await c.req("POST", "/api/signup", { email: "trial@example.com", password: "password123" });
  for (let i = 0; i < 10; i++) {
    const r = await c.req("POST", "/api/generate", { review: "Trial review number " + i + " with unique text " + "x".repeat(i + 5), stars: 5, language: "en", tone: "friendly", attempt: 0 });
    assert.equal(r.status, 200, `trial ${i}: ${JSON.stringify(r.json)}`);
  }
  const over = await c.req("POST", "/api/generate", { review: "One more unique trial review exceeding limit", stars: 5, language: "en", tone: "friendly" });
  assert.equal(over.status, 402);
  assert.equal(over.json.error, "You have reached your reply limit. Please choose a plan to continue.");
  assert.ok(Array.isArray(over.json.plans) && over.json.plans.length >= 2);
  assert.equal(over.json.contactEmail, config.CONTACT_EMAIL);
  const me = await c.req("GET", "/api/me");
  assert.equal(me.json.used, 10);
  assert.equal(me.json.remaining, 0);
});

test("starter limit + monthly reset + expired fallback", async () => {
  clearRegenForTests();
  const c = makeClient(); await c.csrf();
  await c.req("POST", "/api/signup", { email: "starter@example.com", password: "password123" });
  const u = store.findUserByEmail("starter@example.com");
  const future = new Date(Date.now() + 30 * 86400000).toISOString();
  store.setSubscription(u.id, "STARTER", future);
  // Prefill current month to 149, then 1 succeeds, next fails
  const period = store.currentPeriodFor("STARTER");
  store.getDb().prepare("INSERT INTO usage (user_id, period, count) VALUES (?, ?, 149) ON CONFLICT(user_id, period) DO UPDATE SET count=149").run(u.id, period);
  let r = await c.req("POST", "/api/generate", { review: "Starter review reaching exactly 150 unique aaa", stars: 5, language: "en", tone: "friendly" });
  assert.equal(r.status, 200);
  r = await c.req("POST", "/api/generate", { review: "Starter review exceeding 150 unique bbb", stars: 5, language: "en", tone: "friendly" });
  assert.equal(r.status, 402);
  // Monthly reset: old period full, current period fresh
  const d = new Date();
  const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15));
  const prevPeriod = prev.getUTCFullYear() + "-" + String(prev.getUTCMonth() + 1).padStart(2, "0");
  const c2 = makeClient(); await c2.csrf();
  await c2.req("POST", "/api/signup", { email: "reset@example.com", password: "password123" });
  const u2 = store.findUserByEmail("reset@example.com");
  store.setSubscription(u2.id, "STARTER", future);
  store.getDb().prepare("INSERT INTO usage (user_id, period, count) VALUES (?, ?, 150) ON CONFLICT(user_id, period) DO UPDATE SET count=150").run(u2.id, prevPeriod);
  const me = await c2.req("GET", "/api/me");
  assert.equal(me.json.used, 0, "new month should reset to 0");
  assert.ok(me.json.resetDate);
  // Expired fallback: STARTER expired -> TRIAL, lifetime preserved
  const c3 = makeClient(); await c3.csrf();
  await c3.req("POST", "/api/signup", { email: "expired@example.com", password: "password123" });
  const u3 = store.findUserByEmail("expired@example.com");
  // Use 3 trial replies first
  for (let i = 0; i < 3; i++) {
    await c3.req("POST", "/api/generate", { review: "Expired user trial review " + i + " unique zzz" + i, stars: 5, language: "en", tone: "friendly" });
  }
  const past = new Date(Date.now() - 86400000).toISOString();
  store.setSubscription(u3.id, "STARTER", past);
  const me3 = await c3.req("GET", "/api/me");
  assert.equal(me3.json.plan, "TRIAL", "expired paid_until must fall back to TRIAL");
  assert.equal(me3.json.used, 3, "lifetime trial usage preserved");
});

test("concurrent-request limit safety (no overshoot)", async () => {
  clearRegenForTests();
  const c = makeClient(); await c.csrf();
  await c.req("POST", "/api/signup", { email: "conc@example.com", password: "password123" });
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      c.req("POST", "/api/generate", { review: "Concurrent review " + i + " unique text " + "q".repeat(10) + i + " padding to differ", stars: 4, language: "en", tone: "friendly" })
    )
  );
  const okCount = results.filter((r) => r.status === 200).length;
  const overCount = results.filter((r) => r.status === 402).length;
  assert.equal(okCount, 10, "exactly 10 should succeed, got " + okCount);
  assert.equal(overCount, 10);
  const me = await c.req("GET", "/api/me");
  assert.equal(me.json.used, 10);
});

test("free regenerations: same review 3x free, then counts", async () => {
  clearRegenForTests();
  const c = makeClient(); await c.csrf();
  await c.req("POST", "/api/signup", { email: "regen@example.com", password: "password123" });
  const review = "Regeneration test review with stable text for hashing 12345";
  let r = await c.req("POST", "/api/generate", { review, stars: 5, language: "en", tone: "friendly", attempt: 0 });
  assert.equal(r.status, 200);
  assert.equal(r.json.freeRegeneration, false);
  assert.equal(r.json.quota.used, 1);
  const firstReply = r.json.reply;
  for (let a = 1; a <= 3; a++) {
    r = await c.req("POST", "/api/generate", { review, stars: 5, language: "en", tone: "friendly", attempt: a });
    assert.equal(r.status, 200);
    assert.equal(r.json.freeRegeneration, true, "attempt " + a + " should be free");
    assert.equal(r.json.quota.used, 1, "quota must not increase on free regen");
  }
  // 4th regeneration (attempt 4) counts again
  r = await c.req("POST", "/api/generate", { review, stars: 5, language: "en", tone: "friendly", attempt: 4 });
  assert.equal(r.status, 200);
  assert.equal(r.json.freeRegeneration, false);
  assert.equal(r.json.quota.used, 2);
  assert.notEqual(r.json.reply, firstReply, "regenerate should give a different variation");
});

test("max 10 approved lines rule", async () => {
  const c = makeClient(); await c.csrf();
  await c.req("POST", "/api/signup", { email: "lines@example.com", password: "password123" });
  for (let i = 0; i < 10; i++) {
    const r = await c.req("POST", "/api/approved-lines", { topic: "booking", text: "Line " + i });
    assert.equal(r.status, 201, JSON.stringify(r.json));
  }
  const over = await c.req("POST", "/api/approved-lines", { topic: "booking", text: "Line 11" });
  assert.equal(over.status, 400);
  // text > 300 rejected
  const long = await c.req("PUT", "/api/approved-lines/1", { topic: "booking", text: "x".repeat(301) });
  assert.ok([400, 404].includes(long.status));
});

test("csrf: header token works even when cookies are blocked, no token still 403", async () => {
  // Simulate a browser/frame that blocks cookies: take the token from /api/csrf
  // but send NO Cookie header at all. The server-side issued-token pool must accept it.
  const csrfRes = await fetch(base + "/api/csrf");
  const csrfData = await csrfRes.json();
  assert.ok(csrfData.csrfToken && csrfData.csrfToken.length >= 16);
  const noCookie = await fetch(base + "/api/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-csrf-token": csrfData.csrfToken },
    body: JSON.stringify({ email: "nocookie@example.com", password: "password123" }),
  });
  assert.equal(noCookie.status, 201, "header-only token should be accepted, got " + noCookie.status);
  // No token at all -> still blocked
  const bare = await fetch(base + "/api/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "bare@example.com", password: "password123" }),
  });
  assert.equal(bare.status, 403);
  const bareJson = await bare.json();
  assert.equal(bareJson.error, "Invalid CSRF token.");
  // Garbage token -> still blocked
  const fake = await fetch(base + "/api/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-csrf-token": "deadbeef".repeat(8) },
    body: JSON.stringify({ email: "fake@example.com", password: "password123" }),
  });
  assert.equal(fake.status, 403);
});

test("diag-csrf echo is exempt from CSRF and reports header state (express)", async () => {
  const csrfRes = await fetch(base + "/api/csrf");
  const csrfData = await csrfRes.json();
  // no token at all: endpoint still answers (diagnostic, read-only)
  let r = await fetch(base + "/api/diag-csrf", { method: "POST" });
  assert.equal(r.status, 200);
  let j = await r.json();
  assert.equal(j.headerPresent, false);
  assert.equal(j.accepted, false);
  // with header, no cookies: must see header + hmac valid + accepted
  r = await fetch(base + "/api/diag-csrf", {
    method: "POST",
    headers: { "x-csrf-token": csrfData.csrfToken },
  });
  assert.equal(r.status, 200);
  j = await r.json();
  assert.equal(j.headerPresent, true, JSON.stringify(j));
  assert.equal(j.headerLen, csrfData.csrfToken.length);
  assert.equal(j.hmacValid, true, JSON.stringify(j));
  assert.equal(j.accepted, true, JSON.stringify(j));
});

test("csrf body-token works when headers are stripped; diag sees body probe (express)", async () => {
  const csrfRes = await fetch(base + "/api/csrf");
  const csrfData = await csrfRes.json();
  // No Cookie header, no x-csrf-token header at all: token travels in JSON body only.
  let r = await fetch(base + "/api/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "bodyonly@example.com", password: "password123", _csrf: csrfData.csrfToken }),
  });
  assert.equal(r.status, 201, "body-only token should be accepted, got " + r.status);
  // diag echo round-trips the body probe and reports the Authorization header state
  r = await fetch(base + "/api/diag-csrf", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer probe-token-123" },
    body: JSON.stringify({ probe: "hello123" }),
  });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.bodyProbe, "hello123", "body must arrive intact: " + JSON.stringify(j));
  assert.equal(j.bearerPresent, true, "Authorization header must be visible: " + JSON.stringify(j));
});
