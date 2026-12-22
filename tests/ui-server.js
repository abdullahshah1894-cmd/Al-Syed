// Disposable browser-test data. This server never loads .env or connects to Supabase.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
const require = createRequire(new URL("../backend/package.json", import.meta.url));
const express = require("express");
const app = express();
app.use(express.json());
// Even a build configured with an external VITE_API_URL cannot contact a real API.
app.use((req, res, next) => { res.set("Content-Security-Policy", "connect-src 'self'"); next(); });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const data = {
  products: Array.from({ length: 120 }, (_, n) => ({ id: id(n + 1), name: `Test Product ${String(n + 1).padStart(3, "0")}`,
    brand: "Test Brand", model: "Test Model", category: "Accessories", quantity: 5, purchase_price: 100,
    sale_price: 150, min_stock_alert: 2, imeis: [], barcode: `TEST${n + 1}`, created_at: "2026-12-01T08:00:00Z" })),
  customers: Array.from({ length: 120 }, (_, n) => ({ id: id(n + 1000), name: `Test Customer ${String(n + 1).padStart(3, "0")}`,
    phone: "", seller_name: "Aziz", outstanding_balance: 50, total_purchases: 150 })),
  sales: [], warranties: [], expenses: [], issues: [], settings: { shopName: "TEST DATA ONLY", currencySymbol: "Rs." },
  suppliers: { suppliers: [], transactions: [] }, dealers: { dealers: [], transactions: [] },
};
data.sales = data.customers.map((c, n) => ({ id: id(n + 2000), bill_number: `INV-TEST-${String(n + 1).padStart(3, "0")}`,
  customer_id: c.id, customer_name: c.name, seller_name: "Aziz", grand_total: 150, paid_amount: 100, due_amount: 50,
  created_at: "2026-12-01T08:00:00Z", items: [{ productId: data.products[n].id, productName: data.products[n].name,
    quantity: 1, unitSalePrice: 150, unitPurchasePrice: 100, subtotal: 150 }] }));
const ledger = new Map();
const requests = [];
app.use("/api", (req, res, next) => { requests.push(`${req.method} ${req.url}`); next(); });
app.get("/__test/state", (req, res) => res.json({ requests, products: data.products, ledger: [...ledger.values()] }));
app.get("/api/auth/access-status", (req, res) => res.json({ required: false, unlocked: true }));
app.get("/api/bootstrap", (req, res) => res.json(data));
app.get("/api/ledger", (req, res) => res.json([...ledger.values()]));
app.post("/api/ledger/batch", (req, res) => {
  for (const row of req.body.entries) ledger.set(row.id, row);
  res.json({ saved: req.body.entries.length });
});
app.post("/api/products/:id/stock", (req, res) => {
  const product = data.products.find((p) => p.id === req.params.id);
  if (!product) return res.sendStatus(404);
  product.quantity += Number(req.body.quantity || 0);
  res.json(product);
});
app.put("/api/products/:id", (req, res) => {
  const product = data.products.find((p) => p.id === req.params.id);
  if (!product) return res.sendStatus(404);
  const { salePrice, purchasePrice, ...rest } = req.body;
  Object.assign(product, rest);
  if (salePrice !== undefined) product.sale_price = salePrice;
  if (purchasePrice !== undefined) product.purchase_price = purchasePrice;
  res.json(product);
});
app.get("/api/:list", (req, res) => {
  const value = data[req.params.list];
  if (value === undefined) return res.sendStatus(404);
  res.json(value);
});
app.use("/api", (req, res) => res.status(501).json({ error: `UI test fixture does not implement ${req.method} ${req.url}` }));
app.use("/assets", express.static(path.join(root, "dist/assets")));
app.get("*", (req, res) => {
  const session = JSON.stringify({ id: "ui-test", name: "Test Admin", username: "test", role: "admin" });
  const initialize = `<script>localStorage.setItem('pos_token','ui-test-only');localStorage.setItem('pos_user',${JSON.stringify(session)});</script>`;
  const html = readFileSync(path.join(root, "dist/index.html"), "utf8");
  res.type("html").send(html.replace("<head>", `<head>${initialize}`));
});
const server = app.listen(5181, "127.0.0.1", () => console.log("Synthetic UI test: http://127.0.0.1:5181 (no real shop data)"));
process.on("SIGINT", () => server.close());
