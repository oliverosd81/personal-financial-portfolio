// Renderizado de activos cerrados (saldo 0) con su P&L final.

import { ASSETS } from './constants.js';
import { computePositions } from './fifo.js';
import { fmt } from './format.js';

export function renderArchivedAssets() {
  const positions = computePositions();
  // Solo activos con saldo 0 pero que han tenido algún movimiento (invested > 0 o realized != 0)
  const archived = Object.values(positions).filter(p => p.qty === 0 && (p.invested > 0 || p.realized !== 0));

  const container = document.getElementById('archivedAssetsList');
  if (!container) return;

  if (archived.length === 0) {
    container.innerHTML = `
      <div class="empty">
        <div class="display">Sin activos archivados</div>
        <p>Aquí aparecerán los activos que hayas cerrado completamente.</p>
      </div>`;
    return;
  }

  container.innerHTML = archived.map(p => {
    const meta = ASSETS[p.asset];
    const pnlClass = p.realized >= 0 ? 'up' : 'down';
    const pnlSign = p.realized >= 0 ? '+' : '−';

    return `
      <div class="asset asset-closed">
        <div class="asset-head">
          <div class="asset-id">
            <div class="asset-icon ${meta.icon || ''}"${meta.icon ? '' : ` style="background:${meta.color};color:#fff"`}>${meta.short}</div>
            <div>
              <div class="asset-name">${meta.name}</div>
              <div class="asset-platform">${meta.platform}</div>
            </div>
          </div>
          <div class="asset-value">
            <div class="v" style="color:var(--text-muted)">€0.00</div>
            <div class="qty mono" style="color:var(--text-muted)">Posición cerrada</div>
            <div class="pnl ${pnlClass}">${pnlSign}${fmt(Math.abs(p.closedPnlPct))}%</div>
          </div>
        </div>
        <div class="asset-stats">
          <div class="stat">
            <div class="lbl">Invertido hist.</div>
            <div class="val">€${fmt(p.grossInvested)}</div>
          </div>
          <div class="stat">
            <div class="lbl">Comisiones</div>
            <div class="val">€${fmt(p.fees)}</div>
          </div>
          <div class="stat">
            <div class="lbl">P&L realizado</div>
            <div class="val ${pnlClass}">${p.realized >= 0 ? '+' : '−'}€${fmt(Math.abs(p.realized))}</div>
          </div>
        </div>
      </div>`;
  }).join('');
}
