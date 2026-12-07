// 6-digit one-time codes sent by email (password reset, email change). Only a salted SHA-256 hash is
// stored, in the form "code$<salt>$<hash>", and it is compared in constant time.
const crypto = require("crypto");

const ATTEMPTS = 5;

function newCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

function hashCode(code, salt = crypto.randomBytes(16).toString("hex")) {
  return `code$${salt}$${crypto.createHash("sha256").update(`${salt}:${code}`).digest("hex")}`;
}

function codeMatches(stored, code) {
  const [, salt, digest] = String(stored).split("$");
  if (!salt || !digest) return false;
  const expected = Buffer.from(hashCode(code, salt));
  const actual = Buffer.from(String(stored));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// SQLite "YYYY-MM-DD HH:MM:SS" (UTC) in the past?
function isExpired(stamp) {
  return !stamp || new Date(String(stamp).replace(" ", "T") + "Z") < new Date();
}

const cleanCode = (value) => String(value || "").replace(/\s+/g, "");

module.exports = { ATTEMPTS, newCode, hashCode, codeMatches, isExpired, cleanCode };
