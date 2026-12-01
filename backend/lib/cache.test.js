const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { cached, invalidate, invalidateOnWrite, getGroupVersion, closeCache } = require("./cache");

after(closeCache);

test("concurrent cold reads share a single database request", async () => {
  let calls = 0;
  const loader = async () => { calls++; return [{ quantity: 3 }]; };
  const results = await Promise.all(Array.from({ length: 100 }, () => cached("products", "concurrent", loader)));
  assert.equal(calls, 1);
  assert.ok(results.every((rows) => rows === results[0]));
});

test("a read after a write waits for updated stock instead of serving stale rows", async () => {
  await cached("products", "restock", async () => [{ quantity: 1 }]);
  await invalidate(["products"]);
  const rows = await cached("products", "restock", async () => [{ quantity: 4 }]);
  assert.equal(rows[0].quantity, 4);
});

test("a pre-write request cannot replace the new cache or block post-write reads", async () => {
  let finishOld;
  const old = cached("products", "race", () => new Promise((resolve) => { finishOld = resolve; }));
  // Let the first loader start, without relying on timer timing.
  while (!finishOld) await Promise.resolve();
  await invalidate(["products"]);
  const fresh = await cached("products", "race", async () => [{ quantity: 7 }]);
  assert.equal(fresh[0].quantity, 7);
  finishOld([{ quantity: 1 }]);
  await old;
  const hit = await cached("products", "race", () => assert.fail("should use the newer cache"));
  assert.equal(hit[0].quantity, 7);
});

test("failed loads can be retried without leaving a stuck request", async () => {
  await assert.rejects(cached("sales", "failure", async () => { throw new Error("offline"); }), /offline/);
  assert.deepEqual(await cached("sales", "failure", async () => [1]), [1]);
});

test("write middleware invalidates once, before sending a successful response", async () => {
  const before = await getGroupVersion("products");
  const res = { statusCode: 200, end() { return this; } };
  let nextCalled = false;
  invalidateOnWrite({ method: "POST", originalUrl: "/api/products/id/stock" }, res, () => { nextCalled = true; });
  assert.ok(nextCalled);
  assert.equal(await getGroupVersion("products"), before);
  assert.equal(res.end(), res);
  assert.equal(await getGroupVersion("products"), before + 1);
});

test("validation failures and reads do not trigger cache reloads", async () => {
  const before = await getGroupVersion("products");
  for (const [method, statusCode] of [["POST", 409], ["GET", 200]]) {
    const res = { statusCode, end() {} };
    invalidateOnWrite({ method, originalUrl: "/api/products" }, res, () => {});
    res.end();
  }
  assert.equal(await getGroupVersion("products"), before);
});

test("warm-cache benchmark avoids database work across 10,000 reads", async (t) => {
  let calls = 0;
  const loader = async () => { calls++; return [{ quantity: 10 }]; };
  await cached("products", "benchmark", loader);
  const start = performance.now();
  for (let n = 0; n < 10_000; n++) await cached("products", "benchmark", loader);
  t.diagnostic(`10,000 warm reads: ${(performance.now() - start).toFixed(1)} ms; database loads: ${calls}`);
  assert.equal(calls, 1);
});

test("Redis invalidation completes before reads and concurrent misses still share one load", async () => {
  const values = new Map();
  let releaseIncrement;
  const client = {
    on() {},
    async connect() {},
    async destroy() {},
    async get(key) { return values.get(key) ?? null; },
    async set(key, value) { values.set(key, value); },
    async incr(key) {
      await new Promise((resolve) => { releaseIncrement = resolve; });
      const version = Number(values.get(key) || 0) + 1;
      values.set(key, String(version));
      return version;
    },
  };
  const sandbox = {
    module: { exports: {} },
    require: (name) => {
      assert.equal(name, "redis");
      return { createClient: () => client };
    },
    process: { env: { REDIS_URL: "redis://test" } },
    console: { log() {}, warn() {} },
    setTimeout, clearTimeout, setInterval,
  };
  vm.runInNewContext(readFileSync(require.resolve("./cache"), "utf8"), sandbox);
  const cache = sandbox.module.exports;
  try {
    await cache.connectCache();
    let calls = 0;
    const loader = async () => ++calls;
    await Promise.all(Array.from({ length: 50 }, () => cache.cached("products", "redis", loader)));
    assert.equal(calls, 1);
    const write = cache.invalidate(["products"]);
    let readFinished = false;
    const read = cache.cached("products", "redis", loader).then((value) => {
      readFinished = true;
      return value;
    });
    while (!releaseIncrement) await Promise.resolve();
    assert.equal(readFinished, false);
    releaseIncrement();
    await write;
    assert.equal(await read, 2);
    assert.equal(await cache.cached("products", "redis", loader), 2);
  } finally {
    await cache.closeCache();
  }
});

test("confirmed product saves update the memory catalogue without another database load", async () => {
  await invalidate(["products"]);
  const original = [{ id: "a", quantity: 1 }, { id: "b", quantity: 2 }];
  await cached("products", "all", async () => original);
  await invalidate(["products"], { id: "a", row: { id: "a", quantity: 5 } });
  let rows = await cached("products", "all", () => assert.fail("restock must reuse the confirmed row"));
  assert.equal(rows[0].quantity, 5);
  assert.equal(rows[1], original[1]);
  assert.equal(original[0].quantity, 1);
  await invalidate(["products"], { id: "c", row: { id: "c", quantity: 3 } });
  rows = await cached("products", "all", () => assert.fail("create must reuse the confirmed row"));
  assert.equal(rows[0].id, "c");
  await invalidate(["products"], { id: "b" });
  rows = await cached("products", "all", () => assert.fail("delete must reuse the confirmed row"));
  assert.deepEqual(rows.map((p) => p.id), ["c", "a"]);
});

test("product updates cannot revive a catalogue invalidated by a different operation", async () => {
  await invalidate(["products"]);
  await cached("products", "all", async () => [{ id: "a", quantity: 3 }]);
  await invalidate(["products"]); // e.g. a sale also changed stock
  await invalidate(["products"], { id: "b", row: { id: "b", quantity: 2 } });
  let calls = 0;
  const rows = await cached("products", "all", async () => { calls++; return [{ id: "a", quantity: 1 }, { id: "b", quantity: 2 }]; });
  assert.equal(calls, 1);
  assert.equal(rows[0].quantity, 1);
});
