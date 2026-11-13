import { useState, useMemo } from "react";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";
import { localDate } from "../utils/dates";
import { printElement } from "../services/printReceipt";
import {
  Building2,
  Plus,
  Search,
  Pencil,
  Trash2,
  Eye,
  Phone,
  MapPin,
  RotateCcw,
  Printer,
  AlertCircle,
  ArrowLeft,
  Smartphone,
  Receipt,
  FileText,
  DollarSign,
  Banknote,
  ShoppingBag,
} from "lucide-react";
import {
  Page,
  PageHeader,
  Card,
  Stat,
  Badge,
  Button,
  IconButton,
  Field,
  Input,
  Textarea,
  TableWrap,
  Th,
  Td,
  EmptyState,
  Modal,
} from "../components/ui";

const today = () => localDate();
const num = (v) => Number(v) || 0;
const fmt = (n) => (Number(n) || 0).toLocaleString("en-PK", { maximumFractionDigits: 2 });
const fmtDate = (d) => {
  if (!d) return "—";
  const dt = new Date(String(d).length === 10 ? `${d}T00:00:00` : d);
  return isNaN(dt.getTime())
    ? String(d)
    : dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

const emptyDealerForm = {
  name: "",
  location: "",
  phone: "",
  notes: "",
  openingBalance: "",
};

const Dealers = () => {
  const {
    dealers,
    dealerTransactions,
    addDealer,
    updateDealer,
    deleteDealer,
    addDealerPurchase,
    addDealerPayment,
    payDealer,
    addDealerReplace,
    deleteDealerTransaction,
    products,
    shopSettings,
  } = useApp();
  const { isAdmin } = useAuth();
  const curr = shopSettings?.currencySymbol || "Rs.";

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDealerId, setSelectedDealerId] = useState(null);

  // Modals state
  const [dealerModalOpen, setDealerModalOpen] = useState(false);
  const [editingDealer, setEditingDealer] = useState(null);
  const [dealerForm, setDealerForm] = useState(emptyDealerForm);
  const [dealerFormError, setDealerFormError] = useState("");
  const [isSavingDealer, setIsSavingDealer] = useState(false);

  // Bill / Purchase from Dealer Modal state
  const [purchaseModalOpen, setPurchaseModalOpen] = useState(false);
  const [purchaseForm, setPurchaseForm] = useState({
    amount: "",
    invoiceNumber: "",
    date: today(),
    notes: "",
    paid: "",
  });
  const [isSavingPurchase, setIsSavingPurchase] = useState(false);

  // Pay to Dealer Modal state
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentForm, setPaymentForm] = useState({
    amount: "",
    reference: "",
    date: today(),
    notes: "",
  });
  const [isSavingPayment, setIsSavingPayment] = useState(false);

  // Replace with Dealer Modal state
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);
  const [imeiInput, setImeiInput] = useState("");
  const [replaceItems, setReplaceItems] = useState([]);
  const [replaceNotes, setReplaceNotes] = useState("");
  const [replaceDate, setReplaceDate] = useState(today());
  const [replaceError, setReplaceError] = useState("");
  const [isSavingReplace, setIsSavingReplace] = useState(false);

  // Return Slip Modal
  const [viewingSlipTx, setViewingSlipTx] = useState(null);

  // Selected dealer helper
  const selectedDealer = useMemo(
    () => (selectedDealerId ? dealers.find((d) => d.id === selectedDealerId) || null : null),
    [selectedDealerId, dealers]
  );

  // Dealer ledger stats
  const dealerLedgerMap = useMemo(() => {
    const map = {};
    (dealers || []).forEach((d) => {
      map[d.id] = {
        opening: num(d.openingBalance),
        bought: 0,
        paid: 0,
        replaced: 0,
        balance: num(d.openingBalance),
      };
    });

    (dealerTransactions || []).forEach((tx) => {
      const entry = map[tx.dealerId];
      if (!entry) return;
      if (tx.type === "purchase" || tx.type === "sale") {
        entry.bought += num(tx.total);
        entry.paid += num(tx.paid);
      } else if (tx.type === "payment") {
        entry.paid += num(tx.paid);
      } else if (tx.type === "replace") {
        entry.replaced += num(tx.total);
      }
    });

    Object.keys(map).forEach((id) => {
      const e = map[id];
      e.balance = e.opening + e.bought - e.paid - e.replaced;
    });

    return map;
  }, [dealers, dealerTransactions]);

  // Overall stats
  const overallStats = useMemo(() => {
    let totalOpening = 0;
    let totalBought = 0;
    let totalPaid = 0;
    let totalReplaced = 0;

    Object.values(dealerLedgerMap).forEach((st) => {
      totalOpening += st.opening;
      totalBought += st.bought;
      totalPaid += st.paid;
      totalReplaced += st.replaced;
    });

    const netBalance = totalOpening + totalBought - totalPaid - totalReplaced;
    return {
      dealersCount: dealers.length,
      totalBought,
      totalPaid,
      totalReplaced,
      netBalance,
    };
  }, [dealers, dealerLedgerMap]);

  // Filtered dealers list
  const filteredDealers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return dealers;
    return (dealers || []).filter(
      (d) =>
        (d.name || "").toLowerCase().includes(q) ||
        (d.location || "").toLowerCase().includes(q) ||
        (d.phone || "").includes(q)
    );
  }, [dealers, searchQuery]);

  // Transactions for selected dealer
  const selectedDealerTx = useMemo(() => {
    if (!selectedDealerId) return [];
    return (dealerTransactions || [])
      .filter((tx) => tx.dealerId === selectedDealerId)
      .sort((a, b) => new Date(b.date || b.createdAt) - new Date(a.date || a.createdAt));
  }, [dealerTransactions, selectedDealerId]);

  // Handle open create dealer modal
  const handleOpenCreateDealer = () => {
    setEditingDealer(null);
    setDealerForm(emptyDealerForm);
    setDealerFormError("");
    setDealerModalOpen(true);
  };

  // Handle open edit dealer modal
  const handleOpenEditDealer = (dealer, e) => {
    if (e) e.stopPropagation();
    setEditingDealer(dealer);
    setDealerForm({
      name: dealer.name || "",
      location: dealer.location || "",
      phone: dealer.phone || "",
      notes: dealer.notes || "",
      openingBalance: dealer.openingBalance ? String(dealer.openingBalance) : "",
    });
    setDealerFormError("");
    setDealerModalOpen(true);
  };

  // Handle save dealer
  const handleSaveDealer = async (e) => {
    e.preventDefault();
    if (!dealerForm.name.trim()) {
      setDealerFormError("Dealer Name is required.");
      return;
    }
    if (!dealerForm.location.trim()) {
      setDealerFormError("Location / City is required.");
      return;
    }

    setIsSavingDealer(true);
    setDealerFormError("");
    try {
      const payload = {
        name: dealerForm.name.trim(),
        location: dealerForm.location.trim(),
        phone: dealerForm.phone.trim(),
        notes: dealerForm.notes.trim(),
        openingBalance: num(dealerForm.openingBalance),
      };

      if (editingDealer) {
        await updateDealer(editingDealer.id, payload);
      } else {
        await addDealer(payload);
      }
      setDealerModalOpen(false);
    } catch (err) {
      setDealerFormError(err.message || "Failed to save dealer.");
    } finally {
      setIsSavingDealer(false);
    }
  };

  // Handle delete dealer
  const handleDeleteDealer = async (dealer, e) => {
    if (e) e.stopPropagation();
    if (!window.confirm(`Are you sure you want to delete dealer "${dealer.name}"?`)) return;
    try {
      await deleteDealer(dealer.id);
      if (selectedDealerId === dealer.id) setSelectedDealerId(null);
    } catch (err) {
      alert(err.message || "Failed to delete dealer.");
    }
  };

  // Handle save bill/purchase from dealer
  const handleSavePurchase = async (e) => {
    e.preventDefault();
    const amount = num(purchaseForm.amount);
    if (!(amount > 0)) {
      alert("Please enter a purchase amount greater than 0.");
      return;
    }

    setIsSavingPurchase(true);
    try {
      const fn = addDealerPurchase || useApp().addDealerSale;
      await fn(selectedDealerId, {
        amount,
        total: amount,
        paid: num(purchaseForm.paid),
        invoiceNumber: purchaseForm.invoiceNumber.trim() || undefined,
        billNumber: purchaseForm.invoiceNumber.trim() || undefined,
        date: purchaseForm.date || today(),
        notes: purchaseForm.notes.trim() || undefined,
      });
      setPurchaseModalOpen(false);
      setPurchaseForm({ amount: "", invoiceNumber: "", date: today(), notes: "", paid: "" });
    } catch (err) {
      alert(err.message || "Failed to record dealer purchase.");
    } finally {
      setIsSavingPurchase(false);
    }
  };

  // Handle save payment to dealer ("Pay to Dealer")
  const handleSavePayment = async (e) => {
    e.preventDefault();
    const amount = num(paymentForm.amount);
    if (!(amount > 0)) {
      alert("Please enter a payment amount greater than 0.");
      return;
    }

    setIsSavingPayment(true);
    try {
      const fn = payDealer || addDealerPayment;
      await fn(selectedDealerId, {
        amount,
        paid: amount,
        reference: paymentForm.reference.trim() || undefined,
        billNumber: paymentForm.reference.trim() || undefined,
        date: paymentForm.date || today(),
        notes: paymentForm.notes.trim() || undefined,
      });
      setPaymentModalOpen(false);
      setPaymentForm({ amount: "", reference: "", date: today(), notes: "" });
    } catch (err) {
      alert(err.message || "Failed to record payment to dealer.");
    } finally {
      setIsSavingPayment(false);
    }
  };

  // Handle scan/add IMEI to replace items
  const handleAddImeiToReplace = () => {
    const raw = imeiInput.trim();
    if (!raw) return;
    setReplaceError("");

    // Check if IMEI already added
    if (replaceItems.some((it) => it.imei === raw || (it.imeis && it.imeis.includes(raw)))) {
      setReplaceError(`IMEI ${raw} is already added in this replacement list.`);
      return;
    }

    // Look for matching product with this IMEI in stock
    let foundProduct = null;
    let foundUnit = null;

    for (const prod of products || []) {
      if (prod.isDeleted || !Array.isArray(prod.imeis)) continue;
      const u = prod.imeis.find(
        (i) => i && [i.imei, i.imei1, i.imei2].some((k) => k && String(k) === raw)
      );
      if (u) {
        foundProduct = prod;
        foundUnit = u;
        break;
      }
    }

    if (!foundProduct || !foundUnit) {
      setReplaceError(`IMEI ${raw} was not found in your inventory.`);
      return;
    }

    if (foundUnit.status !== "in_stock") {
      setReplaceError(`IMEI ${raw} is not in stock (current status: ${foundUnit.status}).`);
      return;
    }

    const cost = Number(foundUnit.costPrice ?? foundProduct.purchasePrice ?? 0);

    setReplaceItems((prev) => [
      ...prev,
      {
        productId: foundProduct.id,
        productName: foundProduct.name,
        brand: foundProduct.brand,
        model: foundProduct.model,
        imei: raw,
        imeis: [raw],
        costPrice: cost,
        quantity: 1,
      },
    ]);
    setImeiInput("");
  };

  // Remove item from replace list
  const handleRemoveReplaceItem = (index) => {
    setReplaceItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  // Total replace cost
  const totalReplaceCost = useMemo(
    () => replaceItems.reduce((sum, it) => sum + num(it.costPrice) * num(it.quantity || 1), 0),
    [replaceItems]
  );

  // Handle confirm replace to dealer
  const handleSaveReplace = async () => {
    if (replaceItems.length === 0) {
      setReplaceError("Please scan or add at least one IMEI to replace.");
      return;
    }

    setIsSavingReplace(true);
    setReplaceError("");
    try {
      const res = await addDealerReplace({
        dealerId: selectedDealerId,
        items: replaceItems,
        date: replaceDate || today(),
        notes: replaceNotes.trim() || undefined,
      });

      setReplaceModalOpen(false);
      setReplaceItems([]);
      setReplaceNotes("");
      setImeiInput("");

      // Open return slip for the created replace transaction
      if (res) {
        setViewingSlipTx(res);
      }
    } catch (err) {
      setReplaceError(err.message || "Failed to process dealer replacement.");
    } finally {
      setIsSavingReplace(false);
    }
  };

  // Handle print return slip
  const handlePrintSlip = () => {
    printElement("dealer-return-slip", "Dealer Return Bill");
  };

  return (
    <Page>
      <div className="space-y-6">
        {/* Header */}
        <PageHeader
          title="Dealers"
          description="Manage dealer accounts, purchase bills, payments made to dealers, and returns/replacements."
          actions={
            <Button icon={Plus} onClick={handleOpenCreateDealer}>
              New Dealer
            </Button>
          }
        />

        {/* Overview Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Stat
            label="Total Dealers"
            value={overallStats.dealersCount}
            icon={Building2}
          />
          <Stat
            label="Total Bought from Dealers"
            value={`${curr} ${fmt(overallStats.totalBought)}`}
            tone="brand"
          />
          <Stat
            label="Total Paid to Dealers"
            value={`${curr} ${fmt(overallStats.totalPaid)}`}
            tone="paid"
          />
          <Stat
            label="Total Replaced / Credited"
            value={`${curr} ${fmt(overallStats.totalReplaced)}`}
            tone="neutral"
          />
        </div>

        {/* View: Dealer Detail Ledger OR Dealer Directory */}
        {selectedDealer ? (
          /* ── DEALER LEDGER VIEW ────────────────────────────────────── */
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                variant="secondary"
                icon={ArrowLeft}
                onClick={() => setSelectedDealerId(null)}
              >
                All Dealers
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  icon={Pencil}
                  onClick={(e) => handleOpenEditDealer(selectedDealer, e)}
                >
                  Edit Dealer
                </Button>
                <Button
                  variant="danger-soft"
                  icon={Trash2}
                  onClick={(e) => handleDeleteDealer(selectedDealer, e)}
                >
                  Delete
                </Button>
              </div>
            </div>

            {/* Dealer profile card */}
            <Card className="p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-2xl font-bold text-ink">{selectedDealer.name}</h2>
                    <Badge tone="brand" className="font-semibold">
                      <MapPin size={12} className="mr-1 inline" />
                      {selectedDealer.location}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-muted pt-1">
                    {selectedDealer.phone ? (
                      <a
                        href={`tel:${selectedDealer.phone}`}
                        className="flex items-center gap-1 font-mono text-brand-700 hover:underline"
                      >
                        <Phone size={13} />
                        {selectedDealer.phone}
                      </a>
                    ) : (
                      <span>Phone: Not provided</span>
                    )}
                    {selectedDealer.notes && <span>Notes: {selectedDealer.notes}</span>}
                  </div>
                </div>

                {/* Primary Dealer Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="brand"
                    icon={ShoppingBag}
                    onClick={() => setPurchaseModalOpen(true)}
                  >
                    Add Bill / Purchase
                  </Button>
                  <Button
                    variant="success"
                    icon={Banknote}
                    onClick={() => setPaymentModalOpen(true)}
                  >
                    Pay to Dealer
                  </Button>
                  <Button
                    variant="secondary"
                    icon={RotateCcw}
                    onClick={() => {
                      setReplaceItems([]);
                      setReplaceError("");
                      setImeiInput("");
                      setReplaceModalOpen(true);
                    }}
                  >
                    Replace with Dealer
                  </Button>
                </div>
              </div>

              {/* Running summary stats for this dealer */}
              {(() => {
                const st = dealerLedgerMap[selectedDealer.id] || {
                  opening: 0,
                  bought: 0,
                  paid: 0,
                  replaced: 0,
                  balance: 0,
                };
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-5 pt-4 border-t border-line text-xs">
                    <div className="rounded-xl bg-sunken p-3">
                      <span className="text-muted block">Opening Balance</span>
                      <span className="text-sm font-bold text-ink mt-0.5 block tabular-nums">
                        {curr} {fmt(st.opening)}
                      </span>
                    </div>
                    <div className="rounded-xl bg-sunken p-3">
                      <span className="text-muted block">Total Bought (Bills)</span>
                      <span className="text-sm font-bold text-brand-700 mt-0.5 block tabular-nums">
                        {curr} {fmt(st.bought)}
                      </span>
                    </div>
                    <div className="rounded-xl bg-sunken p-3">
                      <span className="text-muted block">Total Paid to Dealer</span>
                      <span className="text-sm font-bold text-paid-700 mt-0.5 block tabular-nums">
                        {curr} {fmt(st.paid)}
                      </span>
                    </div>
                    <div className="rounded-xl bg-sunken p-3">
                      <span className="text-muted block">Replaced / Returned</span>
                      <span className="text-sm font-bold text-ink-soft mt-0.5 block tabular-nums">
                        {curr} {fmt(st.replaced)}
                      </span>
                    </div>
                    <div
                      className={`rounded-xl p-3 col-span-2 sm:col-span-1 ${
                        st.balance > 0
                          ? "bg-red-50 text-red-800 border border-red-200"
                          : st.balance < 0
                          ? "bg-amber-50 text-amber-800 border border-amber-200"
                          : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                      }`}
                    >
                      <span className="font-semibold block">
                        {st.balance > 0
                          ? "Payable to Dealer"
                          : st.balance < 0
                          ? "Advance with Dealer"
                          : "Account Settled"}
                      </span>
                      <span className="text-base font-bold mt-0.5 block tabular-nums">
                        {curr} {fmt(Math.abs(st.balance))}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </Card>

            {/* Transactions Ledger Table */}
            <Card className="overflow-hidden">
              <div className="p-4 border-b border-line flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Receipt size={18} className="text-muted" />
                  <h3 className="font-bold text-base text-ink">Dealer Ledger &amp; Payment History</h3>
                </div>
                <span className="text-xs text-muted">{selectedDealerTx.length} records</span>
              </div>

              {selectedDealerTx.length === 0 ? (
                <EmptyState
                  icon={Receipt}
                  title="No transactions yet"
                  description="Add a purchase bill, record a payment to this dealer, or replace items to start this ledger."
                />
              ) : (
                <TableWrap>
                  <thead>
                    <tr>
                      <Th>Date</Th>
                      <Th>Type</Th>
                      <Th>Bill / Ref #</Th>
                      <Th>Description / Details</Th>
                      <Th className="text-right">Bill Amount (Payable +)</Th>
                      <Th className="text-right">Paid / Credited (Payable -)</Th>
                      <Th className="text-right">Action</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-sm">
                    {selectedDealerTx.map((tx) => {
                      const isPurchase = tx.type === "purchase" || tx.type === "sale";
                      const isPayment = tx.type === "payment";
                      const isReplace = tx.type === "replace";
                      const billAmount = isPurchase ? num(tx.total) : 0;
                      const paidOrCredited = isPayment ? num(tx.paid) : isReplace ? num(tx.total) : num(tx.paid);

                      return (
                        <tr key={tx.id} className="hover:bg-sunken/40">
                          <Td className="whitespace-nowrap font-medium text-xs text-muted">
                            {fmtDate(tx.date || tx.createdAt)}
                          </Td>
                          <Td>
                            {isPurchase && <Badge tone="brand">Bill / Purchase</Badge>}
                            {isPayment && <Badge tone="paid">Paid to Dealer</Badge>}
                            {isReplace && <Badge tone="saffron">Replace / Return</Badge>}
                          </Td>
                          <Td className="font-mono text-xs font-semibold text-brand-700">
                            {tx.invoiceNumber || "—"}
                          </Td>
                          <Td className="max-w-xs truncate">
                            {isReplace ? (
                              <span className="flex items-center gap-1 text-xs text-ink">
                                <span>
                                  Replaced {(tx.items || []).length} unit(s):{" "}
                                  {(tx.items || []).map((i) => i.productName || i.imei).join(", ")}
                                </span>
                              </span>
                            ) : (
                              <span>{tx.notes || (isPurchase ? "Goods bought from dealer" : "Payment made to dealer")}</span>
                            )}
                          </Td>
                          <Td className="text-right font-semibold tabular-nums text-ink">
                            {billAmount > 0 ? `${curr} ${fmt(billAmount)}` : "—"}
                          </Td>
                          <Td className="text-right font-semibold tabular-nums text-paid-700">
                            {paidOrCredited > 0 ? `${curr} ${fmt(paidOrCredited)}` : "—"}
                          </Td>
                          <Td className="text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              {isReplace && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon={Eye}
                                  onClick={() => setViewingSlipTx(tx)}
                                >
                                  Return Bill
                                </Button>
                              )}
                              {isAdmin && (
                                <IconButton
                                  icon={Trash2}
                                  size="sm"
                                  label="Delete transaction"
                                  onClick={async () => {
                                    if (window.confirm("Are you sure you want to delete this transaction?")) {
                                      await deleteDealerTransaction(tx.id);
                                    }
                                  }}
                                  className="text-muted hover:text-red-600"
                                />
                              )}
                            </div>
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </TableWrap>
              )}
            </Card>
          </div>
        ) : (
          /* ── DEALERS DIRECTORY VIEW ────────────────────────────────── */
          <div className="space-y-4">
            {/* Search Bar */}
            <div className="relative">
              <Search
                size={16}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                type="search"
                placeholder="Search dealers by name, city / location, or phone..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-11 w-full rounded-xl border border-line bg-surface pl-10 pr-4 text-sm text-ink placeholder:text-muted focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
              />
            </div>

            {/* Dealers Grid / List */}
            {filteredDealers.length === 0 ? (
              <Card>
                <EmptyState
                  icon={Building2}
                  title="No dealers found"
                  description={
                    dealers.length === 0
                      ? "Create your first dealer account to manage dealer bills, payments, and replacements."
                      : "No dealers matched your search. Try a different query."
                  }
                  action={
                    dealers.length === 0 ? (
                      <Button icon={Plus} onClick={handleOpenCreateDealer}>
                        Add New Dealer
                      </Button>
                    ) : undefined
                  }
                />
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredDealers.map((d) => {
                  const st = dealerLedgerMap[d.id] || {
                    opening: 0,
                    bought: 0,
                    paid: 0,
                    replaced: 0,
                    balance: 0,
                  };

                  return (
                    <Card
                      key={d.id}
                      className="p-5 flex flex-col justify-between hover:border-brand-500/50 hover:shadow-sm transition-all cursor-pointer space-y-4"
                      onClick={() => setSelectedDealerId(d.id)}
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="font-bold text-lg text-ink truncate">{d.name}</h3>
                            <div className="flex items-center gap-1.5 text-xs text-muted mt-0.5">
                              <MapPin size={13} className="text-brand-600 shrink-0" />
                              <span className="font-medium text-ink-soft">{d.location}</span>
                            </div>
                          </div>
                          <Badge
                            tone={st.balance > 0 ? "danger" : st.balance < 0 ? "saffron" : "paid"}
                            className="shrink-0 text-xs font-semibold"
                          >
                            {st.balance > 0 ? "Payable" : st.balance < 0 ? "Advance" : "Clear"}
                          </Badge>
                        </div>

                        {d.phone && (
                          <div className="flex items-center gap-1 text-xs text-muted font-mono">
                            <Phone size={12} />
                            <span>{d.phone}</span>
                          </div>
                        )}
                      </div>

                      {/* Financial overview */}
                      <div className="pt-3 border-t border-line grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <span className="text-muted block text-[11px]">Bought</span>
                          <span className="font-bold text-ink tabular-nums">{curr} {fmt(st.bought)}</span>
                        </div>
                        <div>
                          <span className="text-muted block text-[11px]">Paid</span>
                          <span className="font-bold text-paid-700 tabular-nums">{curr} {fmt(st.paid)}</span>
                        </div>
                        <div>
                          <span className="text-muted block text-[11px]">Replaced</span>
                          <span className="font-bold text-ink-soft tabular-nums">{curr} {fmt(st.replaced)}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-line text-xs">
                        <span className="text-muted">Balance Payable:</span>
                        <span
                          className={`font-display font-bold tabular-nums text-sm ${
                            st.balance > 0 ? "text-red-600" : st.balance < 0 ? "text-amber-600" : "text-emerald-700"
                          }`}
                        >
                          {curr} {fmt(Math.abs(st.balance))}
                        </span>
                      </div>

                      <div className="flex items-center justify-end gap-1 pt-1" onClick={(e) => e.stopPropagation()}>
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={Eye}
                          onClick={() => setSelectedDealerId(d.id)}
                        >
                          View Ledger
                        </Button>
                        <IconButton
                          icon={Pencil}
                          size="sm"
                          label="Edit dealer"
                          onClick={(e) => handleOpenEditDealer(d, e)}
                        />
                        {isAdmin && (
                          <IconButton
                            icon={Trash2}
                            size="sm"
                            label="Delete dealer"
                            onClick={(e) => handleDeleteDealer(d, e)}
                            className="text-muted hover:text-red-600"
                          />
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── MODAL: CREATE / EDIT DEALER ────────────────────────────── */}
      <Modal
        open={dealerModalOpen}
        onClose={() => setDealerModalOpen(false)}
        title={editingDealer ? "Edit Dealer Account" : "New Dealer Account"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDealerModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveDealer} disabled={isSavingDealer}>
              {isSavingDealer ? "Saving…" : editingDealer ? "Save Changes" : "Create Dealer"}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveDealer} className="space-y-4">
          {dealerFormError && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
              <AlertCircle size={15} className="shrink-0" />
              <span>{dealerFormError}</span>
            </div>
          )}

          <Field label="Dealer Name *" htmlFor="dealer-name">
            <Input
              id="dealer-name"
              placeholder="e.g. Al-Madina Mobiles, Bilal Traders"
              value={dealerForm.name}
              onChange={(e) => setDealerForm({ ...dealerForm, name: e.target.value })}
              required
            />
          </Field>

          <Field label="Location / City *" htmlFor="dealer-location">
            <Input
              id="dealer-location"
              placeholder="e.g. Lahore, Karachi, Rawalpindi"
              value={dealerForm.location}
              onChange={(e) => setDealerForm({ ...dealerForm, location: e.target.value })}
              required
            />
          </Field>

          <Field label="Phone Number (Optional)" htmlFor="dealer-phone">
            <Input
              id="dealer-phone"
              type="tel"
              placeholder="e.g. 03001234567"
              value={dealerForm.phone}
              onChange={(e) => setDealerForm({ ...dealerForm, phone: e.target.value })}
            />
          </Field>

          <Field label="Opening Balance (Optional)" htmlFor="dealer-opening">
            <Input
              id="dealer-opening"
              type="number"
              min="0"
              placeholder="0 (amount we owe dealer at start)"
              value={dealerForm.openingBalance}
              onChange={(e) => setDealerForm({ ...dealerForm, openingBalance: e.target.value })}
            />
          </Field>

          <Field label="Notes (Optional)" htmlFor="dealer-notes">
            <Textarea
              id="dealer-notes"
              rows={2}
              placeholder="Additional contact details or terms..."
              value={dealerForm.notes}
              onChange={(e) => setDealerForm({ ...dealerForm, notes: e.target.value })}
            />
          </Field>
        </form>
      </Modal>

      {/* ── MODAL: ADD BILL / PURCHASE FROM DEALER ──────────────────── */}
      <Modal
        open={purchaseModalOpen}
        onClose={() => setPurchaseModalOpen(false)}
        title={`Add Bill / Purchase from ${selectedDealer?.name || "Dealer"}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPurchaseModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSavePurchase} disabled={isSavingPurchase}>
              {isSavingPurchase ? "Saving…" : "Save Purchase Bill"}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSavePurchase} className="space-y-4">
          <p className="text-xs text-muted">
            Enter the amount of products bought today from this dealer for this bill.
          </p>

          <Field label="Amount Bought (Rs.) *" htmlFor="purchase-amount">
            <Input
              id="purchase-amount"
              type="number"
              min="1"
              placeholder="e.g. 75000"
              value={purchaseForm.amount}
              onChange={(e) => setPurchaseForm({ ...purchaseForm, amount: e.target.value })}
              required
              className="text-lg font-bold"
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Bill / Invoice Number Reference" htmlFor="purchase-invoice">
              <Input
                id="purchase-invoice"
                placeholder="e.g. BILL-1029 or INV-504"
                value={purchaseForm.invoiceNumber}
                onChange={(e) => setPurchaseForm({ ...purchaseForm, invoiceNumber: e.target.value })}
              />
            </Field>

            <Field label="Bill Date" htmlFor="purchase-date">
              <Input
                id="purchase-date"
                type="date"
                value={purchaseForm.date}
                onChange={(e) => setPurchaseForm({ ...purchaseForm, date: e.target.value })}
              />
            </Field>
          </div>

          <Field label="Amount Paid Now on this Bill (Optional)" htmlFor="purchase-paid">
            <Input
              id="purchase-paid"
              type="number"
              min="0"
              placeholder="0 (if paying later)"
              value={purchaseForm.paid}
              onChange={(e) => setPurchaseForm({ ...purchaseForm, paid: e.target.value })}
            />
          </Field>

          <Field label="Description / Items Purchased (Optional)" htmlFor="purchase-notes">
            <Textarea
              id="purchase-notes"
              rows={2}
              placeholder="e.g. 5x Redmi 13C, 3x Vivo Y17s"
              value={purchaseForm.notes}
              onChange={(e) => setPurchaseForm({ ...purchaseForm, notes: e.target.value })}
            />
          </Field>
        </form>
      </Modal>

      {/* ── MODAL: PAY TO DEALER ───────────────────────────────────── */}
      <Modal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        title={`Pay to Dealer: ${selectedDealer?.name || ""}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPaymentModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSavePayment} disabled={isSavingPayment}>
              {isSavingPayment ? "Recording Payment…" : "Confirm Payment to Dealer"}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSavePayment} className="space-y-4">
          <p className="text-xs text-muted">
            Record a payment made to this dealer. The paid amount will be deducted from your payable balance on that date.
          </p>

          <Field label="Amount Paid to Dealer (Rs.) *" htmlFor="pay-amount">
            <Input
              id="pay-amount"
              type="number"
              min="1"
              placeholder="e.g. 50000"
              value={paymentForm.amount}
              onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })}
              required
              className="text-lg font-bold text-paid-700"
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Payment Date" htmlFor="pay-date">
              <Input
                id="pay-date"
                type="date"
                value={paymentForm.date}
                onChange={(e) => setPaymentForm({ ...paymentForm, date: e.target.value })}
              />
            </Field>

            <Field label="Payment Method / Reference #" htmlFor="pay-ref">
              <Input
                id="pay-ref"
                placeholder="e.g. Cash, Bank Transfer, Slip #"
                value={paymentForm.reference}
                onChange={(e) => setPaymentForm({ ...paymentForm, reference: e.target.value })}
              />
            </Field>
          </div>

          <Field label="Notes (Optional)" htmlFor="pay-notes">
            <Textarea
              id="pay-notes"
              rows={2}
              placeholder="e.g. Paid via Meezan Bank, transfer receipt sent on WhatsApp..."
              value={paymentForm.notes}
              onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })}
            />
          </Field>
        </form>
      </Modal>

      {/* ── MODAL: REPLACE WITH DEALER (SCAN IMEI) ──────────────────── */}
      <Modal
        open={replaceModalOpen}
        onClose={() => setReplaceModalOpen(false)}
        title={`Replace / Return to Dealer: ${selectedDealer?.name || ""}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setReplaceModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="brand"
              onClick={handleSaveReplace}
              disabled={isSavingReplace || replaceItems.length === 0}
            >
              {isSavingReplace ? "Replacing…" : "Confirm Replace to Dealer"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-xs text-muted">
            Scan or enter IMEI numbers of the products you are returning or replacing with this dealer.
            These items will be deducted from your stock, and their original purchase cost will be credited to reduce what you owe the dealer.
          </p>

          {replaceError && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
              <AlertCircle size={15} className="shrink-0" />
              <span>{replaceError}</span>
            </div>
          )}

          {/* IMEI Scanner input */}
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Smartphone size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                placeholder="Scan or enter 15-digit IMEI..."
                value={imeiInput}
                onChange={(e) => setImeiInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddImeiToReplace();
                  }
                }}
                className="h-10 w-full rounded-xl border border-line pl-9 pr-3 text-sm font-mono text-ink placeholder:text-muted focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
              />
            </div>
            <Button type="button" onClick={handleAddImeiToReplace}>
              Add IMEI
            </Button>
          </div>

          {/* List of scanned items to replace */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-muted">
              <span>Items to replace ({replaceItems.length})</span>
              <span>Total Cost: {curr} {fmt(totalReplaceCost)}</span>
            </div>

            {replaceItems.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-line text-center text-xs text-muted">
                No items added yet. Scan or type an IMEI above and press Add.
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto space-y-1.5 custom-scrollbar">
                {replaceItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-line bg-surface text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-ink truncate">{item.productName}</div>
                      <div className="text-muted font-mono text-[11px]">
                        IMEI: {item.imei} · Original Cost: {curr} {fmt(item.costPrice)}
                      </div>
                    </div>
                    <IconButton
                      icon={Trash2}
                      size="sm"
                      label="Remove"
                      onClick={() => handleRemoveReplaceItem(idx)}
                      className="text-muted hover:text-red-600"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-line">
            <Field label="Replacement Date" htmlFor="replace-date">
              <Input
                id="replace-date"
                type="date"
                value={replaceDate}
                onChange={(e) => setReplaceDate(e.target.value)}
              />
            </Field>
            <Field label="Notes / Reason for Replacement" htmlFor="replace-notes">
              <Input
                id="replace-notes"
                placeholder="e.g. Faulty screen, return to dealer"
                value={replaceNotes}
                onChange={(e) => setReplaceNotes(e.target.value)}
              />
            </Field>
          </div>
        </div>
      </Modal>

      {/* ── MODAL: DEALER RETURN / REPLACEMENT BILL SLIP ────────────── */}
      <Modal
        open={!!viewingSlipTx}
        onClose={() => setViewingSlipTx(null)}
        title="Dealer Return Bill"
        footer={
          <>
            <Button variant="secondary" onClick={() => setViewingSlipTx(null)}>
              Close
            </Button>
            <Button icon={Printer} onClick={handlePrintSlip}>
              Print Slip
            </Button>
          </>
        }
      >
        {viewingSlipTx && (
          <div id="dealer-return-slip" className="p-4 bg-white text-slate-900 space-y-4 font-sans text-xs">
            {/* Slip Header */}
            <div className="text-center pb-3 border-b border-slate-200">
              <h2 className="text-lg font-bold uppercase tracking-wide">
                {shopSettings?.shopName || "MOBILE SHOP"}
              </h2>
              {shopSettings?.phone && <p className="text-slate-600">Phone: {shopSettings.phone}</p>}
              {shopSettings?.address && <p className="text-slate-600">{shopSettings.address}</p>}
              <div className="mt-2 inline-block px-3 py-1 rounded bg-slate-100 font-bold text-xs uppercase tracking-wider">
                DEALER RETURN &amp; REPLACEMENT SLIP
              </div>
            </div>

            {/* Dealer & Bill Details */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <p className="text-slate-500">Dealer Name:</p>
                <p className="font-bold text-sm">{selectedDealer?.name || "Dealer"}</p>
                <p className="text-slate-600">{selectedDealer?.location || ""}</p>
                {selectedDealer?.phone && <p className="text-slate-600">{selectedDealer.phone}</p>}
              </div>
              <div className="text-right">
                <p className="text-slate-500">Return Bill #:</p>
                <p className="font-mono font-bold">{viewingSlipTx.invoiceNumber || `RET-${String(viewingSlipTx.id).slice(0, 8)}`}</p>
                <p className="text-slate-500 mt-1">Date:</p>
                <p className="font-semibold">{fmtDate(viewingSlipTx.date || viewingSlipTx.createdAt)}</p>
              </div>
            </div>

            {/* Items Table */}
            <div className="mt-4 border border-slate-200 rounded overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="p-2">#</th>
                    <th className="p-2">Product</th>
                    <th className="p-2">IMEI</th>
                    <th className="p-2 text-right">Purchase Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(viewingSlipTx.items || []).map((it, idx) => (
                    <tr key={idx}>
                      <td className="p-2 text-slate-500">{idx + 1}</td>
                      <td className="p-2 font-medium">{it.productName || "Product"}</td>
                      <td className="p-2 font-mono text-slate-700">{it.imei || "—"}</td>
                      <td className="p-2 text-right font-semibold tabular-nums">
                        {curr} {fmt(it.costPrice || it.purchasePrice || 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Total credit */}
            <div className="flex justify-between items-center p-3 bg-slate-50 rounded border border-slate-200 text-sm">
              <span className="font-bold">Total Credited Amount:</span>
              <span className="font-bold font-display text-base">
                {curr} {fmt(viewingSlipTx.total)}
              </span>
            </div>

            {viewingSlipTx.notes && (
              <p className="text-[11px] text-slate-600 italic">Notes: {viewingSlipTx.notes}</p>
            )}

            <div className="pt-4 mt-6 border-t border-dashed border-slate-300 flex justify-between text-[10px] text-slate-500">
              <div>Authorized Signature: __________________</div>
              <div>Dealer Signature: __________________</div>
            </div>
          </div>
        )}
      </Modal>
    </Page>
  );
};

export default Dealers;