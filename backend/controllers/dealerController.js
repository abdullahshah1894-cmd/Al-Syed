const supabase = require("../config/supabase");
const lists = require("../lib/lists");

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEALER_FIELDS = ["name", "location", "phone", "notes", "opening_balance"];

const pickFields = (body) => {
  const payload = {};
  DEALER_FIELDS.forEach((k) => {
    if (body[k] !== undefined) payload[k] = body[k];
  });
  if (payload.opening_balance === undefined && body.openingBalance !== undefined) {
    payload.opening_balance = body.openingBalance;
  }
  return payload;
};

// Balance calculation: opening_balance + total_sold - total_paid - total_replaced
const withBalances = (dealers, txs) =>
  dealers.map((d) => {
    const mine = txs.filter((t) => t.dealer_id === d.id);
    const sold = mine.filter((t) => t.type === "sale").reduce((a, t) => a + Number(t.total || 0), 0);
    const paid = mine.filter((t) => t.type === "payment").reduce((a, t) => a + Number(t.paid || 0), 0);
    const replaced = mine.filter((t) => t.type === "replace").reduce((a, t) => a + Number(t.total || 0), 0);
    return {
      ...d,
      total_sold: sold,
      total_paid: paid,
      total_replaced: replaced,
      balance: Number(d.opening_balance || 0) + sold - paid - replaced,
      last_activity: mine.reduce((acc, t) => (t.date > acc ? t.date : acc), ""),
    };
  });

