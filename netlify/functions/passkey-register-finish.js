// POST /api/passkey-register-finish
//   { attResp, name, prfSalt, wrappedDekPk }
// → { ok, credentialId }
//
// Verifica la attestation, persiste la passkey y el DEK envuelto por la KEK
// derivada de la salida PRF del autenticador.

const { verifyRegistrationResponse } = require('@simplewebauthn/server');
const { neon } = require('@netlify/neon');
const { verifyAuth } = require('./_auth');
const { getRp, consumeChallenge } = require('./_webauthn');

const sql = neon();

function toB64(buf) {
  return Buffer.from(buf).toString('base64');
}
function toB64Url(buf) {
  return Buffer.from(buf).toString('base64url');
}
function isPrfSalt(s) { return typeof s === 'string' && /^[A-Za-z0-9+/=]{16,200}$/.test(s); }
function isWrappedDek(w) {
  return w && typeof w === 'object' && typeof w.iv === 'string' && typeof w.ct === 'string';
}

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }
  const auth = verifyAuth(event);
  if (auth.error) return auth.error;

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const { attResp, name, prfSalt, wrappedDekPk } = body;
  if (!attResp || !isPrfSalt(prfSalt) || !isWrappedDek(wrappedDekPk)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Parámetros inválidos' }) };
  }

  const { rpID, origin } = getRp(event);
  const expectedChallenge = attResp?.response?.clientDataJSON
    ? JSON.parse(Buffer.from(attResp.response.clientDataJSON, 'base64url').toString('utf8')).challenge
    : null;

  if (!expectedChallenge) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Challenge no encontrado' }) };
  }
  const ok = await consumeChallenge(expectedChallenge, 'registration');
  if (!ok) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Challenge expirado o desconocido' }) };
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: attResp,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch (err) {
    console.error('verifyRegistrationResponse failed:', err);
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Verificación fallida' }) };
  }

  if (!verification.verified || !verification.registrationInfo) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Passkey no verificada' }) };
  }

  const info = verification.registrationInfo;
  // Guardar credential_id como base64url (mismo formato que enviará el cliente
  // en authResp.id durante la autenticación). public_key se guarda como base64
  // estándar porque sólo se usa internamente.
  const credentialID = toB64Url(info.credentialID);
  const publicKey = toB64(info.credentialPublicKey);
  const counter = info.counter || 0;
  const transports = attResp.response?.transports || null;
  const label = (typeof name === 'string' && name.trim()) ? name.trim().slice(0, 80) : 'Passkey';

  // El cliente debió comprobar que la extensión PRF está habilitada
  // mirando attResp.clientExtensionResults.prf.enabled === true.
  // Si no está, dejamos el registro fallar para no quedar con una passkey inútil.
  const prfEnabled = attResp.clientExtensionResults?.prf?.enabled === true;
  if (!prfEnabled) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Este autenticador no soporta la extensión PRF — passkey no apta para descifrar' })
    };
  }

  try {
    await sql`
      INSERT INTO passkeys (credential_id, public_key, counter, transports, name, prf_salt, wrapped_dek_pk)
      VALUES (${credentialID}, ${publicKey}, ${counter},
              ${transports ? JSON.stringify(transports) : null}::jsonb,
              ${label}, ${prfSalt}, ${JSON.stringify(wrappedDekPk)}::jsonb)
    `;
  } catch (err) {
    console.error('passkey insert failed:', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'No se pudo guardar la passkey' }) };
  }

  return { statusCode: 200, headers, body: JSON.stringify({ ok: true, credentialId: credentialID }) };
};
