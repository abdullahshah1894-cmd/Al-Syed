const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const getSigningSecret = () => process.env.JWT_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "dev-access-secret";
const getConfiguredHash = () => String(process.env.ACCESS_KEY_HASH || "").trim();
const getConfiguredPlain = () => String(process.env.ACCESS_KEY || "").trim();
const getConfigFingerprint = () => getConfiguredHash() || getConfiguredPlain();
const keyHash = (val) => crypto.createHash("sha256").update(val).digest("hex").slice(0, 16);

const timingSafeMatch = (input, expected) => {
  const a = Buffer.from(String(input || ""), "utf8");
  const b = Buffer.from(String(expected || ""), "utf8");
  if (a.length !== b.length || b.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
};

// Format: scrypt$<saltHex>$<derivedHex> (64-byte scrypt hash)
const hashAccessKey = (rawKey, saltHex = crypto.randomBytes(16).toString("hex")) => {
  const derived = crypto.scryptSync(String(rawKey), saltHex, 64).toString("hex");
  return `scrypt$${saltHex}$${derived}`;
};

const verifyScryptHash = (submitted, storedHash) => {
  const parts = String(storedHash).split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(String(submitted), saltHex, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
};

const verifySubmittedKey = (submitted) => {
  const clean = String(submitted || "").trim();
  if (!clean) return false;
  const hashed = getConfiguredHash();
  if (hashed) return verifyScryptHash(clean, hashed);
  const plain = getConfiguredPlain();
  if (plain) return timingSafeMatch(clean, plain);
  return true;
};

const signAccessToken = (fingerprint = getConfigFingerprint()) =>
  jwt.sign({ type: "access_gate", kh: keyHash(fingerprint) }, getSigningSecret(), { expiresIn: "12h" });

const verifyAccessToken = (token) => {
  const fingerprint = getConfigFingerprint();
  if (!fingerprint) return true;
  if (!token) return false;
  try {
    const claims = jwt.verify(token, getSigningSecret());
    return claims?.type === "access_gate" && claims?.kh === keyHash(fingerprint);
  } catch {
    return false;
  }
};

// Lightweight per-IP rate limit on failed unlock attempts (10 attempts per 15 min)
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

const clientIp = (req) =>
  String(req.headers["x-forwarded-for"] || req.ip || req.socket?.remoteAddress || "unknown")
    .split(",")[0]
    .trim();

const isRateLimited = (ip) => {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.resetAt <= now) return false;
  return entry.count >= MAX_ATTEMPTS;
};

const recordFailure = (ip) => {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
};

const clearFailures = (ip) => attempts.delete(ip);

// Public endpoints that remain reachable before unlocking
const PUBLIC_PATHS = new Set(["/health", "/auth/access-status", "/auth/unlock"]);

const isUnlockedRequest = (req) => {
  if (!getConfigFingerprint()) return true;
  const token = req.headers["x-access-token"];
  if (token && verifyAccessToken(String(token))) return true;
  const directKey = req.headers["x-access-key"];
  if (directKey && verifySubmittedKey(directKey)) return true;
  return false;
};

const requireAccessKey = (req, res, next) => {
  if (!getConfigFingerprint()) return next();
  if (PUBLIC_PATHS.has(req.path)) return next();
  if (isUnlockedRequest(req)) return next();
  return res.status(403).json({
    error: "Shop access key required.",
    code: "ACCESS_KEY_REQUIRED",
  });
};

const accessStatus = (req, res) => {
  const required = Boolean(getConfigFingerprint());
  const unlocked = !required || isUnlockedRequest(req);
  res.json({ required, unlocked });
};

const unlockAccess = (req, res) => {
  const fingerprint = getConfigFingerprint();
  if (!fingerprint) {
    return res.json({ required: false, unlocked: true, accessToken: null });
  }

  const ip = clientIp(req);
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: "Too many incorrect access key attempts. Please wait 15 minutes and try again." });
  }

  const submitted = String(req.body?.key || "").trim();
  if (!verifySubmittedKey(submitted)) {
    recordFailure(ip);
    return res.status(401).json({ error: "Invalid access key." });
  }

  clearFailures(ip);
  return res.json({
    required: true,
    unlocked: true,
    accessToken: signAccessToken(fingerprint),
  });
};

module.exports = {
  requireAccessKey,
  accessStatus,
  unlockAccess,
  verifyAccessToken,
  signAccessToken,
  hashAccessKey,
  _resetRateLimitForTests: () => attempts.clear(),
};
