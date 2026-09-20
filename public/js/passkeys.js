// Cliente WebAuthn: registro y autenticación de passkeys con extensión PRF.
//
// Flujo de registro (requiere sesión password activa):
//   1. POST /api/passkey-register-start  → options
//   2. navigator.credentials.create({...options, extensions:{prf:{eval:{first:prfSalt}}}})
//   3. Lee prf output. Genera KEK_pk a partir de PRF. Envuelve DEK_actual.
//   4. POST /api/passkey-register-finish { attResp, prfSalt, wrappedDekPk, name }
//
// Flujo de login:
//   1. POST /api/passkey-login-start → { options, allow:[{credentialId, prfSalt}] }
//   2. Construir extensions.prf.eval.first con el salt de la credencial que se use
//   3. navigator.credentials.get(...)
//   4. Lee prf output → KEK_pk
//   5. POST /api/passkey-login-finish { authResp } → { token, encIv, encCiphertext, wrappedDekPk, ... }
//   6. unwrapDek(wrappedDekPk, KEK_pk) → DEK → descifra payload

import { API_BASE } from './constants.js';
import {
  b64encode, b64decode,
  importPrfKey, wrapDek, unwrapDek, newPrfSalt,
} from './crypto.js';

export function isPasskeySupported() {
  return !!(window.PublicKeyCredential
    && navigator.credentials
    && typeof navigator.credentials.create === 'function');
}

// base64url <-> Uint8Array  (lo que devuelve @simplewebauthn como challenge/userID)
function b64urlToBytes(s) {
  const pad = '='.repeat((4 - s.length % 4) % 4);
  const b64 = (s + pad).replace(/-/g, '+').replace(/_/g, '/');
  return b64decode(b64);
}
function bytesToB64url(bytes) {
  return b64encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeCreationOptions(options) {
  return {
    ...options,
    challenge: b64urlToBytes(options.challenge),
    user: {
      ...options.user,
      id: b64urlToBytes(options.user.id),
    },
    excludeCredentials: (options.excludeCredentials || []).map(c => ({
      ...c,
      id: b64urlToBytes(c.id),
    })),
  };
}

function decodeRequestOptions(options) {
  return {
    ...options,
    challenge: b64urlToBytes(options.challenge),
    allowCredentials: (options.allowCredentials || []).map(c => ({
      ...c,
      id: b64urlToBytes(c.id),
    })),
  };
}

function encodeAttResp(cred) {
  const r = cred.response;
  return {
    id: cred.id,
    rawId: bytesToB64url(new Uint8Array(cred.rawId)),
    type: cred.type,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      attestationObject: bytesToB64url(new Uint8Array(r.attestationObject)),
      clientDataJSON: bytesToB64url(new Uint8Array(r.clientDataJSON)),
      transports: typeof r.getTransports === 'function' ? r.getTransports() : undefined,
    },
  };
}

function encodeAuthResp(cred) {
  const r = cred.response;
  return {
    id: cred.id,
    rawId: bytesToB64url(new Uint8Array(cred.rawId)),
    type: cred.type,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      authenticatorData: bytesToB64url(new Uint8Array(r.authenticatorData)),
      clientDataJSON: bytesToB64url(new Uint8Array(r.clientDataJSON)),
      signature: bytesToB64url(new Uint8Array(r.signature)),
      userHandle: r.userHandle ? bytesToB64url(new Uint8Array(r.userHandle)) : null,
    },
  };
}

// ========= REGISTRO =========
// dek: CryptoKey (en memoria, ya cargado en la sesión actual)
// authHeader: 'Bearer <jwt>'
export async function registerPasskey({ authHeader, dek, name = 'Passkey' }) {
  if (!isPasskeySupported()) throw new Error('Este navegador no soporta passkeys');

  const startRes = await fetch(API_BASE + '/passkey-register-start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': authHeader },
  });
  if (!startRes.ok) {
    const j = await startRes.json().catch(() => ({}));
    throw new Error(j.error || 'No se pudo iniciar registro');
  }
  const { options } = await startRes.json();

  // Sal aleatorio para la extensión PRF — irá al servidor para reutilizarse en cada login
  const prfSalt = newPrfSalt();
  const optionsWithPrf = {
    ...decodeCreationOptions(options),
    extensions: {
      ...(options.extensions || {}),
      prf: { eval: { first: prfSalt } },
    },
  };

  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: optionsWithPrf });
  } catch (err) {
    throw new Error('Registro cancelado o fallido: ' + (err?.message || err));
  }
  if (!cred) throw new Error('No se obtuvo passkey');

  const extResults = cred.getClientExtensionResults();
  const prfOutput = extResults?.prf?.results?.first;
  if (!prfOutput) {
    throw new Error('Tu autenticador no soporta PRF — no se puede usar para descifrar. Prueba en iPhone con iOS 18+.');
  }

  // Envolver el DEK con la KEK derivada del PRF
  const prfKey = await importPrfKey(prfOutput);
  const wrappedDekPk = await wrapDek(dek, prfKey);

  const attResp = encodeAttResp(cred);

  const finishRes = await fetch(API_BASE + '/passkey-register-finish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': authHeader },
    body: JSON.stringify({
      attResp,
      prfSalt: b64encode(prfSalt),
      wrappedDekPk,
      name,
    }),
  });
  const finishJson = await finishRes.json().catch(() => ({}));
  if (!finishRes.ok) throw new Error(finishJson.error || 'Verificación de registro fallida');
  return finishJson;
}

