// Modal de gráfico ampliado: tipos (línea / área apilada / barras / comparativa %),
// rango temporal, chips de activos, tooltips al arrastrar.

import { ASSETS } from './constants.js';
import { txs, prices, histPrices } from './state.js';
import { txToEur } from './fx.js';
import { fmt, fmtSmart } from './format.js';
import { computePositions } from './fifo.js';
import { ensureHistPrices, currentMonthKey } from './hist-prices.js';

const state = {
  type: 'line',                                 // line | stacked | bars | compare
  range: 'all',                                 // 1m | 3m | 6m | 1y | all
  visibleAssets: new Set(Object.keys(ASSETS)),
};

// Activos ya "conocidos" por el modal. Sirve para auto-mostrar los tickers
// nuevos (añadidos tras cargar) sin resetear los que el usuario haya ocultado.
const knownAssets = new Set(Object.keys(ASSETS));

let resizeRaf = null;
let currentTooltipFn = null;     // (idx) => HTML
let currentMonths = [];          // referencia para el cursor
let currentXMode = 'edge';       // 'edge' (n-1) o 'slot' (centrado)
const colors = {};

// ============ COLORES (resueltos desde CSS al render) ============
function loadColors() {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  ['--accent', '--text', '--text-dim', '--text-muted', '--border',
   '--border-soft', '--bg-card', '--bg', '--green', '--red', '--gold']
    .forEach(n => colors[n] = cs.getPropertyValue(n).trim() || '#000');
}

// ============ DATOS MENSUALES ============
function generateMonthRange(start, end) {
  const result = [];
  const [sy, sm] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  let y = sy, m = sm;
  while (y < ey || (y === ey && m <= em)) {
    result.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return result;
}

function emptyBucket() {
  const b = { costBaseByAsset: {}, qtyByAsset: {}, inflowByAsset: {}, outflowByAsset: {}, proceedsByAsset: {} };
  Object.keys(ASSETS).forEach(k => {
    b.costBaseByAsset[k] = 0;
    b.qtyByAsset[k] = 0;
    b.inflowByAsset[k] = 0;
    b.outflowByAsset[k] = 0;
    b.proceedsByAsset[k] = 0;
  });
  return b;
}

function computeMonthlySeries() {
  const sorted = [...txs].sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    return d !== 0 ? d : a.id - b.id;
  });
  if (sorted.length === 0) return { months: [], byMonth: {} };

  const lotsByAsset = {};
  Object.keys(ASSETS).forEach(k => lotsByAsset[k] = []);
  const byMonth = {};

  sorted.forEach(tx => {
    const m = tx.date.slice(0, 7);
    if (!byMonth[m]) byMonth[m] = emptyBucket();
    if (tx.type === 'convert') {
      const fromLots = lotsByAsset[tx.fromAsset];
      let remaining = tx.fromQty || 0;
      let removed = 0;
      if (fromLots) {
        while (remaining > 0 && fromLots.length > 0) {
          const lot = fromLots[0];
          if (lot.qty <= remaining) {
            removed += lot.costEur;
            remaining -= lot.qty;
            fromLots.shift();
          } else {
            const portion = remaining / lot.qty;
            const taken = lot.costEur * portion;
            removed += taken;
            lot.costEur -= taken;
            lot.qty -= remaining;
            remaining = 0;
          }
        }
      }
      if (byMonth[m].outflowByAsset[tx.fromAsset] != null) {
        byMonth[m].outflowByAsset[tx.fromAsset] += removed;
        byMonth[m].proceedsByAsset[tx.fromAsset] += eur;
      }
      if (lotsByAsset[tx.toAsset] && (tx.toQty || 0) > 0) {
        lotsByAsset[tx.toAsset].push({ qty: tx.toQty, costEur: eur + feeEur });
        if (byMonth[m].inflowByAsset[tx.toAsset] != null) {
          byMonth[m].inflowByAsset[tx.toAsset] += eur + feeEur;
        }
      }
    } else if (tx.type === 'sell') {
      let remaining = tx.qty || 0;
      let removed = 0;
      const lots = lotsByAsset[tx.asset];
      if (lots) {
        while (remaining > 0 && lots.length > 0) {
          const lot = lots[0];
          if (lot.qty <= remaining) {
            removed += lot.costEur;
            remaining -= lot.qty;
            lots.shift();
          } else {
            const portion = remaining / lot.qty;
            const taken = lot.costEur * portion;
            removed += taken;
            lot.costEur -= taken;
            lot.qty -= remaining;
            remaining = 0;
          }
        }
      }
      if (byMonth[m].outflowByAsset[tx.asset] != null) {
        byMonth[m].outflowByAsset[tx.asset] += removed;
        byMonth[m].proceedsByAsset[tx.asset] += eur;
      }
    } else if ((tx.qty || 0) > 0) {
      if (lotsByAsset[tx.asset]) {
        lotsByAsset[tx.asset].push({ qty: tx.qty, costEur: eur + feeEur });
      }
      if (byMonth[m].inflowByAsset[tx.asset] != null) {
        byMonth[m].inflowByAsset[tx.asset] += eur + feeEur;
      }
    }

    Object.keys(ASSETS).forEach(asset => {
      byMonth[m].costBaseByAsset[asset] =
        lotsByAsset[asset].reduce((s, l) => s + l.costEur, 0);
      byMonth[m].qtyByAsset[asset] =
        lotsByAsset[asset].reduce((s, l) => s + l.qty, 0);
    });
  });

  // Rellenar meses huecos
  const monthKeys = Object.keys(byMonth).sort();
  const allMonths = generateMonthRange(monthKeys[0], monthKeys[monthKeys.length - 1]);

  let lastCostBase = {};
  let lastQty = {};
  Object.keys(ASSETS).forEach(k => { lastCostBase[k] = 0; lastQty[k] = 0; });
  const filled = {};
  allMonths.forEach(m => {
    if (byMonth[m]) {
      lastCostBase = { ...byMonth[m].costBaseByAsset };
      lastQty = { ...byMonth[m].qtyByAsset };
      filled[m] = byMonth[m];
    } else {
      filled[m] = emptyBucket();
      filled[m].costBaseByAsset = { ...lastCostBase };
      filled[m].qtyByAsset = { ...lastQty };
    }
  });

  return { months: allMonths, byMonth: filled };
}

