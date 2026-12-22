const supabase = require("../config/supabase");
const { hideSaleCost } = require("../lib/fetchAll");
const lists = require("../lib/lists");

// Get all sales
exports.getSales = async (req, res) => {
  try {
    const data = await lists.sales();
    res.json(data.map((s) => hideSaleCost(req, s)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// Create a sale bill.
// The whole sale runs in one database transaction (public.create_sale, see scripts/migrateSales.js):
// stock check, IMEIs marked sold, the sale row, warranties and the customer balance — all or nothing.
exports.createSale = async (req, res) => {
  try {
    const body = req.body;
    const payload = {
      // Empty = the database numbers the bill (INV-YYYYMMDD-NNNN, Pakistan date)
      bill_number: body.billNumber || null,
      customer_id: body.customerId || body.customer_id || body.customer || null,
      customer_name: body.customerName || body.customer_name || "Walk-in Customer",
      customer_phone: body.customerPhone || body.customer_phone || null,
      items: (body.items || []).map((item) => {
        const pid = item.productId || item.product || item.id || null;
        return { ...item, productId: pid, product: pid };
      }),
      subtotal_amount: body.subtotalAmount || body.subtotal_amount || 0,
      discount_amount: body.discountAmount || body.discount_amount || 0,
      tax_percent: body.taxPercent || body.tax_percent || 0,
      tax_amount: body.taxAmount || body.tax_amount || 0,
      grand_total: body.grandTotal || body.grand_total || 0,
      paid_amount: body.paidAmount || body.paid_amount || 0,
      due_amount: body.dueAmount || body.due_amount || 0,
      net_profit: body.netProfit || body.net_profit || 0,
      payment_method: body.paymentMethod || body.payment_method || "Cash",
      payment_status: body.paymentStatus || body.payment_status || "paid",
      cashier_name: body.cashierName || body.cashier_name || null,
      seller_name: body.sellerName || body.seller_name || body.cashierName || body.cashier_name || null,
      notes: body.notes || null,
      due_date: body.dueDate || body.due_date || null,
    };

    const { data, error } = await supabase.rpc("create_sale", { p: payload });
    if (error) throw new Error(error.message);
    res.status(201).json(hideSaleCost(req, data));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const byName = (req) => req.user?.name || req.user?.username || null;

// Return items from a bill: body { items: [{ index, qty, imeis }], note }
// (public.return_sale_items: stock back, bill and Udhaar reduced, warranties voided — one transaction)
exports.returnItems = async (req, res) => {
  try {
    if (!UUID_REGEX.test(req.params.id)) return res.status(400).json({ error: "Invalid bill id" });
    const { data, error } = await supabase.rpc("return_sale_items", {
      p_sale: req.params.id,
      p_items: req.body.items || [],
      p_note: req.body.note || null,
      p_by: byName(req),
    });
    if (error) throw new Error(error.message);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// Edit a bill: body { customerName, customerPhone, sellerName, notes, dueDate, discountAmount, paidAmount, rates }
exports.updateSale = async (req, res) => {
  try {
    if (!UUID_REGEX.test(req.params.id)) return res.status(400).json({ error: "Invalid bill id" });
    const b = req.body;
    const map = {
      customer_name: b.customerName, customer_phone: b.customerPhone, seller_name: b.sellerName,
      notes: b.notes, due_date: b.dueDate, discount_amount: b.discountAmount, paid_amount: b.paidAmount,
    };
    const p = {};
    Object.entries(map).forEach(([k, v]) => { if (v !== undefined) p[k] = v === null ? "" : v; });
    if (Array.isArray(b.rates) && b.rates.length > 0) p.rates = b.rates;

    const { data, error } = await supabase.rpc("update_sale", { p_sale: req.params.id, p });
    if (error) throw new Error(error.message);

    // Keep cashier_name aligned with the reassigned seller so all reports and filters shift cleanly
    let finalSale = data;
    if (b.sellerName !== undefined) {
      const { data: synced, error: syncErr } = await supabase
        .from("sales")
        .update({ cashier_name: b.sellerName || null })
        .eq("id", req.params.id)
        .select()
        .single();
      if (!syncErr && synced) finalSale = synced;
    }

    res.json(hideSaleCost(req, finalSale));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// Replace an item on a bill with another product (customer exchange)
exports.replaceItem = async (req, res) => {
  try {
    const saleId = req.params.id;
    if (!UUID_REGEX.test(saleId)) return res.status(400).json({ error: "Invalid bill id" });

    const {
      returnIndex,
      returnQty = 1,
      returnImeis = [],
      replacementProductId,
      replacementQty = 1,
      replacementImeis = [],
      replacementPrice,
      note = "",
    } = req.body;

    const { data: sale, error: saleErr } = await supabase.from("sales").select("*").eq("id", saleId).single();
    if (saleErr || !sale) return res.status(404).json({ error: "Bill not found" });

    const items = sale.items || [];
    const returnItem = items[returnIndex];
    if (!returnItem) return res.status(400).json({ error: "Item not found on this bill" });

    const numReturnQty = Math.max(1, Number(returnQty) || 1);
    const oldUnitPrice = Number(returnItem.unitSalePrice || returnItem.price || (Number(returnItem.subtotal || 0) / Math.max(1, Number(returnItem.quantity || 1))));
    const oldTotal = oldUnitPrice * numReturnQty;

    const now = new Date().toISOString();
    const today = new Date().toLocaleDateString("en-CA");

    // 1. Restock the returned item
    const returnPid = returnItem.productId || returnItem.product || returnItem.id;
    if (returnPid && UUID_REGEX.test(returnPid)) {
      const { data: oldProd } = await supabase.from("products").select("id, quantity, imeis").eq("id", returnPid).maybeSingle();
      if (oldProd) {
        let oldImeis = oldProd.imeis || [];
        if (returnImeis.length > 0 && Array.isArray(oldImeis)) {
          oldImeis = oldImeis.map((u) => {
            if (returnImeis.some((k) => k && [u.imei, u.imei1, u.imei2].includes(k))) {
              return { ...u, status: "in_stock", returnedAt: now };
            }
            return u;
          });
          const leftCount = oldImeis.filter((u) => u.status === "in_stock").length;
          await supabase.from("products").update({ imeis: oldImeis, quantity: leftCount, updated_at: now }).eq("id", returnPid);
          for (const k of returnImeis) {
            await supabase.from("warranties").update({ status: "Void" }).eq("sale_id", saleId).eq("imei", k);
          }
        } else {
          await supabase.from("products").update({ quantity: Number(oldProd.quantity || 0) + numReturnQty, updated_at: now }).eq("id", returnPid);
        }
      }
    }

    // 2. Fetch and deduct replacement product
    if (!replacementProductId || !UUID_REGEX.test(replacementProductId)) {
      return res.status(400).json({ error: "Valid replacement product is required" });
    }
    const { data: newProd, error: newProdErr } = await supabase.from("products").select("*").eq("id", replacementProductId).single();
    if (newProdErr || !newProd) return res.status(404).json({ error: "Replacement product not found" });

    const numNewQty = Math.max(1, Number(replacementQty) || 1);
    let newImeis = newProd.imeis || [];
    if (replacementImeis.length > 0 && Array.isArray(newImeis)) {
      newImeis = newImeis.map((u) => {
        if (replacementImeis.some((k) => k && [u.imei, u.imei1, u.imei2].includes(k))) {
          return { ...u, status: "sold", soldInSale: saleId, soldAt: now };
        }
        return u;
      });
      const inStockCount = newImeis.filter((u) => u.status === "in_stock").length;
      await supabase.from("products").update({ imeis: newImeis, quantity: inStockCount, updated_at: now }).eq("id", replacementProductId);

      // Create warranty for new phone
      for (const k of replacementImeis) {
        const warrantyDuration = Number(newProd.warranty_duration ?? 12);
        const expiryDate = new Date();
        expiryDate.setMonth(expiryDate.getMonth() + warrantyDuration);
        await supabase.from("warranties").insert([{
          imei: k,
          product_id: newProd.id,
          product_name: newProd.name,
          brand: newProd.brand,
          model: newProd.model,
          customer_name: sale.customer_name,
          customer_phone: sale.customer_phone,
          purchase_date: today,
          warranty_duration: warrantyDuration,
          warranty_start_date: today,
          warranty_expiry_date: expiryDate.toLocaleDateString("en-CA"),
          warranty_type: newProd.warranty_type || "Official Brand Warranty",
          status: "Active",
          sale_id: saleId,
        }]);
      }
    } else {
      await supabase.from("products").update({ quantity: Math.max(0, Number(newProd.quantity || 0) - numNewQty), updated_at: now }).eq("id", replacementProductId);
    }

    const newUnitPrice = replacementPrice !== undefined ? Number(replacementPrice) : Number(newProd.sale_price || 0);
    const newTotal = newUnitPrice * numNewQty;
    const diff = newTotal - oldTotal;

    // 3. Update items array
    const updatedItems = [...items];
    const prevReturnedQty = Number(returnItem.returnedQty || 0);
    const prevReturnedImeis = returnItem.returnedImeis || [];
    updatedItems[returnIndex] = {
      ...returnItem,
      returnedQty: prevReturnedQty + numReturnQty,
      returnedImeis: [...prevReturnedImeis, ...returnImeis],
    };

    const replacementLine = {
      productId: newProd.id,
      product: newProd.id,
      productName: newProd.name,
      brand: newProd.brand,
      model: newProd.model,
      category: newProd.category,
      quantity: numNewQty,
      unitSalePrice: newUnitPrice,
      unitPurchasePrice: Number(newProd.purchase_price || 0),
      subtotal: newTotal,
      imeisArray: replacementImeis,
      imei: replacementImeis[0] || null,
      replacedFor: returnItem.productName || returnItem.name,
    };
    updatedItems.push(replacementLine);

    const oldReturns = sale.returns || [];
    const newReturnEntry = {
      type: "replace",
      returnedItem: returnItem.productName || returnItem.name,
      returnedImeis: returnImeis,
      returnAmount: oldTotal,
      replacementItem: newProd.name,
      replacementImeis: replacementImeis,
      replacementAmount: newTotal,
      difference: diff,
      note: note || "Customer item replacement",
      by: byName(req),
      date: today,
      at: now,
    };

    const newGrandTotal = Math.max(0, Number(sale.grand_total || 0) + diff);
    const newDueAmount = Math.max(0, Number(sale.due_amount || 0) + diff);

    const oldItemCost = Number(returnItem.unitPurchasePrice || 0) * numReturnQty;
    const newItemCost = Number(newProd.purchase_price || 0) * numNewQty;
    const profitDiff = (newTotal - newItemCost) - (oldTotal - oldItemCost);
    const newProfit = Number(sale.net_profit || 0) + profitDiff;

    const { data: updatedSale, error: updateErr } = await supabase
      .from("sales")
      .update({
        items: updatedItems,
        grand_total: newGrandTotal,
        due_amount: newDueAmount,
        net_profit: newProfit,
        returns: [...oldReturns, newReturnEntry],
        updated_at: now,
      })
      .eq("id", saleId)
      .select()
      .single();

    if (updateErr) throw new Error(updateErr.message);

    // 4. Update customer balance if linked
    if (sale.customer_id && diff !== 0) {
      const { data: cust } = await supabase.from("customers").select("id, total_purchases, outstanding_balance").eq("id", sale.customer_id).single();
      if (cust) {
        await supabase
          .from("customers")
          .update({
            total_purchases: Math.max(0, Number(cust.total_purchases || 0) + diff),
            outstanding_balance: Math.max(0, Number(cust.outstanding_balance || 0) + diff),
            updated_at: now,
          })
          .eq("id", sale.customer_id);
      }
    }

    res.json(updatedSale);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// Delete a bill: reverses stock, Udhaar and payment (public.void_sale), keeps the record as deleted
exports.deleteSale = async (req, res) => {
  try {
    if (!UUID_REGEX.test(req.params.id)) return res.status(400).json({ error: "Invalid bill id" });
    const { data, error } = await supabase.rpc("void_sale", { p_sale: req.params.id, p_by: byName(req) });
    if (error) throw new Error(error.message);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// Get analytics: top 5 products, totals
exports.getAnalytics = async (req, res) => {
  try {
    const sales = await lists.sales();

    let totalRevenue = 0;
    let totalProfit = 0;
    let totalItemsSold = 0;
    const productMap = {};

    (sales || []).forEach((sale) => {
      totalRevenue += Number(sale.grand_total || 0);
      totalProfit += Number(sale.net_profit || 0);
      (sale.items || []).forEach((item) => {
        const qty = item.qty || item.quantity || 1;
        totalItemsSold += qty;
        const name = item.productName || item.name || "Unknown";
        if (!productMap[name]) productMap[name] = { name, qty: 0, revenue: 0 };
        productMap[name].qty += qty;
        productMap[name].revenue += Number(item.subtotal || 0);
      });
    });

    const topProducts = Object.values(productMap)
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    res.json({ totalRevenue, totalProfit, totalItemsSold, totalBills: sales.length, topProducts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
