// ReplyRent Express server (plain JavaScript, no TypeScript).
// Serves standalone HTML/CSS/vanilla JS from public/ (no React, no build step, no CDN).
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { z } = require("zod");

const config = require("./config");
const engine = require("./engine");
const store = require("./db-sqlite");
const csrfTokens = require("./csrf-tokens");
const SqliteStore = require("./session-store");

const PORT = parseInt(process.env.PORT || "3001", 10);
const isProd = process.env.NODE_ENV === "production";
const DEFAULT_SESSION_SECRET = "change-me-dev-only-do-not-use-in-production";
const DEFAULT_ADMIN_PASSWORD = "change-me-admin-do-not-use-in-production";

function checkProdSecrets() {
  if (!isProd) return;
  const s = process.env.SESSION_SECRET || "";
  const a = process.env.ADMIN_PASSWORD || "";
  if (!s || s === DEFAULT_SESSION_SECRET || s === "changeme" || s === "secret" || s.length < 32) {
    console.error("Refusing to start: SESSION_SECRET must be set to a strong value in production.");
    process.exit(1);
  }
  if (!a || a === DEFAULT_ADMIN_PASSWORD || a === "admin" || a === "password" || a.length < 12) {
    console.error("Refusing to start: ADMIN_PASSWORD must be set to a strong value in production.");
    process.exit(1);
  }
}

// In-memory reviewHash map: key userId:hash -> { firstAt, regenUsed }. 10-minute TTL, never in DB.
const regenMap = new Map();
const REGEN_TTL_MS = 10 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of regenMap.entries()) {
    if (now - v.firstAt > REGEN_TTL_MS) regenMap.delete(k);
  }
}, 60 * 1000).unref();

function isFreeRegeneration(userId, hash) {
  const key = userId + ":" + hash;
  const now = Date.now();
  const entry = regenMap.get(key);
  if (!entry) {
    regenMap.set(key, { firstAt: now, regenUsed: 0 });
    return false; // first time counts
  }
  if (now - entry.firstAt > REGEN_TTL_MS) {
    regenMap.set(key, { firstAt: now, regenUsed: 0 });
    return false;
  }
  if (entry.regenUsed < config.FREE_REGENERATIONS_PER_REVIEW) {
    entry.regenUsed += 1;
    return true;
  }
  return false; // quota exhausted, counts again
}

function clearRegenForTests() {
  regenMap.clear();
}

