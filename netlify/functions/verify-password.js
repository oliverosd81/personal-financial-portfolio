// netlify/functions/verify-password.js
// POST /api/verify-password { password } → { ok: true } o { error }
//
// Reverificación de la contraseña de la app para operaciones sensibles ya
// dentro de una sesión válida (p.ej. añadir/eliminar un ticker). NO emite token
// nuevo ni toca el cifrado: sólo confirma, server-side, que quien opera conoce
// la contraseña. Requiere además un JWT válido (no es un endpoint público).
//
// Requiere Authorization: Bearer <token>

const bcrypt = require('bcryptjs');
const { neon } = require('@netlify/neon');
const { verifyAuth } = require('./_auth');

const sql = neon();
const APP_PASSWORD_HASH = process.env.APP_PASSWORD_HASH;

const MAX_FAILED_ATTEMPTS = 5;
const RATE_WINDOW_MIN = 10;

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const auth = verifyAuth(event);
  if (auth.error) return auth.error;

  if (!APP_PASSWORD_HASH) {
    console.error('Missing APP_PASSWORD_HASH env var');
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

  // Mismo rate-limit que el login: 5 fallos / 10 min por IP.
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
        body: JSON.stringify({ error: `Demasiados intentos fallidos. Espera ${RATE_WINDOW_MIN} minutos.` })
      };
    }
  } catch (err) {
    console.error('Rate limit check failed:', err);
  }

  const valid = await bcrypt.compare(password, APP_PASSWORD_HASH);

  try {
    await sql`
      INSERT INTO login_attempts (ip, success, method, user_agent)
      VALUES (${ip}, ${valid}, 'reauth', ${(event.headers['user-agent'] || '').substring(0, 255)})
    `;
  } catch (err) {
    console.error('Could not log attempt:', err);
  }

  if (!valid) {
    await new Promise(r => setTimeout(r, 800));
    // 403 (no 401): contraseña incorrecta NO es token inválido. Así el cliente
    // muestra el error sin cerrar la sesión activa (apiCall sólo desloguea en 401).
    return { statusCode: 403, headers, body: JSON.stringify({ error: 'Contraseña incorrecta' }) };
  }

  return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
};
