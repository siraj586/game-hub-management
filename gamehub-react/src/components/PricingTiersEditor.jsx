import { getCurrencyStep, formatCurrencyAmount, USD_CURRENCY } from '../utils/currency';
import {
  CONTROLLER_COUNTS,
  CONTROLLER_TIER_IDS,
  MATRIX_IDS,
  TIER_LABELS,
  isMatrixTierId,
} from '../utils/pricing';

const inputClass =
  'w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition';

const PricingTiersEditor = ({
  tiers = [],
  basePrice = 0,
  baseCurrency = USD_CURRENCY,
  category = 'OTHER',
  onChange,
  t,
}) => {
  const safeTiers = Array.isArray(tiers) ? tiers : [];
  const base = Number(basePrice) || 0;
  const priceStep = getCurrencyStep(baseCurrency);
  const isConsole = category === 'CONSOLE';
  const rows = isConsole ? CONTROLLER_COUNTS : [2];

  const find = (id) => safeTiers.find((tier) => tier.id === id);
  const vipOn = Object.values(MATRIX_IDS.vip).some(find);
  const customTiers = safeTiers.filter((tier) => !isMatrixTierId(tier.id));

  const emit = (matrix, custom = customTiers) => {
    const ordered = Object.keys(TIER_LABELS)
      .filter((id) => isConsole || !CONTROLLER_TIER_IDS.includes(id))
      .map((id) => matrix[id])
      .filter(Boolean);
    onChange([...ordered, ...custom]);
  };

  const currentMatrix = () =>
    Object.fromEntries(
      safeTiers.filter((tier) => isMatrixTierId(tier.id)).map((tier) => [tier.id, tier]),
    );

  const setPrice = (id, raw) => {
    const matrix = currentMatrix();
    // An empty cell means "not offered". VIP 1-2P stays while VIP is enabled.
    if (raw === '' && id !== 'vip') delete matrix[id];
    else matrix[id] = { id, label: TIER_LABELS[id], price: parseFloat(raw) || 0 };
    emit(matrix);
  };

  const toggleVip = (enabled) => {
    const matrix = currentMatrix();
    if (enabled) {
      matrix.vip = { id: 'vip', label: TIER_LABELS.vip, price: Number((base * 2).toFixed(2)) };
    } else {
      Object.values(MATRIX_IDS.vip).forEach((id) => delete matrix[id]);
    }
    emit(matrix);
  };

  const addCustomTier = () => emit(currentMatrix(), [...customTiers, { id: '', label: '', price: base }]);
  const updateCustomTier = (idx, field, val) =>
    emit(currentMatrix(), customTiers.map((tier, i) => (i === idx ? { ...tier, [field]: val } : tier)));
  const removeCustomTier = (idx) => emit(currentMatrix(), customTiers.filter((_, i) => i !== idx));

  const cell = (level, count) => {
    const id = MATRIX_IDS[level][count];
    if (!id) {
      return (
        <div
          className={`${inputClass} opacity-70 font-mono`}
          title={t('base_price_from_above')}
        >
          {formatCurrencyAmount(base, baseCurrency)}
        </div>
      );
    }
    return (
      <input
        type="number"
        step={priceStep}
        min="0"
        value={find(id)?.price ?? ''}
        onChange={(e) => setPrice(id, e.target.value)}
        placeholder={t('tier_not_priced')}
        aria-label={`${level === 'vip' ? 'VIP' : t('standard_rate')} ${isConsole ? t(`controllers_${count}`) : ''}`}
        className={inputClass}
      />
    );
  };

  const columns = [isConsole && 'auto', 'minmax(0,1fr)', vipOn && 'minmax(0,1fr)'].filter(Boolean).join(' ');

  return (
    <div className="pt-3 border-t border-gray-200/70 dark:border-gray-700/70 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-gray-400">
            <i className="fas fa-layer-group me-1.5" />
            {t('pricing_tiers')} ({baseCurrency})
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5">
            {t(isConsole ? 'pricing_tiers_hint' : 'pricing_tiers_hint_simple')}
          </p>
        </div>
        <label className="flex items-center gap-2 cursor-pointer text-xs font-bold dark:text-gray-200 text-gray-700">
          <i className="fas fa-crown text-amber-500" />
          {t('enable_vip_mode')}
          <input
            type="checkbox"
            checked={vipOn}
            onChange={(e) => toggleVip(e.target.checked)}
            className="h-4 w-4 rounded text-amber-500 focus:ring-amber-500"
          />
        </label>
      </div>

      <div className="grid gap-2 items-center" style={{ gridTemplateColumns: columns }}>
        {isConsole && <span />}
        <span className="text-[11px] font-black text-gray-500">{t('standard_rate')}</span>
        {vipOn && <span className="text-[11px] font-black text-amber-500">VIP</span>}
        {rows.map((count) => (
          <div key={count} className="contents">
            {isConsole && (
              <span className="text-xs font-bold dark:text-gray-300 text-gray-600 whitespace-nowrap">
                <i className="fas fa-gamepad me-1.5 text-indigo-500" />
                {t(`controllers_${count}`)}
              </span>
            )}
            {cell('standard', count)}
            {vipOn && cell('vip', count)}
          </div>
        ))}
      </div>

      {/* Extra Custom Modes */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-gray-400">{t('custom_pricing_modes')}</span>
          <button
            type="button"
            onClick={addCustomTier}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-gray-200/70 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600 transition"
          >
            {t('add_tier_custom')}
          </button>
        </div>

        {customTiers.map((tier, idx) => (
          <div key={idx} className="grid grid-cols-12 gap-2 items-center">
            <div className="col-span-7">
              <input
                type="text"
                value={tier.label ?? ''}
                onChange={(e) => updateCustomTier(idx, 'label', e.target.value)}
                placeholder={t('tier_label')}
                className={inputClass}
              />
            </div>
            <div className="col-span-4">
              <input
                type="number"
                step={priceStep}
                min="0"
                value={tier.price ?? ''}
                onChange={(e) => updateCustomTier(idx, 'price', parseFloat(e.target.value) || 0)}
                placeholder={`${t('tier_price')} (${baseCurrency})`}
                className={inputClass}
              />
            </div>
            <div className="col-span-1 flex justify-end">
              <button
                type="button"
                onClick={() => removeCustomTier(idx)}
                aria-label={t('dialog_delete')}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 transition"
              >
                <i className="fas fa-trash text-xs" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default PricingTiersEditor;
