// Gestiona el tema (oscuro/claro) y el menú lateral tipo sandwich.
// El tema se persiste en localStorage y se aplica antes del render
// para evitar parpadeos. Por defecto: oscuro.

const STORAGE_THEME = 'portfolio_theme_v1';

function getStoredTheme() {
  try {
    return localStorage.getItem(STORAGE_THEME);
  } catch {
    return null;
  }
}

function storeTheme(theme) {
  try {
    localStorage.setItem(STORAGE_THEME, theme);
  } catch {
    /* ignore */
  }
}

function applyTheme(theme) {
  const isLight = theme === 'light';
  document.documentElement.classList.toggle('theme-light', isLight);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isLight ? '#f5f5f5' : '#0a0a0a');
  const toggle = document.getElementById('themeToggle');
  if (toggle) toggle.checked = !isLight;
  const hint = document.getElementById('themeHint');
  if (hint) hint.textContent = isLight ? 'Apariencia clara' : 'Apariencia oscura';
}

export function initTheme() {
  const stored = getStoredTheme();
  applyTheme(stored === 'light' ? 'light' : 'dark');
}

export function setupMenu() {
  const btn = document.getElementById('menuBtn');
  const overlay = document.getElementById('menuOverlay');
  const menu = document.getElementById('sideMenu');
  const closeBtn = document.getElementById('menuCloseBtn');
  const toggle = document.getElementById('themeToggle');
  if (!btn || !menu || !overlay) return;

  // Reaplicar tema con el toggle ya presente en el DOM
  initTheme();

  const open = () => {
    menu.classList.add('open');
    overlay.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    menu.setAttribute('aria-hidden', 'false');
  };
  const close = () => {
    menu.classList.remove('open');
    overlay.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    menu.setAttribute('aria-hidden', 'true');
  };

  btn.addEventListener('click', () => {
    menu.classList.contains('open') ? close() : open();
  });
  overlay.addEventListener('click', close);
  if (closeBtn) closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu.classList.contains('open')) close();
  });

  if (toggle) {
    toggle.addEventListener('change', () => {
      const next = toggle.checked ? 'dark' : 'light';
      storeTheme(next);
      applyTheme(next);
    });
  }
}
