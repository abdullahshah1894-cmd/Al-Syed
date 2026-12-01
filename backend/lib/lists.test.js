const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const balances = require("./balances");

const loadLists = (failTable) => {
  const calls = [];
  const records = {
    products: [{ id: "product" }], sales: [{ id: "sale" }], customers: [{ id: "customer" }],
    suppliers: [{ id: "supplier", opening_balance: 100 }],
    supplier_transactions: [{ supplier_id: "supplier", type: "purchase", total: 200, paid: 50 }],
    dealers: [{ id: "dealer", opening_balance: 20 }],
    dealer_transactions: [{ dealer_id: "dealer", type: "sale", total: 100 }],
  };
  const exported = { exports: {} };
  const supabase = { from(table) {
    const query = { table, select() { return this; }, eq() { return this; }, order() { return this; },
      async maybeSingle() { return { data: null, error: null }; } };
    return query;
  } };
  vm.runInNewContext(readFileSync(require.resolve("./lists"), "utf8"), {
    module: exported,
    require(name) {
      if (name === "../config/supabase") return supabase;
      if (name === "./balances") return balances;
      if (name === "./cache") return { cached: (group, key, load) => load(), registerWarmer() {} };
      assert.equal(name, "./fetchAll");
      return { fetchAll: async (makeQuery) => {
        const { table } = makeQuery();
        calls.push(table);
        if (table === failTable) throw new Error("unavailable");
        return records[table] || [];
      } };
    },
  });
  return { lists: exported.exports, calls };
};

test("an optional failed bootstrap list does not discard products, sales or balances", async () => {
  const { lists, calls } = loadLists("mobile_issues");
  const data = await lists.bootstrap(true);
  assert.equal(data.products[0].id, "product");
  assert.equal(data.sales[0].id, "sale");
  assert.equal(data.suppliers.suppliers[0].balance, 250);
  assert.equal(data.dealers.dealers[0].balance, 120);
  assert.equal(data.issues.length, 0);
  assert.equal(calls.filter((table) => table === "products").length, 1);
});

test("a failed main bootstrap list stays null rather than pretending the shop is empty", async () => {
  const { lists, calls } = loadLists("products");
  const data = await lists.bootstrap(false);
  assert.equal(data.products, null);
  assert.equal(data.customers[0].id, "customer");
  assert.equal(data.suppliers, null);
  assert.equal(calls.includes("suppliers"), false);
});
