// Frontend API Service — talks to the Express backend.
// All data is persisted in Supabase PostgreSQL via the backend.
// Same origin by default (Vite proxies /api in dev, Express serves the app in production);
// set VITE_API_URL to point at a backend on another machine.

import { createReadPool } from "./readPool";

const API_BASE = `${import.meta.env.VITE_API_URL || ""}/api`;
const reads = createReadPool();

export const TOKEN_KEY = "pos_token";
export const USER_KEY = "pos_user";
export const ACCESS_TOKEN_KEY = "alsyed.access_token";

// The token is kept in memory too, so login still works when browser storage is blocked
let memoryToken = null;
let memoryAccessToken = null;
let accessLockedHandler = null;

export const setOnAccessLocked = (handler) => {
  accessLockedHandler = handler;
};

export const setSessionToken = (token) => {
  reads.clear();
  memoryToken = token || null;
};

export const setAccessToken = (token) => {
  reads.clear();
  memoryAccessToken = token || null;
  try {
    // Remove any legacy persistent token and keep the access gate token strictly per-tab (sessionStorage)
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    if (token) sessionStorage.setItem(ACCESS_TOKEN_KEY, token);
    else sessionStorage.removeItem(ACCESS_TOKEN_KEY);
  } catch {
    // storage unavailable; in-memory token is used
  }
};

const readToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY) || memoryToken;
  } catch {
    return memoryToken;
  }
};

const readAccessToken = () => {
  try {
    return sessionStorage.getItem(ACCESS_TOKEN_KEY) || memoryAccessToken;
  } catch {
    return memoryAccessToken;
  }
};

// Throws on any failure (network down, 4xx/5xx) with the server's error message.
const request = async (url, options = {}) => {
  const token = readToken();
  const accessToken = readAccessToken();
  let res;
  try {
    res = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(accessToken && { "X-Access-Token": accessToken }),
        ...options.headers,
      },
    });
  } catch (e) {
    throw new Error("Cannot reach the server. Check that the backend is running and you are online.", { cause: e });
  }
  // Session expired or missing: back to the login screen (not for the login call itself)
  if (res.status === 401 && !url.endsWith("/auth/login") && !url.endsWith("/auth/unlock")) {
    memoryToken = null;
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    } catch {
      // storage unavailable; the redirect still logs the user out
    }
    if (window.location.pathname !== "/login") window.location.href = "/login";
    throw new Error("Your session has expired. Please log in again.");
  }
  // Sliding session: the server sends a fresh token while you keep working
  const renewed = res.headers.get("X-New-Token");
  if (renewed) {
    memoryToken = renewed;
    try {
      localStorage.setItem(TOKEN_KEY, renewed);
    } catch {
      // storage blocked: the in-memory token is used
    }
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    if (res.status === 403 && err.code === "ACCESS_KEY_REQUIRED") {
      setAccessToken(null);
      accessLockedHandler?.();
    }
    throw Object.assign(new Error(err.message || err.error || res.statusText), { status: res.status, code: err.code });
  }
  return await res.json();
};

// Reads: return null on failure so pages can still render. A dropped connection or a server
// hiccup (5xx) is tried again twice, so one bad moment does not leave a list empty.
const fetchWithRetry = async (url, options = {}) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request(url, options);
    } catch (e) {
      const retry = attempt < 2 && (!e.status || e.status >= 500) && !/session has expired/.test(e.message);
      if (retry) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      console.warn(`[API] ${options.method || "GET"} ${url} →`, e.message);
      return null;
    }
  }
};

const fetchJson = (url, options = {}) =>
  reads.run(JSON.stringify([readToken(), url, options]), () => fetchWithRetry(url, options));

// Writes: throw on failure so nothing is shown as saved unless the database has it
const send = (method, url, data) => {
  // A post-save refresh must never join a read that started before the write.
  reads.clear();
  return request(url, { method, ...(data !== undefined && { body: JSON.stringify(data) }) })
    .finally(() => reads.clear());
};

