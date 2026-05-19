// Punto de entrada. Orquesta auth, hidratación de estado, renderizado y listeners.

import { TOKEN_KEY, API_BASE, REFRESH_INTERVAL_MS } from './constants.js';
import { authToken, setAuthToken, hydrateFromServer, priceMeta } from './state.js';
import { showLogin, showApp, clearToken, isTokenValid } from './auth.js';
import { loadFromServer, maybeMigrateLocalData } from './sync.js';
import { renderDashboard } from './dashboard.js';
import { renderFees } from './fees.js';
import { renderHistory } from './history.js';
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
import { dismissHint, maybeShowHint } from './install-hint.js';
import { initTheme, setupMenu, closeSideMenu } from './theme.js';
import { setupChartModal } from './chart-modal.js';

// ============ INIT ============
function initApp() {
  setToday();
  renderPriceUpdater();
  renderDashboard();
  renderHistory();
  renderFees();
  updateFormUI();

  // Listeners del formulario y de los filtros
  setupFormListeners();
  setupFilterListeners(renderDashboard);

  // Menú lateral + toggle de tema
  setupMenu();

  // Botón "Actualizar precios" del menú
  setupMenuRefresh();

  // Modal de gráfico ampliado
  setupChartModal();

  // Auto-refresh de precios
  refreshAllPrices(true);
  startAutoRefresh();

  // Refresh al volver a primer plano
  document.addEventListener('visibilitychange', onVisibilityChange);

  // Edad de precios cada minuto
  setInterval(() => {
    if (!isAutoRefreshing()) updateRefreshUI('refresh-text');
  }, 60000);
}

function setupMenuRefresh() {
  const btn = document.getElementById('menuRefreshBtn');
  const hint = document.getElementById('menuRefreshHint');
  const icon = document.getElementById('menuRefreshIcon');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    if (isAutoRefreshing()) return;
    closeSideMenu();
    // Pequeño feedback en el propio item por si el usuario reabre el menú durante la carga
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

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    // Si el token expiró mientras la app estaba en background → re-login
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

// ============ LOGIN FLOW ============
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

    let serverData = await loadFromServer();
    serverData = await maybeMigrateLocalData(serverData);
    hydrateFromServer(serverData);

    initApp();
    showApp();
  } catch (err) {
    errEl.textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar';
  }
}

// ============ AUTO-LOGIN AL ARRANCAR ============
// Política: cada vez que se abra la app pedir contraseña.
// Como sessionStorage se borra al cerrar Safari/PWA, el simple hecho de
// arrancar fresco fuerza re-login. Si hay token persistente (recarga sin
// cerrar app), validamos su edad: si > 1h, forzamos login.
async function tryAutoLogin() {
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (!token || !isTokenValid(token)) {
    if (token) sessionStorage.removeItem(TOKEN_KEY);
    showLogin();
    return;
  }
  setAuthToken(token);
  try {
    let serverData = await loadFromServer();
    serverData = await maybeMigrateLocalData(serverData);
    hydrateFromServer(serverData);
    initApp();
    showApp();
  } catch {
    clearToken();
    showLogin();
  }
}

// ============ NAVIGATION (tabs) ============
function setupTabNav() {
  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('view-' + btn.dataset.view).classList.add('active');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

// ============ EXPOSE INLINE HANDLERS ============
// Los botones del HTML siguen usando `onclick="..."` por simplicidad —
// exponemos aquí las funciones que necesitan estar disponibles globalmente.
function exposeInlineHandlers() {
  window.dismissHint = dismissHint;
  window.toggleFilterPanel = toggleFilterPanel;
  window.refreshAllPrices = refreshAllPrices;
  window.resetFilters = () => resetFilters(renderDashboard);
  window.addTx = addTx;
  window.savePrices = savePrices;
}

// ============ BOOTSTRAP ============
initTheme();
setupTabNav();
exposeInlineHandlers();
document.getElementById('loginForm').addEventListener('submit', handleLogin);
setTimeout(() => maybeShowHint(), 1000);
tryAutoLogin();
