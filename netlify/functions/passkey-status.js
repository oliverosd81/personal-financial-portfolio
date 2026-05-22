// GET /api/passkey-status → { hasPasskeys: boolean }
// Endpoint público y ligero: sólo indica si existe al menos una passkey
// registrada, para que el login screen muestre u oculte el botón Face ID.

const { neon } = require('@netlify/neon');
const sql = neon();

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }
  try {
    const rows = await sql`SELECT 1 FROM passkeys LIMIT 1`;
    return { statusCode: 200, headers, body: JSON.stringify({ hasPasskeys: rows.length > 0 }) };
  } catch (err) {
    console.error('passkey-status error', err);
    return { statusCode: 200, headers, body: JSON.stringify({ hasPasskeys: false }) };
  }
};
