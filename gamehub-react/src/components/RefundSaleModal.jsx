import { useState } from 'react';
import { useApp } from '../context/AppContext';
import { formatCurrencyAmount } from '../utils/currency';
import { refundablePaidEstimate } from '../utils/refunds';

const RefundSaleModal = ({ sale, onClose, onDone }) => {
  const { baseCurrency, refundSale, showAlert, t } = useApp();
  const lines = (sale?.items || []).map((item) => ({
    ...item,
    remaining: Math.max(0, item.quantity - (item.refunded_quantity || 0)),
  }));
  const [quantities, setQuantities] = useState({});
  const [restock, setRestock] = useState(() =>
    Object.fromEntries(lines.map((line) => [line.id, Boolean(line.can_restock)])),
  );
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!sale) return null;

  const setQty = (line, next) => {
    const value = Math.min(line.remaining, Math.max(0, next));
    setQuantities((prev) => ({ ...prev, [line.id]: value }));
  };

  const chosen = lines.filter((line) => (quantities[line.id] || 0) > 0);
  const refundBase = chosen.reduce(
    (sum, line) => sum + Number(line.unit_price) * quantities[line.id],
    0,
  );
  const estimate = refundablePaidEstimate(sale, refundBase, baseCurrency);

  const handleConfirm = async () => {
    if (chosen.length === 0) {
      await showAlert(t('refund_none_selected'));
      return;
    }
    setSubmitting(true);
    const result = await refundSale(
      sale.id,
      chosen.map((line) => ({
        saleItemId: line.id,
        quantity: quantities[line.id],
        restock: Boolean(line.can_restock && restock[line.id]),
      })),
      reason.trim(),
    );
    setSubmitting(false);
    if (!result.success) return;
    const latest = result.data.refunds?.[result.data.refunds.length - 1];
    const given = latest ? -Number(latest.paid_amount) : estimate;
    await showAlert(
      t('refund_done').replace('{amount}', formatCurrencyAmount(given, sale.payment_currency)),
    );
    onDone?.(result.data);
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[70] flex items-center justify-center p-4">
      <div className="bg-white dark:bg-gray-800 w-full max-w-lg rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-start gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-widest text-rose-500">{t('refund')}</p>
            <h2 className="text-xl font-black text-gray-800 dark:text-white">
              {t('refund_sale_title').replace('{id}', sale.id)}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label={t('cancel')} className="text-gray-400 hover:text-red-500">
            <i className="fas fa-times text-xl" />
          </button>
        </div>

        <div className="p-5 max-h-[65vh] overflow-y-auto space-y-3">
          {lines.map((line) => {
            const qty = quantities[line.id] || 0;
            const done = line.remaining === 0;
            return (
              <div
                key={line.id}
                className={`p-3 rounded-xl border dark:border-gray-700 border-gray-200 ${done ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-sm truncate dark:text-white">{line.item_name}</p>
                    <p className="text-[11px] text-gray-500">
                      {formatCurrencyAmount(line.unit_price, baseCurrency)} · {t('refund_sold').replace('{n}', line.quantity)}
                      {line.refunded_quantity > 0 && (
                        <> · {t('refund_already').replace('{n}', line.refunded_quantity)}</>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={done || qty === 0}
                      onClick={() => setQty(line, qty - 1)}
                      aria-label="-"
                      className="w-8 h-8 rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300 disabled:opacity-40"
                    >
                      <i className="fas fa-minus text-xs" />
                    </button>
                    <span className="font-mono font-bold w-6 text-center dark:text-white">{qty}</span>
                    <button
                      type="button"
                      disabled={done || qty >= line.remaining}
                      onClick={() => setQty(line, qty + 1)}
                      aria-label="+"
                      className="w-8 h-8 rounded-lg bg-rose-500 text-white disabled:opacity-40"
                    >
                      <i className="fas fa-plus text-xs" />
                    </button>
                  </div>
                </div>
                {line.can_restock && qty > 0 && (
                  <label className="mt-2 flex items-center gap-2 text-xs font-semibold text-gray-600 dark:text-gray-300">
                    <input
                      type="checkbox"
                      checked={Boolean(restock[line.id])}
                      onChange={(e) => setRestock((prev) => ({ ...prev, [line.id]: e.target.checked }))}
                      className="rounded"
                    />
                    {t('refund_restock')}
                  </label>
                )}
              </div>
            );
          })}

          <label className="block">
            <span className="block text-[11px] font-semibold text-gray-500 mb-1">{t('refund_reason')}</span>
            <input
              type="text"
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border dark:bg-gray-900 dark:border-gray-700 dark:text-white"
            />
          </label>
        </div>

        <div className="p-5 border-t border-gray-200 dark:border-gray-700 space-y-3">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold uppercase text-gray-500">{t('refund_amount')}</span>
            <span className="text-2xl font-black text-rose-500">
              {formatCurrencyAmount(estimate, sale.payment_currency)}
            </span>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-gray-100 dark:bg-gray-700 dark:text-gray-200">
              {t('cancel')}
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={submitting || chosen.length === 0}
              className="px-5 py-2 rounded-xl bg-rose-500 text-white font-bold hover:bg-rose-600 disabled:opacity-40"
            >
              {t('refund_confirm')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default RefundSaleModal;
