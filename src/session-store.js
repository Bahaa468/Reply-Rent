// Persistent SQLite session store for express-session (no MemoryStore).
// Uses only better-sqlite3 + express-session (no extra dependency).
const session = require("express-session");

class SqliteStore extends session.Store {
  constructor() {
    super();
    // Lazy require to avoid circular init
    this._db = null;
  }
  _getDb() {
    if (!this._db) {
      const { getDb } = require("./db-sqlite");
      this._db = getDb();
    }
    return this._db;
  }
  get(sid, cb) {
    try {
      const row = this._getDb().prepare("SELECT sess, expire FROM sessions WHERE sid=?").get(sid);
      if (!row) return cb(null, null);
      if (row.expire < Date.now()) {
        this._getDb().prepare("DELETE FROM sessions WHERE sid=?").run(sid);
        return cb(null, null);
      }
      cb(null, JSON.parse(row.sess));
    } catch (e) {
      cb(e);
    }
  }
  set(sid, sess, cb) {
    try {
      const expire = (sess && sess.cookie && sess.cookie.expires)
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + 1000 * 60 * 60 * 24 * 30;
      const str = JSON.stringify(sess);
      this._getDb().prepare("INSERT INTO sessions (sid, sess, expire) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess, expire=excluded.expire").run(sid, str, expire);
      if (cb) cb(null);
    } catch (e) {
      if (cb) cb(e);
    }
  }
  destroy(sid, cb) {
    try {
      this._getDb().prepare("DELETE FROM sessions WHERE sid=?").run(sid);
      if (cb) cb(null);
    } catch (e) {
      if (cb) cb(e);
    }
  }
  touch(sid, sess, cb) {
    try {
      const expire = (sess && sess.cookie && sess.cookie.expires)
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + 1000 * 60 * 60 * 24 * 30;
      this._getDb().prepare("UPDATE sessions SET expire=? WHERE sid=?").run(expire, sid);
      if (cb) cb(null);
    } catch (e) {
      if (cb) cb(e);
    }
  }
  prune() {
    try {
      this._getDb().prepare("DELETE FROM sessions WHERE expire < ?").run(Date.now());
    } catch (_e) { /* ignore */ }
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = SqliteStore;
}
