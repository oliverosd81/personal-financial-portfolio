// Sincronización con el backend cifrada extremo-a-extremo.
// El servidor sólo ve ciphertext; el descifrado ocurre en el cliente con el DEK
// cargado en memoria tras login (password o passkey).

import { SAVE_DEBOUNCE_MS, STORAGE_LEGACY, STORAGE_MIGRATED, ASSETS } from './constants.js';
import { txs, prices, priceMeta, fxCache, histPrices, dek, setDek } from './state.js';
import { apiCall } from './api.js';
import {
  encryptJson, decryptJson, generateDek, deriveKekFromPassword, wrapDek,
  randomBytes, b64encode, KDF_ITERATIONS,
} from './crypto.js';

let pendingSave = null;
let saveDebounceTimer = null;
let lastSavedAt = null;

let syncSeq = 0;

export function showSync(text, state = '') {
  const el = document.getElementById('syncIndicator');
  document.getElementById('syncText').textContent = text;
  el.className = 'sync-indicator ' + state;
  el.style.display = 'block';
  // Auto-ocultar los estados terminales. Antes 'error' se quedaba fijo para
  // siempre; aunque ahora el chip no captura toques (pointer-events:none), lo
  // ocultamos para no dejar un aviso obsoleto en pantalla. El contador evita
  // que un timeout viejo oculte un mensaje más reciente.
  const seq = ++syncSeq;
  const hideAfter = state === 'ok' ? 1500 : state === 'error' ? 4000 : 0;
  if (hideAfter) {
    setTimeout(() => {
      if (seq === syncSeq) el.style.display = 'none';
    }, hideAfter);
  }
}

export function hideSync() {
  document.getElementById('syncIndicator').style.display = 'none';
}

export function scheduleSave() {
  if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
  saveDebounceTimer = setTimeout(() => doSave(), SAVE_DEBOUNCE_MS);
}

async function doSave() {
  if (pendingSave) {
    await pendingSave;
    return scheduleSave();
  }
  if (!dek) {
    console.warn('doSave: DEK no disponible, abortando');
    showSync('Sesión expirada', 'error');
    return;
  }
  showSync('Guardando...', '');
  pendingSave = (async () => {
    try {
      const blob = await encryptJson({ txs, prices, priceMeta, fxCache, histPrices, assets: ASSETS }, dek);
      const res = await apiCall('/data-save', {
        method: 'POST',
        body: JSON.stringify({ encIv: blob.iv, encCiphertext: blob.ct }),
      });
      lastSavedAt = res.updatedAt;
      showSync('Guardado', 'ok');
    } catch (err) {
      showSync('Error al guardar', 'error');
      console.error('Save failed:', err);
    } finally {
      pendingSave = null;
    }
  })();
  await pendingSave;
}

// Descifra el blob recibido del servidor usando el DEK cargado.
// Devuelve {txs, prices, priceMeta, fxCache}.
export async function decryptServerBlob({ encIv, encCiphertext }) {
  if (!dek) throw new Error('DEK no cargado');
  if (!encIv || !encCiphertext) {
    return { txs: [], prices: {}, priceMeta: {}, fxCache: {} };
  }
  return decryptJson({ iv: encIv, ct: encCiphertext }, dek);
}

// Bootstrap: convierte una cuenta legacy (datos en claro en el servidor) a
// formato cifrado. Genera DEK + KEK desde la contraseña y guarda todo cifrado.
export async function bootstrapEncryption(password, legacyData) {
  const salt = randomBytes(16);
  const kek = await deriveKekFromPassword(password, salt, KDF_ITERATIONS);
  const newDek = await generateDek();
  await setDek(newDek);

  const wrappedDekPw = await wrapDek(newDek, kek);
  const blob = await encryptJson(legacyData || { txs: [], prices: {}, priceMeta: {}, fxCache: {} }, newDek);

  await apiCall('/data-save', {
    method: 'POST',
    body: JSON.stringify({
      kdfSalt: b64encode(salt),
      kdfIterations: KDF_ITERATIONS,
      wrappedDekPw,
      encIv: blob.iv,
      encCiphertext: blob.ct,
    }),
  });
}

// Migración de localStorage (versión legacy de la app pre-servidor).
// Sólo se ejecuta tras bootstrap: ya tenemos DEK y servidor cifrado.
export async function maybeMigrateLocalData(serverData) {
  const hasServerData = serverData && (
    (serverData.txs && serverData.txs.length > 0) ||
    Object.keys(serverData.prices || {}).length > 0
  );

  const localTxs = JSON.parse(localStorage.getItem(STORAGE_LEGACY.txs) || '[]');
  const localPrices = JSON.parse(localStorage.getItem(STORAGE_LEGACY.prices) || '{}');
  const localMeta = JSON.parse(localStorage.getItem(STORAGE_LEGACY.priceMeta) || '{}');
  const localFx = JSON.parse(localStorage.getItem(STORAGE_LEGACY.fxCache) || '{}');

  const hasLocalData = localTxs.length > 0 || Object.keys(localPrices).length > 0;
  if (!hasLocalData || hasServerData) return serverData;

  const ok = confirm(
    `Se han detectado ${localTxs.length} movimientos guardados localmente.\n\n` +
    '¿Quieres migrarlos al servidor cifrado? (Recomendado)'
  );
  if (!ok) return serverData;

  showSync('Migrando datos...', '');
  try {
    if (!dek) throw new Error('DEK no disponible');
    const payload = { txs: localTxs, prices: localPrices, priceMeta: localMeta, fxCache: localFx };
    const blob = await encryptJson(payload, dek);
    await apiCall('/data-save', {
      method: 'POST',
      body: JSON.stringify({ encIv: blob.iv, encCiphertext: blob.ct }),
    });
    localStorage.setItem(STORAGE_MIGRATED, '1');
    showSync('Migración OK', 'ok');
    return payload;
  } catch (err) {
    showSync('Error en migración', 'error');
    alert('No se pudieron migrar los datos: ' + err.message + '\nLos datos locales NO se han borrado.');
    return serverData;
  }
}
