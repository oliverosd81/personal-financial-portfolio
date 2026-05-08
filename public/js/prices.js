// Cotizaciones en tiempo real.
// CoinGecko: gratis, sin key, soporta CORS, devuelve EUR directamente.
// Yahoo Finance: vía proxy allorigins.win porque no soporta CORS.
// Ambos fallan silenciosamente y se mantiene el precio manual previo.

import { ASSETS, REFRESH_INTERVAL_MS } from './constants.js';
import { prices, priceMeta } from './state.js';
import { fetchUsdEurRate } from './fx.js';
import { scheduleSave } from './sync.js';
import { renderDashboard } from './dashboard.js';

let refreshTimer = null;
let isRefreshing = false;

async function fetchCoinGeckoPrices(ids) {
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=eur`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('CoinGecko HTTP ' + res.status);
  const data = await res.json();
  const out = {};
  ids.forEach(id => {
    if (data[id] && typeof data[id].eur === 'number') out[id] = data[id].eur;
  });
  return out;
}

async function fetchYahooPrice(symbol) {
  // El endpoint quote de Yahoo no devuelve la cotización de forma fiable sin auth.
  // Usamos chart, que sí es público y devuelve el último precio + moneda.
  const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(yahooUrl)}`;
  const res = await fetch(proxyUrl);
  if (!res.ok) throw new Error('Yahoo HTTP ' + res.status);
  const data = await res.json();
  const result = data && data.chart && data.chart.result && data.chart.result[0];
  if (!result) throw new Error('Yahoo: respuesta vacía');
  const price = result.meta && result.meta.regularMarketPrice;
  const currency = result.meta && result.meta.currency;
  if (!price) throw new Error('Yahoo: sin precio');
  return { price, currency };
}

export async function refreshAllPrices(silent = false) {
  if (isRefreshing) return;
  isRefreshing = true;
  updateRefreshUI('loading');

  const errors = [];

  // 1. CoinGecko (todas las cripto en una sola llamada)
  const cgAssets = Object.entries(ASSETS).filter(([_, a]) => a.api.source === 'coingecko');
  if (cgAssets.length > 0) {
    try {
      const ids = cgAssets.map(([_, a]) => a.api.id);
      const cgPrices = await fetchCoinGeckoPrices(ids);
      cgAssets.forEach(([key, a]) => {
        const p = cgPrices[a.api.id];
        if (p) {
          prices[key] = p;
          priceMeta[key] = { source: 'coingecko', updatedAt: new Date().toISOString() };
        } else {
          errors.push(`${a.short}: sin datos`);
        }
      });
    } catch (err) {
      cgAssets.forEach(([key]) => {
        if (priceMeta[key]) priceMeta[key].error = err.message;
      });
      errors.push(`Cripto: ${err.message}`);
    }
  }

  // 2. Yahoo Finance (uno por uno)
  const yahooAssets = Object.entries(ASSETS).filter(([_, a]) => a.api.source === 'yahoo');
  for (const [key, a] of yahooAssets) {
    try {
      const { price, currency } = await fetchYahooPrice(a.api.id);
      let priceEur = price;
      if (currency && currency !== 'EUR') {
        // Si por algún motivo Yahoo devuelve USD, convertimos
        const fx = await fetchUsdEurRate('latest').catch(() => null);
        if (fx) priceEur = price * fx.rate;
        else throw new Error('No se pudo convertir ' + currency + ' a EUR');
      }
      prices[key] = priceEur;
      priceMeta[key] = { source: 'yahoo', updatedAt: new Date().toISOString() };
    } catch (err) {
      if (priceMeta[key]) priceMeta[key].error = err.message;
      errors.push(`${a.short}: ${err.message}`);
    }
  }

  scheduleSave();
  isRefreshing = false;

  updateRefreshUI(errors.length > 0 ? 'partial' : 'ok', errors);
  renderDashboard();
  renderPriceUpdater();

  if (!silent && errors.length === Object.keys(ASSETS).length) {
    console.warn('No se pudo refrescar ningún precio:', errors);
  }
}

