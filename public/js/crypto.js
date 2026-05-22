// Helpers de cifrado cliente-side. Todas las operaciones usan Web Crypto API
// (AES-GCM 256 + PBKDF2-SHA256). El DEK (data-encryption-key) vive sólo en
// memoria/sessionStorage; el servidor sólo ve ciphertext.
//
// Estructura:
//   - deriveKekFromPassword(password, salt, iterations) -> CryptoKey (KEK)
//   - generateDek() -> CryptoKey (DEK, extractable para poder envolverla)
//   - wrapDek(dek, kek) -> { iv, ct }   (base64)
//   - unwrapDek(wrapped, kek) -> CryptoKey (no extractable)
//   - encryptJson(obj, dek) -> { iv, ct }
//   - decryptJson({iv,ct}, dek) -> obj
//   - importDekFromBytes(bytes) -> CryptoKey  (para rehidratar desde sessionStorage)
//   - exportDekToBytes(dek) -> Uint8Array
//
// Codificación: todo lo que viaja al servidor o se guarda en sessionStorage va
// como base64 estándar (no url-safe) para mantener compatibilidad con jsonb.

export const KDF_ITERATIONS = 600_000;
const KDF_HASH = 'SHA-256';
const AES_LENGTH = 256;
const IV_BYTES = 12;       // AES-GCM
const SALT_BYTES = 16;     // PBKDF2 salt
const PRF_SALT_BYTES = 32; // sal para extensión PRF de WebAuthn

const enc = new TextEncoder();
const dec = new TextDecoder();

export function randomBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export function b64encode(bytes) {
  // bytes: Uint8Array | ArrayBuffer
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

export function b64decode(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ====== PBKDF2 → KEK ======

export async function deriveKekFromPassword(password, saltBytes, iterations = KDF_ITERATIONS) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: KDF_HASH,
    },
    baseKey,
    { name: 'AES-GCM', length: AES_LENGTH },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

// ====== DEK (clave de datos) ======

export async function generateDek() {
  // extractable: true para poder envolverla con wrapKey
  return crypto.subtle.generateKey(
    { name: 'AES-GCM', length: AES_LENGTH },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function wrapDek(dek, kek) {
  const iv = randomBytes(IV_BYTES);
  const wrapped = await crypto.subtle.wrapKey(
    'raw',
    dek,
    kek,
    { name: 'AES-GCM', iv }
  );
  return { iv: b64encode(iv), ct: b64encode(wrapped) };
}

export async function unwrapDek(wrapped, kek) {
  const iv = b64decode(wrapped.iv);
  const ct = b64decode(wrapped.ct);
  return crypto.subtle.unwrapKey(
    'raw',
    ct,
    kek,
    { name: 'AES-GCM', iv },
    { name: 'AES-GCM', length: AES_LENGTH },
    true,                       // extractable para poder re-envolver desde el mismo DEK
    ['encrypt', 'decrypt']
  );
}

// PRF de WebAuthn devuelve 32 bytes que importamos como AES-GCM directamente.
export async function importPrfKey(prfOutput) {
  const bytes = prfOutput instanceof Uint8Array ? prfOutput : new Uint8Array(prfOutput);
  return crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'AES-GCM', length: AES_LENGTH },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

// ====== Cifrado/descifrado de payloads JSON ======

export async function encryptJson(obj, dek) {
  const iv = randomBytes(IV_BYTES);
  const data = enc.encode(JSON.stringify(obj));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    dek,
    data
  );
  return { iv: b64encode(iv), ct: b64encode(ct) };
}

export async function decryptJson(blob, dek) {
  const iv = b64decode(blob.iv);
  const ct = b64decode(blob.ct);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    dek,
    ct
  );
  return JSON.parse(dec.decode(plain));
}

// ====== Persistencia en memoria del DEK ======

export async function exportDekToBytes(dek) {
  const raw = await crypto.subtle.exportKey('raw', dek);
  return new Uint8Array(raw);
}

export async function importDekFromBytes(bytes) {
  return crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'AES-GCM', length: AES_LENGTH },
    true,
    ['encrypt', 'decrypt']
  );
}

// ====== Utilidades para registro/uso de passkeys ======

export function newKdfSalt() { return randomBytes(SALT_BYTES); }
export function newPrfSalt() { return randomBytes(PRF_SALT_BYTES); }
