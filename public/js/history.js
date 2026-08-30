// Vista de Historial: lista de movimientos + filtros/orden + acción de borrado.

import { ASSETS, STORAGE_HISTORY_FILTERS } from './constants.js';
import { txs, setTxs } from './state.js';
import { buildFifoState } from './fifo.js';
import { txToEur } from './fx.js';
import { fmt } from './format.js';
import { scheduleSave } from './sync.js';
import { renderDashboard } from './dashboard.js';
import { renderFees } from './fees.js';

// ===== Estado de filtros del historial (persistido en localStorage) =====
const DEFAULT_HISTORY_FILTERS = { order: 'desc', type: 'all', asset: 'all', year: 'all', month: 'all', day: 'all' };

let histFilters = (() => {
  try {
    return { ...DEFAULT_HISTORY_FILTERS, ...(JSON.parse(localStorage.getItem(STORAGE_HISTORY_FILTERS)) || {}) };
  } catch {
    return { ...DEFAULT_HISTORY_FILTERS };
  }
})();

function persistHistFilters() {
  try { localStorage.setItem(STORAGE_HISTORY_FILTERS, JSON.stringify(histFilters)); } catch { /* ignore */ }
}

// Cuenta de filtros activos (el orden no cuenta, como en el panel del Dashboard).
function activeHistFilterCount() {
  let n = 0;
  if (histFilters.type !== 'all') n++;
  if (histFilters.asset !== 'all') n++;
  // Periodo en cascada: cuenta cada nivel sólo si su nivel padre está activo.
  if (histFilters.year !== 'all') n++;
  if (histFilters.year !== 'all' && histFilters.month !== 'all') n++;
  if (histFilters.year !== 'all' && histFilters.month !== 'all' && histFilters.day !== 'all') n++;
  return n;
}

// Aplica filtros + orden. No toca el cálculo FIFO (que usa el histórico completo).
function applyHistoryFilters(list) {
  // Periodo en cascada: el mes sólo aplica con un año elegido, y el día sólo
  // con un mes elegido. Así "junio" significa siempre "junio de <año>".
  const byYear = histFilters.year !== 'all';
  const byMonth = byYear && histFilters.month !== 'all';
  const byDay = byMonth && histFilters.day !== 'all';

  let out = list.filter(tx => {
    if (histFilters.type !== 'all' && tx.type !== histFilters.type) return false;
    if (histFilters.asset !== 'all') {
      if (tx.type === 'convert') {
        if (tx.fromAsset !== histFilters.asset && tx.toAsset !== histFilters.asset) return false;
      } else if (tx.asset !== histFilters.asset) {
        return false;
      }
    }
    const d = tx.date || '';
    if (byYear && d.slice(0, 4) !== histFilters.year) return false;
    if (byMonth && d.slice(5, 7) !== histFilters.month) return false;
    if (byDay && d.slice(8, 10) !== histFilters.day) return false;
    return true;
  });
  const dir = histFilters.order === 'asc' ? 1 : -1;
  out.sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    return (d !== 0 ? d : (a.id - b.id)) * dir;
  });
  return out;
}

