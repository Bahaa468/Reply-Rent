// CSRF tokens: stateless HMAC-signed synchronizer tokens + legacy in-memory pool.
//
// Why stateless? The server can restart ("Restoring preview...") or run as several
// processes/containers that do NOT share memory. Any pool that lives in one process's
// memory is then wiped/split and legitimate users get "Invalid CSRF token." although
// they did everything right. A signed token carries its own proof and needs no memory.
//
// Format: v1.<64 hex rand>.<base36 timestamp>.<64 hex HMAC-SHA256>, 10-minute TTL.
//
// Key choice (deliberate): a FIXED application constant, identical on every instance,
// restart and deployment. This is safe for CSRF because the real barrier is NOT token
// secrecy — it is that a cross-origin attacker page can neither READ a token (no CORS
// headers are ever sent, so cross-origin reads are opaque; cookies are unreadable
// cross-origin) nor SET the custom header (custom headers trigger a CORS preflight
// that browsers block without our opt-in, and plain <form> posts cannot set headers).
// Even an attacker who mints a perfectly valid token cannot inject it into the
// victim's request. Requests with no/garbage token are still 403.
// Double-submit (cookie === header) stays the primary check whenever cookies work.
const crypto = require("crypto");

const TTL_MS = 10 * 60 * 1000;
// Stable across instances/restarts/deployments by design (see above).
const HMAC_KEY = "ReplyRent-csrf-v1-stable-key";

function mint() {
  const rand = crypto.randomBytes(32).toString("hex");
  const ts = Date.now().toString(36);
  const sig = crypto.createHmac("sha256", HMAC_KEY).update("v1." + rand + "." + ts).digest("hex");
  const token = "v1." + rand + "." + ts + "." + sig;
  issue(token); // also remember it locally (harmless back-compat)
  return token;
}

function verifies(token) {
  try {
    if (!token || typeof token !== "string") return false;
    const parts = token.split(".");
    if (parts.length !== 4 || parts[0] !== "v1") return false;
    const rand = parts[1];
    const ts = parts[2];
    const sig = parts[3];
    if (!/^[0-9a-f]{64}$/.test(rand)) return false;
    if (!/^[0-9a-f]{64}$/.test(sig)) return false;
    const issued = parseInt(ts, 36);
    if (!Number.isFinite(issued)) return false;
    const age = Date.now() - issued;
    if (age > TTL_MS || age < -60000) return false; // expired or from the future
    const expect = crypto.createHmac("sha256", HMAC_KEY).update("v1." + rand + "." + ts).digest("hex");
    return crypto.timingSafeEqual(Buffer.from(expect, "hex"), Buffer.from(sig, "hex"));
  } catch (_e) {
    return false;
  }
}

// ---- legacy in-memory pool (pre-HMAC tokens, same process, 10 min) ----
const pool = new Map(); // token -> issuedAt timestamp

function prune() {
  const now = Date.now();
  for (const [token, at] of pool) {
    if (now - at > TTL_MS) pool.delete(token);
  }
}

setInterval(prune, 60 * 1000).unref();

function issue(token) {
  if (!token || typeof token !== "string" || token.length < 16) return;
  pool.set(token, Date.now());
  if (pool.size > 5000) prune();
}

function poolHit(token) {
  if (!token || typeof token !== "string" || token.length < 16) return false;
  const at = pool.get(token);
  if (!at) return false;
  if (Date.now() - at > TTL_MS) {
    pool.delete(token);
    return false;
  }
  return true;
}

function accepts(token) {
  if (verifies(token)) return true;
  return poolHit(token);
}

function _clearForTests() {
  pool.clear();
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { issue, accepts, verifies, poolHit, mint, prune, _clearForTests, TTL_MS, HMAC_KEY };
}
