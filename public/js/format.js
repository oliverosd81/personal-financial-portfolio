export function fmt(n, dec = 2) {
  if (!isFinite(n)) return '0.00';
  return n.toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

export function fmtSmart(n) {
  if (Math.abs(n) >= 1000) return fmt(n, 0);
  return fmt(n, 2);
}
