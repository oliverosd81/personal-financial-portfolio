// Formulario "Operar": aportaciones, retiros y conversiones, con preview de tasa y P&L.

import { ASSETS } from './constants.js';
import { txs, prices, histPrices } from './state.js';
import { buildFifoState, simulateWithdrawal } from './fifo.js';
import { fetchUsdEurRate } from './fx.js';
import { ensureHistPrices, currentMonthKey } from './hist-prices.js';
import { fmt } from './format.js';
import { scheduleSave } from './sync.js';
import { renderDashboard } from './dashboard.js';
import { renderHistory } from './history.js';
import { renderFees } from './fees.js';

let selectedCurrency = 'EUR';
let selectedOp = 'buy';

export function setToday() {
  const d = new Date();
  const dStr = d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
  document.getElementById('todayDate').textContent = dStr.toUpperCase();
  document.getElementById('txDate').value = d.toISOString().slice(0, 10);
}

export function updateFormUI() {
  const isSell = selectedOp === 'sell';
  const isConvert = selectedOp === 'convert';

  const assetLabel = document.getElementById('assetLabel');
  if (assetLabel) assetLabel.textContent = isConvert ? 'Activo entregado (origen)' : 'Activo';

  const targetGroup = document.getElementById('formGroupTargetAsset');
  if (targetGroup) targetGroup.style.display = isConvert ? 'block' : 'none';

  const fromQtyGroup = document.getElementById('formGroupFromQty');
  if (fromQtyGroup) fromQtyGroup.style.display = isConvert ? 'block' : 'none';

  const amountLabel = document.getElementById('amountLabel');
  if (amountLabel) {
    amountLabel.textContent = isConvert
      ? 'Valor de la operación'
      : (isSell ? 'Importe recibido' : 'Importe aportado');
  }

  const qtyLabel = document.getElementById('qtyLabel');
  if (qtyLabel) {
    if (isConvert) {
      qtyLabel.innerHTML = 'Unidades recibidas (destino) <span style="color:var(--accent);text-transform:none;letter-spacing:0">(obligatorio)</span>';
    } else if (isSell) {
      qtyLabel.innerHTML = 'Unidades retiradas <span style="color:var(--red);text-transform:none;letter-spacing:0">(obligatorio)</span>';
    } else {
      qtyLabel.innerHTML = 'Unidades recibidas <span style="color:var(--text-muted);text-transform:none;letter-spacing:0">(opcional)</span>';
    }
  }

  const btn = document.querySelector('#view-add .btn');
  if (btn) {
    if (isConvert) {
      btn.textContent = 'Registrar conversión';
      btn.style.background = 'var(--accent)';
      btn.style.color = '#0a0a0a';
    } else if (isSell) {
      btn.textContent = 'Registrar retiro';
      btn.style.background = 'var(--red)';
      btn.style.color = '#fff';
    } else {
      btn.textContent = 'Registrar aportación';
      btn.style.background = 'var(--accent)';
      btn.style.color = '#0a0a0a';
    }
  }

  const helpEl = document.getElementById('formHelp');
  if (helpEl) {
    if (isConvert) {
      helpEl.innerHTML = '<strong>Cómo funciona:</strong> permuta un activo por otro (ej. XAUT por ETH). A efectos fiscales (criterio FIFO en España), computa como un <strong>retiro</strong> del activo entregado (generando plusvalía/minusvalía según su coste base) y una <strong>aportación</strong> del activo recibido con coste base igual al valor de la operación.';
    } else if (isSell) {
      helpEl.innerHTML = '<strong>Cómo funciona:</strong> introduce las <strong>unidades retiradas</strong> y el <strong>importe recibido</strong>. La app calcula el coste base por <strong>FIFO</strong> (criterio fiscal en España) y muestra la plusvalía o minusvalía realizada en EUR.';
    } else {
      helpEl.innerHTML = '<strong>Cómo funciona:</strong> introduce el importe que aportaste en su moneda original. Si eliges <strong>USD</strong>, se convierte automáticamente a EUR usando la tasa oficial del BCE del día de la aportación. Todas las métricas se muestran en EUR.';
    }
  }

  updateAvailableHint();
  updateEstimateHint();
  updatePnlPreview();
}