// Valor de mercado al cierre de cada mes: unidades en cartera × cierre mensual
// (mes en curso → precio en vivo). Devuelve null en los meses donde falta el
// precio de algún activo con posición (p.ej. cripto de hace más de un año).
function computeValueSeries(months, byMonth, assets) {
  const cur = currentMonthKey();
  return months.map(m => {
    let total = 0;
    let complete = true;
    assets.forEach(a => {
      const qty = byMonth[m].qtyByAsset[a] || 0;
      if (qty <= 0) return;
      const price = m === cur ? prices[a] : (histPrices[a] || {})[m];
      if (price == null) { complete = false; return; }
      total += qty * price;
    });
    return complete ? total : null;
  });
}

function applyRange(months) {
  if (state.range === 'all' || months.length === 0) return months;
  const map = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 };
  const n = map[state.range] || months.length;
  return months.slice(-n);
}

function visibleAssets() {
  return Object.keys(ASSETS).filter(k => state.visibleAssets.has(k));
}

function fmtMonth(m) {
  const [y, mo] = m.split('-');
  const names = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  return `${names[parseInt(mo, 10) - 1]} ${y.slice(2)}`;
}

// ============ HELPERS DE LAYOUT ============
const PAD = { l: 54, r: 16, t: 22, b: 36 };
function innerBox(w, h) {
  return { x: PAD.l, y: PAD.t, w: w - PAD.l - PAD.r, h: h - PAD.t - PAD.b };
}

function renderGrid(w, h, maxY, minY = 0) {
  const box = innerBox(w, h);
  let s = '';
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const y = box.y + (i * box.h / steps);
    const val = maxY - (i * (maxY - minY) / steps);
    s += `<line x1="${box.x}" y1="${y}" x2="${box.x + box.w}" y2="${y}" stroke="${colors['--border-soft']}" stroke-width="1" stroke-dasharray="2 4"/>`;
    s += `<text x="${box.x - 6}" y="${y + 3}" text-anchor="end" fill="${colors['--text-muted']}" font-family="JetBrains Mono" font-size="10">€${fmtSmart(val)}</text>`;
  }
  return s;
}

function renderXLabels(w, h, months) {
  const box = innerBox(w, h);
  const step = Math.max(1, Math.ceil(months.length / 7));
  const stepX = months.length > 1 ? box.w / (months.length - 1) : 0;
  let s = '';
  months.forEach((m, i) => {
    if (i % step !== 0 && i !== months.length - 1) return;
    const x = box.x + i * stepX;
    s += `<text x="${x}" y="${h - 12}" text-anchor="middle" fill="${colors['--text-muted']}" font-family="JetBrains Mono" font-size="10">${fmtMonth(m)}</text>`;
  });
  return s;
}

