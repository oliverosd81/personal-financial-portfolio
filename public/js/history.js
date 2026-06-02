// Vista de Historial: lista de movimientos + acción de borrado.

import { ASSETS } from './constants.js';
import { txs, setTxs } from './state.js';
import { buildFifoState } from './fifo.js';
import { txToEur } from './fx.js';
import { fmt } from './format.js';
import { scheduleSave } from './sync.js';
import { renderDashboard } from './dashboard.js';
import { renderFees } from './fees.js';

export function renderHistory() {
  const list = document.getElementById('txList');
  document.getElementById('txCount').textContent = `${txs.length} registro${txs.length === 1 ? '' : 's'}`;

  if (txs.length === 0) {
    list.innerHTML = `
      <div class="empty">
        <div class="display">Sin movimientos</div>
        <p>Tus aportaciones aparecerán aquí ordenadas por fecha.</p>
      </div>`;
    return;
  }

  // Pre-computar P&L de cada retiro vía FIFO por activo
  const sellPnlMap = {};
  Object.keys(ASSETS).forEach(k => {
    const state = buildFifoState(k);
    state.withdrawals.forEach(w => {
      sellPnlMap[w.tx.id] = w;
    });
  });

  const sorted = [...txs].sort((a, b) => b.date.localeCompare(a.date));
  list.innerHTML = sorted.map(tx => {
    const meta = ASSETS[tx.asset];
    const { eur, feeEur } = txToEur(tx);
    const dStr = new Date(tx.date).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
    const isUsd = tx.currency === 'USD';
    const isSell = tx.type === 'sell';
    const originalAmount = tx.amount != null ? tx.amount : (tx.eur != null ? tx.eur : tx.qty * tx.price);
    const symbol = isUsd ? '$' : '€';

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
        <div class="asset-icon ${meta.icon}" style="margin-right:12px${meta.icon ? '' : `;background:${meta.color};color:#fff`}">${meta.short}</div>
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

  const meta = ASSETS[tx.asset];
  const { eur } = txToEur(tx);
  const typeLabel = tx.type === 'sell' ? 'Retiro' : 'Aportación';
  const shortName = meta ? meta.short : tx.asset;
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
