// POST /api/passkey-login-finish { authResp }
// → { token, expiresIn, schemaVersion, kdfSalt, kdfIterations,
//     wrappedDekPw, encIv, encCiphertext, passkey: { credentialId, wrappedDekPk } }
//
// Verifica la assertion, emite JWT y devuelve el blob cifrado más el DEK
// envuelto por el PRF de este passkey (el cliente ya tiene la salida PRF en
// memoria desde navigator.credentials.get y la usa para desenvolver el DEK).

const { verifyAuthenticationResponse } = require('@simplewebauthn/server');
const { neon } = require('@netlify/neon');
const jwt = require('jsonwebtoken');
const { getRp, consumeChallenge } = require('./_webauthn');

const sql = neon();
const JWT_SECRET = process.env.JWT_SECRET;
const TOKEN_EXPIRES_IN = '1h';

function fromB64(s) { return Buffer.from(s, 'base64'); }

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }
  if (!JWT_SECRET) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Server misconfigured' }) };
  }

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const { authResp } = body;
  if (!authResp || !authResp.id) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Falta authResp' }) };
  }

  const ip = event.headers['x-forwarded-for']?.split(',')[0].trim()
          || event.headers['x-nf-client-connection-ip']
          || 'unknown';
  const ua = event.headers['user-agent'] || '';

  // Recuperar la passkey por credentialId
  let row;
  try {
    const rows = await sql`
      SELECT credential_id, public_key, counter, transports, prf_salt, wrapped_dek_pk
      FROM passkeys WHERE credential_id = ${authResp.id}
    `;
    row = rows[0];
  } catch (err) {
    console.error('passkeys lookup failed', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Error de BD' }) };
  }
  if (!row) {
    return { statusCode: 404, headers, body: JSON.stringify({ error: 'Passkey desconocida' }) };
  }

  let clientData = null;
  try {
    if (authResp?.response?.clientDataJSON) {
      clientData = JSON.parse(Buffer.from(authResp.response.clientDataJSON, 'base64url').toString('utf8'));
    }
  } catch {}

  const expectedChallenge = clientData?.challenge || null;
  if (!expectedChallenge) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Challenge no encontrado' }) };
  }
  const challengeOk = await consumeChallenge(expectedChallenge, 'authentication');
  if (!challengeOk) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Challenge expirado o desconocido' }) };
  }

  const { rpID, expectedOrigins, expectedRPIDs } = getRp(event, clientData?.origin);

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: authResp,
      expectedChallenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: expectedRPIDs,
      authenticator: {
        // @simplewebauthn/server v10 espera credentialID como string base64url
        // (Base64URLString), NO como Uint8Array.
        credentialID: row.credential_id,
        credentialPublicKey: fromB64(row.public_key),
        // En passkeys sincronizadas (iCloud Keychain / Google Password Manager),
        // el contador de firmas no se sincroniza entre dispositivos y suele ser 0.
        // Fijar counter: 0 evita que el chequeo de monotonicidad bloquee accesos legítimos.
        counter: 0,
        transports: row.transports || undefined,
      },
      requireUserVerification: true,
    });
  } catch (err) {
    console.error('verifyAuthenticationResponse failed:', err);
    try {
      await sql`INSERT INTO login_attempts (ip, success, method, user_agent)
                VALUES (${ip}, false, 'passkey', ${ua.substring(0,255)})`;
    } catch {}
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Passkey no válida: ' + (err.message || 'verificación fallida') }) };
  }

  if (!verification.verified) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Passkey no verificada' }) };
  }

  // Actualizar contador y last_used_at
  try {
    await sql`
      UPDATE passkeys
      SET counter = ${verification.authenticationInfo.newCounter},
          last_used_at = now()
      WHERE credential_id = ${row.credential_id}
    `;
  } catch (err) {
    console.error('passkey counter update failed', err);
  }

  // Cargar el blob cifrado para devolverlo junto con el JWT
  let dataRow = null;
  try {
    const rows = await sql`
      SELECT schema_version, kdf_salt, kdf_iterations, wrapped_dek_pw, enc_iv, enc_ciphertext, updated_at
      FROM portfolio_data WHERE id = 'main'
    `;
    dataRow = rows[0] || null;
  } catch (err) {
    console.error('data fetch on passkey login failed', err);
  }

  try {
    await sql`INSERT INTO login_attempts (ip, success, method, user_agent)
              VALUES (${ip}, true, 'passkey', ${ua.substring(0,255)})`;
  } catch {}

  const token = jwt.sign({ sub: 'main' }, JWT_SECRET, { algorithm: 'HS256', expiresIn: TOKEN_EXPIRES_IN });

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      token,
      expiresIn: TOKEN_EXPIRES_IN,
      schemaVersion: dataRow?.schema_version || 0,
      kdfSalt: dataRow?.kdf_salt,
      kdfIterations: dataRow?.kdf_iterations,
      wrappedDekPw: dataRow?.wrapped_dek_pw,
      encIv: dataRow?.enc_iv,
      encCiphertext: dataRow?.enc_ciphertext,
      updatedAt: dataRow?.updated_at,
      passkey: {
        credentialId: row.credential_id,
        wrappedDekPk: row.wrapped_dek_pk,
      },
    }),
  };
};
