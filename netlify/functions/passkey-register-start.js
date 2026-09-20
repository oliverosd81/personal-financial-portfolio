// POST /api/passkey-register-start → { options }
// Devuelve las opciones de PublicKeyCredentialCreationOptions necesarias para
// que el cliente registre una nueva passkey con la extensión PRF.
// Requiere Authorization (sólo el usuario autenticado puede registrar passkeys).

const { generateRegistrationOptions } = require('@simplewebauthn/server');
const { neon } = require('@netlify/neon');
const { verifyAuth } = require('./_auth');
const { getRp, storeChallenge } = require('./_webauthn');

const sql = neon();

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }
  const auth = verifyAuth(event);
  if (auth.error) return auth.error;

  const { rpID } = getRp(event);

  let existing = [];
  let existingPrfSalt = null;
  try {
    const rows = await sql`SELECT credential_id, transports, prf_salt FROM passkeys`;
    existing = rows.map(r => ({
      id: r.credential_id,
      type: 'public-key',
      transports: r.transports || undefined,
    }));
    const withSalt = rows.find(r => r.prf_salt);
    if (withSalt) existingPrfSalt = withSalt.prf_salt;
  } catch (err) {
    console.error('passkeys lookup failed', err);
  }

  // userID estable (es una app monousuario, así que 'main')
  const userID = Buffer.from('main');

  const options = await generateRegistrationOptions({
    rpName: 'Portfolio',
    rpID,
    userID,
    userName: 'main',
    userDisplayName: 'Daniel',
    attestationType: 'none',
    authenticatorSelection: {
      // Forzamos autenticador integrado del dispositivo (Face ID / Touch ID).
      // Evita que iOS ofrezca el flujo cross-device con QR.
      authenticatorAttachment: 'platform',
      residentKey: 'required',
      userVerification: 'required',
    },
    // No pasamos excludeCredentials con las passkeys existentes para permitir
    // que el usuario pueda reconfigurar o sustituir el Face ID en su dispositivo
    // sin que el navegador lance InvalidStateError.
    excludeCredentials: [],
    extensions: {
      // PRF: pedimos al autenticador que soporte la extensión.
      // No "eval" aquí — sólo declaramos capacidad para validar después.
      prf: {},
    },
    supportedAlgorithmIDs: [-7, -257], // ES256, RS256
  });

  await storeChallenge(options.challenge, 'registration');

  return { statusCode: 200, headers, body: JSON.stringify({ options, prfSalt: existingPrfSalt }) };
};