function updateAvailableHint() {
  const sellHint = document.getElementById('availableHint');
  const fromHint = document.getElementById('fromAvailableHint');

  if (selectedOp === 'sell') {
    if (fromHint) fromHint.style.display = 'none';
    if (sellHint) {
      const asset = document.getElementById('txAsset').value;
      const state = buildFifoState(asset);
      const meta = ASSETS[asset] || { short: asset };
      sellHint.style.display = 'block';
      if (state.totalQty <= 0) {
        sellHint.className = 'rate-hint error';
        sellHint.innerHTML = `Sin unidades disponibles de ${meta.short}. Registra primero las aportaciones.`;
      } else {
        sellHint.className = 'rate-hint';
        sellHint.innerHTML = `Disponible: <span class="rate-value">${fmt(state.totalQty, 8)} ${meta.short}</span> · coste base €${fmt(state.totalInvested)}`;
      }
    }
  } else if (selectedOp === 'convert') {
    if (sellHint) sellHint.style.display = 'none';
    if (fromHint) {
      const fromAsset = document.getElementById('txAsset').value;
      const state = buildFifoState(fromAsset);
      const meta = ASSETS[fromAsset] || { short: fromAsset };
      fromHint.style.display = 'block';
      if (state.totalQty <= 0) {
        fromHint.className = 'rate-hint error';
        fromHint.innerHTML = `Sin unidades disponibles de ${meta.short} para convertir.`;
      } else {
        fromHint.className = 'rate-hint';
        fromHint.innerHTML = `Disponible: <span class="rate-value">${fmt(state.totalQty, 8)} ${meta.short}</span> · coste base €${fmt(state.totalInvested)}`;
      }
    }
  } else {
    if (sellHint) sellHint.style.display = 'none';
    if (fromHint) fromHint.style.display = 'none';
  }
}

function updateEstimateHint() {
  const hint = document.getElementById('amountEstimateHint');
  if (!hint) return;

  if (selectedOp !== 'convert') {
    hint.style.display = 'none';
    return;
  }

  const fromAsset = document.getElementById('txAsset').value;
  const fromQty = parseFloat(document.getElementById('txFromQty').value) || 0;
  const currentEur = parseFloat(document.getElementById('txEur').value) || 0;
  const date = document.getElementById('txDate').value;
  const curMonth = currentMonthKey();
  const txMonth = date ? date.slice(0, 7) : curMonth;
  const isPast = txMonth < curMonth;

  if (isPast && (!histPrices[fromAsset] || histPrices[fromAsset][txMonth] == null)) {
    ensureHistPrices([txMonth]).then(changed => {
      if (changed) updateEstimateHint();
    }).catch(() => {});
  }

  let price = 0;
  let priceLabel = 'cotización actual';
  if (isPast && histPrices[fromAsset]?.[txMonth]) {
    price = histPrices[fromAsset][txMonth];
    priceLabel = `cierre histórico de ${txMonth}`;
  } else {
    price = prices[fromAsset] || 0;
  }

  if (fromQty > 0 && price > 0 && currentEur === 0) {
    const estEur = fromQty * price;
    hint.style.display = 'block';
    hint.className = 'rate-hint';
    hint.innerHTML = `Estimación por ${priceLabel} (${ASSETS[fromAsset]?.short || fromAsset}): <span class="rate-value" id="applyEstVal" style="cursor:pointer;text-decoration:underline">€${fmt(estEur)} (aplicar)</span>`;
    document.getElementById('applyEstVal')?.addEventListener('click', () => {
      document.getElementById('txEur').value = estEur.toFixed(2);
      hint.style.display = 'none';
      updatePnlPreview();
    });
  } else {
    hint.style.display = 'none';
  }
}