export function renderHistory() {
  const list = document.getElementById('txList');
  const countEl = document.getElementById('txCount');
  populateHistoryFilterControls();
  updateHistoryFilterButtonState();

  if (txs.length === 0) {
    if (countEl) countEl.textContent = '0 registros';
    list.innerHTML = `
      <div class="empty">
        <div class="display">Sin movimientos</div>
        <p>Tus aportaciones y conversiones aparecerán aquí ordenadas por fecha.</p>
      </div>`;
    return;
  }

  // Pre-computar P&L de cada retiro y conversión vía FIFO por activo (sobre el histórico completo)
  const sellPnlMap = {};
  Object.keys(ASSETS).forEach(k => {
    const state = buildFifoState(k);
    state.withdrawals.forEach(w => {
      sellPnlMap[w.tx.id] = w;
    });
  });

  const sorted = applyHistoryFilters(txs);

  if (countEl) {
    countEl.textContent = sorted.length === txs.length
      ? `${txs.length} registro${txs.length === 1 ? '' : 's'}`
      : `${sorted.length} de ${txs.length}`;
  }

  if (sorted.length === 0) {
    list.innerHTML = `
      <div class="empty-filter">
        Ningún movimiento coincide con los filtros aplicados.<br>
        <button class="filter-reset" id="histEmptyReset" style="margin-top:10px;display:inline-block;width:auto;padding:6px 14px">Restablecer filtros</button>
      </div>`;
    document.getElementById('histEmptyReset')?.addEventListener('click', () => resetHistoryFilters());
    return;
  }

  list.innerHTML = sorted.map(tx => {
    const { eur, feeEur } = txToEur(tx);
    const dStr = new Date(tx.date).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
    const isUsd = tx.currency === 'USD';
    const originalAmount = tx.amount != null ? tx.amount : (tx.eur != null ? tx.eur : tx.qty * tx.price);
    const symbol = isUsd ? '$' : '€';

    if (tx.type === 'convert') {
      const fromMeta = ASSETS[tx.fromAsset] || { name: tx.fromAsset, short: tx.fromAsset, color: '#888' };
      const toMeta = ASSETS[tx.toAsset] || { name: tx.toAsset, short: tx.toAsset, color: '#888' };
      const typeBadge = `<span style="color:var(--accent);font-weight:600;font-size:10px;letter-spacing:0.1em;text-transform:uppercase">CONVERSIÓN</span>`;

      const parts = [
        `${fmt(tx.fromQty, 8)} ${fromMeta.short} → ${fmt(tx.toQty, 8)} ${toMeta.short}`
      ];
      if (feeEur > 0) parts.push(`comisión €${fmt(feeEur)}`);
      if (isUsd) parts.push(`tasa ${fmt(tx.fxRate, 4)}`);
      const detail = parts.join(' · ');

      let pnlLine = '';
      if (sellPnlMap[tx.id]) {
        const w = sellPnlMap[tx.id];
        const profit = w.pnl >= 0;
        pnlLine = `<div class="tx-pnl ${profit ? 'up' : 'down'}">P&L (${fromMeta.short}) ${profit ? '+' : '−'}€${fmt(Math.abs(w.pnl))}</div>`;
      }

      const amountDisplay = isUsd
        ? `<div class="a" style="color:var(--text)">€${fmt(eur)}</div><div class="u">${symbol}${fmt(originalAmount)}</div>`
        : `<div class="a" style="color:var(--text)">€${fmt(eur)}</div>`;

      return `
        <div class="tx tx-convert">
          <div class="asset-icon" style="margin-right:12px;background:linear-gradient(135deg, ${fromMeta.color || '#627eea'}, ${toMeta.color || '#f3ba2f'});color:#fff;font-size:12px;font-weight:700">⇄</div>
          <div class="tx-info" style="flex:1">
            <div class="tx-asset">${fromMeta.name} → ${toMeta.name} · ${typeBadge}${isUsd ? ' <span style="color:var(--text-muted);font-weight:400;font-size:11px">USD</span>' : ''}</div>
            <div class="tx-date">${dStr.toUpperCase()} · ${detail}</div>
            ${pnlLine}
          </div>
          <div class="tx-amount">
            ${amountDisplay}
          </div>
          <button class="tx-delete" data-tx-id="${tx.id}" aria-label="Eliminar movimiento">×</button>
        </div>`;
    }

    const meta = ASSETS[tx.asset] || { name: tx.asset, short: tx.asset, color: '#888' };
    const isSell = tx.type === 'sell';

    const parts = [];
    if (tx.qty > 0) parts.push(`${fmt(tx.qty, 8)} ${meta.short}`);
    if (feeEur > 0) parts.push(`comisión €${fmt(feeEur)}`);
    if (isUsd) parts.push(`tasa ${fmt(tx.fxRate, 4)}`);
    const detail = parts.length > 0 ? parts.join(' · ') : 'movimiento';

    const typeBadge = isSell
      ? `<span style="color:var(--red);font-weight:600;font-size:10px;letter-spacing:0.1em;text-transform:uppercase">RETIRO</span>`
      : `<span style="color:var(--green);font-weight:600;font-size:10px;letter-spacing:0.1em;text-transform:uppercase">APORT.</span>`;

    let pnlLine = '';
    if (isSell && sellPnlMap[tx.id]) {
      const w = sellPnlMap[tx.id];
      const profit = w.pnl >= 0;
      pnlLine = `<div class="tx-pnl ${profit ? 'up' : 'down'}">P&L ${profit ? '+' : '−'}€${fmt(Math.abs(w.pnl))}</div>`;
    }

    const amountSign = isSell ? '+' : '−';
    const amountColor = isSell ? 'var(--green)' : 'var(--text)';
    const amountDisplay = isUsd
      ? `<div class="a" style="color:${amountColor}">${amountSign}€${fmt(eur)}</div><div class="u">${symbol}${fmt(originalAmount)}</div>`
      : `<div class="a" style="color:${amountColor}">${amountSign}€${fmt(eur)}</div>`;

    return `
      <div class="tx ${isSell ? 'tx-sell' : ''}">
        <div class="asset-icon ${meta.icon || ''}" style="margin-right:12px${meta.icon ? '' : `;background:${meta.color};color:#fff`}">${meta.short}</div>
        <div class="tx-info" style="flex:1">
          <div class="tx-asset">${meta.name} · ${typeBadge}${isUsd ? ' <span style="color:var(--text-muted);font-weight:400;font-size:11px">USD</span>' : ''}</div>
          <div class="tx-date">${dStr.toUpperCase()} · ${detail}</div>
          ${pnlLine}
        </div>
        <div class="tx-amount">
          ${amountDisplay}
        </div>
        <button class="tx-delete" data-tx-id="${tx.id}" aria-label="Eliminar movimiento">×</button>
      </div>`;
  }).join('');

  // Event delegation: un solo listener para todos los botones de borrado
  list.querySelectorAll('.tx-delete').forEach(btn => {
    btn.addEventListener('click', () => deleteTx(Number(btn.dataset.txId)));
  });
}

// ===== Controles del panel de filtros =====

// Rellena los controles que dependen de los datos: chips de activo, años y días
// presentes en el histórico. Conserva la selección actual si sigue disponible.
function populateHistoryFilterControls() {
  // Chips de activo (Todos + un chip por activo existente)
  const assetWrap = document.getElementById('histAssetChips');
  if (assetWrap) {
    const chips = [`<button class="chip" data-asset="all">Todos</button>`]
      .concat(Object.entries(ASSETS).map(([k, a]) =>
        `<button class="chip" data-asset="${k}">${escapeAttr(a.short || k)}</button>`));
    assetWrap.innerHTML = chips.join('');
  }

  // Select de años (Todos + años presentes, descendente)
  const yearSel = document.getElementById('histYear');
  if (yearSel) {
    const years = [...new Set(txs.map(t => (t.date || '').slice(0, 4)).filter(Boolean))].sort((a, b) => b.localeCompare(a));
    yearSel.innerHTML = `<option value="all">Año</option>` + years.map(y => `<option value="${y}">${y}</option>`).join('');
  }

  // Select de días (Todos + 01..31)
  const daySel = document.getElementById('histDay');
  if (daySel && daySel.options.length <= 1) {
    let opts = `<option value="all">Día</option>`;
    for (let d = 1; d <= 31; d++) {
      const v = String(d).padStart(2, '0');
      opts += `<option value="${v}">${v}</option>`;
    }
    daySel.innerHTML = opts;
  }

  // Si el año/activo seleccionado ya no existe, volver a "all"
  if (histFilters.year !== 'all' && yearSel && !Array.from(yearSel.options).some(o => o.value === histFilters.year)) {
    histFilters.year = 'all';
  }
  if (histFilters.asset !== 'all' && !ASSETS[histFilters.asset]) {
    histFilters.asset = 'all';
  }
  // Coherencia del periodo en cascada (p.ej. estado persistido con mes sin año).
  if (histFilters.year === 'all') { histFilters.month = 'all'; histFilters.day = 'all'; }
  else if (histFilters.month === 'all') { histFilters.day = 'all'; }

  syncHistFilterUI();
}

function syncHistFilterUI() {
  const setChips = (id, key) => {
    document.querySelectorAll(`#${id} .chip`).forEach(c => {
      c.classList.toggle('active', c.dataset[key] === histFilters[key]);
    });
  };
  setChips('histOrderChips', 'order');
  setChips('histTypeChips', 'type');
  setChips('histAssetChips', 'asset');

  const setSel = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
  setSel('histYear', histFilters.year);
  setSel('histMonth', histFilters.month);
  setSel('histDay', histFilters.day);

  // Cascada: el mes requiere año; el día requiere mes.
  const monthSel = document.getElementById('histMonth');
  const daySel = document.getElementById('histDay');
  if (monthSel) monthSel.disabled = histFilters.year === 'all';
  if (daySel) daySel.disabled = histFilters.year === 'all' || histFilters.month === 'all';
}

