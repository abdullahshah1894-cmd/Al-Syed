// High-Performance Multi-Tier Read Cache (L1 Memory + L2 Redis + Stale-While-Revalidate)
//
// 1. L1 Memory Cache: Zero-latency in-memory JS object cache (sub-millisecond reads, no JSON.parse overhead).
// 2. L2 Redis Cache: Distributed persistence when REDIS_URL is configured (survives restarts, shared across servers).
// 3. Stale-While-Revalidate (SWR): Returns cached rows immediately (0-2ms) and revalidates in the background,
//    eliminating latency spikes when database queries take 500-1500ms to Korea.
const TTL_SECONDS = Math.max(5, Number(process.env.CACHE_TTL_SECONDS) || 300);
const PREFIX = "alsyed:";
const GROUPS = [
  "products",
  "sales",
  "customers",
  "warranties",
  "ledger",
  "suppliers",
  "dealers",
  "issues",
  "expenses",
  "settings",
];

// ── In-Memory High-Speed L1 Cache ──────────────────────────────────────────
class L1MemoryCache {
  constructor() {
    this.store = new Map();
    // Periodic garbage collection of expired entries
    setInterval(() => {
      const now = Date.now();
      for (const [k, v] of this.store) {
        if (v.exp && v.exp <= now) this.store.delete(k);
      }
    }, 60_000).unref();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    return entry;
  }

  set(key, val, version, ttlSeconds) {
    this.store.set(key, {
      val,
      version: version || 0,
      timestamp: Date.now(),
      exp: ttlSeconds ? Date.now() + ttlSeconds * 1000 : 0,
    });
  }

  delete(key) {
    this.store.delete(key);
  }

  clear() {
    this.store.clear();
  }
}

// ── Redis L2 Store ──────────────────────────────────────────────────────────
class RedisStore {
  constructor(client) {
    this.client = client;
  }
  async get(key) {
    return this.client.get(key);
  }
  async set(key, val, ttlSeconds) {
    return this.client.set(key, typeof val === "string" ? val : JSON.stringify(val), { EX: ttlSeconds });
  }
  async incr(key) {
    return this.client.incr(key);
  }
}

// ── Generation Tracking (Versions) ─────────────────────────────────────────
const l1Store = new L1MemoryCache();
const generations = new Map(); // group -> version number
let storeName = "memory";
let redisClient = null;
let redisStore = null;

const genKey = (group) => `${PREFIX}gen:${group}`;

let lastWarn = 0;
const warn = (msg) => {
  if (Date.now() - lastWarn > 60_000) console.warn(`[Cache] ${msg}`);
  lastWarn = Date.now();
};

const safely = async (fn, fallback) => {
  try {
    return await fn();
  } catch (err) {
    warn(`${storeName} error: ${err.message}`);
    return fallback;
  }
};

// Get current generation version for a group
const getGroupVersion = async (group) => {
  if (redisStore) {
    const v = await safely(() => redisStore.get(genKey(group)), null);
    if (v !== null) {
      generations.set(group, Number(v));
      return Number(v);
    }
  }
  return generations.get(group) || 0;
};

// Invalidate one or more groups
const invalidate = async (groups) => {
  for (const g of groups) {
    const next = (generations.get(g) || 0) + 1;
    generations.set(g, next);
    if (redisStore) {
      safely(() => redisStore.incr(genKey(g)));
    }
  }
};

// ── Single-flight and background revalidation tracking ───────────────────────
const inFlight = new Map(); // fullKey -> Promise
const backgroundRefreshing = new Set(); // fullKey