function renderXLabelsSlot(w, h, months) {
  const box = innerBox(w, h);
  const step = Math.max(1, Math.ceil(months.length / 7));
  const slotW = box.w / months.length;
  let s = '';
  months.forEach((m, i) => {
    if (i % step !== 0 && i !== months.length - 1) return;
    const x = box.x + (i + 0.5) * slotW;
    s += `<text x="${x}" y="${h - 12}" text-anchor="middle" fill="${colors['--text-muted']}" font-family="JetBrains Mono" font-size="10">${fmtMonth(m)}</text>`;
  });
  return s;
}

function interactiveLayer(w, h) {
  const box = innerBox(w, h);
  return `
    <line class="chart-cursor" x1="0" y1="${box.y}" x2="0" y2="${box.y + box.h}"
      stroke="${colors['--accent']}" stroke-width="1" stroke-dasharray="3 3"
      opacity="0" pointer-events="none"/>
    <rect class="chart-touch-zone" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}"
      fill="transparent" pointer-events="all"/>
  `;
}

// ============ TIPOS DE GRÁFICO ============
function renderLine(svg, w, h, months, byMonth) {
  const box = innerBox(w, h);
  const assets = visibleAssets();

  const totals = months.map(m => assets.reduce((s, a) => s + (byMonth[m].costBaseByAsset[a] || 0), 0));
  const vals = computeValueSeries(months, byMonth, assets);
  const positions = computePositions();
  const currentValue = assets.reduce((s, a) => s + (positions[a]?.currentValue || 0), 0);
  const hasValueLine = vals.filter(v => v != null).length >= 2;

  const allY = [...totals, ...vals.filter(v => v != null), currentValue, 0];
  const maxY = Math.max(...allY, 1) * 1.12;

  const stepX = months.length > 1 ? box.w / (months.length - 1) : 0;
  const yScale = v => box.y + box.h - (v / maxY) * box.h;
  const xAt = i => box.x + i * stepX;

  let s = renderGrid(w, h, maxY) + renderXLabels(w, h, months);

  // Líneas finas por activo (coste base)
  if (assets.length > 1) {
    assets.forEach(a => {
      const meta = ASSETS[a];
      const values = months.map(m => byMonth[m].costBaseByAsset[a] || 0);
      let path = '';
      values.forEach((v, i) => {
        path += i === 0 ? `M ${xAt(i)} ${yScale(v)}` : ` L ${xAt(i)} ${yScale(v)}`;
      });
      s += `<path d="${path}" fill="none" stroke="${meta.color}" stroke-width="1.4" stroke-opacity="0.55"/>`;
    });
  }

  // Coste base total: punteado si hay línea de valor, acento sólido si no
  let totalPath = '';
  totals.forEach((v, i) => {
    totalPath += i === 0 ? `M ${xAt(i)} ${yScale(v)}` : ` L ${xAt(i)} ${yScale(v)}`;
  });
  if (!hasValueLine && months.length > 1) {
    const areaPath = totalPath + ` L ${xAt(months.length - 1)} ${box.y + box.h} L ${xAt(0)} ${box.y + box.h} Z`;
    s += `
      <defs>
        <linearGradient id="totalGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${colors['--accent']}" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="${colors['--accent']}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="${areaPath}" fill="url(#totalGrad)"/>
    `;
  }
  s += hasValueLine
    ? `<path d="${totalPath}" fill="none" stroke="${colors['--text-dim']}" stroke-width="1.5" stroke-dasharray="4 4"/>`
    : `<path d="${totalPath}" fill="none" stroke="${colors['--accent']}" stroke-width="2.5"/>`;

  // Línea de valor de mercado (segmentos contiguos con precio disponible)
  if (hasValueLine) {
    let valuePath = '';
    let areaPaths = '';
    let seg = [];
    const flushSeg = () => {
      if (seg.length === 0) return;
      let p = '';
      seg.forEach(({ i, v }, j) => {
        p += j === 0 ? `M ${xAt(i)} ${yScale(v)}` : ` L ${xAt(i)} ${yScale(v)}`;
      });
      valuePath += p;
      if (seg.length > 1) {
        areaPaths += `<path d="${p} L ${xAt(seg[seg.length - 1].i)} ${box.y + box.h} L ${xAt(seg[0].i)} ${box.y + box.h} Z" fill="url(#valueGrad)"/>`;
      }
      seg = [];
    };
    vals.forEach((v, i) => {
      if (v == null) flushSeg();
      else seg.push({ i, v });
    });
    flushSeg();
    s += `
      <defs>
        <linearGradient id="valueGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${colors['--accent']}" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="${colors['--accent']}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${areaPaths}
      <path d="${valuePath}" fill="none" stroke="${colors['--accent']}" stroke-width="2.5"/>
    `;
  }

  // Punto de valor actual al final
  if (currentValue > 0 && months.length > 0) {
    const cx = xAt(months.length - 1);
    const cy = yScale(currentValue);
    if (!hasValueLine) {
      const lastTotalY = yScale(totals[totals.length - 1]);
      s += `<line x1="${cx}" y1="${lastTotalY}" x2="${cx}" y2="${cy}" stroke="${colors['--accent']}" stroke-width="1.5" stroke-dasharray="3 3"/>`;
    }
    s += `<circle cx="${cx}" cy="${cy}" r="5" fill="${colors['--accent']}" stroke="${colors['--bg-card']}" stroke-width="2"/>`;
    const labelAbove = cy > box.y + 20;
    const ly = labelAbove ? cy - 10 : cy + 18;
    s += `<text x="${cx - 8}" y="${ly}" text-anchor="end" fill="${colors['--accent']}" font-family="JetBrains Mono" font-size="11" font-weight="600">€${fmtSmart(currentValue)}</text>`;
  }

  s += interactiveLayer(w, h);

  currentTooltipFn = (i) => {
    const m = months[i];
    const tot = totals[i];
    const val = vals[i];
    const rows = [];
    if (val != null) {
      rows.push({ label: 'Valor', value: `€${fmt(val)}`, color: colors['--accent'] });
      const pnl = val - tot;
      rows.push({
        label: 'P&L latente',
        value: `${pnl >= 0 ? '+' : '−'}€${fmt(Math.abs(pnl))}`,
        color: pnl >= 0 ? colors['--green'] : colors['--red'],
      });
    }
    rows.push({ label: 'Coste base', value: `€${fmt(tot)}`, color: val != null ? colors['--text-dim'] : colors['--accent'] });
    const detail = assets
      .map(a => ({ asset: a, color: ASSETS[a].color, value: byMonth[m].costBaseByAsset[a] || 0 }))
      .filter(d => d.value > 0);
    rows.push(...detail.map(d => ({ label: ASSETS[d.asset].short, value: `€${fmt(d.value)}`, color: d.color })));
    return tooltipHtml(fmtMonth(m), rows);
  };
  currentMonths = months;
  currentXMode = 'edge';
  svg.innerHTML = s;
}

