const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const execute = async (entries, databaseError = null) => {
  const calls = [];
  const controller = { exports: {} };
  vm.runInNewContext(readFileSync(require.resolve("../controllers/ledgerController"), "utf8"), {
    exports: controller.exports,
    require(name) {
      if (name === "../lib/lists") return {};
      assert.equal(name, "../config/supabase");
      return { from(table) {
        assert.equal(table, "ledger_entries");
        return { async upsert(rows, options) { calls.push({ rows, options }); return { error: databaseError }; } };
      } };
    },
  });
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
  await controller.exports.saveLedgerBatch({ body: { entries } }, res);
  return { calls, res };
};
const entry = (n) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, type: "item", qty: "2", rate: "10" });

test("500 changed ledger rows use one database statement and a small response", async () => {
  const { calls, res } = await execute(Array.from({ length: 500 }, (_, n) => entry(n)));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].rows.length, 500);
  assert.equal(calls[0].rows[0].qty, 2);
  assert.equal(calls[0].options.onConflict, "id");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.saved, 500);
});

test("invalid, duplicate, empty, or oversized ledger batches make no database writes", async () => {
  for (const entries of [undefined, [], [null], [{ id: "invalid" }], [entry(1), entry(1)], Array.from({ length: 501 }, (_, n) => entry(n))]) {
    const { calls, res } = await execute(entries);
    assert.equal(res.statusCode, 400);
    assert.equal(calls.length, 0);
  }
});

test("a rejected database batch is reported as a failed save", async () => {
  const { res } = await execute([entry(1)], { message: "constraint failed" });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, "constraint failed");
});