function updateHistoryFilterButtonState() {
  const btn = document.getElementById('historyFilterBtn');
  const status = document.getElementById('historyFilterStatus');
  if (!btn || !status) return;
  const n = activeHistFilterCount();
  if (n > 0) { btn.classList.add('has-filters'); status.textContent = n; }
  else { btn.classList.remove('has-filters'); status.textContent = ''; }
}

function toggleHistoryFilterPanel() {
  const panel = document.getElementById('historyFilterPanel');
  if (!panel) return;
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  if (panel.style.display === 'block') syncHistFilterUI();
}

function resetHistoryFilters() {
  histFilters = { ...DEFAULT_HISTORY_FILTERS };
  persistHistFilters();
  renderHistory();
}

// Enlaza los listeners del panel una sola vez. Usa delegación en los contenedores
// de chips (el de activos se regenera en cada render) leyendo el data-* del chip.
export function setupHistoryFilters() {
  document.getElementById('historyFilterBtn')?.addEventListener('click', toggleHistoryFilterPanel);
  document.getElementById('histFilterReset')?.addEventListener('click', resetHistoryFilters);

  const wireChips = (id, key) => {
    const c = document.getElementById(id);
    if (!c) return;
    c.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip || !c.contains(chip)) return;
      histFilters[key] = chip.dataset[key];
      persistHistFilters();
      renderHistory();
    });
  };
  wireChips('histOrderChips', 'order');
  wireChips('histTypeChips', 'type');
  wireChips('histAssetChips', 'asset');

  // Periodo en cascada: al cambiar año/mes a "Todos" se limpian los niveles hijos.
  document.getElementById('histYear')?.addEventListener('change', (e) => {
    histFilters.year = e.target.value;
    if (histFilters.year === 'all') { histFilters.month = 'all'; histFilters.day = 'all'; }
    persistHistFilters();
    renderHistory();
  });
  document.getElementById('histMonth')?.addEventListener('change', (e) => {
    histFilters.month = e.target.value;
    if (histFilters.month === 'all') histFilters.day = 'all';
    persistHistFilters();
    renderHistory();
  });
  document.getElementById('histDay')?.addEventListener('change', (e) => {
    histFilters.day = e.target.value;
    persistHistFilters();
    renderHistory();
  });
}