function renderStacked(svg, w, h, months, byMonth) {
  const box = innerBox(w, h);
  const assets = visibleAssets();

  const totals = months.map(m => assets.reduce((s, a) => s + (byMonth[m].costBaseByAsset[a] || 0), 0));
  const maxY = Math.max(...totals, 1) * 1.12;

  const stepX = months.length > 1 ? box.w / (months.length - 1) : 0;
  const yScale = v => box.y + box.h - (v / maxY) * box.h;
  const xAt = i => box.x + i * stepX;

  let s = renderGrid(w, h, maxY) + renderXLabels(w, h, months);

  const cumStack = months.map(m => {
    let cum = 0;
    return assets.map(a => {
      const v = byMonth[m].costBaseByAsset[a] || 0;
      const seg = { from: cum, to: cum + v };
      cum += v;
      return seg;
    });
  });

  assets.forEach((a, idx) => {
    if (months.length < 2) return;
    let path = '';
    months.forEach((m, i) => {
      const seg = cumStack[i][idx];
      path += i === 0 ? `M ${xAt(i)} ${yScale(seg.to)}` : ` L ${xAt(i)} ${yScale(seg.to)}`;
    });
    for (let i = months.length - 1; i >= 0; i--) {
      const seg = cumStack[i][idx];
      path += ` L ${xAt(i)} ${yScale(seg.from)}`;
    }
    path += ' Z';
    s += `<path d="${path}" fill="${ASSETS[a].color}" fill-opacity="0.72" stroke="${ASSETS[a].color}" stroke-width="0.8"/>`;
  });

  s += interactiveLayer(w, h);

  currentTooltipFn = (i) => {
    const m = months[i];
    const tot = totals[i];
    const detail = assets
      .map(a => ({ asset: a, color: ASSETS[a].color, value: byMonth[m].costBaseByAsset[a] || 0 }))
      .filter(d => d.value > 0);
    return tooltipHtml(fmtMonth(m), [
      { label: 'Total', value: `€${fmt(tot)}`, color: colors['--accent'] },
      ...detail.map(d => ({
        label: ASSETS[d.asset].short,
        value: `€${fmt(d.value)} · ${tot > 0 ? fmt((d.value / tot) * 100, 1) : '0.0'}%`,
        color: d.color,
      })),
    ]);
  };
  currentMonths = months;
  currentXMode = 'edge';
  svg.innerHTML = s;
}