// Core cached loader with Stale-While-Revalidate (SWR)
const cached = async (group, key, loader) => {
  const currentVer = await getGroupVersion(group);
  const fullKey = `${PREFIX}${group}:${key}`;
  const l1Entry = l1Store.get(fullKey);

  // 1. Check L1 Memory hit
  if (l1Entry && l1Entry.val !== undefined) {
    const isFresh = l1Entry.version === currentVer && (!l1Entry.exp || l1Entry.exp > Date.now());

    // If fresh, return immediately with zero latency
    if (isFresh) {
      return l1Entry.val;
    }

    // Stale-While-Revalidate: Return stale cached data instantly (< 1ms!) and refresh in background
    if (!backgroundRefreshing.has(fullKey)) {
      backgroundRefreshing.add(fullKey);
      Promise.resolve()
        .then(() => loader())
        .then(async (freshVal) => {
          l1Store.set(fullKey, freshVal, currentVer, TTL_SECONDS);
          if (redisStore) {
            await safely(() => redisStore.set(`${fullKey}:${currentVer}`, freshVal, TTL_SECONDS));
          }
        })
        .catch((err) => warn(`Background revalidate of ${group} failed: ${err.message}`))
        .finally(() => backgroundRefreshing.delete(fullKey));
    }

    return l1Entry.val;
  }

  // 2. Check L2 Redis hit if connected
  if (redisStore) {
    const redisVal = await safely(() => redisStore.get(`${fullKey}:${currentVer}`), null);
    if (redisVal) {
      try {
        const parsed = JSON.parse(redisVal);
        l1Store.set(fullKey, parsed, currentVer, TTL_SECONDS);
        return parsed;
      } catch {
        // invalid json, continue to loader
      }
    }
  }

  // 3. Cold Cache Miss: Single-flight loader execution
  if (inFlight.has(fullKey)) {
    return inFlight.get(fullKey);
  }

  const loadPromise = (async () => {
    const data = await loader();
    l1Store.set(fullKey, data, currentVer, TTL_SECONDS);
    if (redisStore) {
      await safely(() => redisStore.set(`${fullKey}:${currentVer}`, data, TTL_SECONDS));
    }
    return data;
  })().finally(() => inFlight.delete(fullKey));

  inFlight.set(fullKey, loadPromise);
  return loadPromise;
};

// ── Cache Warming ────────────────────────────────────────────────────────────
const warmers = new Map();
const registerWarmer = (group, warm) => warmers.set(group, warm);
let pendingWarm = new Set();
let warmTimer = null;

const warmSoon = (groups, delayMs = 50) => {
  groups.forEach((g) => warmers.has(g) && pendingWarm.add(g));
  if (warmTimer || pendingWarm.size === 0) return;
  warmTimer = setTimeout(() => {
    const due = [...pendingWarm];
    pendingWarm = new Set();
    warmTimer = null;
    due.forEach((g) =>
      Promise.resolve(warmers.get(g)()).catch((err) => warn(`Warm reload of ${g} failed: ${err.message}`))
    );
  }, delayMs);
};

// Which cached groups a write under this API path can change
const WRITE_GROUPS = {
  products: ["products"],
  sales: ["sales", "products", "customers", "warranties", "ledger"],
  customers: ["customers", "sales"],
  warranties: ["warranties"],
  ledger: ["ledger"],
  suppliers: ["suppliers", "products"],
  dealers: ["dealers", "products"],
  issues: ["issues"],
  expenses: ["expenses"],
  settings: ["settings"],
  auth: [],
};

const groupsForPath = (path) => {
  const area = String(path).replace(/^\/api\//, "").split("/")[0];
  return WRITE_GROUPS[area] || GROUPS;
};

// Express middleware: invalidate affected cache groups on write and trigger warm-up
const invalidateOnWrite = async (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const groups = groupsForPath(req.originalUrl.split("?")[0]);
  if (groups.length === 0) return next();
  await invalidate(groups);
  res.on("finish", () => {
    invalidate(groups).then(() => warmSoon(groups, 20));
  });
  next();
};

// ── Connect Redis (or fallback to Memory L1) ────────────────────────────────
const connectCache = async () => {
  const url = process.env.REDIS_URL;
  if (!url) {
    console.log("[Cache] High-speed L1 In-Memory Cache active (Stale-While-Revalidate enabled).");
    console.log("[Cache] Tip: Set REDIS_URL in backend/.env to connect Redis for distributed caching.");
    return storeName;
  }

  try {
    const { createClient } = require("redis");
    const isTls = url.startsWith("rediss://");
    redisClient = createClient({
      url,
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 4000,
        tls: isTls,
        reconnectStrategy: (tries) => Math.min(tries * 500, 5000),
      },
    });

    redisClient.on("error", (err) => warn(`Redis error: ${err.message}`));
    redisClient.on("ready", () => {
      console.log("[Cache] Redis L2 Cache connected and synchronized.");
      invalidate(GROUPS);
    });

    await Promise.race([
      redisClient.connect(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Connection timed out after 4s")), 4000)),
    ]);

    redisStore = new RedisStore(redisClient);
    storeName = "redis+memory";
    console.log("[Cache] Redis L2 Cache connected successfully!");
  } catch (err) {
    console.warn(`[Cache] Redis not reachable (${err.message}). Running with High-Speed In-Memory Cache.`);
    if (redisClient) redisClient.destroy?.();
    redisClient = null;
    redisStore = null;
    storeName = "memory";
  }

  return storeName;
};

const closeCache = async () => {
  if (redisClient) {
    await redisClient.destroy();
    redisClient = null;
  }
  l1Store.clear();
};

module.exports = {
  cached,
  invalidate,
  invalidateOnWrite,
  registerWarmer,
  connectCache,
  closeCache,
  groupsForPath,
  GROUPS,
  getGroupVersion,
};
