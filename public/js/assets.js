// Gestión de activos (tickers/símbolos): añadir y eliminar desde el menú.
//
// Los activos viven en `ASSETS` (constants.js) y se guardan cifrados E2E en el
// blob del servidor (campo `assets`). Antes de PERSISTIR un alta o una baja se
// reverifica la contraseña de la app server-side (/api/verify-password) como
// medida de seguridad adicional sobre la sesión ya iniciada.

import { ASSETS, ASSET_PALETTE, setAssets } from './constants.js';
import { txs, prices, priceMeta } from './state.js';
import { apiCall } from './api.js';
import { scheduleSave } from './sync.js';
import { renderDashboard } from './dashboard.js';
import { renderHistory } from './history.js';
import { renderFees } from './fees.js';
import { renderPriceUpdater, refreshAllPrices } from './prices.js';
import { closeSideMenu } from './theme.js';

// ============ SELECT DEL FORMULARIO "OPERAR" ============

// Rellena los <select> del formulario "Operar" con los activos actuales,
// preservando la selección previa si el activo sigue existiendo.
export function renderAssetOptions() {
  const sel = document.getElementById('txAsset');
  const targetSel = document.getElementById('txTargetAsset');
  const entries = Object.entries(ASSETS);
  const optionsHtml = entries
    .map(([k, a]) => `<option value="${k}">${escapeHtml(a.name)} · ${escapeHtml(a.platform || '')}</option>`)
    .join('');

  if (sel) {
    const prev = sel.value;
    sel.innerHTML = optionsHtml;
    if (prev && ASSETS[prev]) sel.value = prev;
  }

  if (targetSel) {
    const prev = targetSel.value;
    targetSel.innerHTML = optionsHtml;
    if (prev && ASSETS[prev] && prev !== sel?.value) {
      targetSel.value = prev;
    } else {
      // Intentar seleccionar un activo diferente al origen por defecto
      const different = entries.find(([k]) => k !== sel?.value);
      if (different) targetSel.value = different[0];
    }
  }
}

// ============ MODAL DE CONTRASEÑA (reutilizable) ============

let pwResolve = null;

// Espera la próxima acción del usuario (confirmar → texto, cancelar → null) sin
// tocar el DOM. Útil para reintentos sin borrar el mensaje de error visible.
function waitForPwInput() {
  return new Promise(resolve => { pwResolve = resolve; });
}

// Muestra el cuadro de diálogo de contraseña (reseteando input y error) y espera.
function askPassword(message) {
  const modal = document.getElementById('pwModal');
  const input = document.getElementById('pwModalInput');
  const err = document.getElementById('pwModalError');
  const msg = document.getElementById('pwModalMessage');
  if (!modal || !input) return Promise.resolve(null);

  msg.textContent = message || 'Introduce la contraseña de la app para confirmar.';
  err.textContent = '';
  input.value = '';
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  setTimeout(() => input.focus(), 60);

  return waitForPwInput();
}

function closePwModal(value) {
  const modal = document.getElementById('pwModal');
  if (modal) {
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }
  const r = pwResolve;
  pwResolve = null;
  if (r) r(value);
}

function pwError(text) {
  const err = document.getElementById('pwModalError');
  if (err) err.textContent = text;
}

function setPwBtnBusy(busy) {
  const btn = document.getElementById('pwModalConfirm');
  if (!btn) return;
  btn.disabled = busy;
  btn.textContent = busy ? 'Verificando…' : 'Confirmar';
}

