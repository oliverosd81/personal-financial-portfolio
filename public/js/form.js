// Formulario "Operar": aportaciones y retiros, con preview de tasa y P&L.

import { ASSETS } from './constants.js';
import { txs } from './state.js';
import { buildFifoState, simulateWithdrawal } from './fifo.js';
import { fetchUsdEurRate } from './fx.js';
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
  document.getElementById('amountLabel').textContent = isSell ? 'Importe recibido' : 'Importe aportado';
  document.getElementById('qtyLabel').innerHTML = isSell
    ? 'Unidades retiradas <span style="color:var(--red);text-transform:none;letter-spacing:0">(obligatorio)</span>'
    : 'Unidades recibidas <span style="color:var(--text-muted);text-transform:none;letter-spacing:0">(opcional)</span>';

  const btn = document.querySelector('#view-add .btn');
  btn.textContent = isSell ? 'Registrar retiro' : 'Registrar aportación';
  btn.style.background = isSell ? 'var(--red)' : 'var(--accent)';
  btn.style.color = isSell ? '#fff' : '#0a0a0a';

  document.getElementById('formHelp').innerHTML = isSell
    ? '<strong>Cómo funciona:</strong> introduce las <strong>unidades retiradas</strong> y el <strong>importe recibido</strong>. La app calcula el coste base por <strong>FIFO</strong> (criterio fiscal en España) y muestra la plusvalía o minusvalía realizada en EUR.'
    : '<strong>Cómo funciona:</strong> introduce el importe que aportaste en su moneda original. Si eliges <strong>USD</strong>, se convierte automáticamente a EUR usando la tasa oficial del BCE del día de la aportación. Todas las métricas se muestran en EUR.';

  updateAvailableHint();
  updatePnlPreview();
}

function updateAvailableHint() {
  const hint = document.getElementById('availableHint');
  if (selectedOp !== 'sell') {
    hint.style.display = 'none';
    return;
  }
  const asset = document.getElementById('txAsset').value;
  const state = buildFifoState(asset);
  hint.style.display = 'block';
  hint.className = 'rate-hint';
  if (state.totalQty <= 0) {
    hint.className = 'rate-hint error';
    hint.innerHTML = `Sin unidades disponibles de ${ASSETS[asset].short}. Registra primero las aportaciones.`;
  } else {
    hint.innerHTML = `Disponible: <span class="rate-value">${fmt(state.totalQty, 8)} ${ASSETS[asset].short}</span> · coste base €${fmt(state.totalInvested)}`;
  }
}

async function updatePnlPreview() {
  const preview = document.getElementById('pnlPreview');
  if (selectedOp !== 'sell') {
    preview.style.display = 'none';
    return;
  }

  const asset = document.getElementById('txAsset').value;
  const qty = parseFloat(document.getElementById('txQty').value) || 0;
  const amount = parseFloat(document.getElementById('txEur').value) || 0;
  const fee = parseFloat(document.getElementById('txFee').value) || 0;
  const date = document.getElementById('txDate').value;

  if (qty <= 0 || amount <= 0) {
    preview.style.display = 'none';
    return;
  }

  // Convertir a EUR si USD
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
      // Si falla, mostrar preview con valores en USD raw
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
  const asset = document.getElementById('txAsset').value;
  const amount = parseFloat(document.getElementById('txEur').value);
  const qtyRaw = document.getElementById('txQty').value;
  const qty = qtyRaw ? parseFloat(qtyRaw) : 0;
  const feeRaw = document.getElementById('txFee').value;
  const fee = feeRaw ? parseFloat(feeRaw) : 0;
  const date = document.getElementById('txDate').value;
  const currency = selectedCurrency;
  const type = selectedOp; // 'buy' o 'sell'

  if (!amount || amount <= 0 || !date) {
    alert('Introduce el importe y la fecha');
    return;
  }

  if (type === 'sell') {
    if (!qty || qty <= 0) {
      alert('En un retiro debes indicar las unidades retiradas');
      return;
    }
    const state = buildFifoState(asset);
    if (qty > state.totalQty + 1e-9) {
      alert(`No tienes suficientes unidades. Disponible: ${fmt(state.totalQty, 8)} ${ASSETS[asset].short}`);
      return;
    }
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
  scheduleSave();

  // Reset form
  document.getElementById('txEur').value = '';
  document.getElementById('txQty').value = '';
  document.getElementById('txFee').value = '';
  document.getElementById('rateHint').style.display = 'none';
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

  // Op toggle (Aportación / Retiro)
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
    updatePnlPreview();
  });
  document.getElementById('txEur').addEventListener('input', () => {
    if (selectedCurrency === 'USD') updateRatePreview();
    updatePnlPreview();
  });
  document.getElementById('txQty').addEventListener('input', updatePnlPreview);
  document.getElementById('txFee').addEventListener('input', updatePnlPreview);
  document.getElementById('txAsset').addEventListener('change', () => {
    updateAvailableHint();
    updatePnlPreview();
  });
}
