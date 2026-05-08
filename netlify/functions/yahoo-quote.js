// netlify/functions/yahoo-quote.js
// GET /api/yahoo-quote?symbol=XYZ → { price, currency }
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

  const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;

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
    const price = result && result.meta && result.meta.regularMarketPrice;
    const currency = result && result.meta && result.meta.currency;
    if (!price) {
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Yahoo: sin precio' }) };
    }
    return { statusCode: 200, headers, body: JSON.stringify({ price, currency }) };
  } catch (err) {
    console.error('yahoo-quote error:', err);
    return { statusCode: 502, headers, body: JSON.stringify({ error: 'Error consultando Yahoo' }) };
  }
};
