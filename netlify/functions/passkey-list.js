// GET /api/passkey-list → { passkeys: [{credentialId, name, createdAt, lastUsedAt}] }

const { neon } = require('@netlify/neon');
const { verifyAuth } = require('./_auth');

const sql = neon();

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }
  const auth = verifyAuth(event);
  if (auth.error) return auth.error;

  try {
    const rows = await sql`
      SELECT credential_id, name, created_at, last_used_at
      FROM passkeys ORDER BY created_at ASC
    `;
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        passkeys: rows.map(r => ({
          credentialId: r.credential_id,
          credential_id: r.credential_id,
          name: r.name,
          createdAt: r.created_at,
          created_at: r.created_at,
          lastUsedAt: r.last_used_at,
          last_used_at: r.last_used_at,
        }))
      })
    };
  } catch (err) {
    console.error('passkey-list error', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Error de BD' }) };
  }
};
