import { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { formatCurrencyAmount, getFineCurrencyStep } from '../utils/currency';

const inputClass =
  'w-full px-3 py-2.5 rounded-xl border text-sm dark:bg-gray-950 bg-gray-50 dark:border-gray-700 border-gray-300 dark:text-white text-gray-900 outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 disabled:opacity-60 disabled:cursor-not-allowed';

const Field = ({ label, error, children }) => (
  <label className="block">
    <span className="block text-xs font-bold dark:text-gray-300 text-gray-700 mb-1.5">{label}</span>
    {children}
    {error && <span className="block text-[11px] font-bold text-red-500 mt-1">{error}</span>}
  </label>
);

const TypeCard = ({ active, disabled, onClick, icon, title, hint, activeClass }) => (
  <button
    type="button"
    aria-pressed={active}
    disabled={disabled}
    onClick={onClick}
    className={`text-start rounded-xl border-2 p-3 transition disabled:cursor-not-allowed ${
      active ? activeClass : 'dark:border-gray-700 border-gray-200 opacity-70 hover:opacity-100'
    }`}
  >
    <span className="flex items-center gap-2 text-sm font-black dark:text-white text-gray-800">
      <i className={`fas ${icon}`} />
      {title}
    </span>
    <span className="block text-[11px] text-gray-500 dark:text-gray-400 mt-1 leading-snug">{hint}</span>
  </button>
);

const toDraft = (item) => ({
  ...item,
  price: String(item.price ?? ''),
  cost_price: String(item.cost_price ?? ''),
  stock: String(item.stock ?? ''),
  minStock: String(item.minStock ?? ''),
});

/** Add (item.id is null) or edit one inventory item. */
const InventoryItemModal = ({ item, canEditCatalog, onClose, onSaved }) => {
  const { inventoryCategories, baseCurrency, saveInventoryItem, showConfirm, t } = useApp();
  // Frozen when the window opens, so a background refresh cannot reset the form.
  const [original] = useState(item);
  const [draft, setDraft] = useState(() => toDraft(item));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const confirming = useRef(false);
  const closeRef = useRef(() => {});

  const isNew = !original.id;
  const tracked = draft.trackStock !== false;
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(original));
  const fineStep = getFineCurrencyStep(baseCurrency);
  const margin = Number(draft.price || 0) - Number(draft.cost_price || 0);

  const set = (field, value) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const requestClose = async () => {
    if (saving || confirming.current) return;
    if (dirty) {
      confirming.current = true;
      const discard = await showConfirm({
        title: t('unsaved_changes'),
        message: t('discard_changes_question'),
        confirmText: t('discard_changes'),
        variant: 'danger',
      });
      confirming.current = false;
      if (!discard) return;
    }
    onClose();
  };

  useEffect(() => {
    closeRef.current = requestClose;
  });

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleSubmit = async (event) => {
    event.preventDefault();
    const nextErrors = {};
    if (!draft.name.trim()) nextErrors.name = t('inventory_item_name_required');
    if (canEditCatalog && (draft.price === '' || Number(draft.price) < 0)) {
      nextErrors.price = t('sale_price_required');
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const cleaned = {
      ...draft,
      name: draft.name.trim(),
      price: Math.max(0, Number(draft.price || 0)),
      cost_price: Math.max(0, Number(draft.cost_price || 0)),
      stock: Math.max(0, parseInt(draft.stock, 10) || 0),
      minStock: Math.max(0, parseInt(draft.minStock, 10) || 0),
    };
    setSaving(true);
    const ok = await saveInventoryItem(cleaned, isNew ? null : original);
    setSaving(false);
    if (ok) onSaved(cleaned.name);
  };

  const number = (field, step, disabled) => (
    <input
      type="number"
      inputMode="decimal"
      min="0"
      step={step}
      value={draft[field]}
      onChange={(e) => set(field, e.target.value)}
      onFocus={(e) => e.target.select()}
      disabled={disabled}
      className={`${inputClass} font-mono`}
    />
  );

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4">
      <form
        onSubmit={handleSubmit}
        noValidate
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-item-title"
        className="w-full sm:max-w-lg max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-900 shadow-2xl overflow-hidden"
      >
        <div className="shrink-0 px-5 py-4 border-b dark:border-gray-800 border-gray-200 flex items-center justify-between gap-3">
          <h3 id="inventory-item-title" className="text-lg font-black dark:text-white text-gray-800">
            <i className={`fas ${isNew ? 'fa-circle-plus' : 'fa-pen-to-square'} me-2 text-amber-500`} />
            {isNew ? t('new_product') : t('edit_product')}
          </h3>
          <button
            type="button"
            onClick={requestClose}
            aria-label={t('cancel')}
            className="w-9 h-9 rounded-full dark:bg-gray-800 bg-gray-100 text-gray-500 hover:text-red-500"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <Field label={t('item_name')} error={errors.name}>
            <input
              autoFocus={isNew}
              value={draft.name}
              onChange={(e) => set('name', e.target.value)}
              disabled={!canEditCatalog}
              placeholder={t('setup_item_placeholder')}
              className={inputClass}
            />
          </Field>

          {inventoryCategories.length > 0 && (
            <Field label={t('category')}>
              <select
                value={draft.categoryId || ''}
                onChange={(e) => set('categoryId', Number(e.target.value))}
                disabled={!canEditCatalog}
                className={inputClass}
              >
                {inventoryCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </Field>
          )}

          <div>
            <p className="text-xs font-bold dark:text-gray-300 text-gray-700 mb-1.5">{t('item_type')}</p>
            <div className="grid grid-cols-2 gap-2">
              <TypeCard
                active={tracked}
                disabled={!canEditCatalog}
                onClick={() => set('trackStock', true)}
                icon="fa-box"
                title={t('type_tracked')}
                hint={t('type_tracked_hint')}
                activeClass="border-amber-500 bg-amber-500/10"
              />
              <TypeCard
                active={!tracked}
                disabled={!canEditCatalog}
                onClick={() => set('trackStock', false)}
                icon="fa-mug-hot"
                title={t('type_made_to_order')}
                hint={t('type_made_to_order_hint')}
                activeClass="border-emerald-500 bg-emerald-500/10"
              />
            </div>
          </div>

          <div className={`grid gap-3 ${tracked ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <Field label={`${t('sale_price')} (${baseCurrency})`} error={errors.price}>
              {number('price', fineStep, !canEditCatalog)}
            </Field>
            {tracked && (
              <Field label={`${t('cost_price')} (${baseCurrency})`}>
                {number('cost_price', fineStep, !canEditCatalog)}
              </Field>
            )}
          </div>

          {tracked && (
            <>
              {Number(draft.price) > 0 && (
                <p className={`text-xs font-bold ${margin < 0 ? 'text-red-500' : 'text-emerald-500'}`}>
                  {t('profit_per_unit')}: <span dir="ltr">{formatCurrencyAmount(margin, baseCurrency)}</span>
                </p>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('quantity_available')}>{number('stock', '1', false)}</Field>
                <Field label={t('min_stock')}>{number('minStock', '1', !canEditCatalog)}</Field>
              </div>
            </>
          )}
        </div>

        <div className="shrink-0 px-5 py-3.5 border-t dark:border-gray-800 border-gray-200 flex items-center justify-between gap-3">
          <p aria-live="polite" className={`text-xs font-bold ${dirty ? 'text-amber-500' : 'text-gray-400'}`}>
            <i className={`fas ${dirty ? 'fa-circle text-[8px]' : 'fa-check'} me-1.5`} />
            {dirty ? t('unsaved_changes') : t(isNew ? 'nothing_entered_yet' : 'all_changes_saved')}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={requestClose} className="px-4 py-2.5 rounded-xl text-sm font-bold text-gray-500">
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || !dirty}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-black disabled:opacity-40 flex items-center gap-2"
            >
              <i className={`fas ${saving ? 'fa-spinner fa-spin' : 'fa-save'}`} />
              {isNew ? t('add_product') : t('save_changes')}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

export default InventoryItemModal;