// ========= LOGIN =========
// Devuelve { token, dek, encIv, encCiphertext, ... } al éxito.
export async function loginWithPasskey() {
  if (!isPasskeySupported()) throw new Error('Este navegador no soporta passkeys');

  const startRes = await fetch(API_BASE + '/passkey-login-start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (startRes.status === 404) throw new Error('Aún no hay passkeys registradas');
  if (!startRes.ok) {
    const j = await startRes.json().catch(() => ({}));
    throw new Error(j.error || 'No se pudo iniciar passkey');
  }
  const { options, allow } = await startRes.json();

  // El navegador eligirá automáticamente la credencial; pasamos el salt de cada una.
  // (Para una app monousuario habitualmente sólo habrá una passkey activa.)
  // Si hay más de una, usamos el primer salt; el cliente igualmente debe usar el
  // PRF de la credencial seleccionada. Como UVPlatformAuthenticator devuelve el
  // mapeo correcto en cred.getClientExtensionResults(), aquí basta con un salt
  // por credencial siempre que coincidan (en este escenario monousuario, sí).
  const firstSalt = allow[0]?.prfSalt;
  if (!firstSalt) throw new Error('Falta prfSalt del servidor');
  const prfSaltBytes = b64decode(firstSalt);

  // Mapa de salts por credentialId (base64url) para navegadores que soporten evalByCredential
  const evalByCredential = {};
  allow.forEach(a => {
    if (a.credentialId && a.prfSalt) {
      evalByCredential[a.credentialId] = { first: b64decode(a.prfSalt) };
    }
  });

  const prfExtensionInput = {
    eval: { first: prfSaltBytes },
  };
  if (Object.keys(evalByCredential).length > 0) {
    prfExtensionInput.evalByCredential = evalByCredential;
  }

  const optionsWithPrf = {
    ...decodeRequestOptions(options),
    extensions: {
      ...(options.extensions || {}),
      prf: prfExtensionInput,
    },
  };

  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: optionsWithPrf });
  } catch (err) {
    throw new Error('Autenticación cancelada o fallida: ' + (err?.message || err));
  }
  if (!cred) throw new Error('Sin credencial');

  const extResults = cred.getClientExtensionResults();
  const prfOutput = extResults?.prf?.results?.first;
  if (!prfOutput) {
    throw new Error('El autenticador no devolvió PRF — no se puede descifrar');
  }

  const authResp = encodeAuthResp(cred);

  const finishRes = await fetch(API_BASE + '/passkey-login-finish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authResp }),
  });
  const finishJson = await finishRes.json().catch(() => ({}));
  if (!finishRes.ok) throw new Error(finishJson.error || 'Login con passkey fallido');

  // Desenvolver el DEK con el PRF de este passkey
  const prfKey = await importPrfKey(prfOutput);
  const dek = await unwrapDek(finishJson.passkey.wrappedDekPk, prfKey);

  return {
    token: finishJson.token,
    dek,
    schemaVersion: finishJson.schemaVersion,
    encIv: finishJson.encIv,
    encCiphertext: finishJson.encCiphertext,
    updatedAt: finishJson.updatedAt,
  };
}

// Lista de passkeys registradas (para la UI del menú lateral)
export async function listPasskeys(authHeader) {
  const res = await fetch(API_BASE + '/passkey-list', {
    method: 'GET',
    headers: { 'Authorization': authHeader },
  });
  if (!res.ok) return [];
  const j = await res.json();
  return j.passkeys || [];
}

export async function deletePasskey(authHeader, credentialId) {
  const res = await fetch(API_BASE + '/passkey-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': authHeader },
    body: JSON.stringify({ credentialId }),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error || 'No se pudo borrar la passkey');
  }
  return res.json();
}
