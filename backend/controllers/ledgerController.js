const supabase = require("../config/supabase");
const lists = require("../lib/lists");

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toUUID = (val) => (val && UUID_REGEX.test(String(val)) ? val : null);
const num = (val) => (val === "" || val === null || val === undefined || isNaN(Number(val)) ? 0 : Number(val));

// Map a frontend ledger row (camelCase) onto ledger_entries columns
const toRow = (body) => ({
  type: body.type || "item",
  date: body.date || new Date().toISOString().slice(0, 10),
  description: body.description || null,
  qty: num(body.qty),
  rate: num(body.rate),
  discount: num(body.discount),
  amount: num(body.amount),
  debit: num(body.debit),
  credit: num(body.credit),
  balance: num(body.balance),
  parent_invoice_id: toUUID(body.parentInvoiceId || body.parent_invoice_id),
  product_id: toUUID(body.productId || body.product_id),
  sale_id: toUUID(body.saleId || body.sale_id),
  imeis: Array.isArray(body.imeis) ? body.imeis : [],
  extra: body.extra && typeof body.extra === "object" ? body.extra : {},
});

// Get ledger entries, optionally limited to a date range (?from=YYYY-MM-DD&to=YYYY-MM-DD)
exports.getLedgerEntries = async (req, res) => {
  try {
    res.json(await lists.ledger(req.query.from, req.query.to));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// Add a ledger entry. The client may send its own UUID so the row keeps the same id it has on screen.
exports.addLedgerEntry = async (req, res) => {
  try {
    const payload = toRow(req.body);
    const id = toUUID(req.body.id);
    if (id) payload.id = id;

    const { data, error } = await supabase
      .from("ledger_entries")
      .upsert([payload], { onConflict: "id" })
      .select()
      .single();

    if (error) throw new Error(error.message);
    res.status(201).json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// One upsert statement saves a whole group atomically; ids keep retries idempotent.
exports.saveLedgerBatch = async (req, res) => {
  try {
    const entries = req.body.entries;
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > 500) {
      return res.status(400).json({ error: "Send between 1 and 500 ledger entries." });
    }
    const ids = new Set();
    const rows = [];
    for (const entry of entries) {
      const id = toUUID(entry?.id);
      if (!id || ids.has(id)) return res.status(400).json({ error: "Each ledger entry needs a unique valid id." });
      ids.add(id);
      rows.push({ ...toRow(entry), id });
    }
    // The client already has these rows; avoid returning their entire JSON again.
    const { error } = await supabase.from("ledger_entries").upsert(rows, { onConflict: "id" });
    if (error) throw new Error(error.message);
    res.json({ saved: rows.length });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// Update a ledger entry
exports.updateLedgerEntry = async (req, res) => {
  try {
    const { id } = req.params;
    if (!UUID_REGEX.test(id)) return res.status(400).json({ error: "Invalid ledger entry id" });

    const { data, error } = await supabase
      .from("ledger_entries")
      .update(toRow(req.body))
      .eq("id", id)
      .select()
      .single();

    if (error) throw new Error(error.message);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// Set the opening balance for a date (one 'opening' row per date)
exports.setOpeningBalance = async (req, res) => {
  try {
    const { date, amount } = req.body;
    if (!date) return res.status(400).json({ error: "date is required" });

    // One row per day, written in a single statement (public.set_opening_balance)
    const { data, error } = await supabase.rpc("set_opening_balance", { p_date: date, p_amount: num(amount) });
    if (error) throw new Error(error.message);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// Delete a ledger entry (and its children for invoice type)
exports.deleteLedgerEntry = async (req, res) => {
  try {
    const { id } = req.params;

    if (!UUID_REGEX.test(id)) {
      return res.json({ message: "Skipped delete: non-UUID id", id });
    }

    // The entry and the items under it, in one statement (id is a checked UUID)
    const { error } = await supabase.from("ledger_entries").delete().or(`id.eq.${id},parent_invoice_id.eq.${id}`);
    if (error) throw new Error(error.message);

    res.json({ message: "Ledger entry deleted" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// Deduct inventory for replacement items recorded in the Billing Ledger (no customer bill created)
exports.replaceStock = async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (items.length === 0) return res.status(400).json({ error: "No replacement items provided." });

    const now = new Date().toISOString();
    const updatedProducts = [];

    for (const item of items) {
      const pid = toUUID(item?.productId);
      if (!pid) continue;
      const qty = Math.max(1, Math.floor(Number(item.qty || 1)) || 1);
      const reqImeis = Array.isArray(item.imeis) ? item.imeis.filter(Boolean) : item.imei ? [item.imei] : [];

      const { data: prod, error: fetchErr } = await supabase
        .from("products")
        .select("*")
        .eq("id", pid)
        .eq("is_deleted", false)
        .single();
      if (fetchErr || !prod) throw new Error(`Product not found for replacement.`);

      let nextImeis = Array.isArray(prod.imeis) ? [...prod.imeis] : [];
      let nextQty = Number(prod.quantity || 0);

      if (nextImeis.length > 0) {
        const picked = [];
        if (reqImeis.length > 0) {
          for (const k of reqImeis) {
            const idx = nextImeis.findIndex(
              (u) => u.status === "in_stock" && [u.imei, u.imei1, u.imei2].includes(k)
            );
            if (idx === -1) throw new Error(`IMEI ${k} is not available in stock for ${prod.name}.`);
            nextImeis[idx] = { ...nextImeis[idx], status: "replaced", replacedAt: now };
            picked.push(k);
          }
        } else {
          for (let i = 0; i < nextImeis.length && picked.length < qty; i++) {
            if (nextImeis[i].status === "in_stock") {
              nextImeis[i] = { ...nextImeis[i], status: "replaced", replacedAt: now };
              picked.push(nextImeis[i].imei || nextImeis[i].imei1);
            }
          }
          if (picked.length < qty) {
            throw new Error(`Not enough in-stock units of ${prod.name} (available: ${picked.length}).`);
          }
        }
        nextQty = nextImeis.filter((u) => u.status === "in_stock").length;
      } else {
        if (nextQty < qty) {
          throw new Error(`Not enough stock for ${prod.name} (available: ${nextQty}).`);
        }
        nextQty = Math.max(0, nextQty - qty);
      }

      const { data: savedProd, error: upErr } = await supabase
        .from("products")
        .update({ imeis: nextImeis, quantity: nextQty, updated_at: now })
        .eq("id", pid)
        .select()
        .single();
      if (upErr) throw new Error(upErr.message);
      updatedProducts.push(savedProd);
    }

    if (updatedProducts.length === 1) {
      res.locals.productChange = { id: updatedProducts[0].id, row: updatedProducts[0] };
    }
    const { invalidate } = require("../lib/cache");
    await invalidate(["products"], res.locals.productChange);
    res.json({ updatedProducts });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};
