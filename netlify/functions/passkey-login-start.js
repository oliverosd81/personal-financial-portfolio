// POST /api/passkey-login-start → { options, allow: [{credentialId, prfSalt}] }
//
// No requiere autenticación (es el inicio de sesión). Sólo devuelve el reto y
// el conjunto de passkeys conocidas + sus prfSalt, para que el cliente pueda
// pedir el PRF correcto al autenticador.

const { generateAuthenticationOptions } = require('@simplewebauthn/server');
const { neon } = require('@netlify/neon');
const { getRp, storeChallenge } = require('./_webauthn');

const sql = neon();

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const { rpID } = getRp(event);

  let rows;
  try {
    rows = await sql`
      SELECT credential_id, transports, prf_salt
      FROM passkeys
      ORDER BY last_used_at DESC NULLS LAST, created_at DESC
    `;
  } catch (err) {
    console.error('passkeys lookup failed', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'No se pudo leer passkeys' }) };
  }

  if (!rows || rows.length === 0) {
    return { statusCode: 404, headers, body: JSON.stringify({ error: 'No hay passkeys registradas' }) };
  }

  const allow = rows.map(r => ({
    credentialId: r.credential_id,
    prfSalt: r.prf_salt,
  }));

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'required',
    allowCredentials: rows.map(r => ({
      id: r.credential_id,
      type: 'public-key',
      // Si la passkey se registró sin transports (Safari < 18 a veces no los
      // expone), por defecto avisamos a iOS de que es local ("internal").
      // Sin este hint Safari ofrece el flujo cross-device con QR.
      transports: Array.isArray(r.transports) && r.transports.length > 0
        ? r.transports
        : ['internal'],
    })),
    extensions: {
      // El cliente añadirá prf.eval.first con el salt correspondiente.
      prf: {},
    },
  });

  await storeChallenge(options.challenge, 'authentication');

  return { statusCode: 200, headers, body: JSON.stringify({ options, allow }) };
};