function renderBars(svg, w, h, months, byMonth) {
  const box = innerBox(w, h);
  const assets = visibleAssets();

  const inflows = months.map(m => assets.reduce((s, a) => s + (byMonth[m].inflowByAsset[a] || 0), 0));
  const outflows = months.map(m => assets.reduce((s, a) => s + (byMonth[m].proceedsByAsset[a] || 0), 0));

  const maxIn = Math.max(...inflows, 0);
  const maxOut = Math.max(...outflows, 0);
  const hasOut = maxOut > 0;
  const yPos = Math.max(maxIn, 1) * 1.15;
  const yNeg = hasOut ? maxOut * 1.15 : yPos * 0.001;
  const zeroFrac = yPos / (yPos + yNeg);
  const zeroY = box.y + box.h * zeroFrac;
  const slotW = box.w / months.length;
  const barW = Math.min(slotW * 0.55, 36);
  const xCenter = i => box.x + (i + 0.5) * slotW;

  let s = '';
  const stepsPos = 3, stepsNeg = hasOut ? 2 : 0;
  for (let i = 0; i <= stepsPos; i++) {
    const val = (yPos / stepsPos) * (stepsPos - i);
    const y = box.y + (box.h * zeroFrac) * (i / stepsPos);
    s += `<line x1="${box.x}" y1="${y}" x2="${box.x + box.w}" y2="${y}" stroke="${colors['--border-soft']}" stroke-width="1" stroke-dasharray="2 4"/>`;
    s += `<text x="${box.x - 6}" y="${y + 3}" text-anchor="end" fill="${colors['--text-muted']}" font-family="JetBrains Mono" font-size="10">€${fmtSmart(val)}</text>`;
  }
  for (let i = 1; i <= stepsNeg; i++) {
    const val = (yNeg / stepsNeg) * i;
    const y = zeroY + (box.h * (1 - zeroFrac)) * (i / stepsNeg);
    s += `<line x1="${box.x}" y1="${y}" x2="${box.x + box.w}" y2="${y}" stroke="${colors['--border-soft']}" stroke-width="1" stroke-dasharray="2 4"/>`;
    s += `<text x="${box.x - 6}" y="${y + 3}" text-anchor="end" fill="${colors['--text-muted']}" font-family="JetBrains Mono" font-size="10">−€${fmtSmart(val)}</text>`;
  }
  s += `<line x1="${box.x}" y1="${zeroY}" x2="${box.x + box.w}" y2="${zeroY}" stroke="${colors['--border']}" stroke-width="1"/>`;
  s += renderXLabelsSlot(w, h, months);

  months.forEach((m, i) => {
    const cx = xCenter(i);
    const x = cx - barW / 2;
    if (inflows[i] > 0) {
      const inH = (inflows[i] / yPos) * (box.h * zeroFrac);
      s += `<rect x="${x}" y="${zeroY - inH}" width="${barW}" height="${inH}" fill="${colors['--green']}" rx="2.5" opacity="0.88"/>`;
    }
    if (outflows[i] > 0 && hasOut) {
      const outH = (outflows[i] / yNeg) * (box.h * (1 - zeroFrac));
      s += `<rect x="${x}" y="${zeroY}" width="${barW}" height="${outH}" fill="${colors['--red']}" rx="2.5" opacity="0.88"/>`;
    }
  });

  s += interactiveLayer(w, h);

  currentTooltipFn = (i) => {
    const m = months[i];
    const net = inflows[i] - outflows[i];
    return tooltipHtml(fmtMonth(m), [
      { label: 'Aportado', value: `€${fmt(inflows[i])}`, color: colors['--green'] },
      { label: 'Retirado', value: `€${fmt(outflows[i])}`, color: colors['--red'] },
      { label: 'Neto', value: `${net >= 0 ? '+' : '−'}€${fmt(Math.abs(net))}`, color: colors['--text'] },
    ]);
  };
  currentMonths = months;
  currentXMode = 'slot';
  svg.innerHTML = s;
}

