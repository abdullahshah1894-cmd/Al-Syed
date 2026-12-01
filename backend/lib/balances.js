// Aggregate each transaction once. Both bootstrap and list endpoints use the same totals.
const withSupplierBalances = (suppliers, transactions) => {
  const totals = new Map(suppliers.map((s) => [s.id, { purchased: 0, paid: 0, last: "" }]));
  const live = transactions.filter((t) => {
    const sum = totals.get(t.supplier_id);
    if (!sum) return false;
    if (t.type === "purchase") sum.purchased += Number(t.total || 0);
    sum.paid += Number(t.paid || 0);
    if (t.date > sum.last) sum.last = t.date;
    return true;
  });
  return {
    suppliers: suppliers.map((s) => {
      const sum = totals.get(s.id);
      return { ...s, total_purchased: sum.purchased, total_paid: sum.paid,
        balance: Number(s.opening_balance || 0) + sum.purchased - sum.paid, last_activity: sum.last };
    }),
    transactions: live,
  };
};

const withDealerBalances = (dealers, transactions) => {
  const totals = new Map(dealers.map((d) => [d.id, { sold: 0, paid: 0, replaced: 0, last: "" }]));
  const live = transactions.filter((t) => {
    const sum = totals.get(t.dealer_id);
    if (!sum) return false;
    if (t.type === "sale") sum.sold += Number(t.total || 0);
    if (t.type === "payment") sum.paid += Number(t.paid || 0);
    if (t.type === "replace") sum.replaced += Number(t.total || 0);
    if (t.date > sum.last) sum.last = t.date;
    return true;
  });
  return {
    dealers: dealers.map((d) => {
      const sum = totals.get(d.id);
      return { ...d, total_sold: sum.sold, total_paid: sum.paid, total_replaced: sum.replaced,
        balance: Number(d.opening_balance || 0) + sum.sold - sum.paid - sum.replaced, last_activity: sum.last };
    }),
    transactions: live,
  };
};

module.exports = { withSupplierBalances, withDealerBalances };
