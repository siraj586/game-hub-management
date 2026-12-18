const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

// What the customer gets back, in the currency they paid. Mirrors the server:
// a share of what was paid, never more than what is still left to give back.
// The server's figure is the final one; this is only the on-screen preview.
export const refundablePaidEstimate = (sale, refundBase, baseCurrency) => {
  if (!sale || !(refundBase > 0)) return 0;
  const paid = Number(sale.paid_amount || 0);
  const left = Math.max(0, paid - Number(sale.refunded_paid_amount || 0));
  const total = Number(sale.total_price || 0);
  let share;
  if ((sale.payment_currency || baseCurrency) === baseCurrency) share = refundBase;
  else share = total > 0 ? (paid * refundBase) / total : 0;
  return Math.min(round2(share), round2(left));
};

export const saleRefundState = (sale) => {
  if (!sale?.refunds?.length) return 'none';
  return sale.is_fully_refunded ? 'full' : 'partial';
};
