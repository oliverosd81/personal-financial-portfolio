// Sincronización con el backend: indicador de UI, debounce de guardado y migración.

import { SAVE_DEBOUNCE_MS, STORAGE_LEGACY, STORAGE_MIGRATED } from './constants.js';
import { txs, prices, priceMeta, fxCache } from './state.js';
import { apiCall } from './api.js';

let pendingSave = null;
let saveDebounceTimer = null;
let lastSavedAt = null;

export function showSync(text, state = '') {
  const el = document.getElementById('syncIndicator');
  document.getElementById('syncText').textContent = text;
  el.className = 'sync-indicator ' + state;
  el.style.display = 'block';
  if (state === 'ok') {
    setTimeout(() => { el.style.display = 'none'; }, 1500);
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
    // Si ya hay un save en curso, esperar y reintentar al final
    await pendingSave;
    return scheduleSave();
  }
  showSync('Guardando...', '');
  pendingSave = (async () => {
    try {
      const res = await apiCall('/data-save', {
        method: 'POST',
        body: JSON.stringify({ txs, prices, priceMeta, fxCache }),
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

export async function loadFromServer() {
  showSync('Cargando datos...', '');
  try {
    const data = await apiCall('/data-get');
    hideSync();
    return data;
  } catch (err) {
    showSync('Error al cargar', 'error');
    throw err;
  }
}

// Si hay datos en localStorage Y el servidor está vacío, migrar.
// Devuelve los datos finales a usar (migrados o los originales del servidor).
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
    '¿Quieres migrarlos al servidor? (Recomendado)'
  );
  if (!ok) return serverData;

  showSync('Migrando datos...', '');
  try {
    const payload = { txs: localTxs, prices: localPrices, priceMeta: localMeta, fxCache: localFx };
    await apiCall('/data-save', { method: 'POST', body: JSON.stringify(payload) });
    localStorage.setItem(STORAGE_MIGRATED, '1');
    showSync('Migración OK', 'ok');
    return payload;
  } catch (err) {
    showSync('Error en migración', 'error');
    alert('No se pudieron migrar los datos: ' + err.message + '\nLos datos locales NO se han borrado.');
    return serverData;
  }
}