function escapeAttr(s) {
  return String(s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// ===== Eliminación con confirmación por escritura (estilo GitHub) =====
// Para borrar un movimiento hay que teclear su fecha exacta (AAAA-MM-DD). Evita
// borrados accidentales, que además recalculan coste base FIFO y P&L.

let pendingDeleteId = null;
let requiredPhrase = '';

export function deleteTx(id) {
  const tx = txs.find(t => t.id === id);
  if (!tx) return;
  pendingDeleteId = id;
  requiredPhrase = tx.date;                 // ISO AAAA-MM-DD, lo que se teclea

  let typeLabel = 'Aportación';
  let shortName = '';
  if (tx.type === 'convert') {
    typeLabel = 'Conversión';
    const fromMeta = ASSETS[tx.fromAsset];
    const toMeta = ASSETS[tx.toAsset];
    shortName = `${fromMeta ? fromMeta.short : tx.fromAsset} → ${toMeta ? toMeta.short : tx.toAsset}`;
  } else if (tx.type === 'sell') {
    typeLabel = 'Retiro';
    const meta = ASSETS[tx.asset];
    shortName = meta ? meta.short : tx.asset;
  } else {
    typeLabel = 'Aportación';
    const meta = ASSETS[tx.asset];
    shortName = meta ? meta.short : tx.asset;
  }
  const { eur } = txToEur(tx);
  const human = new Date(tx.date).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });

  const msg = document.getElementById('delTxMessage');
  if (msg) msg.textContent = `${typeLabel} de ${shortName} · €${fmt(eur)} · ${human.toUpperCase()}`;
  const phrase = document.getElementById('delTxPhrase');
  if (phrase) phrase.textContent = requiredPhrase;

  const input = document.getElementById('delTxInput');
  const confirmBtn = document.getElementById('delTxConfirm');
  const err = document.getElementById('delTxError');
  if (err) err.textContent = '';
  if (input) input.value = '';
  if (confirmBtn) confirmBtn.disabled = true;

  const modal = document.getElementById('delTxModal');
  if (modal) {
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }
  if (input) setTimeout(() => input.focus(), 60);
}

function closeDelTxModal() {
  const modal = document.getElementById('delTxModal');
  if (modal) {
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }
  pendingDeleteId = null;
  requiredPhrase = '';
}

function delInputMatches() {
  const input = document.getElementById('delTxInput');
  return !!requiredPhrase && input && input.value.trim() === requiredPhrase;
}

function confirmDeleteTx() {
  if (!delInputMatches()) {
    const err = document.getElementById('delTxError');
    if (err) err.textContent = 'La fecha no coincide.';
    return;
  }
  const id = pendingDeleteId;
  closeDelTxModal();
  setTxs(txs.filter(t => t.id !== id));
  scheduleSave();
  renderHistory();
  renderDashboard();
  renderFees();
}

// Enlaza una sola vez los listeners del modal de confirmación.
export function setupDeleteConfirm() {
  const input = document.getElementById('delTxInput');
  const confirmBtn = document.getElementById('delTxConfirm');
  if (input) {
    input.addEventListener('input', () => {
      if (confirmBtn) confirmBtn.disabled = !delInputMatches();
      const err = document.getElementById('delTxError');
      if (err) err.textContent = '';
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if (delInputMatches()) confirmDeleteTx(); }
      else if (e.key === 'Escape') closeDelTxModal();
    });
  }
  if (confirmBtn) confirmBtn.addEventListener('click', confirmDeleteTx);
  document.getElementById('delTxCancel')?.addEventListener('click', closeDelTxModal);
}
