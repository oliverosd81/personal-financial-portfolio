// Vista de Comisiones: barras por activo + evolución mensual.

import { ASSETS } from './constants.js';
import { txs } from './state.js';
import { computePositions } from './fifo.js';
import { txToEur } from './fx.js';
import { fmt, fmtSmart } from './format.js';

export function renderFees() {
  const positions = computePositions();
  const active = Object.values(positions).filter(p => p.invested > 0 || p.fees > 0);

  const totalFees = active.reduce((s, p) => s + p.fees, 0);
  const totalInvested = active.reduce((s, p) => s + p.invested, 0);
  const feesPct = totalInvested > 0 ? (totalFees / totalInvested) * 100 : 0;
  const txWithFees = txs.filter(t => (t.fee || 0) > 0).length;
  const avgFee = txWithFees > 0 ? totalFees / txWithFees : 0;
  document.getElementById('totalFees').textContent = fmtSmart(totalFees);
  document.getElementById('feesPct').textContent = `${fmt(feesPct)}% del invertido`;
  document.getElementById('feesAvg').textContent = `€${fmt(avgFee)}`;

  const wrap = document.getElementById('feesByAsset');
  if (totalFees === 0) {
    wrap.innerHTML = `
      <div class="empty" style="padding:20px 0">
        <div class="display">Sin comisiones registradas</div>
        <p>Añade el campo Comisión al registrar nuevas aportaciones para ver el desglose.</p>
      </div>`;
  } else {
    const maxFee = Math.max(...active.map(p => p.fees));
    wrap.innerHTML = active
      .filter(p => p.fees > 0)
      .sort((a, b) => b.fees - a.fees)
      .map(p => {
        const meta = ASSETS[p.asset];
        const widthPct = maxFee > 0 ? (p.fees / maxFee) * 100 : 0;
        const sharePct = totalFees > 0 ? (p.fees / totalFees) * 100 : 0;
        return `
          <div class="fee-row">
            <div class="fee-row-head">
              <div class="fee-row-id">
                <div class="asset-icon ${meta.icon}">${meta.short}</div>
                <div class="fee-row-name">${meta.name}</div>
              </div>
              <div class="fee-row-amount">€${fmt(p.fees)}</div>
            </div>
            <div class="fee-row-bar">
              <div class="fee-row-fill" style="width:${widthPct}%;background:${meta.color}"></div>
            </div>
            <div class="fee-row-meta">
              <span>${fmt(sharePct, 1)}% del total · ${fmt(p.feesPct, 2)}% de €${fmt(p.invested)}</span>
              <span>${p.txCount} aport.</span>
            </div>
          </div>`;
      }).join('');
  }

  renderFeesChart();
}

function renderFeesChart() {
  const svg = document.getElementById('feesChart');
  const txWithFees = txs.filter(t => (t.fee || 0) > 0);

  if (txWithFees.length === 0) {
    svg.innerHTML = `
      <text x="160" y="90" text-anchor="middle" fill="#555" font-family="Inter" font-size="11">
        Sin comisiones para graficar
      </text>`;
    return;
  }

  // Agrupar por mes (en EUR)
  const sorted = [...txWithFees].sort((a, b) => a.date.localeCompare(b.date));
  const monthMap = {};
  sorted.forEach(tx => {
    const m = tx.date.slice(0, 7);
    const { feeEur } = txToEur(tx);
    monthMap[m] = (monthMap[m] || 0) + feeEur;
  });

  const months = Object.keys(monthMap).sort();
  const values = months.map(m => monthMap[m]);

  const w = 320, h = 180, pad = 24;
  const maxY = Math.max(...values) * 1.2 || 1;

  const barCount = values.length;
  const slotW = (w - pad * 2) / barCount;
  const barW = Math.min(slotW * 0.6, 32);

  let svgContent = '';

  // Grid
  for (let i = 0; i <= 3; i++) {
    const y = pad + (i * (h - pad * 2) / 3);
    const val = maxY - (i * maxY / 3);
    svgContent += `<line x1="${pad}" y1="${y}" x2="${w - pad}" y2="${y}" stroke="#1f1f1f" stroke-width="1" stroke-dasharray="2 4"/>`;
    svgContent += `<text x="${w - pad + 2}" y="${y + 3}" fill="#555" font-family="JetBrains Mono" font-size="7">€${fmt(val, 1)}</text>`;
  }

  // Bars
  values.forEach((v, i) => {
    const cx = pad + slotW * i + slotW / 2;
    const barH = (v / maxY) * (h - pad * 2);
    const y = h - pad - barH;
    svgContent += `
      <rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="${barH}" rx="3" fill="#f87171" opacity="0.85"/>
      <rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="2" rx="1" fill="#fca5a5"/>`;

    const monthLabel = months[i].slice(5) + '/' + months[i].slice(2, 4);
    if (barCount <= 8 || i % Math.ceil(barCount / 6) === 0) {
      svgContent += `<text x="${cx}" y="${h - pad + 12}" text-anchor="middle" fill="#888" font-family="JetBrains Mono" font-size="7">${monthLabel}</text>`;
    }

    if (barCount <= 8) {
      svgContent += `<text x="${cx}" y="${y - 4}" text-anchor="middle" fill="#f87171" font-family="JetBrains Mono" font-size="7">€${fmt(v, 1)}</text>`;
    }
  });

  svg.innerHTML = svgContent;
}
