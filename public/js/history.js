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

export function deleteTx(id) {
  if (!confirm('¿Eliminar este movimiento?')) return;
  setTxs(txs.filter(t => t.id !== id));
  scheduleSave();
  renderHistory();
  renderDashboard();
  renderFees();
}
