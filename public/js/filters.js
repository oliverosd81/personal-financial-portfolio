// Estado y lógica de los filtros/orden de la vista Activos.
// El estado se persiste en localStorage (depende del dispositivo, no del servidor).

import { ASSETS, STORAGE_FILTERS } from './constants.js';

const DEFAULT_FILTERS = { sort: 'value', platform: 'all', pnl: 'all' };

let activeFilters = (() => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_FILTERS)) || { ...DEFAULT_FILTERS };
  } catch {
    return { ...DEFAULT_FILTERS };
  }
})();

export function getActiveFilters() {
  return activeFilters;
}

function persistFilters() {
  localStorage.setItem(STORAGE_FILTERS, JSON.stringify(activeFilters));
}

export function hasActiveFilters() {
  return activeFilters.platform !== 'all' || activeFilters.pnl !== 'all';
}

export function applyFiltersAndSort(positions) {
  let list = positions.slice();

  // Filtro por plataforma
  if (activeFilters.platform !== 'all') {
    list = list.filter(p => ASSETS[p.asset].platform === activeFilters.platform);
  }

  // Filtro por rendimiento (aplica a posiciones activas con precio o cerradas con P&L realizado)
  if (activeFilters.pnl === 'profit') {
    list = list.filter(p => p.isClosed ? p.realized > 0 : (p.hasMarketValue && p.pnl > 0));
  } else if (activeFilters.pnl === 'loss') {
    list = list.filter(p => p.isClosed ? p.realized < 0 : (p.hasMarketValue && p.pnl < 0));
  }

  // Ordenación
  const sorters = {
    value:    (a, b) => b.currentValue - a.currentValue,
    pnlPct:   (a, b) => {
      const aVal = a.isClosed ? a.closedPnlPct : (a.hasMarketValue ? a.pnlPct : -Infinity);
      const bVal = b.isClosed ? b.closedPnlPct : (b.hasMarketValue ? b.pnlPct : -Infinity);
      return bVal - aVal;
    },
    qty:      (a, b) => b.qty - a.qty,
    invested: (a, b) => b.invested - a.invested,
    alpha:    (a, b) => ASSETS[a.asset].name.localeCompare(ASSETS[b.asset].name),
  };
  list.sort(sorters[activeFilters.sort] || sorters.value);

  return list;
}

export function syncChipUI() {
  document.querySelectorAll('#sortChips .chip').forEach(c => {
    c.classList.toggle('active', c.dataset.sort === activeFilters.sort);
  });
  document.querySelectorAll('#platformChips .chip').forEach(c => {
    c.classList.toggle('active', c.dataset.platform === activeFilters.platform);
  });
  document.querySelectorAll('#pnlChips .chip').forEach(c => {
    c.classList.toggle('active', c.dataset.pnl === activeFilters.pnl);
  });
}

export function updateFilterButtonState() {
  const btn = document.getElementById('filterBtn');
  const status = document.getElementById('filterStatus');
  if (!btn || !status) return;

  let count = 0;
  if (activeFilters.platform !== 'all') count++;
  if (activeFilters.pnl !== 'all') count++;

  if (count > 0) {
    btn.classList.add('has-filters');
    status.textContent = count;
  } else {
    btn.classList.remove('has-filters');
    status.textContent = '';
  }
}

export function toggleFilterPanel() {
  const panel = document.getElementById('filterPanel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  if (panel.style.display === 'block') syncChipUI();
}

// Configura los listeners de los chips. `onChange` se invoca tras cada cambio
// para que el caller re-renderice el dashboard sin crear ciclos de imports.
export function setupFilterListeners(onChange) {
  const wireGroup = (selector, key) => {
    document.querySelectorAll(`${selector} .chip`).forEach(c => {
      c.addEventListener('click', () => {
        activeFilters[key] = c.dataset[key];
        persistFilters();
        syncChipUI();
        onChange();
      });
    });
  };
  wireGroup('#sortChips', 'sort');
  wireGroup('#platformChips', 'platform');
  wireGroup('#pnlChips', 'pnl');
}

export function resetFilters(onChange) {
  activeFilters = { ...DEFAULT_FILTERS };
  persistFilters();
  syncChipUI();
  if (typeof onChange === 'function') onChange();
}
