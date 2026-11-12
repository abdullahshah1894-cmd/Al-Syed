import { useState, useMemo } from "react";
import { RotateCcw, AlertCircle, ArrowRight, Search, Check, Smartphone, Package } from "lucide-react";
import { useApp } from "../context/AppContext";
import { Modal, Button, Field, Input, Select, Badge, inputClass } from "./ui";
import { itemImeis } from "../utils/sales";

const qtyOf = (i) => Math.max(1, Number(i.quantity || i.qty || 1));
const priceOf = (i) => Number(i.unitSalePrice || i.price || 0) || Number(i.subtotal || 0) / qtyOf(i);

/**
 * Replace / Exchange items from a bill.
 * Puts the returned product/IMEI back into stock, deducts the replacement product/IMEI from stock,
 * and updates the bill and customer balance with any price difference.
 */
const ReplaceItemModal = ({ sale, currency = "Rs.", onClose, onDone }) => {
  const { replaceSaleItem, products } = useApp();

  const items = sale?.items || [];
  const eligibleItems = items
    .map((item, index) => {
      const sold = qtyOf(item);
      const returnedQty = Number(item.returnedQty || 0);
      const left = Math.max(0, sold - returnedQty);
      const imeis = itemImeis(item);
      const returnedImeis = item.returnedImeis || [];
      const imeisLeft = imeis.filter((k) => !returnedImeis.includes(k));
      return { item, index, sold, returnedQty, left, imeisLeft, isPhone: imeis.length > 0 };
    })
    .filter((x) => x.left > 0);

  // 1. Returning item selection
  const [selectedItemIndex, setSelectedItemIndex] = useState(eligibleItems[0]?.index ?? 0);
  const activeReturn = eligibleItems.find((x) => x.index === selectedItemIndex) || eligibleItems[0];
  const [returnImei, setReturnImei] = useState(() => activeReturn?.imeisLeft[0] || "");

  // 2. Replacement product selection
  const [productSearch, setProductSearch] = useState("");
  const [selectedNewProduct, setSelectedNewProduct] = useState(null);
  const [replacementImei, setReplacementImei] = useState("");
  const [replacementPrice, setReplacementPrice] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const inStockProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return (products || []).filter((p) => {
      if (p.isDeleted) return false;
      const count = p.imeis && Array.isArray(p.imeis) && p.imeis.length > 0
        ? p.imeis.filter((u) => u.status === "in_stock").length
        : Number(p.quantity || 0);
      if (count <= 0) return false;
      if (!q) return true;
      return (
        (p.name || "").toLowerCase().includes(q) ||
        (p.brand || "").toLowerCase().includes(q) ||
        (p.model || "").toLowerCase().includes(q) ||
        (p.barcode || "").toLowerCase().includes(q) ||
        (p.imeis || []).some((u) => u.status === "in_stock" && [u.imei, u.imei1, u.imei2].some((k) => k && String(k).includes(q)))
      );
    });
  }, [products, productSearch]);

  const availableNewImeis = useMemo(() => {
    if (!selectedNewProduct?.imeis || !Array.isArray(selectedNewProduct.imeis)) return [];
    return selectedNewProduct.imeis
      .filter((u) => u.status === "in_stock")
      .map((u) => u.imei1 || u.imei)
      .filter(Boolean);
  }, [selectedNewProduct]);

  const selectProduct = (prod) => {
    setSelectedNewProduct(prod);
    setReplacementPrice(String(prod.salePrice || ""));
    const imeis = (prod.imeis || []).filter((u) => u.status === "in_stock").map((u) => u.imei1 || u.imei).filter(Boolean);
    setReplacementImei(imeis[0] || "");
  };

  // Money calculations
  const oldItemPrice = activeReturn ? priceOf(activeReturn.item) : 0;
  const newItemPrice = Number(replacementPrice) || 0;
  const priceDiff = newItemPrice - oldItemPrice;

  const handleReturnItemChange = (idx) => {
    setSelectedItemIndex(idx);
    const chosen = eligibleItems.find((x) => x.index === idx);
    setReturnImei(chosen?.imeisLeft[0] || "");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!activeReturn) {
      setError("No item available to replace.");
      return;
    }
    if (activeReturn.isPhone && !returnImei) {
      setError("Please select the IMEI of the item being returned.");
      return;
    }
    if (!selectedNewProduct) {
      setError("Please select a replacement product from inventory.");
      return;
    }
    if (availableNewImeis.length > 0 && !replacementImei) {
      setError("Please select the IMEI of the replacement phone.");
      return;
    }
    if (newItemPrice <= 0) {
      setError("Please enter a valid price for the replacement product.");
      return;
    }

    setError("");
    setSaving(true);
    try {
      const payload = {
        returnIndex: activeReturn.index,
        returnQty: 1,
        returnImeis: returnImei ? [returnImei] : [],
        replacementProductId: selectedNewProduct.id,
        replacementQty: 1,
        replacementImeis: replacementImei ? [replacementImei] : [],
        replacementPrice: newItemPrice,
        note: note.trim() || `Replaced with ${selectedNewProduct.name}`,
      };

      const updated = await replaceSaleItem(sale.id, payload);
      if (updated) {
        onDone?.(updated);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={saving ? undefined : onClose}
      z="z-[75]"
      size="lg"
      closeOnBackdrop={false}
      title={`Replace / Exchange Item from ${sale.billNumber}`}
      description="Return a product back into inventory and replace it with another product for the customer."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="replace-item-form"
            variant="primary"
            icon={RotateCcw}
            loading={saving}
            disabled={!selectedNewProduct}
          >
            {saving ? "Processing…" : "Confirm Replacement"}
          </Button>
        </>
      }
    >
      <form id="replace-item-form" onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-khata-50 border border-khata-200 text-xs font-semibold text-khata-700">
            <AlertCircle size={15} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* 1. Item being returned */}
        <div className="rounded-xl border border-line p-4 space-y-3 bg-sunken/40">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-muted uppercase tracking-wider">1. Item being returned to stock</span>
            <Badge tone="saffron">Will re-add to stock</Badge>
          </div>

          <Field label="Choose item to replace" htmlFor="replace-return-select">
            <Select
              id="replace-return-select"
              value={selectedItemIndex}
              onChange={(e) => handleReturnItemChange(Number(e.target.value))}
            >
              {eligibleItems.map(({ item, index, left }) => (
                <option key={index} value={index}>
                  {item.productName || item.name} ({left} left on bill) — {currency} {priceOf(item).toLocaleString()}
                </option>
              ))}
            </Select>
          </Field>

          {activeReturn?.isPhone && activeReturn.imeisLeft.length > 0 && (
            <Field label="Returning IMEI" htmlFor="replace-return-imei">
              <Select
                id="replace-return-imei"
                value={returnImei}
                onChange={(e) => setReturnImei(e.target.value)}
              >
                {activeReturn.imeisLeft.map((im) => (
                  <option key={im} value={im}>
                    IMEI: {im}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <div className="flex justify-between items-center text-xs text-ink-soft pt-1 border-t border-line">
            <span>Credited for returned item:</span>
            <span className="font-bold text-sm text-ink">{currency} {oldItemPrice.toLocaleString()}</span>
          </div>
        </div>

        {/* 2. Replacement item */}
        <div className="rounded-xl border border-brand-200 p-4 space-y-3 bg-brand-50/20">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-brand-700 uppercase tracking-wider">2. Replacement product from stock</span>
            <Badge tone="brand">Deducts from stock</Badge>
          </div>

          {!selectedNewProduct ? (
            <div className="space-y-2">
              <div className="relative">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  type="text"
                  placeholder="Search in-stock products by name, brand or IMEI…"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  className={`${inputClass} pl-9 text-sm`}
                  autoFocus
                />
              </div>

              <div className="max-h-56 overflow-y-auto space-y-1 rounded-xl border border-line bg-surface p-1">
                {inStockProducts.length === 0 ? (
                  <div className="p-4 text-center text-xs text-muted">No in-stock products match your search.</div>
                ) : (
                  inStockProducts.slice(0, 8).map((p) => {
                    const stock = p.imeis && Array.isArray(p.imeis) && p.imeis.length > 0
                      ? p.imeis.filter((u) => u.status === "in_stock").length
                      : p.quantity;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => selectProduct(p)}
                        className="w-full text-left p-2.5 rounded-lg hover:bg-brand-50 flex items-center justify-between gap-2 transition-colors"
                      >
                        <div>
                          <div className="text-sm font-semibold text-ink">{p.name}</div>
                          <div className="text-xs text-muted">{p.brand} · In Stock: {stock}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-sm font-bold text-brand-700">{currency} {Number(p.salePrice || 0).toLocaleString()}</div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between p-3 rounded-xl bg-surface border border-brand-200">
                <div className="flex items-center gap-2 min-w-0">
                  <Package size={18} className="text-brand-600 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-ink truncate">{selectedNewProduct.name}</div>
                    <div className="text-xs text-muted">{selectedNewProduct.brand} {selectedNewProduct.model}</div>
                  </div>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setSelectedNewProduct(null)}>
                  Change
                </Button>
              </div>

              {availableNewImeis.length > 0 && (
                <Field label="Replacement Phone IMEI" htmlFor="replace-new-imei">
                  <Select
                    id="replace-new-imei"
                    value={replacementImei}
                    onChange={(e) => setReplacementImei(e.target.value)}
                  >
                    {availableNewImeis.map((im) => (
                      <option key={im} value={im}>
                        IMEI: {im}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}

              <Field label={`Replacement Price (${currency})`} htmlFor="replace-new-price">
                <Input
                  id="replace-new-price"
                  type="number"
                  min="1"
                  required
                  value={replacementPrice}
                  onChange={(e) => setReplacementPrice(e.target.value)}
                  className="font-bold text-base"
                />
              </Field>
            </div>
          )}
        </div>

        {/* 3. Summary of Difference */}
        {selectedNewProduct && (
          <div className={`rounded-xl border p-3.5 space-y-2 text-sm ${
            priceDiff > 0
              ? "border-brand-200 bg-brand-50/50"
              : priceDiff < 0
              ? "border-khata-200 bg-khata-50/50"
              : "border-paid-200 bg-paid-50/50"
          }`}>
            <div className="flex justify-between items-center text-xs">
              <span className="text-muted">Returned item value:</span>
              <span className="font-semibold text-ink">{currency} {oldItemPrice.toLocaleString()}</span>
            </div>
            <div className="flex justify-between items-center text-xs">
              <span className="text-muted">Replacement item value:</span>
              <span className="font-semibold text-ink">{currency} {newItemPrice.toLocaleString()}</span>
            </div>
            <div className="flex justify-between items-center pt-2 border-t border-line font-bold text-base">
              <span>
                {priceDiff > 0 ? "Customer pays difference:" : priceDiff < 0 ? "Refund to customer:" : "Even Exchange:"}
              </span>
              <span className={priceDiff > 0 ? "text-brand-700" : priceDiff < 0 ? "text-khata-600" : "text-paid-700"}>
                {priceDiff === 0 ? "Rs. 0" : `${currency} ${Math.abs(priceDiff).toLocaleString()}`}
              </span>
            </div>
            <p className="text-[11px] text-muted italic">
              {priceDiff > 0
                ? "This difference will be added to the bill grand total."
                : priceDiff < 0
                ? "This refund will be subtracted from the bill grand total."
                : "No money changes hands; stock counts update automatically."}
            </p>
          </div>
        )}

        <Field label="Replacement note" htmlFor="replace-note" hint="Optional">
          <Input
            id="replace-note"
            type="text"
            placeholder="e.g. Swapped for different color/model"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </form>
    </Modal>
  );
};

export default ReplaceItemModal;
