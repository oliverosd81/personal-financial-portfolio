// Cierres mensuales en EUR por activo, para la línea de valor de mercado del
// gráfico de evolución. CoinGecko market_chart (máx. 365 días en plan gratis)
// para cripto; Yahoo vía Netlify Function (varios años) para tickers de bolsa.
// Los meses cerrados son inmutables: se cachean en el blob cifrado (histPrices)
// y solo se consultan los que falten. El mes en curso usa el precio en vivo.

import { ASSETS } from './constants.js';
import { histPrices } from './state.js';
import { apiCall } from './api.js';
import { fetchUsdEurRate } from './fx.js';
import { scheduleSave } from './sync.js';

// Evita martillear las APIs cuando un mes no está disponible (p.ej. cripto
// de hace más de un año): máximo un intento por activo y sesión.
const attemptedThisSession = new Set();
let inflight = null;

export function currentMonthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function fetchCoinGeckoMonthly(id) {
  const url = `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/market_chart?vs_currency=eur&days=365&interval=daily`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('CoinGecko HTTP ' + res.status);
  const data = await res.json();
  const out = {};
  // data.prices: [[ms, precio], ...] diario y ordenado → el último punto
  // de cada mes es el cierre mensual.
  (data.prices || []).forEach(([ms, price]) => {
    if (typeof price !== 'number') return;
    const d = new Date(ms);
    const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    out[month] = price;
  });
  return out;
}

async function fetchYahooMonthly(symbol, minMonth) {
  const data = await apiCall(`/yahoo-quote?symbol=${encodeURIComponent(symbol)}&history=monthly`);
  const points = (data.points || []).filter(p => p.month >= minMonth);
  const out = {};
  for (const p of points) {
    let close = p.close;
    if (data.currency && data.currency !== 'EUR') {
      if (data.currency !== 'USD') throw new Error('Divisa no soportada: ' + data.currency);
      const { rate } = await fetchUsdEurRate(`${p.month}-28`);
      close = close * rate;
    }
    out[p.month] = close;
  }
  return out;
}

// months: lista 'YYYY-MM' que el gráfico necesita. Devuelve true si se
// añadieron precios nuevos (señal para re-renderizar).
export async function ensureHistPrices(months) {
  const cur = currentMonthKey();
  const closed = months.filter(m => m < cur);
  if (closed.length === 0) return false;
  const minMonth = closed[0];

  const pending = Object.keys(ASSETS).filter(k => {
    if (attemptedThisSession.has(k)) return false;
    const have = histPrices[k] || {};
    return closed.some(m => have[m] == null);
  });
  if (pending.length === 0) return false;
  if (inflight) return inflight;

  inflight = (async () => {
    let changed = false;
    await Promise.all(pending.map(async k => {
      attemptedThisSession.add(k);
      try {
        const api = ASSETS[k].api;
        const fetched = api.source === 'coingecko'
          ? await fetchCoinGeckoMonthly(api.id)
          : await fetchYahooMonthly(api.id, minMonth);
        delete fetched[cur]; // el mes en curso nunca se cachea
        if (Object.keys(fetched).length > 0) {
          histPrices[k] = { ...(histPrices[k] || {}), ...fetched };
          changed = true;
        }
      } catch (err) {
        console.warn(`Precios históricos de ${k}:`, err.message);
      }
    }));
    if (changed) scheduleSave();
    return changed;
  })().finally(() => { inflight = null; });

  return inflight;
}
