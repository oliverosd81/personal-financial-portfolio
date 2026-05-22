// Helper compartido para WebAuthn: rpID/origin y manejo de retos persistidos en BD.

const { neon } = require('@netlify/neon');

const sql = neon();

// rpID = dominio sin esquema ni puerto. En local Netlify Dev sirve en localhost.
// En producción debe coincidir con el dominio que sirve la PWA.
function getRp(event) {
  const fromEnv = process.env.WEBAUTHN_RP_ID;
  const origin = process.env.WEBAUTHN_ORIGIN
    || event.headers.origin
    || event.headers.Origin
    || '';
  // Si tenemos override por env var, lo usamos tal cual.
  if (fromEnv) {
    return { rpID: fromEnv, origin };
  }
  // Derivar rpID del Origin
  try {
    const u = new URL(origin);
    return { rpID: u.hostname, origin };
  } catch {
    return { rpID: 'localhost', origin: 'http://localhost:8888' };
  }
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
