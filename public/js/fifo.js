// Motor FIFO (criterio fiscal en España): procesa las txs en orden cronológico
// para calcular coste base de retiros y conversiones, P&L realizada y posiciones agregadas.

import { ASSETS } from './constants.js';
import { txs, prices } from './state.js';
import { txToEur } from './fx.js';

// Procesa todas las txs que afecten a un activo y devuelve:
//  - lots: aportaciones/adquisiciones restantes (qty + costEur por lote, en orden FIFO)
//  - totalQty, totalInvested (lo que queda activo)
//  - realized: P&L acumulado de retiros y conversiones salientes
//  - withdrawals: array de retiros/conversiones salientes con su coste base FIFO calculado
export function buildFifoState(asset, upToTxId = null) {
  const assetTxs = txs
    .filter(t => t.asset === asset || (t.type === 'convert' && (t.fromAsset === asset || t.toAsset === asset)))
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
    const isConvertOut = tx.type === 'convert' && tx.fromAsset === asset;
    const isConvertIn = tx.type === 'convert' && tx.toAsset === asset;
    const isSell = tx.type === 'sell';

    if (isSell || isConvertOut) {
      // Retiro o Conversión Saliente: consumir lotes FIFO hasta cubrir las unidades
      const qtyToWithdraw = isConvertOut ? (tx.fromQty || 0) : (tx.qty || 0);
      let remaining = qtyToWithdraw;
      let costBase = 0;

      while (remaining > 1e-7 && lots.length > 0) {
        const lot = lots[0];
        if (lot.qty <= remaining + 1e-7) {
          costBase += lot.costEur;
          remaining -= lot.qty;
          if (Math.abs(remaining) < 1e-7) remaining = 0;
          lots.shift();
        } else {
          const portion = remaining / lot.qty;
          const portionCost = lot.costEur * portion;
          costBase += portionCost;
          lot.qty -= remaining;
          lot.costEur -= portionCost;
          if (Math.abs(lot.qty) < 1e-7 || Math.abs(lot.costEur) < 1e-6) {
            lots.shift();
          }
          remaining = 0;
        }
      }

      // P&L = (recibido neto) - coste base
      // En retiro o conversión de salida, la comisión se resta del valor obtenido
      const proceeds = eur - feeEur;
      const pnl = proceeds - costBase;
      realized += pnl;

      const w = {
        tx,
        qtyWithdrawn: qtyToWithdraw,
        qtyShortfall: remaining, // si > 0, se ha retirado más de lo registrado
        costBase,
        proceeds,
        pnl,
        feeEur,
        isConvert: isConvertOut,
      };
      withdrawals.push(w);

      if (upToTxId && tx.id === upToTxId) return { lots, withdrawals, realized, currentTxResult: w };
    } else {
      // Aportación (buy) o Conversión Entrante (convert in): añadir lote
      // El coste base de un lote incluye la comisión de la operación
      const lotQty = isConvertIn ? (tx.toQty || 0) : (tx.qty || 0);
      const lotCost = eur + feeEur;
      lots.push({
        qty: lotQty,
        costEur: lotQty > 0 ? lotCost : 0, // si no hay qty, no hay lote consumible
        investedNet: eur, // sin comisión, para reporting separado
        date: tx.date,
        id: tx.id,
      });
    }
  }

  let totalQty = lots.reduce((s, l) => s + l.qty, 0);
  let totalInvested = lots.reduce((s, l) => s + l.costEur, 0);
  if (totalQty < 1e-7 || totalInvested < 1e-6) {
    totalQty = 0;
    totalInvested = 0;
  }

  return { lots, withdrawals, realized, totalQty, totalInvested };
}

// Simula un retiro o conversión hipotética para preview de P&L (sin guardar nada).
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

    // Comisiones totales (de todas las txs que involucren al activo)
    let totalFees = 0;
    let totalGrossInvested = 0; // bruto histórico aportado o entrante
    let buyCount = 0;
    let sellCount = 0;
    let convertCount = 0;

    txs.forEach(t => {
      const isAssetDirect = t.asset === k && t.type !== 'convert';
      const isConvertOut = t.type === 'convert' && t.fromAsset === k;
      const isConvertIn = t.type === 'convert' && t.toAsset === k;

      if (!isAssetDirect && !isConvertOut && !isConvertIn) return;

      const { eur, feeEur } = txToEur(t);
      if (isConvertOut || isAssetDirect) {
        totalFees += feeEur;
      }

      if (t.type === 'sell' || isConvertOut) {
        if (t.type === 'sell') sellCount += 1;
        else convertCount += 1;
      } else {
        totalGrossInvested += eur;
        if (t.type === 'buy') buyCount += 1;
        else convertCount += 1;
      }
    });

    const isClosed = state.totalQty <= 1e-7;
    const qty = isClosed ? 0 : state.totalQty;
    const invested = isClosed ? 0 : state.totalInvested;
    const realized = state.realized;
    const grossInvested = totalGrossInvested;
    const closedPnlPct = grossInvested > 0 ? (realized / grossInvested) * 100 : 0;

    const p = {
      asset: k,
      qty,
      invested,
      grossInvested,
      realized,
      withdrawalCount: state.withdrawals.length,
      fees: totalFees,
      txCount: buyCount + sellCount + convertCount,
      buyCount,
      sellCount,
      convertCount,
      isClosed,
      closedPnlPct,
    };

    p.avgPrice = p.qty > 0 ? p.invested / p.qty : 0;
    p.currentPrice = prices[k] || 0;
    p.currentValue = (!isClosed && p.qty > 0 && p.currentPrice > 0)
      ? p.qty * p.currentPrice
      : (isClosed ? 0 : p.invested);
    p.hasMarketValue = !isClosed && p.qty > 0 && p.currentPrice > 0;

    // P&L no realizada (sobre lo que aún tienes en cartera)
    p.unrealizedPnl = isClosed ? 0 : (p.currentValue - p.invested);
    p.unrealizedPnlPct = (!isClosed && p.invested > 0) ? (p.unrealizedPnl / p.invested) * 100 : 0;

    // P&L total = realizada + no realizada
    p.totalPnl = p.realized + p.unrealizedPnl;

    // Para compatibilidad con filtros y render:
    p.pnl = isClosed ? p.realized : p.unrealizedPnl;
    p.pnlPct = isClosed ? p.closedPnlPct : p.unrealizedPnlPct;
    p.feesPct = p.grossInvested > 0 ? (p.fees / p.grossInvested) * 100 : 0;

    map[k] = p;
  });
  return map;
}
