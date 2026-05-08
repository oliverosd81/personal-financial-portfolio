// Estado global mutable de la app, hidratado desde el servidor tras login.
// `export let` crea bindings vivos: cuando este módulo reasigna la variable
// (p.ej. setTxs), los importadores ven el nuevo valor automáticamente.

export let authToken = null;
export let txs = [];
export let prices = {};
export let priceMeta = {};
export let fxCache = {};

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
}