// Pide la contraseña y la reverifica contra el servidor. Devuelve true si es
// correcta, false si el usuario cancela. Reintenta in-situ mientras sea errónea.
async function confirmWithPassword(message) {
  let pw = await askPassword(message);
  while (true) {
    if (pw === null) { closePwModal(null); return false; }   // cancelado
    if (!pw) { pw = await waitForPwInput(); continue; }       // vacío → reintentar
    setPwBtnBusy(true);
    try {
      await apiCall('/verify-password', {
        method: 'POST',
        body: JSON.stringify({ password: pw }),
      });
      setPwBtnBusy(false);
      closePwModal(pw);                                       // correcta → cerrar
      return true;
    } catch (e) {
      // Contraseña incorrecta (403) o rate-limit (429): mantener el modal abierto.
      setPwBtnBusy(false);
      pwError(e.message || 'No se pudo verificar la contraseña');
      const inp = document.getElementById('pwModalInput');
      if (inp) { inp.value = ''; inp.focus(); }
      pw = await waitForPwInput();
      continue;
    }
  }
}

// ============ MODAL DE GESTIÓN DE ACTIVOS ============

export function openAssetsModal() {
  const modal = document.getElementById('assetsModal');
  if (!modal) return;
  renderAssetsManageList();
  resetAddForm();
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

function closeAssetsModal() {
  const modal = document.getElementById('assetsModal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

function txCountFor(key) {
  return txs.filter(t => t.asset === key || t.fromAsset === key || t.toAsset === key).length;
}

function renderAssetsManageList() {
  const wrap = document.getElementById('assetsManageList');
  if (!wrap) return;
  const entries = Object.entries(ASSETS);
  wrap.innerHTML = entries.map(([k, a]) => {
    const n = txCountFor(k);
    const sourceLabel = a.api?.source === 'manual' || !a.api?.source
      ? 'precio manual'
      : `${a.api.source}: ${escapeHtml(a.api.id || '')}`;
    const iconStyle = a.icon ? '' : ` style="background:${a.color || '#555'};color:#fff"`;
    const lock = n > 0
      ? `<span class="asset-row-lock mono" title="Tiene ${n} movimiento(s)">${n} mov.</span>`
      : `<button class="asset-row-del" data-asset="${k}" aria-label="Eliminar ${escapeHtml(k)}">×</button>`;
    return `
      <div class="asset-row">
        <div class="asset-icon ${a.icon || ''}"${iconStyle}>${escapeHtml(a.short || k)}</div>
        <div class="asset-row-info">
          <div class="asset-row-name">${escapeHtml(a.name)} <span class="asset-row-key mono">${escapeHtml(k)}</span></div>
          <div class="asset-row-meta mono">${escapeHtml(a.platform || '—')} · ${sourceLabel}</div>
        </div>
        ${lock}
      </div>`;
  }).join('');

  wrap.querySelectorAll('.asset-row-del').forEach(btn => {
    btn.addEventListener('click', () => handleDeleteAsset(btn.dataset.asset));
  });
}

function resetAddForm() {
  ['naSymbol', 'naName', 'naId'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const plat = document.getElementById('naPlatform');
  if (plat) plat.value = 'Binance';
  const src = document.getElementById('naSource');
  if (src) src.value = 'coingecko';
  updateIdFieldVisibility();
  setAddStatus('');
}

function updateIdFieldVisibility() {
  const src = document.getElementById('naSource');
  const row = document.getElementById('naIdRow');
  const hint = document.getElementById('naIdHint');
  if (!src || !row) return;
  const isManual = src.value === 'manual';
  row.style.display = isManual ? 'none' : 'block';
  if (hint) {
    hint.textContent = src.value === 'coingecko'
      ? 'ID de CoinGecko (ej. "solana", "bitcoin").'
      : 'Símbolo de Yahoo Finance (ej. "MWRD.PA", "AAPL").';
  }
}

function setAddStatus(text, isError = false) {
  const el = document.getElementById('naStatus');
  if (!el) return;
  el.textContent = text;
  el.className = 'na-status' + (isError ? ' error' : '');
}

function pickColor() {
  const used = new Set(Object.values(ASSETS).map(a => (a.color || '').toLowerCase()));
  const free = ASSET_PALETTE.find(c => !used.has(c.toLowerCase()));
  return free || ASSET_PALETTE[Object.keys(ASSETS).length % ASSET_PALETTE.length];
}

async function handleAddAsset() {
  const symbolRaw = (document.getElementById('naSymbol').value || '').trim().toUpperCase();
  const name = (document.getElementById('naName').value || '').trim();
  const platform = (document.getElementById('naPlatform').value || '').trim() || '—';
  const source = document.getElementById('naSource').value;
  const apiId = (document.getElementById('naId').value || '').trim();

  // Validación
  if (!/^[A-Z0-9]{1,12}$/.test(symbolRaw)) {
    setAddStatus('El símbolo debe tener 1–12 caracteres (letras o números).', true);
    return;
  }
  if (ASSETS[symbolRaw]) {
    setAddStatus(`El símbolo "${symbolRaw}" ya existe.`, true);
    return;
  }
  if (!name) {
    setAddStatus('Indica el nombre del activo.', true);
    return;
  }
  if (source !== 'manual' && !apiId) {
    setAddStatus('Indica el ID/símbolo para obtener el precio automático.', true);
    return;
  }

  const newAsset = {
    name,
    platform,
    icon: '',                                  // sin clase: se pinta con color inline
    short: symbolRaw.slice(0, 4),
    color: pickColor(),
    api: source === 'manual' ? { source: 'manual', id: '' } : { source, id: apiId },
  };

  // Gate de seguridad: reverificar contraseña antes de persistir.
  const ok = await confirmWithPassword(`Confirma con tu contraseña para añadir "${symbolRaw}".`);
  if (!ok) { setAddStatus('Cancelado.'); return; }

  setAssets({ ...ASSETS, [symbolRaw]: newAsset });
  scheduleSave();

  renderAssetsManageList();
  renderAssetOptions();
  resetAddForm();
  setAddStatus(`✓ "${symbolRaw}" añadido.`);
  renderDashboard();
  renderPriceUpdater();
  renderHistory();
  renderFees();
  // Intentar traer su precio si tiene fuente automática.
  if (source !== 'manual') refreshAllPrices(true);
}

async function handleDeleteAsset(key) {
  if (!ASSETS[key]) return;
  const n = txCountFor(key);
  if (n > 0) {
    alert(`No puedes eliminar "${key}": tiene ${n} movimiento(s) registrados.\n\nElimina primero esos movimientos desde el Historial.`);
    return;
  }

  const ok = await confirmWithPassword(`Confirma con tu contraseña para eliminar "${key}".`);
  if (!ok) return;

  const next = { ...ASSETS };
  delete next[key];
  setAssets(next);
  delete prices[key];
  delete priceMeta[key];
  scheduleSave();

  renderAssetsManageList();
  renderAssetOptions();
  renderDashboard();
  renderPriceUpdater();
  renderHistory();
  renderFees();
}

// ============ SETUP (una vez al iniciar la app) ============

export function setupAssetsModal() {
  // Abrir desde el menú lateral
  const menuBtn = document.getElementById('menuAssetsBtn');
  if (menuBtn) {
    menuBtn.addEventListener('click', () => {
      closeSideMenu();
      openAssetsModal();
    });
  }

  document.getElementById('assetsModalClose')?.addEventListener('click', closeAssetsModal);
  document.getElementById('naSource')?.addEventListener('change', updateIdFieldVisibility);
  document.getElementById('naAddBtn')?.addEventListener('click', handleAddAsset);

  // Modal de contraseña
  document.getElementById('pwModalConfirm')?.addEventListener('click', () => {
    const r = pwResolve;
    if (r) r(document.getElementById('pwModalInput').value);
  });
  document.getElementById('pwModalCancel')?.addEventListener('click', () => closePwModal(null));
  document.getElementById('pwModalInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const r = pwResolve;
      if (r) r(document.getElementById('pwModalInput').value);
    } else if (e.key === 'Escape') {
      closePwModal(null);
    }
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
