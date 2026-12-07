// Shared server-side validation. The browser has its own copy in frontend/js/validation.js,
// but these checks are the ones that count: never trust the frontend alone.

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
// Kazakhstan numbers: +7 followed by a 10-digit number whose operator/area code starts with 6 or 7.
const PHONE_PATTERN = /^\+7 [67]\d{2} \d{3} \d{2} \d{2}$/;
const NAME_PATTERN = /^[\p{L}][\p{L}\s'’.-]*$/u;
const MAX_NAME = 60;

function normalizeEmail(email) {
  return String(email ?? "").trim().toLowerCase();
}

function normalizeIin(iin) {
  return String(iin ?? "").replace(/\s+/g, "");
}

function normalizeName(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

// Accepts "+7 701 234 56 78", "87012345678", "+77012345678" ... and returns "+7 701 234 56 78".
function normalizePhone(value) {
  const raw = String(value ?? "").trim();
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && /^[78]/.test(digits)) digits = digits.slice(1);
  if (digits.length !== 10) return raw;
  return `+7 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`;
}

/**
 * Kazakhstan IIN (ИИН) check for individuals.
 * Structure: YYMMDD + century/sex digit (1-6) + 4-digit serial + check digit.
 * Check digit: weighted sum mod 11 with weights 1..11; if that gives 10, retry with 3..11,1,2;
 * if it is still 10 the number is invalid.
 * Returns "" when valid, otherwise a user-facing message.
 */
function iinError(value) {
  const iin = normalizeIin(value);
  if (!iin) return "IIN is required";
  if (!/^\d{12}$/.test(iin)) return "IIN must consist of exactly 12 digits";
  const d = iin.split("").map(Number);
  const centuryDigit = d[6];
  if (centuryDigit < 1 || centuryDigit > 6) return "IIN is not valid: the 7th digit must be from 1 to 6";
  const century = centuryDigit <= 2 ? 1800 : centuryDigit <= 4 ? 1900 : 2000;
  const year = century + Number(iin.slice(0, 2));
  const month = Number(iin.slice(2, 4));
  const day = Number(iin.slice(4, 6));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || month > 12 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return "IIN is not valid: the first 6 digits must be a real date of birth (YYMMDD)";
  }
  if (date > new Date()) return "IIN is not valid: the date of birth is in the future";
  const checksum = (weights) => weights.reduce((sum, w, i) => sum + w * d[i], 0) % 11;
  let control = checksum([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  if (control === 10) control = checksum([3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]);
  if (control === 10 || control !== d[11]) return "IIN is not valid: please check the number on your ID card";
  return "";
}

// Computes the 12th (check) digit for an 11-digit IIN prefix, or null when no valid digit exists.
function iinCheckDigit(first11) {
  const d = String(first11).split("").map(Number);
  const checksum = (weights) => weights.reduce((sum, w, i) => sum + w * d[i], 0) % 11;
  let control = checksum([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  if (control === 10) control = checksum([3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]);
  return control === 10 ? null : control;
}

function nameError(value, label, { required = true } = {}) {
  const name = normalizeName(value);
  if (!name) return required ? `${label} is required` : "";
  if (name.length > MAX_NAME) return `${label} must be at most ${MAX_NAME} characters`;
  if (!NAME_PATTERN.test(name)) return `${label} may contain letters, spaces, apostrophes, dots and hyphens only`;
  return "";
}

function emailError(value) {
  const email = normalizeEmail(value);
  if (!email) return "Email is required";
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return "Enter a valid email address";
  return "";
}

function phoneError(value) {
  const phone = normalizePhone(value);
  if (!phone) return "Phone number is required";
  if (!PHONE_PATTERN.test(phone)) return "Enter a Kazakhstan phone number in the format +7 7XX XXX XX XX";
  return "";
}

function passwordError(value) {
  const password = String(value ?? "");
  if (!password) return "Password is required";
  if (password.length < 8) return "Password must be at least 8 characters";
  if (password.length > 128) return "Password must be at most 128 characters";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Password must contain at least one letter and one number";
  return "";
}

function displayName(user) {
  if (!user) return "";
  const first = normalizeName(user.first_name);
  const last = normalizeName(user.last_name);
  if (first || last) return [first, last].filter(Boolean).join(" ");
  return normalizeName(user.full_name);
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function toInt(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : NaN;
}

// Shows only the last 4 digits of an IIN, e.g. "••••••••1953".
function maskIin(iin) {
  const digits = String(iin || "").replace(/\D/g, "");
  if (!digits) return "";
  return "•".repeat(Math.max(0, digits.length - 4)) + digits.slice(-4);
}

function cleanText(value, max = 2000) {
  return String(value ?? "").trim().slice(0, max);
}

module.exports = {
  EMAIL_PATTERN,
  PHONE_PATTERN,
  normalizeEmail,
  normalizeIin,
  normalizeName,
  normalizePhone,
  iinError,
  iinCheckDigit,
  nameError,
  emailError,
  phoneError,
  passwordError,
  displayName,
  isIsoDate,
  toInt,
  maskIin,
  cleanText,
};
