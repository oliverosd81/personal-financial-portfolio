// Helper compartido para WebAuthn: rpID/origin y manejo de retos persistidos en BD.

const { neon } = require('@netlify/neon');

const sql = neon();

function getRp(event, clientDataJsonOrigin) {
  const fromEnvRp = process.env.WEBAUTHN_RP_ID;
  const fromEnvOrigin = process.env.WEBAUTHN_ORIGIN;

  const headers = event?.headers || {};
  const host = headers['x-forwarded-host']
    || headers.host
    || headers.Host
    || '';
  const proto = headers['x-forwarded-proto']
    || 'https';

  let reqOrigin = headers.origin
    || headers.Origin
    || '';
  if (!reqOrigin && (headers.referer || headers.Referer)) {
    try {
      reqOrigin = new URL(headers.referer || headers.Referer).origin;
    } catch {}
  }
  if (!reqOrigin && host) {
    reqOrigin = `${proto}://${host}`;
  }

  // rpID
  let rpID = fromEnvRp;
  if (!rpID && reqOrigin) {
    try {
      rpID = new URL(reqOrigin).hostname;
    } catch {}
  }
  if (!rpID && host) {
    rpID = host.split(':')[0];
  }
  if (!rpID) {
    rpID = 'localhost';
  }

  const origin = fromEnvOrigin || reqOrigin || (rpID === 'localhost' ? 'http://localhost:8888' : `https://${rpID}`);

  // Colección de orígenes válidos para verificación
  const expectedOrigins = new Set();
  const addOrigin = (val) => {
    if (!val || typeof val !== 'string') return;
    const clean = val.trim().replace(/\/+$/, '');
    if (clean) expectedOrigins.add(clean);
  };

  addOrigin(fromEnvOrigin);
  addOrigin(origin);
  addOrigin(reqOrigin);
  addOrigin(clientDataJsonOrigin);
  if (host) {
    addOrigin(`https://${host}`);
    addOrigin(`http://${host}`);
  }
  if (rpID && rpID !== 'localhost') {
    addOrigin(`https://${rpID}`);
    addOrigin(`http://${rpID}`);
  }
  // Dominios canónicos conocidos de la app
  addOrigin('https://securefolio.danidev.eu');
  addOrigin('https://df8k2p-portfolio-x9q4z.netlify.app');
  addOrigin('http://localhost:8888');

  // Colección de rpIDs válidos
  const expectedRPIDs = new Set();
  const addRpId = (val) => {
    if (!val || typeof val !== 'string') return;
    const clean = val.trim().replace(/\/+$/, '');
    if (clean) expectedRPIDs.add(clean);
  };
  addRpId(fromEnvRp);
  addRpId(rpID);
  if (host) addRpId(host.split(':')[0]);
  addRpId('securefolio.danidev.eu');
  addRpId('df8k2p-portfolio-x9q4z.netlify.app');
  addRpId('localhost');

  return {
    rpID,
    origin,
    expectedOrigins: Array.from(expectedOrigins),
    expectedRPIDs: Array.from(expectedRPIDs),
  };
}

async function storeChallenge(challenge, purpose) {
  // Limpieza oportunista de retos viejos (>5min)
  try {
    await sql`DELETE FROM webauthn_challenges WHERE created_at < now() - interval '5 minutes'`;
  } catch (e) {
    console.error('challenge cleanup failed', e);
  }
  await sql`
    INSERT INTO webauthn_challenges (challenge, purpose)
    VALUES (${challenge}, ${purpose})
    ON CONFLICT (challenge) DO NOTHING
  `;
}

async function consumeChallenge(challenge, purpose) {
  const rows = await sql`
    SELECT challenge FROM webauthn_challenges
    WHERE challenge = ${challenge} AND purpose = ${purpose}
      AND created_at > now() - interval '5 minutes'
  `;
  if (rows.length === 0) return false;
  await sql`DELETE FROM webauthn_challenges WHERE challenge = ${challenge}`;
  return true;
}

module.exports = { getRp, storeChallenge, consumeChallenge };