export function startAutoRefresh() {
  stopAutoRefresh();
  refreshTimer = setInterval(() => refreshAllPrices(true), REFRESH_INTERVAL_MS);
}

export function stopAutoRefresh() {
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
}

export function isAutoRefreshing() {
  return isRefreshing;
}

export function updateRefreshUI(state, errors = []) {
  const btn = document.getElementById('refreshBtn');
  const status = document.getElementById('refreshStatus');
  if (!btn || !status) return;

  if (state === 'loading') {
    btn.classList.add('loading');
    btn.disabled = true;
    status.textContent = 'Actualizando...';
    status.className = 'refresh-status loading';
    return;
  }

  btn.classList.remove('loading');
  btn.disabled = false;

  // "Más reciente" entre todos los activos
  const updates = Object.values(priceMeta)
    .filter(m => m && m.updatedAt && m.source !== 'manual')
    .map(m => new Date(m.updatedAt).getTime());

  if (updates.length === 0) {
    status.textContent = 'Sin actualizaciones automáticas';
    status.className = 'refresh-status idle';
    return;
  }

  const newest = Math.max(...updates);
  const ageMs = Date.now() - newest;
  const ageMin = Math.floor(ageMs / 60000);
  const ageStr = ageMin < 1 ? 'hace unos segundos'
    : ageMin === 1 ? 'hace 1 min'
    : ageMin < 60 ? `hace ${ageMin} min`
    : `hace ${Math.floor(ageMin / 60)}h ${ageMin % 60}m`;

  if (state === 'partial') {
    status.textContent = `Actualizado ${ageStr} · ${errors.length} fallo${errors.length === 1 ? '' : 's'}`;
    status.className = 'refresh-status warn';
  } else {
    status.textContent = `Actualizado ${ageStr}`;
    status.className = 'refresh-status ok';
  }
}

// Vista "Precios": render del editor manual y guardado.

export function renderPriceUpdater() {
  const wrap = document.getElementById('priceUpdater');
  wrap.innerHTML = Object.entries(ASSETS).map(([k, v]) => {
    const meta = priceMeta[k] || {};
    const hasError = meta.error && meta.source !== 'manual';
    const isAuto = meta.source && meta.source !== 'manual' && !hasError;
    const sourceLabel = isAuto
      ? `<span class="price-source auto">${meta.source}</span>`
      : meta.source === 'manual'
        ? `<span class="price-source manual">manual</span>`
        : hasError
          ? `<span class="price-source error">error</span>`
          : '';

    let lastUpdate = '';
    if (meta.updatedAt) {
      const ageMs = Date.now() - new Date(meta.updatedAt).getTime();
      const ageMin = Math.floor(ageMs / 60000);
      const ageStr = ageMin < 1 ? 'ahora' : ageMin < 60 ? `${ageMin}m` : `${Math.floor(ageMin / 60)}h`;
      lastUpdate = `<div style="font-family:'JetBrains Mono',monospace;font-size:9px;color:var(--text-muted);margin-top:2px">act. ${ageStr}</div>`;
    }

    return `
      <div class="price-update-row">
        <div class="asset-icon ${v.icon}">${v.short}</div>
        <div class="name">
          ${v.name} ${sourceLabel}
          ${lastUpdate}
        </div>
        <input type="number" step="0.000001" inputmode="decimal" id="price-${k}" value="${prices[k] != null ? prices[k] : ''}" placeholder="0.00" />
      </div>
    `;
  }).join('');
}

export function savePrices() {
  Object.keys(ASSETS).forEach(k => {
    const v = parseFloat(document.getElementById('price-' + k).value);
    if (v > 0) {
      // Solo marcar como manual si cambió respecto al valor previo
      const changed = prices[k] !== v;
      prices[k] = v;
      if (changed) {
        priceMeta[k] = { source: 'manual', updatedAt: new Date().toISOString() };
      }
    } else {
      delete prices[k];
      delete priceMeta[k];
    }
  });
  scheduleSave();
  document.querySelector('[data-view="dashboard"]').click();
  renderDashboard();
}
