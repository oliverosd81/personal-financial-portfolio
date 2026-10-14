// Punto de entrada. Orquesta auth, hidratación de estado, renderizado y listeners.

import { TOKEN_KEY, API_BASE, REFRESH_INTERVAL_MS } from './constants.js';
import {
  authToken, setAuthToken, hydrateFromServer, priceMeta,
  setDek, restoreDekFromSession, dek,
} from './state.js';
import { showLogin, showApp, clearToken, isTokenValid } from './auth.js';
import {
  decryptServerBlob, bootstrapEncryption, maybeMigrateLocalData,
  showSync, hideSync,
} from './sync.js';
import { apiCall } from './api.js';
import {
  deriveKekFromPassword, unwrapDek, b64decode,
} from './crypto.js';
import { isPasskeySupported, loginWithPasskey, registerPasskey, listPasskeys, deletePasskey } from './passkeys.js';
import { renderDashboard } from './dashboard.js';
import { renderFees } from './fees.js';
import { renderArchivedAssets } from './archived.js';
import { renderHistory, setupDeleteConfirm, setupHistoryFilters } from './history.js';
import {
  refreshAllPrices,
  startAutoRefresh,
  stopAutoRefresh,
  isAutoRefreshing,
  updateRefreshUI,
  renderPriceUpdater,
  savePrices,
} from './prices.js';
import {
  setToday,
  updateFormUI,
  setupFormListeners,
  addTx,
} from './form.js';
import {
  setupFilterListeners,
  resetFilters,
  toggleFilterPanel,
} from './filters.js';
import { renderAssetOptions, setupAssetsModal } from './assets.js';
import { dismissHint, maybeShowHint } from './install-hint.js';
import { initTheme, setupMenu, closeSideMenu } from './theme.js';
import { setupChartModal } from './chart-modal.js';

// ============ INIT ============
// initApp puede ejecutarse más de una vez por carga de página: p.ej. cuando el
// token JWT caduca (~1h), un guardado/refresh recibe 401, se muestra el login y
// el usuario vuelve a entrar SIN recargar. El render es idempotente, pero los
// listeners sobre elementos estáticos NO deben re-enlazarse: hacerlo duplica
// handlers y rompe los toggles (el botón de menú abriría y cerraría en el mismo
// tap, pareciendo que "deja de funcionar"). Por eso se enlazan una sola vez.
let listenersBound = false;

function initApp() {
  setToday();
  renderAssetOptions();
  renderPriceUpdater();
  renderDashboard();
  renderArchivedAssets();
  renderHistory();
  renderFees();
  updateFormUI();

  if (!listenersBound) {
    listenersBound = true;
    setupFormListeners();
    setupFilterListeners(renderDashboard);
    setupMenu();
    setupMenuRefresh();
    setupMenuPrices();
    setupMenuPasskey();
    setupMenuLogout();
    setupChartModal();
    setupDeleteConfirm();
    setupHistoryFilters();

    document.addEventListener('visibilitychange', onVisibilityChange);

    setInterval(() => {
      if (!isAutoRefreshing()) updateRefreshUI('refresh-text');
    }, 60000);
  }

  refreshAllPrices(true);
  startAutoRefresh();
}

function setupMenuRefresh() {
  const btn = document.getElementById('menuRefreshBtn');
  const hint = document.getElementById('menuRefreshHint');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    if (isAutoRefreshing()) return;
    closeSideMenu();
    btn.classList.add('loading');
    if (hint) hint.textContent = 'Actualizando…';
    try {
      await refreshAllPrices(false);
      if (hint) hint.textContent = 'Actualizado';
    } catch {
      if (hint) hint.textContent = 'Falló la actualización';
    } finally {
      btn.classList.remove('loading');
      setTimeout(() => {
        if (hint) hint.textContent = 'Forzar actualización ahora';
      }, 2200);
    }
  });
}

