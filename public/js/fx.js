// Conversión USD→EUR usando la API Frankfurter (tasas oficiales del BCE).
// Lunes a viernes: tasa del día. Fin de semana/festivos: tasa del último día hábil.

import { fxCache } from './state.js';
import { scheduleSave } from './sync.js';

export async function fetchUsdEurRate(dateStr) {
  // dateStr: 'YYYY-MM-DD' o 'latest'
  const cacheKey = dateStr;
  if (fxCache[cacheKey]) {
    return { rate: fxCache[cacheKey], date: cacheKey, cached: true };
  }

  const endpoint = dateStr === 'latest'
    ? 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR'
    : `https://api.frankfurter.dev/v1/${dateStr}?base=USD&symbols=EUR`;

  try {
    const res = await fetch(endpoint);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const rate = data.rates && data.rates.EUR;
    if (!rate) throw new Error('Tasa no disponible');

    // Cachear por la fecha solicitada y por la fecha real devuelta
    // (porque si pides un sábado, te devuelve el viernes)
    fxCache[cacheKey] = rate;
    if (data.date) fxCache[data.date] = rate;
    scheduleSave();

    return { rate, date: data.date || dateStr, cached: false };
  } catch (err) {
    console.error('FX error:', err);
    throw err;
  }
}

// Convierte una transacción al formato canónico EUR.
export function txToEur(tx) {
  if (tx.currency === 'USD' && tx.fxRate) {
    return {
      eur: tx.amount * tx.fxRate,
      feeEur: (tx.fee || 0) * tx.fxRate,
      rate: tx.fxRate,
    };
  }
  // EUR nativo o tx legacy
  const eur = tx.eur != null ? tx.eur : (tx.amount != null ? tx.amount : (tx.qty * tx.price));
  return { eur, feeEur: tx.fee || 0, rate: 1 };
}
