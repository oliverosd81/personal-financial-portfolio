export const API_BASE = '/api';
export const TOKEN_KEY = 'portfolio_token';

export const STORAGE_HINT = 'portfolio_hint_dismissed_v1';
export const STORAGE_FILTERS = 'portfolio_filters_v1';
export const STORAGE_HISTORY_FILTERS = 'portfolio_history_filters_v1';
export const STORAGE_MIGRATED = 'portfolio_migrated_v1';

export const STORAGE_LEGACY = {
  txs: 'portfolio_tx_v1',
  prices: 'portfolio_prices_v1',
  priceMeta: 'portfolio_price_meta_v1',
  fxCache: 'portfolio_fx_cache_v1',
};

export const REFRESH_INTERVAL_MS = 15 * 60 * 1000; // 15 min
export const SAVE_DEBOUNCE_MS = 600;

// Activos por defecto: los que vienen "de fábrica" con la app. El usuario puede
// añadir o eliminar tickers desde el menú; esos cambios se guardan cifrados en
// el servidor (campo `assets` del blob) y se rehidratan en cada login.
export const DEFAULT_ASSETS = {
  ETH:    { name: 'Ethereum',          platform: 'Binance', icon: 'icon-eth',    short: 'ETH', color: '#627eea', api: { source: 'coingecko', id: 'ethereum'    } },
  BNB:    { name: 'BNB',               platform: 'Binance', icon: 'icon-bnb',    short: 'BNB', color: '#f3ba2f', api: { source: 'coingecko', id: 'binancecoin' } },
  XAUT:   { name: 'Tether Gold',       platform: 'Binance', icon: 'icon-xaut',   short: 'XAU', color: '#a16207', api: { source: 'coingecko', id: 'tether-gold' } },
  AMUNDI: { name: 'Amundi MSCI World', platform: 'Revolut', icon: 'icon-amundi', short: 'WLD', color: '#14b8a6', api: { source: 'yahoo',     id: 'MWRD.PA'     } },
};

// Paleta para asignar color a tickers personalizados (los que no traen `color`).
export const ASSET_PALETTE = [
  '#627eea', '#f3ba2f', '#a16207', '#14b8a6', '#8b5cf6', '#ec4899',
  '#0ea5e9', '#22c55e', '#ef4444', '#f97316', '#06b6d4', '#eab308',
];

// `ASSETS` es el mapa EFECTIVO en memoria. Mantiene identidad de objeto para que
// los `import { ASSETS }` (bindings vivos) siempre vean el contenido actualizado.
// Arranca con los defaults y `setAssets` lo reescribe in-place tras hidratar.
export const ASSETS = {};

export function setAssets(map) {
  for (const k of Object.keys(ASSETS)) delete ASSETS[k];
  for (const [k, v] of Object.entries(map || {})) ASSETS[k] = v;
  // Nunca dejamos la app sin activos: si el guardado viene vacío, sembramos los defaults.
  if (Object.keys(ASSETS).length === 0) {
    for (const [k, v] of Object.entries(DEFAULT_ASSETS)) ASSETS[k] = v;
  }
}

setAssets(DEFAULT_ASSETS);
