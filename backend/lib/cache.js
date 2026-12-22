// High-Performance Multi-Tier Read Cache (L1 Memory + L2 Redis + Stale-While-Revalidate)
//
// 1. L1 Memory Cache: Zero-latency in-memory JS object cache (sub-millisecond reads, no JSON.parse overhead).
// 2. L2 Redis Cache: Distributed persistence when REDIS_URL is configured (survives restarts, shared across servers).
// 3. Stale-While-Revalidate (SWR): Returns cached rows immediately (0-2ms) and revalidates in the background,
//    while explicit writes always require the new generation of rows.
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
const invalidating = new Map();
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
  await invalidating.get(group);
  if (redisStore) {
    const beforeRead = generations.get(group) || 0;
    const v = await safely(() => redisStore.get(genKey(group)), null);
    // A write may finish while Redis is answering this read.
    if (invalidating.has(group) || (generations.get(group) || 0) !== beforeRead) return getGroupVersion(group);
    if (v !== null) {
      generations.set(group, Number(v));
      return Number(v);
    }
  }
  return generations.get(group) || 0;
};

// Invalidate one or more groups
const invalidate = (groups, productChange) => {
  const updates = groups.map((g) => {
    const previousVersion = generations.get(g) || 0;
    const next = previousVersion + 1;
    generations.set(g, next);
    // A product save returns the authoritative row. In single-server memory mode,
    // update a fresh catalogue directly instead of downloading it all again.
    // Redis mode reloads to include writes from other servers as well.
    if (g === "products" && productChange && !redisStore) {
      const key = `${PREFIX}products:all`;
      const hit = l1Store.get(key);
      if (hit?.version === previousVersion && hit.exp > Date.now() && Array.isArray(hit.val)) {
        const { id, row } = productChange;
        let found = false;
        const rows = hit.val.flatMap((product) => {
          if (product.id !== id) return [product];
          found = true;
          return row ? [row] : [];
        });
        if (row && !found) rows.unshift(row);
        l1Store.set(key, rows, next, Math.max(0.001, (hit.exp - Date.now()) / 1000));
      }
    }
    if (redisStore) {
      const previous = invalidating.get(g);
      const update = Promise.resolve(previous)
        .then(() => safely(() => redisStore.incr(genKey(g)), null))
        .then((version) => {
          if (version !== null) generations.set(g, Math.max(generations.get(g) || 0, Number(version)));
        })
        .finally(() => {
          if (invalidating.get(g) === update) invalidating.delete(g);
        });
      invalidating.set(g, update);
      return update;
    }
    return undefined;
  });
  return Promise.all(updates);
};

// ── Single-flight and background revalidation tracking ───────────────────────
const inFlight = new Map(); // fullKey -> Promise

// Core cached loader with Stale-While-Revalidate (SWR)
const cached = async (group, key, loader) => {
  const currentVer = await getGroupVersion(group);
  const fullKey = `${PREFIX}${group}:${key}`;
  const l1Entry = l1Store.get(fullKey);
  // On serverless without shared Redis, skip cross-request L1 caching so separate instances never serve stale rows
  const skipL1AcrossRequests = Boolean(process.env.VERCEL) && !redisStore && !process.env.CACHE_TTL_SECONDS;

  // Share one load per generation, including Redis reads and background refreshes.
  // An invalidation must never join an older load or return pre-save rows.
  const flightKey = `${fullKey}:${currentVer}`;
  const load = () => {
    if (inFlight.has(flightKey)) return inFlight.get(flightKey);
    const promise = (async () => {
      if (redisStore) {
        const redisVal = await safely(() => redisStore.get(`${fullKey}:${currentVer}`), null);
        if (redisVal) {
          try {
            const parsed = JSON.parse(redisVal);
            if (!skipL1AcrossRequests && (generations.get(group) || 0) === currentVer) {
              l1Store.set(fullKey, parsed, currentVer, TTL_SECONDS);
            }
            return parsed;
          } catch {
            // Invalid JSON: continue to the database loader.
          }
        }
      }
      const data = await loader();
      if (!skipL1AcrossRequests && (generations.get(group) || 0) === currentVer) {
        l1Store.set(fullKey, data, currentVer, TTL_SECONDS);
      }
      if (redisStore) {
        await safely(() => redisStore.set(`${fullKey}:${currentVer}`, data, TTL_SECONDS));
      }
      return data;
    })().finally(() => inFlight.delete(flightKey));
    inFlight.set(flightKey, promise);
    return promise;
  };

  if (!skipL1AcrossRequests && l1Entry && l1Entry.version === currentVer) {
    // Only age-expired rows may be served while refreshing. Written data is awaited.
    if (l1Entry.exp && l1Entry.exp <= Date.now()) {
      load().catch((err) => warn(`Background revalidate of ${group} failed: ${err.message}`));
    }
    return l1Entry.val;
  }
  return load();
};

// ── Cache Warming ────────────────────────────────────────────────────────────
const warmers = new Map();
const registerWarmer = (group, warm) => warmers.set(group, warm);
let pendingWarm = new Set();
let warmTimer = null;

const warmSoon = (groups, delayMs = 50) => {
  if (process.env.VERCEL) return;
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
const invalidateOnWrite = (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const groups = groupsForPath(req.originalUrl.split("?")[0]);
  if (groups.length === 0) return next();
  const end = res.end;
  res.end = function (...args) {
    // Invalidate locally before the response reaches the browser. Failed validation
    // does not evict good data; server errors may have partially changed rows.
    if (res.statusCode < 400 || res.statusCode >= 500) {
      invalidate(groups, res.locals?.productChange).then(() => warmSoon(groups, 20));
    }
    res.end = end;
    return end.apply(this, args);
  };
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

    let connectTimer;
    try {
      await Promise.race([
        redisClient.connect(),
        new Promise((_, reject) => {
          connectTimer = setTimeout(() => reject(new Error("Connection timed out after 4s")), 4000);
        }),
      ]);
    } finally {
      clearTimeout(connectTimer);
    }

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
  clearTimeout(warmTimer);
  warmTimer = null;
  pendingWarm.clear();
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
