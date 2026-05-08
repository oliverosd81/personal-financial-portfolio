export const API_BASE = '/api';
export const TOKEN_KEY = 'portfolio_token';

export const STORAGE_HINT = 'portfolio_hint_dismissed_v1';
export const STORAGE_FILTERS = 'portfolio_filters_v1';
export const STORAGE_MIGRATED = 'portfolio_migrated_v1';

export const STORAGE_LEGACY = {
  txs: 'portfolio_tx_v1',
  prices: 'portfolio_prices_v1',
  priceMeta: 'portfolio_price_meta_v1',
  fxCache: 'portfolio_fx_cache_v1',
};

export const REFRESH_INTERVAL_MS = 15 * 60 * 1000; // 15 min
export const SAVE_DEBOUNCE_MS = 600;

export const ASSETS = {
  ETH:    { name: 'Ethereum',          platform: 'Binance', icon: 'icon-eth',    short: 'ETH', color: '#627eea', api: { source: 'coingecko', id: 'ethereum'    } },
  BNB:    { name: 'BNB',               platform: 'Binance', icon: 'icon-bnb',    short: 'BNB', color: '#f3ba2f', api: { source: 'coingecko', id: 'binancecoin' } },
  XAUT:   { name: 'Tether Gold',       platform: 'Binance', icon: 'icon-xaut',   short: 'XAU', color: '#fbbf24', api: { source: 'coingecko', id: 'tether-gold' } },
  AMUNDI: { name: 'Amundi MSCI World', platform: 'Revolut', icon: 'icon-amundi', short: 'WLD', color: '#3b82f6', api: { source: 'yahoo',     id: 'MWRD.PA'     } },
};
