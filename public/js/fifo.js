// Motor FIFO (criterio fiscal en España): procesa las txs en orden cronológico
// para calcular coste base de retiros, P&L realizada y posiciones agregadas.

import { ASSETS } from './constants.js';
import { txs, prices } from './state.js';
import { txToEur } from './fx.js';

// Procesa todas las txs de un activo y devuelve:
//  - lots: aportaciones restantes (qty + costEur por lote, en orden FIFO)
//  - totalQty, totalInvested (lo que queda activo)
//  - realized: P&L acumulado de retiros
//  - withdrawals: array de retiros con su coste base FIFO calculado
export function buildFifoState(asset, upToTxId = null) {
  const assetTxs = txs
    .filter(t => t.asset === asset)
    .sort((a, b) => {
      // Orden cronológico, desempatando por id (orden de inserción)
      const d = a.date.localeCompare(b.date);
      return d !== 0 ? d : a.id - b.id;
    });

  const lots = []; // { qty, costEur, date, id }
  const withdrawals = [];
  let realized = 0;

  for (const tx of assetTxs) {
    const { eur, feeEur } = txToEur(tx);

    if (tx.type === 'sell') {
      // Retiro: consumir lotes FIFO hasta cubrir tx.qty
      let remaining = tx.qty || 0;
      let costBase = 0;

      while (remaining > 0 && lots.length > 0) {
        const lot = lots[0];
        if (lot.qty <= remaining) {
          costBase += lot.costEur;
          remaining -= lot.qty;
          lots.shift();
        } else {
          const portion = remaining / lot.qty;
          const portionCost = lot.costEur * portion;
          costBase += portionCost;
          lot.qty -= remaining;
          lot.costEur -= portionCost;
          remaining = 0;
        }
      }

      // P&L = (recibido neto) - coste base
      // El "recibido" en un retiro es eur (lo que sacaste); la comisión la restamos
      const proceeds = eur - feeEur;
      const pnl = proceeds - costBase;
      realized += pnl;

      const w = {
        tx,
        qtyWithdrawn: tx.qty || 0,
        qtyShortfall: remaining, // si > 0, has retirado más de lo que tienes registrado
        costBase,
        proceeds,
        pnl,
        feeEur,
      };
      withdrawals.push(w);

      if (upToTxId && tx.id === upToTxId) return { lots, withdrawals, realized, currentTxResult: w };
    } else {
      // Aportación: añadir lote
      // El coste base de un lote incluye la comisión de la compra
      const lotCost = eur + feeEur;
      lots.push({
        qty: tx.qty || 0,
        costEur: tx.qty > 0 ? lotCost : 0, // si no hay qty, no hay lote consumible
        investedNet: eur, // sin comisión, para reporting separado
        date: tx.date,
        id: tx.id,
      });
    }
  }

  const totalQty = lots.reduce((s, l) => s + l.qty, 0);
  const totalInvested = lots.reduce((s, l) => s + l.costEur, 0);

  return { lots, withdrawals, realized, totalQty, totalInvested };
}

// Simula un retiro hipotético para preview de P&L (sin guardar nada).
export function simulateWithdrawal(asset, qty, proceedsEur, feeEur) {
  const state = buildFifoState(asset);
  let remaining = qty;
  let costBase = 0;
  const lotsCopy = state.lots.map(l => ({ ...l }));

  while (remaining > 0 && lotsCopy.length > 0) {
    const lot = lotsCopy[0];
    if (lot.qty <= remaining) {
      costBase += lot.costEur;
      remaining -= lot.qty;
      lotsCopy.shift();
    } else {
      const portion = remaining / lot.qty;
      costBase += lot.costEur * portion;
      lot.qty -= remaining;
      lot.costEur -= lot.costEur * portion;
      remaining = 0;
    }
  }

  return {
    costBase,
    proceeds: proceedsEur - feeEur,
    pnl: (proceedsEur - feeEur) - costBase,
    shortfall: remaining,
    availableQty: state.totalQty,
  };
}

// Posiciones agregadas por activo, listas para renderizar.
export function computePositions() {
  const map = {};
  Object.keys(ASSETS).forEach(k => {
    const state = buildFifoState(k);

    // Comisiones totales (de todas las txs, compras y ventas)
    let totalFees = 0;
    let totalGrossInvested = 0; // bruto histórico aportado (ignora retiros)
    let buyCount = 0;
    let sellCount = 0;

    txs.filter(t => t.asset === k).forEach(t => {
      const { eur, feeEur } = txToEur(t);
      totalFees += feeEur;
      if (t.type === 'sell') {
        sellCount += 1;
      } else {
        totalGrossInvested += eur;
        buyCount += 1;
      }
    });

    const p = {
      asset: k,
      qty: state.totalQty,                     // unidades restantes tras FIFO
      invested: state.totalInvested,           // coste base de las unidades restantes (incluye comisiones de compra)
      grossInvested: totalGrossInvested,       // total histórico aportado (sin restar retiros)
      realized: state.realized,                // P&L acumulado de retiros
      withdrawalCount: state.withdrawals.length,
      fees: totalFees,
      txCount: buyCount + sellCount,
      buyCount,
      sellCount,
    };

    p.avgPrice = p.qty > 0 ? p.invested / p.qty : 0;
    p.currentPrice = prices[k] || 0;
    p.currentValue = (p.qty > 0 && p.currentPrice > 0)
      ? p.qty * p.currentPrice
      : p.invested;
    p.hasMarketValue = p.qty > 0 && p.currentPrice > 0;
    // P&L no realizada (sobre lo que aún tienes en cartera)
    p.unrealizedPnl = p.currentValue - p.invested;
    p.unrealizedPnlPct = p.invested > 0 ? (p.unrealizedPnl / p.invested) * 100 : 0;
    // P&L total = realizada + no realizada
    p.totalPnl = p.realized + p.unrealizedPnl;
    // Conservamos pnl/pnlPct apuntando al no realizado para compatibilidad con el render existente
    p.pnl = p.unrealizedPnl;
    p.pnlPct = p.unrealizedPnlPct;
    p.feesPct = p.grossInvested > 0 ? (p.fees / p.grossInvested) * 100 : 0;

    map[k] = p;
  });
  return map;
}
