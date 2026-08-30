// Renderizado de la vista Dashboard: tarjeta total, lista de activos, donut, evolución.

import { ASSETS } from './constants.js';
import { txs } from './state.js';
import { computePositions } from './fifo.js';
import { txToEur } from './fx.js';
import { fmt, fmtSmart } from './format.js';
import { applyFiltersAndSort, updateFilterButtonState, resetFilters } from './filters.js';

export function renderDashboard() {
  const positions = computePositions();
  const active = Object.values(positions).filter(p => p.invested > 0 || p.realized !== 0);

  const totalValue = active.reduce((s, p) => s + p.currentValue, 0);
  const totalInvested = active.reduce((s, p) => s + p.invested, 0);
  const totalRealized = active.reduce((s, p) => s + p.realized, 0);
  const totalUnrealized = totalValue - totalInvested;
  const totalPnl = totalRealized + totalUnrealized;
  // % sobre lo bruto invertido históricamente (más estable que sobre invested neto)
  const totalGross = active.reduce((s, p) => s + p.grossInvested, 0);
  const totalPct = totalGross > 0 ? (totalPnl / totalGross) * 100 : 0;

  document.getElementById('totalValue').textContent = fmtSmart(totalValue);
  document.getElementById('totalInvested').textContent = fmtSmart(totalInvested);
  const pnlEl = document.getElementById('totalPnl');
  const sign = totalPnl >= 0 ? '+' : '−';
  const realizedSign = totalRealized >= 0 ? '+' : '−';
  const realizedTag = totalRealized !== 0
    ? ` · realizada ${realizedSign}€${fmt(Math.abs(totalRealized))}`
    : '';
  pnlEl.textContent = `${sign}${fmt(Math.abs(totalPnl))} € (${sign}${fmt(Math.abs(totalPct))}%)${realizedTag}`;
  pnlEl.className = 'pnl mono ' + (totalPnl >= 0 ? 'up' : 'down');

  const list = document.getElementById('assetsList');

  if (active.length === 0) {
    list.innerHTML = `
      <div class="empty">
        <div class="display">Sin posiciones todavía</div>
        <p>Registra tu primera aportación en la pestaña <strong>Operar</strong>.</p>
      </div>`;
    updateFilterButtonState();
    return;
  }

  // Aplicar filtros y ordenación
  const filtered = applyFiltersAndSort(active);
  updateFilterButtonState();

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-filter">
        Ningún activo coincide con los filtros aplicados.<br>
        <button class="filter-reset" id="emptyFilterReset" style="margin-top:10px;display:inline-block;width:auto;padding:6px 14px">Restablecer filtros</button>
      </div>`;
    document.getElementById('emptyFilterReset')
      ?.addEventListener('click', () => resetFilters(renderDashboard));
  } else {
    list.innerHTML = filtered.map(p => {
      const meta = ASSETS[p.asset];
      const isClosed = p.isClosed || p.qty === 0;

      let pnlClass = 'neutral';
      let pnlSign = '+';
      let pnlLabel = '—';

      if (isClosed) {
        if (p.withdrawalCount > 0 || p.realized !== 0) {
          pnlClass = p.realized >= 0 ? 'up' : 'down';
          pnlSign = p.realized >= 0 ? '+' : '−';
          pnlLabel = `${pnlSign}${fmt(Math.abs(p.closedPnlPct))}%`;
        }
      } else if (p.hasMarketValue) {
        pnlClass = p.pnl >= 0 ? 'up' : 'down';
        pnlSign = p.pnl >= 0 ? '+' : '−';
        pnlLabel = `${pnlSign}${fmt(Math.abs(p.pnlPct))}%`;
      } else {
        pnlClass = 'neutral';
        pnlLabel = 'sin precio';
      }

      const realizedSignBadge = p.realized >= 0 ? '+' : '−';
      const realizedBadge = p.withdrawalCount > 0
        ? `<div class="realized-badge ${p.realized >= 0 ? 'up' : 'down'}">
             ${p.withdrawalCount} retiro${p.withdrawalCount === 1 ? '' : 's'} ·
             P&L realizada ${realizedSignBadge}€${fmt(Math.abs(p.realized))}
           </div>`
        : '';

      const qtyDecimals = p.qty < 1 ? 8 : 4;
      const qtyStr = isClosed ? 'Posición cerrada' : (p.qty > 0 ? `${fmt(p.qty, qtyDecimals)} ${meta.short}` : '—');

      const statCosteLabel = isClosed ? 'Invertido hist.' : 'Coste base';
      const statCosteVal = isClosed ? fmt(p.grossInvested) : fmt(p.invested);
      const statPnlLabel = isClosed ? 'P&L realizado' : 'P&L latente';
      const statPnlVal = isClosed
        ? (p.realized !== 0 ? `${p.realized >= 0 ? '+' : '−'}€${fmt(Math.abs(p.realized))}` : '€0.00')
        : (p.hasMarketValue ? `${p.pnl >= 0 ? '+' : '−'}€${fmt(Math.abs(p.pnl))}` : '—');
      const statPnlClass = isClosed
        ? (p.realized >= 0 ? 'up' : 'down')
        : (p.hasMarketValue ? (p.pnl >= 0 ? 'up' : 'down') : 'neutral');

      return `
        <div class="asset ${isClosed ? 'asset-closed' : ''}">
          <div class="asset-head">
            <div class="asset-id">
              <div class="asset-icon ${meta.icon || ''}"${meta.icon ? '' : ` style="background:${meta.color};color:#fff"`}>${meta.short}</div>
              <div>
                <div class="asset-name">${meta.name}</div>
                <div class="asset-platform">${meta.platform}</div>
              </div>
            </div>
            <div class="asset-value">
              <div class="v"${isClosed ? ' style="color:var(--text-muted)"' : ''}>€${fmt(p.currentValue)}</div>
              <div class="qty mono"${isClosed ? ' style="color:var(--text-muted)"' : ''}>${qtyStr}</div>
              <div class="pnl ${pnlClass}">${pnlLabel}</div>
            </div>
          </div>
          ${realizedBadge}
          <div class="asset-stats">
            <div class="stat">
              <div class="lbl">${statCosteLabel}</div>
              <div class="val">€${statCosteVal}</div>
            </div>
            <div class="stat">
              <div class="lbl">Comisiones</div>
              <div class="val">€${fmt(p.fees)}</div>
            </div>
            <div class="stat">
              <div class="lbl">${statPnlLabel}</div>
              <div class="val ${statPnlClass}">${statPnlVal}</div>
            </div>
          </div>
        </div>`;
    }).join('');
  }

  renderDonut(active, totalValue);
  renderEvolution();
}

function renderDonut(positions, total) {
  const svg = document.getElementById('donutChart');
  const legend = document.getElementById('legend');

  const openPositions = positions.filter(p => p.currentValue > 0);

  if (total <= 0 || openPositions.length === 0) {
    svg.innerHTML = `<circle cx="50" cy="50" r="35" fill="none" stroke="#262626" stroke-width="14"/>`;
    legend.innerHTML = '<div style="color:var(--text-muted);font-size:12px">Sin datos para mostrar</div>';
    return;
  }

  const cx = 50, cy = 50, r = 35, c = 2 * Math.PI * r;
  let offset = 0;
  let svgContent = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#1a1a1a" stroke-width="14"/>`;
  let legendHTML = '';

  const sorted = [...openPositions].sort((a, b) => b.currentValue - a.currentValue);

  sorted.forEach(p => {
    const pct = (p.currentValue / total) * 100;
    const dash = (pct / 100) * c;
    const meta = ASSETS[p.asset];
    svgContent += `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none"
        stroke="${meta.color}" stroke-width="14"
        stroke-dasharray="${dash} ${c - dash}"
        stroke-dashoffset="${-offset}"
        transform="rotate(-90 ${cx} ${cy})"/>`;
    offset += dash;
    legendHTML += `
      <div class="legend-item">
        <div class="legend-dot" style="background:${meta.color}"></div>
        <div class="legend-name">${meta.short}</div>
        <div class="legend-pct">${fmt(pct, 1)}%</div>
      </div>`;
  });

  svgContent += `
    <text x="50" y="48" text-anchor="middle" fill="#888" font-family="JetBrains Mono" font-size="6">TOTAL</text>
    <text x="50" y="58" text-anchor="middle" fill="#f5f5f5" font-family="Fraunces" font-size="9" font-weight="400">€${fmtSmart(total)}</text>`;

  svg.innerHTML = svgContent;
  legend.innerHTML = legendHTML;
}

