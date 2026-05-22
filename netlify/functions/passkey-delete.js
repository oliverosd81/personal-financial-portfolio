// POST /api/passkey-delete { credentialId } → { ok }

const { neon } = require('@netlify/neon');
const { verifyAuth } = require('./_auth');

const sql = neon();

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

  const { credentialId } = body;
  if (typeof credentialId !== 'string' || !credentialId) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'credentialId requerido' }) };
  }

  try {
    const res = await sql`DELETE FROM passkeys WHERE credential_id = ${credentialId}`;
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, deleted: res.length || 0 }) };
  } catch (err) {
    console.error('passkey-delete error', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Error de BD' }) };
  }
};