async function updatePnlPreview() {
  const preview = document.getElementById('pnlPreview');
  if (!preview) return;

  if (selectedOp === 'buy') {
    preview.style.display = 'none';
    return;
  }

  const date = document.getElementById('txDate').value;
  const fee = parseFloat(document.getElementById('txFee').value) || 0;
  const amount = parseFloat(document.getElementById('txEur').value) || 0;

  if (selectedOp === 'sell') {
    const asset = document.getElementById('txAsset').value;
    const qty = parseFloat(document.getElementById('txQty').value) || 0;

    if (qty <= 0 || amount <= 0) {
      preview.style.display = 'none';
      return;
    }

    let proceedsEur = amount;
    let feeEur = fee;
    if (selectedCurrency === 'USD' && date) {
      try {
        const today = new Date().toISOString().slice(0, 10);
        const queryDate = date >= today ? 'latest' : date;
        const { rate } = await fetchUsdEurRate(queryDate);
        proceedsEur = amount * rate;
        feeEur = fee * rate;
      } catch {
        // Fallback
      }
    }

    const sim = simulateWithdrawal(asset, qty, proceedsEur, feeEur);

    if (sim.shortfall > 0) {
      preview.className = 'pnl-preview';
      preview.innerHTML = `<div style="color:var(--red);text-align:center">⚠ Retirada superior a unidades disponibles (faltan ${fmt(sim.shortfall, 8)})</div>`;
      preview.style.display = 'block';
      return;
    }

    const isProfit = sim.pnl >= 0;
    const sign = isProfit ? '+' : '−';
    preview.className = 'pnl-preview';
    preview.innerHTML = `
      <div class="pnl-row"><span class="pnl-label">Recibido neto</span><span>€${fmt(sim.proceeds)}</span></div>
      <div class="pnl-row"><span class="pnl-label">Coste base FIFO</span><span>€${fmt(sim.costBase)}</span></div>
      <div class="pnl-row total ${isProfit ? 'up' : 'down'}">
        <span>${isProfit ? 'Plusvalía' : 'Minusvalía'} realizada</span>
        <span>${sign}€${fmt(Math.abs(sim.pnl))}</span>
      </div>`;
    preview.style.display = 'block';
    return;
  }

  if (selectedOp === 'convert') {
    const fromAsset = document.getElementById('txAsset').value;
    const toAsset = document.getElementById('txTargetAsset').value;
    const fromQty = parseFloat(document.getElementById('txFromQty').value) || 0;
    const toQty = parseFloat(document.getElementById('txQty').value) || 0;

    if (fromAsset === toAsset) {
      preview.className = 'pnl-preview';
      preview.innerHTML = `<div style="color:var(--red);text-align:center">⚠ El activo origen y destino deben ser distintos</div>`;
      preview.style.display = 'block';
      return;
    }

    if (fromQty <= 0 || toQty <= 0 || amount <= 0) {
      preview.style.display = 'none';
      return;
    }

    let proceedsEur = amount;
    let feeEur = fee;
    if (selectedCurrency === 'USD' && date) {
      try {
        const today = new Date().toISOString().slice(0, 10);
        const queryDate = date >= today ? 'latest' : date;
        const { rate } = await fetchUsdEurRate(queryDate);
        proceedsEur = amount * rate;
        feeEur = fee * rate;
      } catch {
        // Fallback
      }
    }

    const fromMeta = ASSETS[fromAsset] || { short: fromAsset };
    const toMeta = ASSETS[toAsset] || { short: toAsset };
    const sim = simulateWithdrawal(fromAsset, fromQty, proceedsEur, feeEur);

    if (sim.shortfall > 0) {
      preview.className = 'pnl-preview';
      preview.innerHTML = `<div style="color:var(--red);text-align:center">⚠ Conversión superior a unidades disponibles de ${fromMeta.short} (faltan ${fmt(sim.shortfall, 8)})</div>`;
      preview.style.display = 'block';
      return;
    }

    const isProfit = sim.pnl >= 0;
    const sign = isProfit ? '+' : '−';
    const effectiveRate = fromQty > 0 ? (toQty / fromQty) : 0;
    const newCostBase = proceedsEur + feeEur;

    preview.className = 'pnl-preview';
    preview.innerHTML = `
      <div class="pnl-row"><span class="pnl-label">Entregado (${fromMeta.short})</span><span>${fmt(fromQty, 8)} ${fromMeta.short} (Coste FIFO €${fmt(sim.costBase)})</span></div>
      <div class="pnl-row"><span class="pnl-label">Recibido (${toMeta.short})</span><span>${fmt(toQty, 8)} ${toMeta.short} (Nuevo coste €${fmt(newCostBase)})</span></div>
      <div class="pnl-row"><span class="pnl-label">Ratio efectivo</span><span>1 ${fromMeta.short} = ${fmt(effectiveRate, 6)} ${toMeta.short}</span></div>
      <div class="pnl-row total ${isProfit ? 'up' : 'down'}">
        <span>${isProfit ? 'Plusvalía' : 'Minusvalía'} realizada (${fromMeta.short})</span>
        <span>${sign}€${fmt(Math.abs(sim.pnl))}</span>
      </div>`;
    preview.style.display = 'block';
  }
}