function renderEvolution() {
  const svg = document.getElementById('evolutionChart');

  if (txs.length === 0) {
    svg.innerHTML = `
      <text x="160" y="90" text-anchor="middle" fill="#555" font-family="Inter" font-size="11">
        Sin movimientos registrados
      </text>`;
    return;
  }

  // Construir serie mensual: para cada mes, el coste base neto al final del mes
  // (suma de aportaciones - coste base de retiros, vía FIFO por activo).
  const sorted = [...txs].sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    return d !== 0 ? d : a.id - b.id;
  });

  const lotsByAsset = {};
  Object.keys(ASSETS).forEach(k => lotsByAsset[k] = []);

  const monthMap = {};
  sorted.forEach(tx => {
    const m = tx.date.slice(0, 7);
    const { eur, feeEur } = txToEur(tx);

    if (tx.type === 'convert') {
      // Salida de lotes en activo origen
      const fromLots = lotsByAsset[tx.fromAsset];
      if (fromLots) {
        let remaining = tx.fromQty || 0;
        while (remaining > 0 && fromLots.length > 0) {
          const lot = fromLots[0];
          if (lot.qty <= remaining) {
            remaining -= lot.qty;
            fromLots.shift();
          } else {
            const portion = remaining / lot.qty;
            lot.costEur -= lot.costEur * portion;
            lot.qty -= remaining;
            remaining = 0;
          }
        }
      }
      // Entrada de nuevo lote en activo destino
      if (lotsByAsset[tx.toAsset] && (tx.toQty || 0) > 0) {
        lotsByAsset[tx.toAsset].push({ qty: tx.toQty, costEur: eur + feeEur });
      }
    } else if (tx.type === 'sell') {
      const lots = lotsByAsset[tx.asset];
      if (lots) {
        let remaining = tx.qty || 0;
        while (remaining > 0 && lots.length > 0) {
          const lot = lots[0];
          if (lot.qty <= remaining) {
            remaining -= lot.qty;
            lots.shift();
          } else {
            const portion = remaining / lot.qty;
            lot.costEur -= lot.costEur * portion;
            lot.qty -= remaining;
            remaining = 0;
          }
        }
      }
    } else {
      const lots = lotsByAsset[tx.asset];
      if (lots && (tx.qty || 0) > 0) {
        lots.push({ qty: tx.qty, costEur: eur + feeEur });
      }
    }

    // coste base agregado de todos los activos
    let total = 0;
    Object.values(lotsByAsset).forEach(ls => ls.forEach(l => total += l.costEur));
    monthMap[m] = total;
  });

  const months = Object.keys(monthMap).sort();
  const points = months.map(m => monthMap[m]);

  const positions = computePositions();
  const currentValue = Object.values(positions).reduce((s, p) => s + p.currentValue, 0);

  const w = 320, h = 180, pad = 20;
  const allY = [...points, currentValue, 0];
  const maxY = Math.max(...allY) * 1.1 || 1;
  const minY = 0;

  const stepX = points.length > 1 ? (w - pad * 2) / (points.length - 1) : 0;
  const investedPts = points.map((v, i) => ({
    x: pad + i * stepX,
    y: h - pad - ((v - minY) / (maxY - minY)) * (h - pad * 2),
  }));

  let pathInvested = '';
  investedPts.forEach((p, i) => {
    pathInvested += i === 0 ? `M ${p.x} ${p.y}` : ` L ${p.x} ${p.y}`;
  });

  const lastInvested = investedPts[investedPts.length - 1];
  const valueY = h - pad - ((currentValue - minY) / (maxY - minY)) * (h - pad * 2);
  const valuePt = { x: lastInvested.x, y: valueY };

  let grid = '';
  for (let i = 0; i <= 3; i++) {
    const y = pad + (i * (h - pad * 2) / 3);
    const val = maxY - (i * maxY / 3);
    grid += `<line x1="${pad}" y1="${y}" x2="${w - pad}" y2="${y}" stroke="#1f1f1f" stroke-width="1" stroke-dasharray="2 4"/>`;
    grid += `<text x="${w - pad + 2}" y="${y + 3}" fill="#555" font-family="JetBrains Mono" font-size="7">€${fmtSmart(val)}</text>`;
  }

  const areaPath = pathInvested + ` L ${lastInvested.x} ${h - pad} L ${investedPts[0].x} ${h - pad} Z`;

  let svgContent = `
    <defs>
      <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#d4ff3a" stop-opacity="0.15"/>
        <stop offset="100%" stop-color="#d4ff3a" stop-opacity="0"/>
      </linearGradient>
    </defs>
    ${grid}
    <path d="${areaPath}" fill="url(#areaGrad)"/>
    <path d="${pathInvested}" fill="none" stroke="#888" stroke-width="1.5" stroke-dasharray="3 3"/>`;

  svgContent += `<line x1="${lastInvested.x}" y1="${lastInvested.y}" x2="${valuePt.x}" y2="${valuePt.y}" stroke="#d4ff3a" stroke-width="1.5"/>`;

  investedPts.forEach((p) => {
    svgContent += `<circle cx="${p.x}" cy="${p.y}" r="2.5" fill="#888"/>`;
  });
  svgContent += `<circle cx="${valuePt.x}" cy="${valuePt.y}" r="4" fill="#d4ff3a" stroke="#0a0a0a" stroke-width="2"/>`;

  svgContent += `
    <g font-family="Inter" font-size="8">
      <rect x="${pad}" y="2" width="80" height="14" rx="4" fill="#1a1a1a" stroke="#262626"/>
      <circle cx="${pad + 8}" cy="9" r="2" fill="#888"/>
      <text x="${pad + 14}" y="11" fill="#888">Coste base</text>
      <rect x="${pad + 88}" y="2" width="80" height="14" rx="4" fill="#1a1a1a" stroke="#262626"/>
      <circle cx="${pad + 96}" cy="9" r="2" fill="#d4ff3a"/>
      <text x="${pad + 102}" y="11" fill="#d4ff3a">Valor actual</text>
    </g>`;

  svg.innerHTML = svgContent;
}
