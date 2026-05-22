// netlify/functions/data-save.js
// POST /api/data-save → { ok: true, updatedAt }
//
// Acepta dos modos:
//
// 1) Guardado normal de blob cifrado:
//    { encIv, encCiphertext }
//    (el servidor sólo persiste bytes; no ve nunca los datos en claro)
//
// 2) Bootstrap del cifrado E2E (primera vez o cambio de password):
//    { kdfSalt, kdfIterations, wrappedDekPw, encIv, encCiphertext }
//    Marca schema_version = 1 y limpia las columnas legacy.
//
// Requiere Authorization: Bearer <token>

const { neon } = require('@netlify/neon');
const { verifyAuth } = require('./_auth');

const sql = neon();

const MAX_CIPHERTEXT_KB = 800;

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const auth = verifyAuth(event);
  if (auth.error) return auth.error;

  const bodySize = (event.body || '').length;
  if (bodySize > MAX_CIPHERTEXT_KB * 1024) {
    return { statusCode: 413, headers, body: JSON.stringify({ error: 'Payload demasiado grande' }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'JSON inválido' }) };
  }

  const { encIv, encCiphertext } = body;
  if (typeof encIv !== 'string' || typeof encCiphertext !== 'string'
      || !encIv || !encCiphertext) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Faltan encIv/encCiphertext' }) };
  }

  // Modo bootstrap: incluye material para derivar la clave
  const isBootstrap = body.kdfSalt && body.wrappedDekPw;

  try {
    if (isBootstrap) {
      const { kdfSalt, kdfIterations, wrappedDekPw } = body;
      if (typeof kdfSalt !== 'string' || typeof kdfIterations !== 'number'
          || typeof wrappedDekPw !== 'object' || wrappedDekPw === null) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Bootstrap inválido' }) };
      }
      const result = await sql`
        UPDATE portfolio_data SET
          kdf_salt       = ${kdfSalt},
          kdf_iterations = ${kdfIterations},
          wrapped_dek_pw = ${JSON.stringify(wrappedDekPw)}::jsonb,
          enc_iv         = ${encIv},
          enc_ciphertext = ${encCiphertext},
          schema_version = 1,
          txs            = '[]'::jsonb,
          prices         = '{}'::jsonb,
          price_meta     = '{}'::jsonb,
          fx_cache       = '{}'::jsonb,
          updated_at     = now()
        WHERE id = 'main'
        RETURNING updated_at
      `;
      if (result.length === 0) {
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Fila principal ausente' }) };
      }
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, bootstrap: true, updatedAt: result[0].updated_at })
      };
    }

    // Guardado normal: sólo actualizar el blob cifrado
    const result = await sql`
      UPDATE portfolio_data SET
        enc_iv         = ${encIv},
        enc_ciphertext = ${encCiphertext},
        updated_at     = now()
      WHERE id = 'main' AND schema_version >= 1
      RETURNING updated_at
    `;
    if (result.length === 0) {
      return {
        statusCode: 409,
        headers,
        body: JSON.stringify({ error: 'Cifrado no inicializado: haz bootstrap primero' })
      };
    }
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
