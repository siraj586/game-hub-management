import { useState } from 'react';
import { useApp } from '../context/AppContext';
import BuffetItemGrid from './BuffetItemGrid';
import { isItemAvailable } from '../utils/cafe';
import { getFineCurrencyStep } from '../utils/currency';
import { hasPermission } from '../utils/permissions';

const SessionOrderModal = ({ session, onClose }) => {
  const { cafeItems, baseCurrency, addOrderToSession, permissions, t } = useApp();
  const fineStep = getFineCurrencyStep(baseCurrency);
  const [note, setNote] = useState('');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [customCost, setCustomCost] = useState('');
  const [customQty, setCustomQty] = useState(1);
  const [submittingCustom, setSubmittingCustom] = useState(false);

  if (!session) return null;

  const canAdd = hasPermission(permissions, 'can_add_session_order');
  const canAddCustom = canAdd && hasPermission(permissions, 'can_add_custom_item');
  const activeItems = cafeItems.filter((item) => item.isActive !== false);

  const handleAdd = async (item) => {
    if (!canAdd || !isItemAvailable(item)) return;
    const ok = await addOrderToSession(session.id, item.id, item.name, item.price, 1, {
      note: note.trim(),
    });
    if (ok && note.trim()) setNote('');
  };

  const handleAddCustom = async (e) => {
    e.preventDefault();
    if (!canAddCustom || !customName.trim() || customPrice === '') return;
    setSubmittingCustom(true);
    const ok = await addOrderToSession(
      session.id,
      null,
      customName.trim(),
      Number(customPrice),
      Math.max(1, parseInt(customQty, 10) || 1),
      {
        note: note.trim(),
        costPrice: customCost === '' ? 0 : Number(customCost),
      }
    );
    setSubmittingCustom(false);
    if (ok) {
      setCustomName('');
      setCustomPrice('');
      setCustomCost('');
      setCustomQty(1);
      setNote('');
      setShowCustomForm(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white dark:bg-gray-800 w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[88vh] flex flex-col animate-fade-in-up">
        <div className="p-5 border-b dark:border-gray-700 border-gray-200 flex justify-between items-start gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-amber-500 mb-1">
              <i className="fas fa-coffee me-1" />
              {t('add_buffet_to_session')}
            </p>
            <h2 className="text-xl font-black dark:text-white text-gray-800">{session.name}</h2>
            <p className="text-sm dark:text-gray-400 text-gray-500 font-mono mt-0.5">
              {session.stationId} · {session.deviceType}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full dark:bg-gray-700 bg-gray-100 text-gray-500 hover:text-red-500 flex items-center justify-center shrink-0"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto custom-scrollbar flex-1 space-y-4">
          {!canAdd ? (
            <p className="text-center text-gray-500 py-8">{t('view_only')}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[200px]">
                  <input
                    type="text"
                    maxLength={200}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={`${t('order_note_optional')}: ${t('order_note_placeholder')}`}
                    className="w-full px-3 py-2 rounded-xl border text-xs dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white outline-none focus:ring-2 focus:ring-amber-500/40"
                  />
                </div>
                {canAddCustom && (
                  <button
                    type="button"
                    onClick={() => setShowCustomForm((prev) => !prev)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border transition ${
                      showCustomForm
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30 hover:bg-indigo-500 hover:text-white'
                    }`}
                  >
                    <i className={`fas ${showCustomForm ? 'fa-times' : 'fa-pen-to-square'} me-1.5`} />
                    {showCustomForm ? t('cancel') : t('add_custom_item')}
                  </button>
                )}
              </div>

              {showCustomForm && canAddCustom && (
                <form
                  onSubmit={handleAddCustom}
                  className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-3"
                >
                  <p className="text-xs font-black text-indigo-600 dark:text-indigo-400 uppercase">
                    <i className="fas fa-sparkles me-1.5" />
                    {t('custom_item')}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      required
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder={t('custom_item_placeholder')}
                      className="sm:col-span-2 px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white"
                    />
                    <input
                      type="number"
                      required
                      min="0"
                      step={fineStep}
                      value={customPrice}
                      onChange={(e) => setCustomPrice(e.target.value)}
                      placeholder={`${t('custom_item_price')} (${baseCurrency})`}
                      className="px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        min="0"
                        step={fineStep}
                        value={customCost}
                        onChange={(e) => setCustomCost(e.target.value)}
                        placeholder={`${t('custom_item_cost')} (${baseCurrency})`}
                        className="px-2.5 py-2 rounded-lg border text-xs dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white"
                      />
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={customQty}
                        onChange={(e) => setCustomQty(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border text-sm font-mono dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={submittingCustom || !customName.trim() || customPrice === ''}
                    className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black disabled:opacity-50"
                  >
                    <i className="fas fa-plus me-1.5" />
                    {t('add_to_order')}
                  </button>
                </form>
              )}

              <BuffetItemGrid
                items={activeItems}
                onItemClick={handleAdd}
                stockLabel={t('stock')}
                madeToOrderLabel={t('open_stock_short')}
                allCategoriesLabel={t('all_categories')}
                columns="grid-cols-2 sm:grid-cols-3"
                getItemDisabled={(item) => !isItemAvailable(item)}
              />
            </>
          )}
        </div>

        <div className="p-4 border-t dark:border-gray-700 border-gray-200">
          <button
            type="button"
            onClick={onClose}
            className="w-full py-3 rounded-xl dark:bg-gray-700 bg-gray-100 dark:text-gray-300 text-gray-700 font-bold"
          >
            {t('close')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default SessionOrderModal;
