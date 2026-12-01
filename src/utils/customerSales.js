// Build the customer -> sales relationship once, preserving saleBelongsTo's legacy
// name/phone rules and input order. A linked sale never falls back to a name match.
export const indexCustomerSales = (customers, sales) => {
  const byId = new Map();
  const byName = new Map();
  const byPhone = new Map();
  const add = (map, key, customerId) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(customerId);
  };
  for (const customer of customers) {
    byId.set(customer.id, []);
    add(byName, (customer.name || "").trim().toLowerCase(), customer.id);
    if (customer.phone) add(byPhone, customer.phone.trim(), customer.id);
  }
  for (const sale of sales) {
    const id = sale.customerId || sale.customer;
    if (id) {
      byId.get(id)?.push(sale);
      continue;
    }
    const name = (sale.customerName || "").trim().toLowerCase();
    if (!name || name === "walk-in customer") continue;
    const matches = new Set([
      ...(byName.get(name) || []),
      ...(sale.customerPhone ? byPhone.get(sale.customerPhone.trim()) || [] : []),
    ]);
    for (const customerId of matches) byId.get(customerId).push(sale);
  }
  return byId;
};
