// netlify/functions/data-get.js
// GET /api/data-get → { schemaVersion, kdfSalt, kdfIterations, wrappedDekPw,
//                       encIv, encCiphertext, updatedAt }
// Requiere header: Authorization: Bearer <token>
//
// Devuelve el blob cifrado (schemaVersion >= 1) o, si la cuenta aún no se ha
// migrado a E2E, los datos en claro bajo `legacy` para que el cliente los cifre.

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
      SELECT kdf_salt, kdf_iterations, wrapped_dek_pw, enc_iv, enc_ciphertext,
             schema_version, txs, prices, price_meta, fx_cache, updated_at
      FROM portfolio_data
      WHERE id = 'main'
    `;

    if (rows.length === 0) {
      await sql`INSERT INTO portfolio_data (id) VALUES ('main') ON CONFLICT DO NOTHING`;
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          schemaVersion: 0,
          legacy: { txs: [], prices: {}, priceMeta: {}, fxCache: {} },
          updatedAt: new Date().toISOString(),
        })
      };
    }

    const r = rows[0];
    const schemaVersion = r.schema_version || 0;
    const base = {
      schemaVersion,
      updatedAt: r.updated_at,
    };

    if (schemaVersion === 0) {
      base.legacy = {
        txs: r.txs || [],
        prices: r.prices || {},
        priceMeta: r.price_meta || {},
        fxCache: r.fx_cache || {},
      };
    } else {
      base.kdfSalt = r.kdf_salt;
      base.kdfIterations = r.kdf_iterations;
      base.wrappedDekPw = r.wrapped_dek_pw;
      base.encIv = r.enc_iv;
      base.encCiphertext = r.enc_ciphertext;
    }

    return { statusCode: 200, headers, body: JSON.stringify(base) };
  } catch (err) {
    console.error('data-get error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Error al leer la base de datos' })
    };
  }
};