function parseCookies(req) {
  const out = {};
  const header = req.headers && req.headers.cookie;
  if (!header) return out;
  const parts = header.split(";");
  for (const p of parts) {
    const i = p.indexOf("=");
    if (i < 0) continue;
    const k = p.slice(0, i).trim();
    const v = p.slice(i + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch (_e) {
      out[k] = v;
    }
  }
  return out;
}

function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(express.json({ limit: "32kb" }));

  // ---- sessions (persistent SQLite store, no MemoryStore) ----
  const sessStore = new SqliteStore();
  setInterval(() => sessStore.prune(), 60 * 60 * 1000).unref();
  app.use(
    session({
      name: "rr_sid",
      store: sessStore,
      secret: process.env.SESSION_SECRET || DEFAULT_SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: isProd,
        maxAge: 1000 * 60 * 60 * 24 * 30,
        path: "/",
      },
    })
  );

  // ---- rate limits (per-IP and per-user) ----
  const ipGeneral = rateLimit({ windowMs: 15 * 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false });
  const ipAuth = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false });
  const ipGenerate = rateLimit({ windowMs: 60 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false });
  const userGenerate = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => (req.session && req.session.userId ? "u:" + req.session.userId : "ip:" + req.ip),
  });
  app.use("/api/", ipGeneral);

  // ---- CSRF double-submit (custom header on all state-changing requests) ----
  function csrfProtect(req, res, next) {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    // Allowlist: none — every state-changing request needs the token.
    const cookies = parseCookies(req);
    const cookieToken = cookies.rr_csrf || "";
    const headerToken = req.get("x-csrf-token") || req.get("x-csrfToken") || "";
    const bodyToken = req.body && typeof req.body._csrf === "string" ? req.body._csrf : "";
    if (cookieToken && headerToken && cookieToken === headerToken && cookieToken.length >= 16) {
      return next();
    }
    // Header first, then JSON-body fallback (filtering proxies may strip custom
    // headers but cannot strip the body). Both are equally safe: cross-origin pages
    // can set neither (JSON needs a CORS preflight our server never approves).
    if (csrfTokens.accepts(headerToken)) return next();
    if (csrfTokens.accepts(bodyToken)) return next();
    return res.status(403).json({ error: "Invalid CSRF token." });
  }
  // Read-only CSRF diagnostics (intentionally BEFORE csrfProtect: it only reports
  // booleans/lengths about the caller's OWN request — never token values — so it
  // gives an attacker nothing they don't already have).
  app.post("/api/diag-csrf", (req, res) => {
    const cookies = parseCookies(req);
    const cookieToken = cookies.rr_csrf || "";
    const headerToken = req.get("x-csrf-token") || req.get("x-csrfToken") || "";
    const authHeader = req.get("authorization") || "";
    const probe = req.body && typeof req.body.probe === "string" ? req.body.probe.slice(0, 32) : "";
    res.json({
      cookiePresent: !!cookieToken,
      cookieLen: cookieToken.length,
      headerPresent: !!headerToken,
      headerLen: headerToken.length,
      cookieMatchesHeader: !!cookieToken && cookieToken === headerToken,
      hmacValid: csrfTokens.verifies(headerToken),
      poolHit: csrfTokens.poolHit(headerToken),
      authHeaderPresent: !!authHeader,
      bearerPresent: /^Bearer\s+\S+$/i.test(authHeader),
      bodyProbe: probe || null,
      accepted: (!!cookieToken && cookieToken === headerToken && cookieToken.length >= 16) || csrfTokens.accepts(headerToken),
    });
  });
  app.use("/api/", csrfProtect);

  function requireAuth(req, res, next) {
    const uid = req.session && req.session.userId;
    if (!uid) return res.status(401).json({ error: "Not authenticated." });
    const user = store.getUserById(uid);
    if (!user || !user.is_active) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: "Not authenticated." });
    }
    req.user = user;
    next();
  }

  function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== "admin") return res.status(403).json({ error: "Forbidden." });
    next();
  }

  // ---- public helpers ----
  app.get("/api/csrf", (req, res) => {
    const token = csrfTokens.mint();
    csrfTokens.issue(token);
    const secureFlag = isProd ? "; Secure" : "";
    res.setHeader("Set-Cookie", `rr_csrf=${token}; Path=/; SameSite=Lax; Max-Age=86400${secureFlag}`);
    res.json({ csrfToken: token });
  });

  app.get("/api/public-config", (req, res) => {
    res.json({
      appName: config.APP_NAME,
      plans: config.PLANS,
      trialLifetimeReplies: config.TRIAL_LIFETIME_REPLIES,
      freeRegenerationsPerReview: config.FREE_REGENERATIONS_PER_REVIEW,
      maxReviewChars: config.MAX_REVIEW_CHARS,
      priceNote: config.PRICE_NOTE,
      contactEmail: config.CONTACT_EMAIL,
    });
  });

  app.get("/api/health", (req, res) => {
    res.json({ ok: true, app: config.APP_NAME });
  });

  // ---- zod schemas (every endpoint validated) ----
  const emailSchema = z.string().trim().toLowerCase().email().max(254);
  const signupSchema = z.object({ email: emailSchema, password: z.string().min(8).max(128) });
  const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });
  const generateSchema = z.object({
    review: z.string().min(1).max(config.MAX_REVIEW_CHARS),
    stars: z.number().int().min(1).max(5).optional().nullable(),
    language: z.enum(["auto", "en", "el", "de", "fr", "it"]).optional().default("auto"),
    tone: z.enum(["friendly", "formal"]).optional().default("friendly"),
    attempt: z.number().int().min(0).max(100).optional().default(0),
  });
  const profileSchema = z.object({
    company_name: z.string().max(120).optional(),
    signoff: z.string().max(120).optional(),
    phone: z.string().max(60).optional(),
    email: z.string().max(254).optional(),
    default_language: z.enum(["en", "el", "de", "fr", "it"]).optional(),
    default_tone: z.enum(["friendly", "formal"]).optional(),
  });
  const lineSchema = z.object({
    topic: z.enum(engine.TOPICS),
    text: z.string().trim().min(1).max(300),
  });
  const adminPatchSchema = z.object({
    plan: z.enum(["TRIAL", "STARTER"]).optional(),
    paid_until: z.string().max(30).nullable().optional(),
    is_active: z.boolean().optional(),
  });

  function zodError(res, e) {
    return res.status(400).json({ error: "Invalid input.", details: e.issues ? e.issues.map((i) => i.message) : undefined });
  }

  // ---- auth ----
  app.post("/api/signup", ipAuth, (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) return zodError(res, parsed.error);
    const { email, password } = parsed.data;
    if (store.findUserByEmail(email)) {
      return res.status(409).json({ error: "An account with this email already exists." });
    }
    bcrypt.hash(password, 10).then((hash) => {
      const user = store.createUser(email, hash, "user");
      req.session.userId = user.id;
      const quota = store.getQuotaStatus(user.id);
      res.status(201).json({ user: { id: user.id, email: user.email, role: user.role }, quota });
    }).catch(() => res.status(500).json({ error: "Something went wrong." }));
  });

  app.post("/api/login", ipAuth, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return zodError(res, parsed.error);
    const { email, password } = parsed.data;
    const user = store.findUserByEmail(email);
    if (!user || !user.is_active) {
      return res.status(401).json({ error: "Invalid credentials." });
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: "Invalid credentials." });
    req.session.userId = user.id;
    const quota = store.getQuotaStatus(user.id);
    res.json({ user: { id: user.id, email: user.email, role: user.role }, quota });
  });

  app.post("/api/logout", (req, res) => {
    req.session.destroy(() => {
      res.setHeader("Set-Cookie", "rr_sid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
      res.json({ ok: true });
    });
  });

  app.get("/api/me", requireAuth, (req, res) => {
    const quota = store.getQuotaStatus(req.user.id);
    res.json({
      user: { id: req.user.id, email: req.user.email, role: req.user.role },
      plan: quota.plan,
      planName: quota.planName,
      used: quota.used,
      remaining: quota.remaining,
      limit: quota.limit,
      resetDate: quota.resetDate,
      period: quota.period,
      paidUntil: quota.paidUntil,
      contactEmail: config.CONTACT_EMAIL,
    });
  });

  // ---- generate ----
  app.post("/api/generate", requireAuth, ipGenerate, userGenerate, async (req, res) => {
    const parsed = generateSchema.safeParse(req.body);
    if (!parsed.success) return zodError(res, parsed.error);
    const { review, stars, language, tone, attempt } = parsed.data;
    // Engine-level validation (empty / too long) -> 400
    try {
      engine.validateInput({ review, stars, language, tone });
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    const hash = store.reviewHash(review.trim());
    const free = isFreeRegeneration(req.user.id, hash);
    let quotaAfter = null;
    if (!free) {
      const result = store.checkAndConsumeQuota(req.user.id);
      quotaAfter = { used: result.used, limit: result.limit, remaining: Math.max(0, result.limit - result.used), plan: result.planId };
      if (!result.allowed) {
        return res.status(402).json({
          error: "You have reached your reply limit. Please choose a plan to continue.",
          plans: config.PLANS,
          contactEmail: config.CONTACT_EMAIL,
          used: result.used,
          limit: result.limit,
        });
      }
    } else {
      const q = store.getQuotaStatus(req.user.id);
      quotaAfter = { used: q.used, limit: q.limit, remaining: q.remaining, plan: q.plan, freeRegeneration: true };
    }
    const profile = store.getProfile(req.user.id);
    const approved = store.listApprovedLines(req.user.id);
    try {
      const out = await engine.generate({ review, stars: stars ?? undefined, language, tone, profile, approvedLines: approved, attempt: attempt || 0 });
      res.json({ ...out, quota: quotaAfter, freeRegeneration: free });
    } catch (e) {
      res.status(400).json({ error: (e && e.message) || "Invalid input." });
    }
  });

  // ---- profile ----
  app.get("/api/profile", requireAuth, (req, res) => {
    res.json({ profile: store.getProfile(req.user.id) });
  });

  app.put("/api/profile", requireAuth, (req, res) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) return zodError(res, parsed.error);
    // Light sanitization: trim, cap lengths already via zod
    const cleaned = {};
    for (const k of ["company_name", "signoff", "phone", "email", "default_language", "default_tone"]) {
      if (parsed.data[k] !== undefined) cleaned[k] = typeof parsed.data[k] === "string" ? parsed.data[k].trim() : parsed.data[k];
    }
    if (cleaned.email && cleaned.email.length > 0) {
      const em = z.string().email().safeParse(cleaned.email);
      if (!em.success) return res.status(400).json({ error: "Invalid input.", details: ["Invalid profile email."] });
    }
    res.json({ profile: store.updateProfile(req.user.id, cleaned) });
  });

  // ---- approved lines ----
  app.get("/api/approved-lines", requireAuth, (req, res) => {
    res.json({ lines: store.listApprovedLines(req.user.id) });
  });

  app.post("/api/approved-lines", requireAuth, (req, res) => {
    const parsed = lineSchema.safeParse(req.body);
    if (!parsed.success) return zodError(res, parsed.error);
    try {
      const line = store.createApprovedLine(req.user.id, parsed.data.topic, parsed.data.text);
      res.status(201).json({ line });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  function idParam(req) {
    const id = parseInt(req.params.id, 10);
    return Number.isInteger(id) ? id : null;
  }

  app.put("/api/approved-lines/:id", requireAuth, (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: "Invalid input." });
    const parsed = lineSchema.safeParse(req.body);
    if (!parsed.success) return zodError(res, parsed.error);
    try {
      const line = store.updateApprovedLine(req.user.id, id, parsed.data.topic, parsed.data.text);
      res.json({ line });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  app.delete("/api/approved-lines/:id", requireAuth, (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: "Invalid input." });
    try {
      store.deleteApprovedLine(req.user.id, id);
      res.json({ ok: true });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  // ---- admin ----
  app.get("/api/admin/users", requireAuth, requireAdmin, (req, res) => {
    const parsed = z.object({ search: z.string().max(120).optional() }).safeParse(req.query);
    if (!parsed.success) return zodError(res, parsed.error);
    res.json({ users: store.listUsers(parsed.data.search || "") });
  });

  app.patch("/api/admin/users/:id", requireAuth, requireAdmin, (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: "Invalid input." });
    const parsed = adminPatchSchema.safeParse(req.body);
    if (!parsed.success) return zodError(res, parsed.error);
    const target = store.getUserById(id);
    if (!target) return res.status(404).json({ error: "Not found." });
    if (parsed.data.is_active !== undefined) store.setUserActive(id, parsed.data.is_active);
    if (parsed.data.plan !== undefined || parsed.data.paid_until !== undefined) {
      const cur = store.getSubscription(id);
      const planId = parsed.data.plan || cur.plan_id;
      let paidUntil = parsed.data.paid_until !== undefined ? parsed.data.paid_until : cur.paid_until;
      if (paidUntil === "") paidUntil = null;
      if (paidUntil) {
        const d = new Date(paidUntil);
        if (isNaN(d.getTime())) return res.status(400).json({ error: "Invalid input.", details: ["Invalid paid_until date."] });
        paidUntil = d.toISOString();
      }
      store.setSubscription(id, planId, paidUntil);
    }
    const updated = store.getUserById(id);
    res.json({ user: { id: updated.id, email: updated.email, role: updated.role, is_active: !!updated.is_active }, quota: store.getQuotaStatus(id) });
  });

  app.post("/api/admin/users/:id/reset-password", requireAuth, requireAdmin, async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: "Invalid input." });
    const parsed = z.object({ newPassword: z.string().min(8).max(128) }).safeParse(req.body);
    if (!parsed.success) return zodError(res, parsed.error);
    const target = store.getUserById(id);
    if (!target) return res.status(404).json({ error: "Not found." });
    const hash = await bcrypt.hash(parsed.data.newPassword, 10);
    store.setUserPassword(id, hash);
    res.json({ ok: true });
  });

  app.get("/api/admin/stats", requireAuth, requireAdmin, (req, res) => {
    res.json(store.adminStats());
  });

  // ---- static frontend (standalone HTML/CSS/vanilla JS) ----
  const pub = path.join(__dirname, "..", "public");
  app.use(express.static(pub, { extensions: ["html"] }));

  function sendPage(file) {
    return (req, res) => res.sendFile(path.join(pub, file));
  }
  app.get("/", sendPage("index.html"));
  app.get("/signup", sendPage("signup.html"));
  app.get("/login", sendPage("login.html"));
  app.get("/app", sendPage("app.html"));
  app.get("/app/profile", sendPage("profile.html"));
  app.get("/admin", sendPage("admin.html"));
  app.get("/legal", sendPage("legal.html"));

  // JSON 404 + generic error handler (no stack traces to users)
  app.use("/api/", (req, res) => res.status(404).json({ error: "Not found." }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    res.status(500).json({ error: "Something went wrong." });
  });

  return app;
}

async function start() {
  checkProdSecrets();
  store.getDb();
  await store.seedAdmin();
  const app = createApp();
  const server = app.listen(PORT, () => {
    console.log(`${config.APP_NAME} listening on port ${PORT}`);
  });
  return { app, server };
}

if (require.main === module) {
  start().catch((e) => {
    console.error("Startup failed.");
    process.exit(1);
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { createApp, start, clearRegenForTests, regenMap };
}