// Preview de la tasa cuando elige USD y cambia la fecha
async function updateRatePreview() {
  const hint = document.getElementById('rateHint');
  if (selectedCurrency !== 'USD') {
    hint.style.display = 'none';
    return;
  }
  const date = document.getElementById('txDate').value;
  if (!date) {
    hint.style.display = 'none';
    return;
  }
  hint.style.display = 'block';
  hint.className = 'rate-hint';
  hint.textContent = 'Cargando tasa USD→EUR...';

  try {
    const today = new Date().toISOString().slice(0, 10);
    const queryDate = date >= today ? 'latest' : date;
    const { rate, date: actualDate } = await fetchUsdEurRate(queryDate);
    const amount = parseFloat(document.getElementById('txEur').value) || 0;
    const eurEquiv = amount * rate;
    hint.innerHTML = `Tasa BCE ${actualDate}: <span class="rate-value">1 USD = ${fmt(rate, 4)} EUR</span>${amount > 0 ? ` · ≈ €${fmt(eurEquiv, 2)}` : ''}`;
  } catch {
    hint.className = 'rate-hint error';
    hint.textContent = 'No se pudo obtener la tasa. Revisa tu conexión.';
  }
}

export async function addTx() {
  const amount = parseFloat(document.getElementById('txEur').value);
  const feeRaw = document.getElementById('txFee').value;
  const fee = feeRaw ? parseFloat(feeRaw) : 0;
  const date = document.getElementById('txDate').value;
  const currency = selectedCurrency;
  const type = selectedOp; // 'buy', 'sell' o 'convert'

  if (!amount || amount <= 0 || !date) {
    alert('Introduce el importe / valor de la operación y la fecha');
    return;
  }

  let asset = document.getElementById('txAsset').value;
  let fromAsset = null;
  let toAsset = null;
  let qty = 0;
  let fromQty = 0;
  let toQty = 0;

  if (type === 'convert') {
    fromAsset = document.getElementById('txAsset').value;
    toAsset = document.getElementById('txTargetAsset').value;
    if (fromAsset === toAsset) {
      alert('El activo origen y destino deben ser diferentes');
      return;
    }
    const fromQtyRaw = document.getElementById('txFromQty').value;
    const toQtyRaw = document.getElementById('txQty').value;
    fromQty = fromQtyRaw ? parseFloat(fromQtyRaw) : 0;
    toQty = toQtyRaw ? parseFloat(toQtyRaw) : 0;

    if (!fromQty || fromQty <= 0) {
      alert('Debes indicar las unidades entregadas del activo origen');
      return;
    }
    if (!toQty || toQty <= 0) {
      alert('Debes indicar las unidades recibidas del activo destino');
      return;
    }

    const state = buildFifoState(fromAsset);
    if (fromQty > state.totalQty + 1e-9) {
      alert(`No tienes suficientes unidades de ${ASSETS[fromAsset]?.short || fromAsset}. Disponible: ${fmt(state.totalQty, 8)}`);
      return;
    }
  } else if (type === 'sell') {
    const qtyRaw = document.getElementById('txQty').value;
    qty = qtyRaw ? parseFloat(qtyRaw) : 0;
    if (!qty || qty <= 0) {
      alert('En un retiro debes indicar las unidades retiradas');
      return;
    }
    const state = buildFifoState(asset);
    if (qty > state.totalQty + 1e-9) {
      alert(`No tienes suficientes unidades. Disponible: ${fmt(state.totalQty, 8)} ${ASSETS[asset].short}`);
      return;
    }
  } else {
    // buy
    const qtyRaw = document.getElementById('txQty').value;
    qty = qtyRaw ? parseFloat(qtyRaw) : 0;
  }

  const submitBtn = document.querySelector('#view-add .btn');
  const originalText = submitBtn.textContent;

  let fxRate = 1;
  if (currency === 'USD') {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Obteniendo tasa BCE...';
    try {
      const today = new Date().toISOString().slice(0, 10);
      const queryDate = date >= today ? 'latest' : date;
      const result = await fetchUsdEurRate(queryDate);
      fxRate = result.rate;
    } catch {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
      const manualRate = prompt(
        'No se pudo obtener la tasa USD→EUR automáticamente.\n\n' +
        '¿Quieres introducirla manualmente? (ejemplo: 0.92)\n' +
        'Cancela si prefieres reintentar más tarde.'
      );
      if (!manualRate) return;
      const parsed = parseFloat(manualRate);
      if (!parsed || parsed <= 0) {
        alert('Tasa inválida');
        return;
      }
      fxRate = parsed;
    }
  }

  if (type === 'convert') {
    txs.push({
      id: Date.now() + Math.random(),
      type: 'convert',
      fromAsset,
      toAsset,
      fromQty,
      toQty,
      amount,        // valor de la operación en moneda original
      currency,      // 'EUR' o 'USD'
      fxRate,        // 1 si EUR, tasa USD→EUR si USD
      fee,           // comisión
      date,
    });
  } else {
    txs.push({
      id: Date.now() + Math.random(),
      type,          // 'buy' o 'sell'
      asset,
      amount,        // importe en moneda original (aportado o recibido)
      currency,      // 'EUR' o 'USD'
      fxRate,        // 1 si EUR, tasa USD→EUR si USD
      qty,           // unidades (recibidas en buy, retiradas en sell)
      fee,           // comisión en moneda original
      date,
    });
  }

  scheduleSave();

  // Reset form
  document.getElementById('txEur').value = '';
  document.getElementById('txQty').value = '';
  const fromQtyInput = document.getElementById('txFromQty');
  if (fromQtyInput) fromQtyInput.value = '';
  document.getElementById('txFee').value = '';
  document.getElementById('rateHint').style.display = 'none';
  const estHint = document.getElementById('amountEstimateHint');
  if (estHint) estHint.style.display = 'none';
  document.getElementById('pnlPreview').style.display = 'none';
  submitBtn.disabled = false;
  submitBtn.textContent = originalText;

  // Switch to dashboard
  document.querySelector('[data-view="dashboard"]').click();
  renderDashboard();
  renderHistory();
  renderFees();
}

