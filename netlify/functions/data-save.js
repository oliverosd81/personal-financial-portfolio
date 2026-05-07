// netlify/functions/data-save.js
// POST /api/data-save { txs, prices, priceMeta, fxCache } → { ok: true, updatedAt }
// Requiere header: Authorization: Bearer <token>

const { neon } = require('@netlify/neon');
const { verifyAuth } = require('./_auth');

const sql = neon();

// Límites razonables para protegerse de payloads maliciosos
const MAX_TXS = 5000;
const MAX_PAYLOAD_KB = 500;

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }
  
  const auth = verifyAuth(event);
  if (auth.error) return auth.error;
  
  // Validar tamaño
  const bodySize = (event.body || '').length;
  if (bodySize > MAX_PAYLOAD_KB * 1024) {
    return { statusCode: 413, headers, body: JSON.stringify({ error: 'Payload demasiado grande' }) };
  }
  
  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'JSON inválido' }) };
  }
  
  // Sanitización básica: solo aceptamos los 4 campos esperados
  const txs = Array.isArray(body.txs) ? body.txs : [];
  const prices = body.prices && typeof body.prices === 'object' ? body.prices : {};
  const priceMeta = body.priceMeta && typeof body.priceMeta === 'object' ? body.priceMeta : {};
  const fxCache = body.fxCache && typeof body.fxCache === 'object' ? body.fxCache : {};
  
  if (txs.length > MAX_TXS) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: `Demasiadas transacciones (máx ${MAX_TXS})` }) };
  }
  
  try {
    const result = await sql`
      INSERT INTO portfolio_data (id, txs, prices, price_meta, fx_cache, updated_at)
      VALUES ('main', ${JSON.stringify(txs)}::jsonb, ${JSON.stringify(prices)}::jsonb,
              ${JSON.stringify(priceMeta)}::jsonb, ${JSON.stringify(fxCache)}::jsonb, now())
      ON CONFLICT (id) DO UPDATE SET
        txs = EXCLUDED.txs,
        prices = EXCLUDED.prices,
        price_meta = EXCLUDED.price_meta,
        fx_cache = EXCLUDED.fx_cache,
        updated_at = now()
      RETURNING updated_at
    `;
    
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ ok: true, updatedAt: result[0].updated_at })
    };
  } catch (err) {
    console.error('data-save error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Error al guardar en la base de datos' })
    };
  }
};
