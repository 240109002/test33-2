require("../lib/env");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const SECRET = process.env.JWT_SECRET;
const EXPIRES_IN = process.env.JWT_EXPIRES_IN || "8h";
// Minutes without any request after which a signed-in session ends (US2: 30 minutes).
const IDLE_MINUTES = Math.max(1, Number(process.env.SESSION_IDLE_MINUTES) || 30);

if (!SECRET || SECRET.length < 32) {
  console.error(
    "\nJWT_SECRET is missing or shorter than 32 characters.\n" +
      "  1. cd backend && cp .env.example .env\n" +
      "  2. npm run secret   (prints a random value)\n" +
      "  3. put it in .env as JWT_SECRET=<value>, or export JWT_SECRET=<value>\n"
  );
  throw new Error("JWT_SECRET must be set and contain at least 32 characters.");
}

// Loaded lazily so that this module can be required before the database.
function db() {
  return require("../db");
}

// sid ties the token to one row of user_sessions (one signed-in device), so it can be listed and ended.
function signToken(user, sid) {
  return jwt.sign({ id: user.id, role: user.role, tv: user.token_version || 0, ...(sid ? { sid } : {}) }, SECRET, { expiresIn: EXPIRES_IN });
}

// Signs the user in on this device: records the session (browser, IP, times) and returns its token.
function startSession(user, req) {
  const sid = crypto.randomBytes(24).toString("base64url");
  const token = signToken(user, sid);
  const { exp } = jwt.decode(token);
  const database = db();
  database.prepare("DELETE FROM user_sessions WHERE user_id = ? AND expires_at < datetime('now', '-30 days')").run(user.id);
  database
    .prepare("INSERT INTO user_sessions (user_id, sid, user_agent, ip, expires_at) VALUES (?, ?, ?, ?, datetime(?, 'unixepoch'))")
    .run(user.id, sid, String(req.get("user-agent") || "").slice(0, 300) || null, req.ip || null, exp);
  return token;
}

function readToken(req) {
  const header = req.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : null;
}

// The role and account state always come from the database, not from the token, so a
// deactivated account, a changed role or a logout (token_version bump) takes effect at once.
function resolveUser(token) {
  const payload = jwt.verify(token, SECRET);
  const user = db().prepare("SELECT id, role, is_active, token_version FROM users WHERE id = ?").get(payload.id);
  if (!user || !user.is_active || (user.token_version || 0) !== (payload.tv || 0)) {
    const error = new Error("Session is no longer valid");
    error.name = "SessionRevoked";
    throw error;
  }
  // Tokens from before sessions were recorded carry no sid; they stay valid until they expire.
  let sessionId = null;
  if (payload.sid) {
    const session = db()
      .prepare(`SELECT id, revoked_at, last_seen_at < datetime('now', '-${IDLE_MINUTES} minutes') AS idle FROM user_sessions WHERE sid = ? AND user_id = ?`)
      .get(payload.sid, user.id);
    if (!session || session.revoked_at) {
      const error = new Error("Session was signed out");
      error.name = "SessionRevoked";
      throw error;
    }
    // US2: a session that has not been used for IDLE_MINUTES ends (the browser also signs out on its own).
    if (session.idle) {
      db().prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ?").run(session.id);
      const error = new Error("Session ended after inactivity");
      error.name = "SessionIdle";
      throw error;
    }
    sessionId = session.id;
    db().prepare("UPDATE user_sessions SET last_seen_at = datetime('now') WHERE id = ? AND last_seen_at < datetime('now', '-60 seconds')").run(session.id);
  }
  return { id: user.id, role: user.role, sid: payload.sid || null, sessionId };
}

function requireAuth(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: "Please log in to continue.", code: "NO_TOKEN" });
  try {
    req.user = resolveUser(token);
    next();
  } catch (error) {
    const expired = error.name === "TokenExpiredError";
    if (error.name === "SessionIdle") {
      return res.status(401).json({ error: `You were signed out after ${IDLE_MINUTES} minutes of inactivity. Please log in again.`, code: "SESSION_IDLE" });
    }
    return res.status(401).json({
      error: expired ? "Your session has expired. Please log in again." : "Your session is no longer valid. Please log in again.",
      code: expired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
    });
  }
}

// Sets req.user when a valid token is present, otherwise continues anonymously.
function optionalAuth(req, res, next) {
  const token = readToken(req);
  if (token) {
    try {
      req.user = resolveUser(token);
    } catch {
      req.user = null;
    }
  }
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: "You do not have permission to do this.", code: "FORBIDDEN" });
    }
    next();
  };
}

module.exports = { requireAuth, optionalAuth, requireRole, signToken, startSession, SECRET, IDLE_MINUTES };
