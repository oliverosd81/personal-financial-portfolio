// netlify/functions/login.js
// POST /api/login { password } → { token, crypto, legacy? } o { error }
//
// El campo `crypto` contiene el material necesario para que el cliente
// derive la clave KEK y desenvuelva el DEK con el que descifra los datos.
// Si schema_version === 0 (cuenta sin cifrar todavía) se devuelve `legacy`
// con los datos en claro para que el cliente los migre al formato cifrado.

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { neon } = require('@netlify/neon');

const sql = neon();
const JWT_SECRET = process.env.JWT_SECRET;
const APP_PASSWORD_HASH = process.env.APP_PASSWORD_HASH;
const TOKEN_EXPIRES_IN = '1h';

const MAX_FAILED_ATTEMPTS = 5;
const RATE_WINDOW_MIN = 10;

exports.handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!JWT_SECRET || !APP_PASSWORD_HASH) {
    console.error('Missing JWT_SECRET or APP_PASSWORD_HASH env vars');
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Server misconfigured' }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }

  const password = body.password;
  if (!password || typeof password !== 'string') {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Password required' }) };
  }

  const ip = event.headers['x-forwarded-for']?.split(',')[0].trim()
          || event.headers['x-nf-client-connection-ip']
          || 'unknown';
  const ua = event.headers['user-agent'] || '';

  // Rate limiting
  try {
    const recentFails = await sql`
      SELECT COUNT(*)::int AS count
      FROM login_attempts
      WHERE ip = ${ip}
        AND success = false
        AND created_at > now() - (${RATE_WINDOW_MIN} || ' minutes')::interval
    `;
    if (recentFails[0].count >= MAX_FAILED_ATTEMPTS) {
      return {
        statusCode: 429,
        headers,
        body: JSON.stringify({
          error: `Demasiados intentos fallidos. Espera ${RATE_WINDOW_MIN} minutos.`
        })
      };
    }
  } catch (err) {
    console.error('Rate limit check failed:', err);
  }

  const valid = await bcrypt.compare(password, APP_PASSWORD_HASH);

  try {
    await sql`
      INSERT INTO login_attempts (ip, success, method, user_agent)
      VALUES (${ip}, ${valid}, 'password', ${ua.substring(0, 255)})
    `;
  } catch (err) {
    console.error('Could not log attempt:', err);
  }

  if (!valid) {
    await new Promise(r => setTimeout(r, 800));
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Contraseña incorrecta' }) };
  }

  const token = jwt.sign({ sub: 'main' }, JWT_SECRET, { algorithm: 'HS256', expiresIn: TOKEN_EXPIRES_IN });

  // Recuperar estado de cifrado actual
  let cryptoState = null;
  let legacy = null;
  try {
    const rows = await sql`
      SELECT kdf_salt, kdf_iterations, wrapped_dek_pw, enc_iv, enc_ciphertext,
             schema_version, txs, prices, price_meta, fx_cache
      FROM portfolio_data WHERE id = 'main'
    `;
    if (rows.length > 0) {
      const r = rows[0];
      cryptoState = {
        schemaVersion: r.schema_version || 0,
        kdfSalt: r.kdf_salt,
        kdfIterations: r.kdf_iterations,
        wrappedDekPw: r.wrapped_dek_pw,
        encIv: r.enc_iv,
        encCiphertext: r.enc_ciphertext,
      };
      // Si todavía no hay cifrado activo, devolvemos los datos en claro
      // para que el cliente los migre y cifre en el primer guardado.
      if ((r.schema_version || 0) === 0) {
        legacy = {
          txs: r.txs || [],
          prices: r.prices || {},
          priceMeta: r.price_meta || {},
          fxCache: r.fx_cache || {},
        };
      }
    }
  } catch (err) {
    console.error('Could not fetch crypto state on login:', err);
  }

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      token,
      expiresIn: TOKEN_EXPIRES_IN,
      crypto: cryptoState,
      legacy,
    })
  };
};