function renderCompare(svg, w, h) {
  const box = innerBox(w, h);
  const positions = computePositions();
  const items = Object.keys(ASSETS).map(k => {
    const p = positions[k];
    const meta = ASSETS[k];
    if (!p || !p.hasMarketValue || p.grossInvested === 0) return null;
    return { asset: k, name: meta.short, color: meta.color, pct: p.pnlPct, abs: p.pnl };
  }).filter(Boolean).sort((a, b) => b.pct - a.pct);

  if (items.length === 0) {
    svg.innerHTML = `<text x="${w/2}" y="${h/2}" text-anchor="middle" fill="${colors['--text-muted']}" font-family="Inter" font-size="14">Sin posiciones con precio de mercado</text>`;
    currentTooltipFn = null;
    currentMonths = [];
    return;
  }

  const maxAbs = Math.max(...items.map(i => Math.abs(i.pct)), 5) * 1.15;
  const zeroY = box.y + box.h / 2;
  const slotW = box.w / items.length;
  const barW = Math.min(slotW * 0.55, 90);

  let s = '';
  [1, 0.5, 0, -0.5, -1].forEach(frac => {
    const val = maxAbs * frac;
    const y = zeroY - frac * (box.h / 2);
    s += `<line x1="${box.x}" y1="${y}" x2="${box.x + box.w}" y2="${y}" stroke="${colors['--border-soft']}" stroke-width="1" stroke-dasharray="2 4"/>`;
    s += `<text x="${box.x - 6}" y="${y + 3}" text-anchor="end" fill="${colors['--text-muted']}" font-family="JetBrains Mono" font-size="10">${val >= 0 ? '+' : ''}${fmt(val, 1)}%</text>`;
  });
  s += `<line x1="${box.x}" y1="${zeroY}" x2="${box.x + box.w}" y2="${zeroY}" stroke="${colors['--border']}" stroke-width="1"/>`;

  items.forEach((it, i) => {
    const cx = box.x + (i + 0.5) * slotW;
    const x = cx - barW / 2;
    const bh = (Math.abs(it.pct) / maxAbs) * (box.h / 2);
    const up = it.pct >= 0;
    const color = up ? colors['--green'] : colors['--red'];
    const y = up ? zeroY - bh : zeroY;
    s += `<rect x="${x}" y="${y}" width="${barW}" height="${bh}" fill="${color}" rx="3" opacity="0.88"/>`;
    s += `<text x="${cx}" y="${up ? y - 6 : y + bh + 14}" text-anchor="middle" fill="${color}" font-family="JetBrains Mono" font-size="11" font-weight="600">${up ? '+' : ''}${fmt(it.pct, 2)}%</text>`;
    s += `<text x="${cx}" y="${h - 12}" text-anchor="middle" fill="${colors['--text-dim']}" font-family="Inter" font-size="11" font-weight="600">${it.name}</text>`;
    s += `<text x="${cx}" y="${h - 24}" text-anchor="middle" fill="${colors['--text-muted']}" font-family="JetBrains Mono" font-size="9">${up ? '+' : '−'}€${fmt(Math.abs(it.abs))}</text>`;
  });

  currentTooltipFn = null;
  currentMonths = [];
  svg.innerHTML = s;
}

// ============ TOOLTIP & INTERACCIÓN ============
function tooltipHtml(title, rows) {
  return `
    <div class="tip-title mono">${title}</div>
    ${rows.map(r => `
      <div class="tip-row">
        <span class="tip-dot" style="background:${r.color}"></span>
        <span class="tip-label">${r.label}</span>
        <span class="tip-value mono">${r.value}</span>
      </div>
    `).join('')}
  `;
}

function pointerToIndex(e, svg) {
  if (!currentMonths.length) return -1;
  const rect = svg.getBoundingClientRect();
  const vb = svg.getAttribute('viewBox').split(' ').map(Number);
  const vbW = vb[2], vbH = vb[3];
  const x = (e.clientX - rect.left) * (vbW / rect.width);
  const box = innerBox(vbW, vbH);
  const rel = Math.max(0, Math.min(box.w, x - box.x));
  if (currentXMode === 'edge') {
    const stepX = currentMonths.length > 1 ? box.w / (currentMonths.length - 1) : 0;
    return stepX > 0 ? Math.round(rel / stepX) : 0;
  }
  const slotW = box.w / currentMonths.length;
  return Math.max(0, Math.min(currentMonths.length - 1, Math.floor(rel / slotW)));
}

function cursorXForIndex(svg, idx) {
  const vb = svg.getAttribute('viewBox').split(' ').map(Number);
  const vbW = vb[2], vbH = vb[3];
  const box = innerBox(vbW, vbH);
  if (currentXMode === 'edge') {
    const stepX = currentMonths.length > 1 ? box.w / (currentMonths.length - 1) : 0;
    return box.x + idx * stepX;
  }
  const slotW = box.w / currentMonths.length;
  return box.x + (idx + 0.5) * slotW;
}

