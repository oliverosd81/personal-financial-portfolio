// netlify/functions/yahoo-quote.js
// GET /api/yahoo-quote?symbol=XYZ → { price, currency }
// GET /api/yahoo-quote?symbol=XYZ&history=monthly → { currency, points: [{ month, close }] }
// Proxy server-side a Yahoo Finance (no soporta CORS desde el navegador).
// Requiere Authorization: Bearer <token> para evitar uso como proxy abierto.

const { verifyAuth } = require('./_auth');

exports.handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=60'
  };

  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const auth = verifyAuth(event);
  if (auth.error) return auth.error;

  const symbol = (event.queryStringParameters && event.queryStringParameters.symbol) || '';
  if (!symbol || !/^[A-Za-z0-9.\-=^]+$/.test(symbol)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Símbolo inválido' }) };
  }

  const wantHistory = (event.queryStringParameters && event.queryStringParameters.history) === 'monthly';
  const yahooUrl = wantHistory
    ? `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1mo&range=5y`
    : `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;

  // Los cierres mensuales pasados no cambian: cache más larga
  if (wantHistory) headers['Cache-Control'] = 'public, max-age=3600';

  try {
    const res = await fetch(yahooUrl, {
      headers: {
        // Yahoo bloquea peticiones sin User-Agent "navegador"
        'User-Agent': 'Mozilla/5.0 (compatible; PortfolioApp/1.0)',
        'Accept': 'application/json'
      }
    });
    if (!res.ok) {
      return { statusCode: 502, headers, body: JSON.stringify({ error: `Yahoo HTTP ${res.status}` }) };
    }
    const data = await res.json();
    const result = data && data.chart && data.chart.result && data.chart.result[0];
    const currency = result && result.meta && result.meta.currency;

    if (wantHistory) {
      const timestamps = (result && result.timestamp) || [];
      const closes = (result && result.indicators && result.indicators.quote &&
        result.indicators.quote[0] && result.indicators.quote[0].close) || [];
      const points = [];
      timestamps.forEach((ts, i) => {
        const close = closes[i];
        if (typeof close !== 'number') return;
        const d = new Date(ts * 1000);
        const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        points.push({ month, close });
      });
      if (points.length === 0) {
        return { statusCode: 502, headers, body: JSON.stringify({ error: 'Yahoo: sin histórico' }) };
      }
      return { statusCode: 200, headers, body: JSON.stringify({ currency, points }) };
    }

    const price = result && result.meta && result.meta.regularMarketPrice;
    if (!price) {
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Yahoo: sin precio' }) };
    }
    return { statusCode: 200, headers, body: JSON.stringify({ price, currency }) };
  } catch (err) {
    console.error('yahoo-quote error:', err);
    return { statusCode: 502, headers, body: JSON.stringify({ error: 'Error consultando Yahoo' }) };
  }
};
