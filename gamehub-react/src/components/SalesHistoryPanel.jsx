import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { useApp } from '../context/AppContext';
import { formatCurrencyAmount } from '../utils/currency';
import { saleRefundState } from '../utils/refunds';
import RefundSaleModal from './RefundSaleModal';

const itemsSummary = (items) =>
  (items || []).map((item) => (item.quantity > 1 ? `${item.quantity}× ${item.item_name}` : item.item_name)).join(', ');

const SalesHistoryPanel = ({ canRefund }) => {
  const { showAlert, t } = useApp();
  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refunding, setRefunding] = useState(null);
  // Empty means "today" (the shop's business day); a customer may come back later.
  const [day, setDay] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await axios.get('/sales/', { params: { date: day || 'today', page_size: 100 } });
      setSales(Array.isArray(data) ? data : data.results || []);
    } catch {
      await showAlert(t('sales_load_failed'), { title: t('dialog_error'), variant: 'danger' });
    } finally {
      setLoading(false);
    }
    // showAlert and t change identity between renders; reload only for a new day.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

  useEffect(() => {
    load();
  }, [load]);

  const handleDone = (updated) => {
    setSales((prev) => prev.map((sale) => (sale.id === updated.id ? updated : sale)));
    setRefunding(null);
  };

  return (
    <div className="rounded-2xl p-5 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-lg space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold uppercase tracking-widest text-gray-500">{t('sales_tab_today')}</h3>
        <label className="flex items-center gap-2 text-xs font-semibold text-gray-500">
          {t('sales_day')}
          <input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
            className="px-2 py-1 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white"
          />
        </label>
      </div>

      {!loading && sales.length === 0 && (
        <p className="text-center text-gray-500 py-8">{day ? t('no_sales_day') : t('no_sales_today')}</p>
      )}

      <ul className="space-y-2">
        {sales.map((sale) => {
          const state = saleRefundState(sale);
          return (
            <li
              key={sale.id}
              className="p-3 rounded-xl border dark:border-gray-700 border-gray-200 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs text-gray-500">
                  <span className="font-mono">#{sale.id}</span>
                  <span>{new Date(sale.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  <span>· {sale.username}</span>
                  {state !== 'none' && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        state === 'full' ? 'bg-rose-500/15 text-rose-500' : 'bg-amber-500/15 text-amber-600'
                      }`}
                    >
                      {state === 'full' ? t('refund_full_badge') : t('refund_partial_badge')}
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold dark:text-white truncate">{itemsSummary(sale.items)}</p>
                {sale.refunds?.length > 0 && (
                  <p className="text-[11px] text-rose-500">
                    {t('refund_history')}: −{formatCurrencyAmount(sale.refunded_paid_amount, sale.payment_currency)}
                    {sale.refunds.some((r) => r.reason) && ` · ${sale.refunds.map((r) => r.reason).filter(Boolean).join(' · ')}`}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-3">
                <span className="font-black dark:text-white">
                  {formatCurrencyAmount(sale.paid_amount, sale.payment_currency)}
                </span>
                {canRefund && state !== 'full' && (
                  <button
                    type="button"
                    onClick={() => setRefunding(sale)}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500 hover:text-white transition"
                  >
                    <i className="fas fa-rotate-left me-1.5" />
                    {t('refund')}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {refunding && (
        <RefundSaleModal sale={refunding} onClose={() => setRefunding(null)} onDone={handleDone} />
      )}
    </div>
  );
};

export default SalesHistoryPanel;
