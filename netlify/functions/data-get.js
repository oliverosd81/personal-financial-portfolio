// netlify/functions/data-get.js
// GET /api/data-get → { txs, prices, priceMeta, fxCache, updatedAt }
// Requiere header: Authorization: Bearer <token>

const { neon } = require('@netlify/neon');
const { verifyAuth } = require('./_auth');

const sql = neon();

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }
  
  const auth = verifyAuth(event);
  if (auth.error) return auth.error;
  
  try {
    const rows = await sql`
      SELECT txs, prices, price_meta, fx_cache, updated_at
      FROM portfolio_data
      WHERE id = 'main'
    `;
    
    if (rows.length === 0) {
      // Crear fila si no existe
      await sql`INSERT INTO portfolio_data (id) VALUES ('main') ON CONFLICT DO NOTHING`;
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          txs: [],
          prices: {},
          priceMeta: {},
          fxCache: {},
          updatedAt: new Date().toISOString()
        })
      };
    }
    
    const row = rows[0];
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        txs: row.txs || [],
        prices: row.prices || {},
        priceMeta: row.price_meta || {},
        fxCache: row.fx_cache || {},
        updatedAt: row.updated_at
      })
    };
  } catch (err) {
    console.error('data-get error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Error al leer la base de datos' })
    };
  }
};
