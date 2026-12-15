// Permanent gate for the REAL Next.js preview server (the code path browsers use).
// Spawns `next start`, then exercises the [...slug] bridge: CSRF, signup (header-only,
// cookie+header, no-token), login, session persistence, generate. Kills the server after.
// Run: node scripts/test-preview-bridge.js  (requires a production build: npm run build)
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const PORT = process.env.BRIDGE_TEST_PORT || "3109";
const DB = "/tmp/preview-bridge-" + process.pid + ".db";
const SECRET = "bridge-test-secret-0123456789abcdef-gate";

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? " — " + extra : "")); }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitForHealth(base, tries = 45) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(base + "/api/health");
      if (r.status === 200) return true;
    } catch (_e) { /* not up yet */ }
    await sleep(1000);
  }
  return false;
}

function parseCookies(res) {
  const jar = {};
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  for (const c of list) {
    const m = c.match(/^\s*([^=;]+)=([^;]*)/);
    if (m) jar[m[1].trim()] = decodeURIComponent(m[2].trim());
  }
  return jar;
}

function jarHeader(jar) {
  return Object.entries(jar).map(([k, v]) => k + "=" + encodeURIComponent(v)).join("; ");
}

async function main() {
  // isolated DB for this run
  for (const s of ["", "-wal", "-shm"]) { try { fs.unlinkSync(DB + s); } catch (_e) {} }

  const child = spawn("npx", ["next", "start", "-p", PORT], {
    env: { ...process.env, DB_PATH: DB, SESSION_SECRET: SECRET, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true, // own process group so we can kill the whole tree (npx -> next-server)
  });
  let out = "";
  child.stdout.on("data", (d) => { out += d.toString().slice(-2000); out = out.slice(-4000); });
  child.stderr.on("data", (d) => { out += d.toString().slice(-2000); out = out.slice(-4000); });
  const killTree = (sig) => {
    try {
      if (child.pid) process.kill(-child.pid, sig); // negative pid = entire group
    } catch (_e) { /* already gone */ }
    try { child.kill(sig); } catch (_e) { /* already gone */ }
  };

  const base = "http://127.0.0.1:" + PORT;
  try {
    ok("preview server boots", await waitForHealth(base), out.slice(-500));
    if (fail > 0) throw new Error("server did not boot");

    // public config renders from src/config.js
    let res = await fetch(base + "/api/public-config");
    let cfg = await res.json();
    ok("bridge public-config (2 plans)", res.status === 200 && Array.isArray(cfg.plans) && cfg.plans.length === 2);

    // CSRF token works with NO cookies at all (stateless HMAC path)
    res = await fetch(base + "/api/csrf");
    const csrfData = await res.json();
    ok("bridge /api/csrf issues token", res.status === 200 && (csrfData.csrfToken || "").length >= 16);

    res = await fetch(base + "/api/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": csrfData.csrfToken },
      body: JSON.stringify({ email: "bridge-nocookie@example.com", password: "password123" }),
    });
    ok("bridge signup header-only, no cookies -> 201", res.status === 201, "status=" + res.status);

    // diagnostics echo: must report what the server actually received
    res = await fetch(base + "/api/diag-csrf", {
      method: "POST",
      headers: { "x-csrf-token": csrfData.csrfToken },
    });
    const echo = await res.json().catch(() => ({}));
    ok("bridge echo: header seen, hmac valid, accepted", res.status === 200 && echo.headerPresent === true && echo.hmacValid === true && echo.accepted === true, JSON.stringify(echo).slice(0, 200));

    // echo must also round-trip a JSON body probe and report Authorization state
    res = await fetch(base + "/api/diag-csrf", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer probe-abc-123" },
      body: JSON.stringify({ probe: "body-ok-1" }),
    });
    const echo2 = await res.json().catch(() => ({}));
    ok("bridge echo: body probe + bearer visible", res.status === 200 && echo2.bodyProbe === "body-ok-1" && echo2.bearerPresent === true, JSON.stringify(echo2).slice(0, 200));

    // no token at all -> still blocked
    res = await fetch(base + "/api/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bridge-bare@example.com", password: "password123" }),
    });
    ok("bridge signup without token -> 403", res.status === 403, "status=" + res.status);

    // full browser-like flow with cookie jar
    const jar = {};
    res = await fetch(base + "/api/csrf");
    Object.assign(jar, parseCookies(res));
    const fresh = await res.json();
    jar.rr_csrf = jar.rr_csrf || fresh.csrfToken;
    res = await fetch(base + "/api/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: jarHeader(jar), "x-csrf-token": fresh.csrfToken },
      body: JSON.stringify({ email: "bridge-jar@example.com", password: "password123" }),
    });
    Object.assign(jar, parseCookies(res));
    ok("bridge signup cookie+header -> 201", res.status === 201, "status=" + res.status);

    res = await fetch(base + "/api/me", { headers: { Cookie: jarHeader(jar) } });
    const me = await res.json().catch(() => ({}));
    ok("bridge session persists (/api/me 200)", res.status === 200 && me.plan === "TRIAL", "status=" + res.status);

    res = await fetch(base + "/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: jarHeader(jar), "x-csrf-token": fresh.csrfToken },
      body: JSON.stringify({ review: "Great service, clean car, friendly staff!", stars: 5, language: "en", tone: "friendly" }),
    });
    const gen = await res.json().catch(() => ({}));
    ok("bridge generate -> 200 with reply", res.status === 200 && typeof gen.reply === "string" && gen.reply.length > 20, "status=" + res.status);

    // FULL cookie-less journey (filtering-proxy simulation: no Cookie, no x-csrf
    // header anywhere — token travels in JSON body, session via Bearer).
    res = await fetch(base + "/api/csrf");
    const nc = await res.json();
    res = await fetch(base + "/api/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bridge-nocookie-noheader@example.com", password: "password123", _csrf: nc.csrfToken }),
    });
    const ncSignup = await res.json().catch(() => ({}));
    ok("bridge cookie-less signup via body token -> 201", res.status === 201, "status=" + res.status);
    ok("bridge signup returns sessionToken", typeof ncSignup.sessionToken === "string" && ncSignup.sessionToken.length >= 32, "has sessionToken");
    const bearer = ncSignup.sessionToken || "";
    res = await fetch(base + "/api/me", { headers: { Authorization: "Bearer " + bearer } });
    const ncMe = await res.json().catch(() => ({}));
    ok("bridge Bearer session works (/api/me 200, no cookies)", res.status === 200 && ncMe.plan === "TRIAL", "status=" + res.status);
    res = await fetch(base + "/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + bearer },
      body: JSON.stringify({ review: "The pickup was late but staff were kind.", stars: 3, language: "en", tone: "friendly", _csrf: nc.csrfToken }),
    });
    const ncGen = await res.json().catch(() => ({}));
    ok("bridge Bearer generate -> 200 with reply, no cookies", res.status === 200 && typeof ncGen.reply === "string" && ncGen.reply.length > 20, "status=" + res.status);
  } finally {
    killTree("SIGTERM");
    try { await Promise.race([new Promise((r) => child.on("exit", r)), sleep(5000)]); } catch (_e) {}
    killTree("SIGKILL");
    try { child.stdout.destroy(); } catch (_e) {}
    try { child.stderr.destroy(); } catch (_e) {}
    try { child.unref(); } catch (_e) {}
    for (const s of ["", "-wal", "-shm"]) { try { fs.unlinkSync(DB + s); } catch (_e) {} }
  }

  console.log(`\nBRIDGE GATE: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().then(
  () => {},
  (e) => { console.error("bridge test error:", e && e.message ? e.message : e); process.exit(1); }
);
