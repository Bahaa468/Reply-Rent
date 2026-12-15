// CSRF tokens survive restarts and work across processes (stateless HMAC).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");

process.env.SESSION_SECRET = process.env.SESSION_SECRET || "test-session-secret-0123456789abcdef-csrf";
const csrfTokens = require("../src/csrf-tokens");

test("minted token is accepted", () => {
  const t = csrfTokens.mint();
  assert.ok(t.length > 16);
  assert.equal(csrfTokens.accepts(t), true);
});

test("token survives a restart (pool wiped)", () => {
  const t = csrfTokens.mint();
  csrfTokens._clearForTests(); // simulate server restart: memory pool gone
  assert.equal(csrfTokens.accepts(t), true, "signed token must verify without the pool");
});

test("token minted in ANOTHER process is accepted (multi-instance)", () => {
  const t = execFileSync("node", ["-e", "console.log(require('./src/csrf-tokens.js').mint())"], {
    env: { ...process.env },
    encoding: "utf8",
  }).trim();
  assert.ok(t.startsWith("v1."));
  assert.equal(csrfTokens.accepts(t), true, "cross-process token must verify with shared secret");
});

test("tampered, expired and garbage tokens rejected", () => {
  const t = csrfTokens.mint();
  const parts = t.split(".");
  const badSig = parts[3].slice(0, 63) + (parts[3][63] === "a" ? "b" : "a");
  assert.equal(csrfTokens.accepts(parts[0] + "." + parts[1] + "." + parts[2] + "." + badSig), false, "tampered signature");
  assert.equal(csrfTokens.accepts("deadbeef".repeat(8)), false, "legacy-looking garbage");
  assert.equal(csrfTokens.accepts(""), false, "empty");
  assert.equal(csrfTokens.accepts("v1.short.1.abc"), false, "malformed");
  // expired: craft with old timestamp but valid signature (stable app key)
  const crypto = require("crypto");
  const rand = crypto.randomBytes(32).toString("hex");
  const oldTs = (Date.now() - 11 * 60 * 1000).toString(36);
  const sig = crypto.createHmac("sha256", csrfTokens.HMAC_KEY).update("v1." + rand + "." + oldTs).digest("hex");
  assert.equal(csrfTokens.accepts("v1." + rand + "." + oldTs + "." + sig), false, "expired token");
  // fresh token crafted with the stable key verifies even with empty pool
  const ts = Date.now().toString(36);
  const sig2 = crypto.createHmac("sha256", csrfTokens.HMAC_KEY).update("v1." + rand + "." + ts).digest("hex");
  csrfTokens._clearForTests();
  assert.equal(csrfTokens.accepts("v1." + rand + "." + ts + "." + sig2), true, "stable-key token verifies without pool");
});
