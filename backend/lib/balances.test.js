const { test } = require("node:test");
const assert = require("node:assert/strict");
const { withSupplierBalances, withDealerBalances } = require("./balances");

test("supplier totals include purchase deposits and payments, excluding deleted suppliers", () => {
  const suppliers = [{ id: "a", opening_balance: "100" }, { id: "b", opening_balance: 25 }];
  const txs = [
    { supplier_id: "a", type: "purchase", total: "500", paid: "100", date: "2026-11-01" },
    { supplier_id: "a", type: "payment", total: 0, paid: "75", date: "2026-11-03" },
    { supplier_id: "deleted", type: "purchase", total: 9000, paid: 0 },
  ];
  const snapshot = JSON.stringify([suppliers, txs]);
  const result = withSupplierBalances(suppliers, txs);
  assert.equal(result.suppliers[0].balance, 425);
  assert.equal(result.suppliers[0].total_purchased, 500);
  assert.equal(result.suppliers[0].total_paid, 175);
  assert.equal(result.suppliers[0].last_activity, "2026-11-03");
  assert.equal(result.suppliers[1].balance, 25);
  assert.equal(result.transactions.length, 2);
  assert.equal(JSON.stringify([suppliers, txs]), snapshot);
});

test("dealer totals preserve sale, payment and replacement rules", () => {
  const result = withDealerBalances([{ id: "a", opening_balance: 50 }], [
    { dealer_id: "a", type: "sale", total: "500", paid: 99, date: "2026-11-01" },
    { dealer_id: "a", type: "payment", paid: "100", date: "2026-11-02" },
    { dealer_id: "a", type: "replace", total: "75", date: "2026-11-03" },
    { dealer_id: "a", type: "purchase", total: 900, date: "2026-11-04" },
    { dealer_id: "deleted", type: "sale", total: 900 },
  ]);
  const dealer = result.dealers[0];
  assert.equal(dealer.total_sold, 500);
  assert.equal(dealer.total_paid, 100);
  assert.equal(dealer.total_replaced, 75);
  assert.equal(dealer.balance, 375);
  assert.equal(dealer.last_activity, "2026-11-04");
  assert.equal(result.transactions.length, 4);
});