export const api = {
  // ── Unified Fast Bootstrap ────────────────────────
  getBootstrap: () => fetchJson(`${API_BASE}/bootstrap`),

  // ── Products ──────────────────────────────────────
  getProducts: () => fetchJson(`${API_BASE}/products`),
  searchImei: (imei) => fetchJson(`${API_BASE}/products/search/${imei}`),
  createProduct: (data) => send("POST", `${API_BASE}/products`, data),
  updateProduct: (id, data) => send("PUT", `${API_BASE}/products/${id}`, data),
  deleteProduct: (id) => send("DELETE", `${API_BASE}/products/${id}`),
  addStock: (id, data) => send("POST", `${API_BASE}/products/${id}/stock`, data),

  // ── Sales ─────────────────────────────────────────
  getSales: () => fetchJson(`${API_BASE}/sales`),
  createSale: (data) => send("POST", `${API_BASE}/sales`, data),
  returnSaleItems: (id, data) => send("POST", `${API_BASE}/sales/${id}/returns`, data),
  replaceSaleItem: (id, data) => send("POST", `${API_BASE}/sales/${id}/replace`, data),
  updateSale: (id, data) => send("PUT", `${API_BASE}/sales/${id}`, data),
  deleteSale: (id) => send("DELETE", `${API_BASE}/sales/${id}`),
  getAnalytics: () => fetchJson(`${API_BASE}/sales/analytics`),

  // ── Ledger ────────────────────────────────────────
  getLedger: (from, to) => request(`${API_BASE}/ledger?from=${from}&to=${to}`),
  addLedgerEntry: (data) => send("POST", `${API_BASE}/ledger`, data),
  saveLedgerBatch: (entries) => send("POST", `${API_BASE}/ledger/batch`, { entries }),
  updateLedgerEntry: (id, data) => send("PUT", `${API_BASE}/ledger/${id}`, data),
  deleteLedgerEntry: (id) => send("DELETE", `${API_BASE}/ledger/${id}`),
  setOpeningBalance: (date, amount) => send("POST", `${API_BASE}/ledger/opening`, { date, amount }),
  replaceLedgerStock: (items) => send("POST", `${API_BASE}/ledger/replace-stock`, { items }),

  // ── Customers ─────────────────────────────────────
  getCustomers: () => fetchJson(`${API_BASE}/customers`),
  createCustomer: (data) => send("POST", `${API_BASE}/customers`, data),
  updateCustomer: (id, data) => send("PUT", `${API_BASE}/customers/${id}`, data),
  deleteCustomer: (id) => send("DELETE", `${API_BASE}/customers/${id}`),

  // ── Warranties ────────────────────────────────────
  getWarranties: () => fetchJson(`${API_BASE}/warranties`),
  getWarrantyByImei: (imei) => fetchJson(`${API_BASE}/warranties/${imei}`),
  addWarrantyClaim: (imei, data) => send("POST", `${API_BASE}/warranties/${imei}/claims`, data),
  updateWarrantyClaim: (imei, claimId, data) => send("PUT", `${API_BASE}/warranties/${imei}/claims/${claimId}`, data),

  // ── Auth & Access Gate ────────────────────────────
  getAccessStatus: () => request(`${API_BASE}/auth/access-status`),
  unlockApp: (key) => send("POST", `${API_BASE}/auth/unlock`, { key }),
  login: (data) => send("POST", `${API_BASE}/auth/login`, data),
  getUsers: () => fetchJson(`${API_BASE}/auth/users`),
  createUser: (data) => send("POST", `${API_BASE}/auth/users`, data),
  changePassword: (currentPassword, newPassword) => send("POST", `${API_BASE}/auth/password`, { currentPassword, newPassword }),

  // ── Mobile Issues ─────────────────────────────────
  getMobileIssues: () => fetchJson(`${API_BASE}/issues`),
  addMobileIssue: (data) => send("POST", `${API_BASE}/issues`, data),
  updateMobileIssueStatus: (id, status) => send("PUT", `${API_BASE}/issues/${id}/status`, { status }),
  deleteMobileIssue: (id) => send("DELETE", `${API_BASE}/issues/${id}`),

  // ── Expenses ──────────────────────────────────────
  getExpenses: () => fetchJson(`${API_BASE}/expenses`),
  createExpense: (data) => send("POST", `${API_BASE}/expenses`, data),
  updateExpense: (id, data) => send("PUT", `${API_BASE}/expenses/${id}`, data),
  deleteExpense: (id) => send("DELETE", `${API_BASE}/expenses/${id}`),

  // ── Suppliers ─────────────────────────────────────
  getSuppliers: () => fetchJson(`${API_BASE}/suppliers?withTransactions=1`),
  createSupplier: (data) => send("POST", `${API_BASE}/suppliers`, data),
  updateSupplier: (id, data) => send("PUT", `${API_BASE}/suppliers/${id}`, data),
  deleteSupplier: (id) => send("DELETE", `${API_BASE}/suppliers/${id}`),
  addSupplierPurchase: (id, data) => send("POST", `${API_BASE}/suppliers/${id}/purchases`, data),
  addSupplierPayment: (id, data) => send("POST", `${API_BASE}/suppliers/${id}/payments`, data),
  updateSupplierTransaction: (txId, data) => send("PUT", `${API_BASE}/suppliers/transactions/${txId}`, data),
  deleteSupplierTransaction: (txId) => send("DELETE", `${API_BASE}/suppliers/transactions/${txId}`),

  // ── Dealers ───────────────────────────────────────
  getDealers: () => fetchJson(`${API_BASE}/dealers?withTransactions=1`),
  createDealer: (data) => send("POST", `${API_BASE}/dealers`, data),
  updateDealer: (id, data) => send("PUT", `${API_BASE}/dealers/${id}`, data),
  deleteDealer: (id) => send("DELETE", `${API_BASE}/dealers/${id}`),
  addDealerPurchase: (id, data) => send("POST", `${API_BASE}/dealers/${id}/purchases`, data),
  addDealerSale: (id, data) => send("POST", `${API_BASE}/dealers/${id}/sales`, data),
  addDealerPayment: (id, data) => send("POST", `${API_BASE}/dealers/${id}/payments`, data),
  payDealer: (id, data) => send("POST", `${API_BASE}/dealers/${id}/payments`, data),
  addDealerReplace: (id, data) => send("POST", `${API_BASE}/dealers/${id}/replace`, data),
  updateDealerTransaction: (txId, data) => send("PUT", `${API_BASE}/dealers/transactions/${txId}`, data),
  deleteDealerTransaction: (txId) => send("DELETE", `${API_BASE}/dealers/transactions/${txId}`),

  // ── Shop Settings ─────────────────────────────────
  getSettings: () => fetchJson(`${API_BASE}/settings`),
  updateSettings: (data) => send("PUT", `${API_BASE}/settings`, data),
};