// Listeners de los toggles del formulario y del activo/cantidades.
// Se registran una vez al iniciar la app.
export function setupFormListeners() {
  // Currency toggle (EUR / USD)
  document.querySelectorAll('.cur-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.cur-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      selectedCurrency = btn.dataset.cur;
      document.getElementById('txEur').placeholder = selectedCurrency === 'USD' ? '0.00 $' : '0.00 €';
      updateRatePreview();
      updatePnlPreview();
    });
  });

  // Op toggle (Aportación / Retiro / Conversión)
  document.querySelectorAll('.op-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.op-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      selectedOp = btn.dataset.op;
      updateFormUI();
    });
  });

  // Inputs del formulario
  document.getElementById('txDate').addEventListener('change', () => {
    updateRatePreview();
    updateEstimateHint();
    updatePnlPreview();
  });
  document.getElementById('txEur').addEventListener('input', () => {
    if (selectedCurrency === 'USD') updateRatePreview();
    updateEstimateHint();
    updatePnlPreview();
  });
  document.getElementById('txQty').addEventListener('input', updatePnlPreview);
  document.getElementById('txFromQty')?.addEventListener('input', () => {
    updateEstimateHint();
    updatePnlPreview();
  });
  document.getElementById('txFee').addEventListener('input', updatePnlPreview);
  document.getElementById('txAsset').addEventListener('change', () => {
    updateAvailableHint();
    updateEstimateHint();
    updatePnlPreview();
  });
  document.getElementById('txTargetAsset')?.addEventListener('change', () => {
    updatePnlPreview();
  });
}
