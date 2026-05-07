// netlify/functions/_auth.js
// Helper compartido para validar el JWT en endpoints protegidos.

const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;

function unauthorized(message = 'No autorizado') {
  return {
    statusCode: 401,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify({ error: message })
  };
}

function verifyAuth(event) {
  if (!JWT_SECRET) {
    return { error: { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Server misconfigured' }) } };
  }
  const auth = event.headers.authorization || event.headers.Authorization || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return { error: unauthorized('Token requerido') };
  
  try {
    const decoded = jwt.verify(match[1], JWT_SECRET);
    return { ok: true, payload: decoded };
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return { error: unauthorized('Token expirado') };
    }
    return { error: unauthorized('Token inválido') };
  }
}

module.exports = { verifyAuth, unauthorized };