function setupMenuPrices() {
  const btn = document.getElementById('menuPricesBtn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    closeSideMenu();
    renderPriceUpdater();      // refrescar valores antes de mostrar
    showView('view-prices');
  });
}

function setupMenuPasskey() {
  const btn = document.getElementById('menuPasskeyBtn');
  const hint = document.getElementById('menuPasskeyHint');
  if (!btn) return;
  if (!isPasskeySupported()) {
    btn.disabled = true;
    if (hint) hint.textContent = 'No soportado en este dispositivo';
    return;
  }
  btn.addEventListener('click', () => {
    closeSideMenu();
    openPasskeysModal();
  });
}

// ============ PASSKEYS MODAL ============

function setupPasskeysModal() {
  document.getElementById('passkeysModalClose')?.addEventListener('click', closePasskeysModal);
  document.getElementById('passkeysRegisterBtn')?.addEventListener('click', handlePasskeyRegister);
}

function openPasskeysModal() {
  const modal = document.getElementById('passkeysModal');
  if (!modal) return;
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  renderPasskeysList();
}

function closePasskeysModal() {
  const modal = document.getElementById('passkeysModal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

async function renderPasskeysList() {
  const wrap = document.getElementById('passkeysManageList');
  if (!wrap) return;
  wrap.innerHTML = '<div class="passkey-loading mono">Cargando…</div>';
  try {
    const passkeys = await listPasskeys('Bearer ' + authToken);
    if (!passkeys.length) {
      wrap.innerHTML = '<div class="passkey-empty mono">No hay passkeys registradas.</div>';
      return;
    }
    wrap.innerHTML = passkeys.map(pk => {
      const credId = pk.credentialId || pk.credential_id;
      const createdRaw = pk.createdAt || pk.created_at;
      const lastUsedRaw = pk.lastUsedAt || pk.last_used_at;
      const created = createdRaw ? new Date(createdRaw).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
      const lastUsed = lastUsedRaw ? new Date(lastUsedRaw).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Nunca';
      return `
        <div class="passkey-row">
          <div class="passkey-row-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2"/>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
          </div>
          <div class="passkey-row-info">
            <div class="passkey-row-name">${escapeHtml(pk.name || 'Passkey')}</div>
            <div class="passkey-row-meta mono">Creada: ${created} · Último uso: ${lastUsed}</div>
          </div>
          <button class="asset-row-del passkey-del-btn" data-cred="${escapeHtml(credId)}" aria-label="Eliminar passkey">×</button>
        </div>`;
    }).join('');
    wrap.querySelectorAll('.passkey-del-btn').forEach(btn => {
      btn.addEventListener('click', () => handlePasskeyDelete(btn.dataset.cred));
    });
  } catch (err) {
    console.error('Error listing passkeys:', err);
    wrap.innerHTML = '<div class="passkey-empty mono">Error al cargar passkeys.</div>';
  }
}

async function handlePasskeyDelete(credentialId) {
  if (!credentialId || credentialId === 'undefined') {
    alert('Identificador de passkey no válido.');
    return;
  }
  if (!confirm('¿Eliminar esta passkey? Necesitarás tu contraseña para acceder si no tienes otra.')) return;
  const status = document.getElementById('passkeysStatus');
  try {
    if (status) { status.textContent = 'Eliminando…'; status.className = 'passkeys-status mono'; }
    await deletePasskey('Bearer ' + authToken, credentialId);
    if (status) { status.textContent = '✓ Passkey eliminada'; status.className = 'passkeys-status mono passkeys-ok'; }
    renderPasskeysList();
  } catch (err) {
    console.error(err);
    if (status) { status.textContent = 'Error: ' + err.message; status.className = 'passkeys-status mono passkeys-err'; }
  }
}

async function handlePasskeyRegister() {
  if (!dek) {
    alert('Inicia sesión primero.');
    return;
  }
  const status = document.getElementById('passkeysStatus');
  const btn = document.getElementById('passkeysRegisterBtn');
  try {
    if (btn) btn.disabled = true;
    if (status) { status.textContent = 'Esperando Face ID…'; status.className = 'passkeys-status mono'; }
    const name = prompt('Nombre para esta passkey (ej. "iPhone Daniel"):', 'iPhone') || 'Passkey';
    await registerPasskey({
      authHeader: 'Bearer ' + authToken,
      dek,
      name,
    });
    if (status) { status.textContent = '✓ Passkey registrada'; status.className = 'passkeys-status mono passkeys-ok'; }
    renderPasskeysList();
  } catch (err) {
    console.error(err);
    if (status) { status.textContent = 'Error: ' + err.message; status.className = 'passkeys-status mono passkeys-err'; }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

function setupMenuLogout() {
  const btn = document.getElementById('menuLogoutBtn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    closeSideMenu();
    stopAutoRefresh();
    clearToken();
    prepareLoginScreen();
    showLogin();
  });
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    if (authToken && !isTokenValid(authToken)) {
      clearToken();
      stopAutoRefresh();
      showLogin();
      return;
    }
    const updates = Object.values(priceMeta)
      .filter(m => m && m.updatedAt && m.source !== 'manual')
      .map(m => new Date(m.updatedAt).getTime());
    const newest = updates.length > 0 ? Math.max(...updates) : 0;
    if (Date.now() - newest > REFRESH_INTERVAL_MS) {
      refreshAllPrices(true);
    }
    startAutoRefresh();
  } else {
    stopAutoRefresh();
  }
}

// ============ LOGIN FLOWS ============

async function loadAndDecryptAfterLogin(loginResponse, password) {
  // loginResponse.crypto = { schemaVersion, kdfSalt, kdfIterations, wrappedDekPw, encIv, encCiphertext }
  // loginResponse.legacy = { txs, prices, priceMeta, fxCache }  (sólo si schemaVersion === 0)
  const cs = loginResponse.crypto;
  if (!cs || cs.schemaVersion === 0) {
    // Cuenta sin cifrar todavía → bootstrap
    showSync('Activando cifrado...', '');
    await bootstrapEncryption(password, loginResponse.legacy || null);
    hideSync();
    hydrateFromServer(loginResponse.legacy || {});
    return;
  }
  // Descifrar con password
  const saltBytes = b64decode(cs.kdfSalt);
  const kek = await deriveKekFromPassword(password, saltBytes, cs.kdfIterations);
  let newDek;
  try {
    newDek = await unwrapDek(cs.wrappedDekPw, kek);
  } catch (err) {
    throw new Error('No se pudo descifrar (¿contraseña cambiada?)');
  }
  await setDek(newDek);
  const data = await decryptServerBlob({ encIv: cs.encIv, encCiphertext: cs.encCiphertext });
  hydrateFromServer(data);
}

async function handleLogin(e) {
  e.preventDefault();
  const password = document.getElementById('loginPassword').value;
  const errEl = document.getElementById('loginError');
  const btn = document.getElementById('loginBtn');

  errEl.textContent = '';
  btn.disabled = true;
  btn.textContent = 'Verificando...';

  try {
    const res = await fetch(API_BASE + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error al iniciar sesión');

    setAuthToken(data.token);
    sessionStorage.setItem(TOKEN_KEY, data.token);

    await loadAndDecryptAfterLogin(data, password);
    // Migración localStorage (sólo si quedaban datos de la versión muy antigua)
    await maybeMigrateLocalData({ txs: [], prices: {} });

    initApp();
    showApp();
  } catch (err) {
    errEl.textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar';
  }
}

async function handlePasskeyLogin() {
  const errEl = document.getElementById('loginError');
  const btn = document.getElementById('passkeyLoginBtn');
  errEl.textContent = '';
  if (btn) { btn.disabled = true; btn.dataset.prevText = btn.textContent; btn.textContent = 'Esperando Face ID…'; }
  try {
    const { token, dek: pkDek, encIv, encCiphertext } = await loginWithPasskey();
    setAuthToken(token);
    sessionStorage.setItem(TOKEN_KEY, token);
    await setDek(pkDek);
    const data = await decryptServerBlob({ encIv, encCiphertext });
    hydrateFromServer(data);
    initApp();
    showApp();
  } catch (err) {
    errEl.textContent = err.message;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = btn.dataset.prevText || 'Entrar con Face ID'; }
  }
}

// ============ AUTO-LOGIN ============
async function tryAutoLogin() {
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (!token || !isTokenValid(token)) {
    if (token) sessionStorage.removeItem(TOKEN_KEY);
    await prepareLoginScreen();
    showLogin();
    return;
  }
  setAuthToken(token);
  // Necesitamos DEK para descifrar. Si no está en sessionStorage, forzamos re-login.
  const restored = await restoreDekFromSession();
  if (!restored) {
    clearToken();
    await prepareLoginScreen();
    showLogin();
    return;
  }
  try {
    const data = await apiCall('/data-get');
    if (data.schemaVersion === 0) {
      // No debería pasar si la sesión existe, pero por si acaso forzamos re-login.
      clearToken();
      await prepareLoginScreen();
      showLogin();
      return;
    }
    const decrypted = await decryptServerBlob({ encIv: data.encIv, encCiphertext: data.encCiphertext });
    hydrateFromServer(decrypted);
    initApp();
    showApp();
  } catch (err) {
    console.warn('auto-login failed:', err);
    clearToken();
    await prepareLoginScreen();
    showLogin();
  }
}

async function prepareLoginScreen() {
  // Mostrar/ocultar botón de passkey según soporte Y existencia de credenciales
  const btn = document.getElementById('passkeyLoginBtn');
  if (!btn) return;
  btn.style.display = 'none';
  if (!isPasskeySupported()) return;
  try {
    const res = await fetch(API_BASE + '/passkey-status', { cache: 'no-store' });
    if (!res.ok) return;
    const { hasPasskeys } = await res.json();
    if (hasPasskeys) btn.style.display = 'flex';
  } catch {
    // En caso de error de red dejamos el botón oculto: el password sigue funcionando.
  }
}

// ============ NAVIGATION (tabs) ============
// Activa una vista por id (p.ej. 'view-prices'). Sincroniza el estado activo del
// tab correspondiente si existe; las vistas accesibles sólo desde el menú (como
// "Editar precios", que ya no es un tab) dejan la barra de tabs sin resaltado.
function showView(viewId) {
  document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  const view = document.getElementById(viewId);
  if (view) view.classList.add('active');
  const tab = document.querySelector(`.tab[data-view="${viewId.replace('view-', '')}"]`);
  if (tab) tab.classList.add('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function setupTabNav() {
  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => showView('view-' + btn.dataset.view));
  });
}

// Reemplaza los antiguos onclick="..." del HTML por listeners explícitos —
// requisito para servir bajo una CSP estricta sin 'unsafe-inline' en script-src.
function setupActionButtons() {
  const bind = (id, handler) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', handler);
  };
  bind('hintCloseBtn', dismissHint);
  bind('filterBtn', toggleFilterPanel);
  bind('refreshBtn', () => refreshAllPrices(false));
  bind('filterResetBtn', () => resetFilters(renderDashboard));
  bind('submitTxBtn', addTx);
  bind('savePricesBtn', savePrices);
}

// ============ BOOTSTRAP ============
initTheme();
setupTabNav();
setupActionButtons();
setupAssetsModal();
setupPasskeysModal();
document.getElementById('loginForm').addEventListener('submit', handleLogin);
const passkeyBtn = document.getElementById('passkeyLoginBtn');
if (passkeyBtn) passkeyBtn.addEventListener('click', handlePasskeyLogin);
setTimeout(() => maybeShowHint(), 1000);
tryAutoLogin();