// GET /api/dealers
exports.getDealers = async (req, res) => {
  try {
    const { dealers, transactions: txs } = await lists.dealers();
    const ids = new Set((dealers || []).map((x) => x.id));
    const liveTxs = (txs || []).filter((t) => ids.has(t.dealer_id));
    const list = withBalances(dealers || [], liveTxs);
    res.json(req.query.withTransactions ? { dealers: list, transactions: liveTxs } : list);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/dealers
exports.createDealer = async (req, res) => {
  try {
    const { name, location, phone, notes, openingBalance, opening_balance } = req.body;
    if (!String(name || "").trim()) return res.status(400).json({ error: "Dealer name is required." });
    if (!String(location || "").trim()) return res.status(400).json({ error: "Location / City is required." });

    const payload = {
      name: String(name).trim(),
      location: String(location).trim(),
      phone: phone ? String(phone).trim() : null,
      notes: notes ? String(notes).trim() : null,
      opening_balance: Number(opening_balance ?? openingBalance) || 0,
    };

    const { data, error } = await supabase.from("dealers").insert([payload]).select().single();
    if (error) throw new Error(error.message);
    res.status(201).json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// PUT /api/dealers/:id
exports.updateDealer = async (req, res) => {
  try {
    if (!UUID_REGEX.test(req.params.id)) return res.status(400).json({ error: "Invalid dealer id" });
    const payload = { updated_at: new Date().toISOString(), ...pickFields(req.body) };
    if (payload.name !== undefined && !String(payload.name).trim()) {
      return res.status(400).json({ error: "Dealer name is required." });
    }
    if (payload.location !== undefined && !String(payload.location).trim()) {
      return res.status(400).json({ error: "Location / City is required." });
    }
    if (payload.opening_balance !== undefined) {
      payload.opening_balance = Number(payload.opening_balance) || 0;
    }

    const { data, error } = await supabase.from("dealers").update(payload).eq("id", req.params.id).select().single();
    if (error) throw new Error(error.message);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// DELETE /api/dealers/:id (soft delete)
exports.deleteDealer = async (req, res) => {
  try {
    if (!UUID_REGEX.test(req.params.id)) return res.status(400).json({ error: "Invalid dealer id" });
    const { error } = await supabase
      .from("dealers")
      .update({ is_deleted: true, updated_at: new Date().toISOString() })
      .eq("id", req.params.id);
    if (error) throw new Error(error.message);
    res.json({ message: "Dealer deleted" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/dealers/:id/purchases or /sales — record bill/purchase from dealer
exports.addPurchase = async (req, res) => {
  try {
    if (!UUID_REGEX.test(req.params.id)) return res.status(400).json({ error: "Invalid dealer id" });
    const amount = Number(req.body.amount || req.body.total);
    if (!(amount > 0)) return res.status(400).json({ error: "Enter a purchase/bill amount greater than 0." });

    const payload = {
      dealer_id: req.params.id,
      type: "purchase",
      date: req.body.date || new Date().toLocaleDateString("en-CA"),
      invoice_number: req.body.invoiceNumber || req.body.billNumber || null,
      total: amount,
      paid: Number(req.body.paid) || 0,
      notes: req.body.notes || null,
      items: req.body.items || [],
    };

    const { data, error } = await supabase.from("dealer_transactions").insert([payload]).select().single();
    if (error) throw new Error(error.message);
    res.status(201).json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};
exports.addSale = exports.addPurchase;

// POST /api/dealers/:id/payments — pay to dealer
exports.addPayment = async (req, res) => {
  try {
    if (!UUID_REGEX.test(req.params.id)) return res.status(400).json({ error: "Invalid dealer id" });
    const amount = Number(req.body.amount || req.body.paid);
    if (!(amount > 0)) return res.status(400).json({ error: "Enter a payment amount greater than 0." });

    const payload = {
      dealer_id: req.params.id,
      type: "payment",
      date: req.body.date || new Date().toLocaleDateString("en-CA"),
      paid: amount,
      total: 0,
      invoice_number: req.body.reference || req.body.billNumber || null,
      notes: req.body.notes || null,
    };

    const { data, error } = await supabase.from("dealer_transactions").insert([payload]).select().single();
    if (error) throw new Error(error.message);
    res.status(201).json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// POST /api/dealers/:id/replace — replace/return product(s) to dealer
// Deducts products from inventory stock, marks IMEIs as returned_to_dealer, and logs transaction
exports.addReplace = async (req, res) => {
  try {
    if (!UUID_REGEX.test(req.params.id)) return res.status(400).json({ error: "Invalid dealer id" });
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (items.length === 0) return res.status(400).json({ error: "Select or scan at least one item to replace with dealer." });

    let totalCost = 0;
    const now = new Date().toISOString();

    // Process each item to remove from shop stock
    for (const item of items) {
      const pid = item.productId || item.id;
      const unitCost = Number(item.costPrice ?? item.purchasePrice ?? 0);
      const qty = Number(item.quantity || 1) || 1;
      totalCost += unitCost * qty;

      if (pid && UUID_REGEX.test(pid)) {
        const { data: prod } = await supabase.from("products").select("id, quantity, imeis").eq("id", pid).maybeSingle();
        if (prod) {
          let pimeis = prod.imeis || [];
          const reqImeis = Array.isArray(item.imeis) ? item.imeis : item.imei ? [item.imei] : [];

          if (reqImeis.length > 0 && Array.isArray(pimeis)) {
            pimeis = pimeis.map((u) => {
              if (reqImeis.some((k) => k && [u.imei, u.imei1, u.imei2].includes(k))) {
                return { ...u, status: "replaced_to_dealer", replacedAt: now, dealerId: req.params.id };
              }
              return u;
            });
            const inStockCount = pimeis.filter((u) => u.status === "in_stock").length;
            await supabase.from("products").update({ imeis: pimeis, quantity: inStockCount, updated_at: now }).eq("id", pid);
          } else {
            const nextQty = Math.max(0, Number(prod.quantity || 0) - qty);
            await supabase.from("products").update({ quantity: nextQty, updated_at: now }).eq("id", pid);
          }
        }
      }
    }

    const payload = {
      dealer_id: req.params.id,
      type: "replace",
      date: req.body.date || new Date().toLocaleDateString("en-CA"),
      invoice_number: req.body.invoiceNumber || req.body.billNumber || null,
      total: Number(req.body.total || totalCost),
      paid: 0,
      notes: req.body.notes || null,
      items: items,
    };

    const { data, error } = await supabase.from("dealer_transactions").insert([payload]).select().single();
    if (error) throw new Error(error.message);
    res.status(201).json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// PUT /api/dealers/transactions/:txId
exports.updateTransaction = async (req, res) => {
  try {
    const { txId } = req.params;
    if (!UUID_REGEX.test(txId)) return res.status(400).json({ error: "Invalid transaction id" });
    const b = req.body;
    const payload = { updated_at: new Date().toISOString() };
    if (b.date !== undefined) payload.date = b.date;
    if (b.invoiceNumber !== undefined) payload.invoice_number = b.invoiceNumber || null;
    if (b.notes !== undefined) payload.notes = b.notes || null;
    if (b.total !== undefined) payload.total = Math.max(0, Number(b.total) || 0);
    if (b.paid !== undefined) payload.paid = Math.max(0, Number(b.paid) || 0);

    const { data, error } = await supabase.from("dealer_transactions").update(payload).eq("id", txId).select().single();
    if (error) throw new Error(error.message);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// DELETE /api/dealers/transactions/:txId
exports.deleteTransaction = async (req, res) => {
  try {
    const { txId } = req.params;
    if (!UUID_REGEX.test(txId)) return res.status(400).json({ error: "Invalid transaction id" });
    const { error } = await supabase
      .from("dealer_transactions")
      .update({ is_deleted: true, updated_at: new Date().toISOString() })
      .eq("id", txId);
    if (error) throw new Error(error.message);
    res.json({ message: "Transaction deleted" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
