// Sugerencia "Instalar como app" en iOS Safari (cuando aún no se ha instalado).

import { STORAGE_HINT } from './constants.js';

export function dismissHint() {
  localStorage.setItem(STORAGE_HINT, '1');
  document.getElementById('installHint').style.display = 'none';
}

export function maybeShowHint() {
  const isStandalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  const dismissed = localStorage.getItem(STORAGE_HINT);
  const isiOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (!isStandalone && !dismissed && isiOS) {
    document.getElementById('installHint').style.display = 'block';
  }
}