function onPointerMove(e) {
  if (!currentTooltipFn) return;
  const svg = document.getElementById('chartModalSvg');
  if (!svg) return;
  const idx = pointerToIndex(e, svg);
  if (idx < 0) return;
  const cursorX = cursorXForIndex(svg, idx);
  const cursor = svg.querySelector('.chart-cursor');
  if (cursor) {
    cursor.setAttribute('x1', cursorX);
    cursor.setAttribute('x2', cursorX);
    cursor.setAttribute('opacity', '1');
  }
  const tip = document.getElementById('chartTooltip');
  tip.innerHTML = currentTooltipFn(idx);
  tip.style.display = 'block';
  const svgRect = svg.getBoundingClientRect();
  const vb = svg.getAttribute('viewBox').split(' ').map(Number);
  const cursorClientX = svgRect.left + cursorX * (svgRect.width / vb[2]);
  const tipRect = tip.getBoundingClientRect();
  const margin = 12;
  let left = cursorClientX + margin;
  if (left + tipRect.width > window.innerWidth - 8) {
    left = cursorClientX - tipRect.width - margin;
  }
  if (left < 8) left = 8;
  let top = svgRect.top + 12;
  if (top + tipRect.height > window.innerHeight - 8) {
    top = Math.max(8, window.innerHeight - tipRect.height - 8);
  }
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function onPointerLeave() {
  const svg = document.getElementById('chartModalSvg');
  const cursor = svg?.querySelector('.chart-cursor');
  if (cursor) cursor.setAttribute('opacity', '0');
  const tip = document.getElementById('chartTooltip');
  if (tip) tip.style.display = 'none';
}

// ============ RENDER ORQUESTADOR ============
function render() {
  const svg = document.getElementById('chartModalSvg');
  if (!svg) return;
  loadColors();
  onPointerLeave();

  const data = computeMonthlySeries();
  const months = applyRange(data.months);

  // Bajar cierres mensuales que falten y repintar al llegar. ensureHistPrices
  // devuelve false si no hay nada pendiente, así que no hay bucle de renders.
  if (data.months.length > 0) {
    ensureHistPrices(data.months).then(changed => {
      const modal = document.getElementById('chartModal');
      if (changed && modal?.classList.contains('open')) render();
    });
  }

  // Si no es 'compare' y no hay meses → estado vacío
  if (state.type !== 'compare' && months.length === 0) {
    svg.innerHTML = `<text x="50%" y="50%" text-anchor="middle" fill="${colors['--text-muted']}" font-family="Inter" font-size="14">Sin movimientos para mostrar</text>`;
    updateSummary([], {});
    return;
  }

  // Dimensiones reales
  const rect = svg.getBoundingClientRect();
  const w = Math.max(rect.width, 320);
  const h = Math.max(rect.height, 220);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

  switch (state.type) {
    case 'line':    renderLine(svg, w, h, months, data.byMonth); break;
    case 'stacked': renderStacked(svg, w, h, months, data.byMonth); break;
    case 'bars':    renderBars(svg, w, h, months, data.byMonth); break;
    case 'compare': renderCompare(svg, w, h); break;
  }

  updateSummary(months, data.byMonth);
}

function updateSummary(months, byMonth) {
  const el = document.getElementById('chartModalSummary');
  if (!el) return;
  if (state.type === 'compare') {
    const positions = computePositions();
    const totalPnl = Object.values(positions).reduce((s, p) => s + p.totalPnl, 0);
    const sign = totalPnl >= 0 ? '+' : '−';
    el.innerHTML = `<span>P&L total</span><strong class="${totalPnl >= 0 ? 'up' : 'down'}">${sign}€${fmt(Math.abs(totalPnl))}</strong>`;
    return;
  }
  if (months.length === 0) { el.textContent = '—'; return; }
  const assets = visibleAssets();
  const positions = computePositions();
  const currentValue = assets.reduce((s, a) => s + (positions[a]?.currentValue || 0), 0);
  const last = months[months.length - 1];
  const totalCost = assets.reduce((s, a) => s + (byMonth[last].costBaseByAsset[a] || 0), 0);
  const totalIn = months.reduce((s, m) => s + assets.reduce((ss, a) => ss + (byMonth[m].inflowByAsset[a] || 0), 0), 0);
  const totalOut = months.reduce((s, m) => s + assets.reduce((ss, a) => ss + (byMonth[m].proceedsByAsset[a] || 0), 0), 0);
  el.innerHTML = `
    <span>Valor <strong>€${fmtSmart(currentValue)}</strong></span>
    <span>Coste base <strong>€${fmtSmart(totalCost)}</strong></span>
    <span>Aportado <strong class="up">€${fmtSmart(totalIn)}</strong></span>
    <span>Retirado <strong class="down">€${fmtSmart(totalOut)}</strong></span>
  `;
}

// ============ SETUP ============
function renderAssetChips() {
  const container = document.getElementById('chartAssetChips');
  if (!container) return;
  // Tickers nuevos desde la última apertura → visibles por defecto.
  Object.keys(ASSETS).forEach(k => {
    if (!knownAssets.has(k)) { knownAssets.add(k); state.visibleAssets.add(k); }
  });
  // Purgar activos eliminados para no arrastrar claves muertas.
  [...knownAssets].forEach(k => {
    if (!ASSETS[k]) { knownAssets.delete(k); state.visibleAssets.delete(k); }
  });
  container.innerHTML = Object.entries(ASSETS).map(([k, meta]) => `
    <button class="chip asset-chip ${state.visibleAssets.has(k) ? 'active' : ''}" data-asset="${k}">
      <span class="chip-dot" style="background:${meta.color}"></span>${meta.short}
    </button>
  `).join('');
  container.querySelectorAll('.chip').forEach(c => {
    c.addEventListener('click', () => {
      const k = c.dataset.asset;
      if (state.visibleAssets.has(k)) state.visibleAssets.delete(k);
      else state.visibleAssets.add(k);
      c.classList.toggle('active');
      render();
    });
  });
}

function debouncedResize() {
  const modal = document.getElementById('chartModal');
  if (!modal?.classList.contains('open')) return;
  if (resizeRaf) cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(render);
}

export function openChartModal() {
  const modal = document.getElementById('chartModal');
  if (!modal) return;
  // Reconstruir los chips en cada apertura para reflejar altas/bajas de activos
  // hechas durante la sesión (antes sólo se generaban una vez en setup).
  renderAssetChips();
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  // Esperar a que el modal ocupe espacio para medir el SVG
  requestAnimationFrame(() => requestAnimationFrame(render));
}

function closeChartModal() {
  const modal = document.getElementById('chartModal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  onPointerLeave();
  // Vaciar el SVG al cerrar. Contiene un <rect class="chart-touch-zone"
  // pointer-events="all"> que, al ser un hijo que reactiva pointer-events,
  // sigue siendo "clicable" aunque el modal tenga pointer-events:none. Como el
  // modal ocupa toda la pantalla (inset:0) con opacity:0, ese rect invisible
  // capturaba los clics de los tabs y el filtro que quedan debajo. Sin
  // contenido, no intercepta nada. render() lo regenera al reabrir.
  const svg = document.getElementById('chartModalSvg');
  if (svg) svg.innerHTML = '';
}

export function setupChartModal() {
  const modal = document.getElementById('chartModal');
  if (!modal) return;

  document.getElementById('chartModalClose')?.addEventListener('click', closeChartModal);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modal.classList.contains('open')) closeChartModal();
  });

  document.querySelectorAll('#chartTypeChips .chip').forEach(c => {
    c.addEventListener('click', () => {
      document.querySelectorAll('#chartTypeChips .chip').forEach(b => b.classList.remove('active'));
      c.classList.add('active');
      state.type = c.dataset.type;
      const assetGroup = document.getElementById('chartAssetGroup');
      if (assetGroup) assetGroup.style.display = state.type === 'compare' ? 'none' : '';
      render();
    });
  });

  document.querySelectorAll('#chartRangeChips .chip').forEach(c => {
    c.addEventListener('click', () => {
      document.querySelectorAll('#chartRangeChips .chip').forEach(b => b.classList.remove('active'));
      c.classList.add('active');
      state.range = c.dataset.range;
      render();
    });
  });

  renderAssetChips();

  // Tap en el chart del dashboard
  document.getElementById('evolutionCard')?.addEventListener('click', openChartModal);

  // Interacción del SVG
  const svg = document.getElementById('chartModalSvg');
  if (svg) {
    svg.addEventListener('pointermove', onPointerMove);
    svg.addEventListener('pointerdown', onPointerMove);
    svg.addEventListener('pointerleave', onPointerLeave);
    svg.addEventListener('pointercancel', onPointerLeave);
  }

  window.addEventListener('resize', debouncedResize);
  window.addEventListener('orientationchange', debouncedResize);
}
