import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { indexCustomerSales } from "../src/utils/customerSales.js";
import { saleBelongsTo } from "../src/utils/sales.js";
import { createReadPool } from "../src/services/readPool.js";

test("indexed customer sales preserve id, legacy name/phone, and walk-in matching", () => {
  const customers = [
    { id: "a", name: "Ali", phone: "0300" },
    { id: "b", name: " Ali ", phone: "0301" },
    { id: "c", name: "Sara", phone: "0300" },
    { id: "d", name: "", phone: " " },
  ];
  const sales = [
    { id: 1, customerId: "a", customerName: "Sara" },
    { id: 2, customer: "b", customerPhone: "0300" },
    { id: 3, customerName: " ALI " },
    { id: 4, customerName: "Other", customerPhone: " 0300 " },
    { id: 5, customerName: "Walk-in Customer", customerPhone: "0300" },
    { id: 6, customerName: "", customerPhone: "0300" },
    { id: 7, customerId: "deleted", customerName: "Ali" },
    { id: 8, customerName: "Other", customerPhone: " " },
  ];
  const index = indexCustomerSales(customers, sales);
  for (const customer of customers) {
    assert.deepEqual(index.get(customer.id), sales.filter((s) => saleBelongsTo(s, customer)));
  }
});

test("customer-sales benchmark matches the old scan for 500 customers and 10,000 sales", (t) => {
  const customers = Array.from({ length: 500 }, (_, n) => ({ id: String(n), name: `Customer ${n}`, phone: `0300${n}` }));
  const sales = Array.from({ length: 10_000 }, (_, n) => ({ id: n, customerId: String(n % 500) }));
  let start = performance.now();
  const old = new Map(customers.map((c) => [c.id, sales.filter((s) => saleBelongsTo(s, c))]));
  const oldMs = performance.now() - start;
  start = performance.now();
  const indexed = indexCustomerSales(customers, sales);
  const indexedMs = performance.now() - start;
  assert.deepEqual(indexed, old);
  t.diagnostic(`Customer relationships: repeated scans ${oldMs.toFixed(1)} ms; indexed ${indexedMs.toFixed(1)} ms`);
});

test("pending reads are shared, but completed data is never reused as a cache", async () => {
  const pool = createReadPool();
  let calls = 0;
  const load = async () => ++calls;
  assert.deepEqual(await Promise.all([pool.run("products", load), pool.run("products", load)]), [1, 1]);
  assert.equal(await pool.run("products", load), 2);
});

test("clearing reads around a write prevents joining an older read", async () => {
  const pool = createReadPool();
  let resolveOld;
  const old = pool.run("products", () => new Promise((resolve) => { resolveOld = resolve; }));
  await Promise.resolve();
  pool.clear();
  let resolveNew;
  const fresh = pool.run("products", () => new Promise((resolve) => { resolveNew = resolve; }));
  await Promise.resolve();
  resolveOld("old");
  assert.equal(await old, "old");
  assert.equal(pool.run("products", () => assert.fail("new read must stay registered")), fresh);
  resolveNew("new");
  assert.equal(await fresh, "new");
});

test("failed reads release the pending slot and different sessions remain separate", async () => {
  const pool = createReadPool();
  await assert.rejects(pool.run("a:products", async () => { throw new Error("offline"); }), /offline/);
  assert.deepEqual(await Promise.all([
    pool.run("a:products", async () => "admin"),
    pool.run("b:products", async () => "cashier"),
  ]), ["admin", "cashier"]);
});
