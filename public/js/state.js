// Estado global mutable de la app, hidratado desde el servidor tras login.
// `export let` crea bindings vivos: cuando este módulo reasigna la variable
// (p.ej. setTxs), los importadores ven el nuevo valor automáticamente.

import { exportDekToBytes, importDekFromBytes, b64encode, b64decode } from './crypto.js';
import { setAssets } from './constants.js';

export let authToken = null;
export let dek = null;          // CryptoKey AES-GCM 256 (en memoria)
export let txs = [];
export let prices = {};
export let priceMeta = {};
export let fxCache = {};
// Cierres mensuales en EUR por activo: { ETH: { '2026-01': 2890.5, ... }, ... }
export let histPrices = {};

const DEK_SESSION_KEY = 'portfolio_dek_v1';

export function setAuthToken(token) {
  authToken = token;
}

export function setTxs(newTxs) {
  txs = newTxs;
}

export function hydrateFromServer(data) {
  txs = data?.txs || [];
  prices = data?.prices || {};
  priceMeta = data?.priceMeta || {};
  fxCache = data?.fxCache || {};
  histPrices = data?.histPrices || {};
  // Lista de activos personalizada (si existe). setAssets siembra los defaults
  // automáticamente cuando llega vacía o ausente (cuentas previas a esta versión).
  setAssets(data?.assets);
}

// ===== DEK =====

export async function setDek(key) {
  dek = key;
  if (!key) {
    sessionStorage.removeItem(DEK_SESSION_KEY);
    return;
  }
  try {
    const raw = await exportDekToBytes(key);
    sessionStorage.setItem(DEK_SESSION_KEY, b64encode(raw));
  } catch (err) {
    console.warn('No se pudo persistir DEK en sessionStorage:', err);
  }
}

export async function restoreDekFromSession() {
  const s = sessionStorage.getItem(DEK_SESSION_KEY);
  if (!s) return null;
  try {
    const key = await importDekFromBytes(b64decode(s));
    dek = key;
    return key;
  } catch (err) {
    console.warn('DEK en sessionStorage inválido:', err);
    sessionStorage.removeItem(DEK_SESSION_KEY);
    return null;
  }
}

export function clearDek() {
  dek = null;
  sessionStorage.removeItem(DEK_SESSION_KEY);
}
