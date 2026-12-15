// SQLite storage for ReplyRent (better-sqlite3). Schema auto-init with schema_version.
// Review text is never stored. Only quota counters, accounts, profiles, approved lines.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const DB_PATH = process.env.DB_PATH || path.join(__dirname, "..", "data", "replyrent.db");

let _db = null;

function getDb() {
  if (_db) return _db;
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const Database = require("better-sqlite3");
  _db = new Database(DB_PATH);
  _db.pragma("journal_mode = WAL");
  _db.pragma("foreign_keys = ON");
  initSchema(_db);
  return _db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      company_name TEXT DEFAULT '',
      signoff TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      default_language TEXT DEFAULT 'en',
      default_tone TEXT DEFAULT 'friendly'
    );
    CREATE TABLE IF NOT EXISTS approved_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      topic TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_approved_lines_user ON approved_lines(user_id);
    CREATE TABLE IF NOT EXISTS subscriptions (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL DEFAULT 'TRIAL',
      paid_until TEXT
    );
    CREATE TABLE IF NOT EXISTS usage (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      period TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, period)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expire INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_expire ON sessions(expire);
  `);
  const row = db.prepare("SELECT version FROM schema_version ORDER BY version DESC LIMIT 1").get();
  if (!row) db.prepare("INSERT INTO schema_version (version) VALUES (1)").run();
}

function resetDbForTests() {
  const db = getDb();
  db.exec("DELETE FROM usage; DELETE FROM approved_lines; DELETE FROM subscriptions; DELETE FROM profiles; DELETE FROM users; DELETE FROM sessions;");
}

// ---- users ----
function createUser(email, passwordHash, role) {
  const db = getDb();
  const now = new Date().toISOString();
  const info = db.prepare("INSERT INTO users (email, password_hash, role, is_active, created_at) VALUES (?, ?, ?, 1, ?)").run(email.toLowerCase().trim(), passwordHash, role || "user", now);
  const userId = info.lastInsertRowid;
  db.prepare("INSERT INTO profiles (user_id, company_name, signoff, phone, email, default_language, default_tone) VALUES (?, '', '', '', '', 'en', 'friendly')").run(userId);
  db.prepare("INSERT INTO subscriptions (user_id, plan_id, paid_until) VALUES (?, 'TRIAL', NULL)").run(userId);
  return getUserById(userId);
}

function getUserById(id) {
  return getDb().prepare("SELECT * FROM users WHERE id = ?").get(id) || null;
}

function findUserByEmail(email) {
  if (!email) return null;
  return getDb().prepare("SELECT * FROM users WHERE email = ?").get(String(email).toLowerCase().trim()) || null;
}

function setUserActive(id, isActive) {
  getDb().prepare("UPDATE users SET is_active = ? WHERE id = ?").run(isActive ? 1 : 0, id);
}

function setUserRole(id, role) {
  getDb().prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
}

function setUserPassword(id, hash) {
  getDb().prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, id);
}

// ---- profiles ----
function getProfile(userId) {
  let p = getDb().prepare("SELECT * FROM profiles WHERE user_id = ?").get(userId);
  if (!p) {
    getDb().prepare("INSERT INTO profiles (user_id) VALUES (?)").run(userId);
    p = getDb().prepare("SELECT * FROM profiles WHERE user_id = ?").get(userId);
  }
  return p;
}

function updateProfile(userId, fields) {
  const cur = getProfile(userId);
  const next = {
    company_name: fields.company_name !== undefined ? fields.company_name : cur.company_name,
    signoff: fields.signoff !== undefined ? fields.signoff : cur.signoff,
    phone: fields.phone !== undefined ? fields.phone : cur.phone,
    email: fields.email !== undefined ? fields.email : cur.email,
    default_language: fields.default_language !== undefined ? fields.default_language : cur.default_language,
    default_tone: fields.default_tone !== undefined ? fields.default_tone : cur.default_tone,
  };
  getDb().prepare("UPDATE profiles SET company_name=?, signoff=?, phone=?, email=?, default_language=?, default_tone=? WHERE user_id=?")
    .run(next.company_name, next.signoff, next.phone, next.email, next.default_language, next.default_tone, userId);
  return getProfile(userId);
}

// ---- subscriptions ----
function getSubscription(userId) {
  let s = getDb().prepare("SELECT * FROM subscriptions WHERE user_id = ?").get(userId);
  if (!s) {
    getDb().prepare("INSERT INTO subscriptions (user_id, plan_id, paid_until) VALUES (?, 'TRIAL', NULL)").run(userId);
    s = getDb().prepare("SELECT * FROM subscriptions WHERE user_id = ?").get(userId);
  }
  return s;
}

function setSubscription(userId, planId, paidUntil) {
  const db = getDb();
  const existing = db.prepare("SELECT * FROM subscriptions WHERE user_id = ?").get(userId);
  if (existing) db.prepare("UPDATE subscriptions SET plan_id=?, paid_until=? WHERE user_id=?").run(planId, paidUntil || null, userId);
  else db.prepare("INSERT INTO subscriptions (user_id, plan_id, paid_until) VALUES (?, ?, ?)").run(userId, planId, paidUntil || null);
  return getSubscription(userId);
}

function effectivePlan(userId) {
  const cfg = require("./config");
  const sub = getSubscription(userId);
  let planId = sub.plan_id || "TRIAL";
  // Expired paid_until -> treated as TRIAL; lifetime trial usage preserved.
  if (planId !== "TRIAL" && sub.paid_until) {
    const until = new Date(sub.paid_until);
    if (isNaN(until.getTime()) || until.getTime() < Date.now()) planId = "TRIAL";
  }
  if (planId !== "TRIAL") {
    const known = cfg.PLANS.find((p) => p.id === planId);
    if (!known) planId = "TRIAL";
  }
  const plan = cfg.PLANS.find((p) => p.id === planId) || cfg.PLANS[0];
  return { plan, subscription: sub, effectivePlanId: planId };
}

function currentPeriodFor(planId) {
  if (planId === "TRIAL") return "lifetime";
  const d = new Date();
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
}

function getUsageCount(userId, period) {
  const row = getDb().prepare("SELECT count FROM usage WHERE user_id=? AND period=?").get(userId, period);
  return row ? row.count : 0;
}

// Counter checks and increments inside ONE transaction so concurrent requests cannot exceed limit.
function checkAndConsumeQuota(userId) {
  const cfg = require("./config");
  const db = getDb();
  const txn = db.transaction((uid) => {
    const { plan, effectivePlanId } = effectivePlan(uid);
    const period = currentPeriodFor(effectivePlanId);
    const limit = effectivePlanId === "TRIAL" ? cfg.TRIAL_LIFETIME_REPLIES : plan.repliesPerMonth;
    const row = db.prepare("SELECT count FROM usage WHERE user_id=? AND period=?").get(uid, period);
    const used = row ? row.count : 0;
    if (used >= limit) {
      return { allowed: false, used, limit, period, planId: effectivePlanId, plan };
    }
    if (row) db.prepare("UPDATE usage SET count = count + 1 WHERE user_id=? AND period=?").run(uid, period);
    else db.prepare("INSERT INTO usage (user_id, period, count) VALUES (?, ?, 1)").run(uid, period);
    return { allowed: true, used: used + 1, limit, period, planId: effectivePlanId, plan };
  });
  return txn(userId);
}

function getQuotaStatus(userId) {
  const cfg = require("./config");
  const { plan, effectivePlanId, subscription } = effectivePlan(userId);
  const period = currentPeriodFor(effectivePlanId);
  const used = getUsageCount(userId, period);
  const limit = effectivePlanId === "TRIAL" ? cfg.TRIAL_LIFETIME_REPLIES : plan.repliesPerMonth;
  let resetDate = null;
  if (effectivePlanId !== "TRIAL") {
    const d = new Date();
    const firstNext = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    resetDate = firstNext.toISOString().slice(0, 10);
  }
  return {
    plan: effectivePlanId,
    planName: plan.name,
    priceEUR: plan.priceEUR,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    period,
    resetDate,
    paidUntil: subscription.paid_until || null,
  };
}

// ---- approved lines (max 10 per user) ----
function listApprovedLines(userId) {
  return getDb().prepare("SELECT id, topic, text, created_at FROM approved_lines WHERE user_id=? ORDER BY id ASC").all(userId);
}

function countApprovedLines(userId) {
  const r = getDb().prepare("SELECT COUNT(*) as c FROM approved_lines WHERE user_id=?").get(userId);
  return r ? r.c : 0;
}

function createApprovedLine(userId, topic, text) {
  if (countApprovedLines(userId) >= 10) {
    const err = new Error("You can save up to 10 approved lines.");
    err.code = "LIMIT_LINES";
    err.status = 400;
    throw err;
  }
  const now = new Date().toISOString();
  const info = getDb().prepare("INSERT INTO approved_lines (user_id, topic, text, created_at) VALUES (?, ?, ?, ?)").run(userId, topic, text, now);
  return getDb().prepare("SELECT id, topic, text, created_at FROM approved_lines WHERE id=?").get(info.lastInsertRowid);
}

function updateApprovedLine(userId, id, topic, text) {
  const existing = getDb().prepare("SELECT * FROM approved_lines WHERE id=? AND user_id=?").get(id, userId);
  if (!existing) {
    const err = new Error("Not found.");
    err.code = "NOT_FOUND";
    err.status = 404;
    throw err;
  }
  getDb().prepare("UPDATE approved_lines SET topic=?, text=? WHERE id=?").run(topic, text, id);
  return getDb().prepare("SELECT id, topic, text, created_at FROM approved_lines WHERE id=?").get(id);
}

function deleteApprovedLine(userId, id) {
  const existing = getDb().prepare("SELECT * FROM approved_lines WHERE id=? AND user_id=?").get(id, userId);
  if (!existing) {
    const err = new Error("Not found.");
    err.code = "NOT_FOUND";
    err.status = 404;
    throw err;
  }
  getDb().prepare("DELETE FROM approved_lines WHERE id=?").run(id);
  return true;
}

// ---- admin ----
function listUsers(search) {
  const db = getDb();
  let rows;
  if (search && search.trim()) {
    rows = db.prepare("SELECT id, email, role, is_active, created_at FROM users WHERE email LIKE ? ORDER BY id ASC LIMIT 200").all("%" + search.trim() + "%");
  } else {
    rows = db.prepare("SELECT id, email, role, is_active, created_at FROM users ORDER BY id ASC LIMIT 200").all();
  }
  return rows.map((u) => ({ ...u, plan: effectivePlan(u.id).effectivePlanId, quota: getQuotaStatus(u.id) }));
}

function adminStats() {
  const db = getDb();
  const total = db.prepare("SELECT COUNT(*) as c FROM users").get().c;
  const active = db.prepare("SELECT COUNT(*) as c FROM users WHERE is_active=1").get().c;
  const allUsers = db.prepare("SELECT id FROM users").all();
  const dist = {};
  for (const u of allUsers) {
    const pid = effectivePlan(u.id).effectivePlanId;
    dist[pid] = (dist[pid] || 0) + 1;
  }
  const totalRepliesRow = db.prepare("SELECT COALESCE(SUM(count),0) as s FROM usage").get();
  return { totalUsers: total, activeUsers: active, planDistribution: dist, totalReplies: totalRepliesRow.s };
}

function reviewHash(review) {
  return crypto.createHash("sha256").update(String(review), "utf8").digest("hex");
}

async function seedAdmin() {
  const email = (process.env.ADMIN_EMAIL || "").toLowerCase().trim();
  const pass = process.env.ADMIN_PASSWORD || "";
  if (!email || !pass) return null;
  const existing = findUserByEmail(email);
  if (existing) {
    if (existing.role !== "admin") setUserRole(existing.id, "admin");
    return existing;
  }
  const hash = await bcrypt.hash(pass, 10);
  const u = createUser(email, hash, "admin");
  setUserRole(u.id, "admin");
  return getUserById(u.id);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    getDb,
    DB_PATH,
    resetDbForTests,
    createUser,
    getUserById,
    findUserByEmail,
    setUserActive,
    setUserRole,
    setUserPassword,
    getProfile,
    updateProfile,
    getSubscription,
    setSubscription,
    effectivePlan,
    currentPeriodFor,
    getUsageCount,
    checkAndConsumeQuota,
    getQuotaStatus,
    listApprovedLines,
    countApprovedLines,
    createApprovedLine,
    updateApprovedLine,
    deleteApprovedLine,
    listUsers,
    adminStats,
    reviewHash,
    seedAdmin,
  };
}
