import { getCurrencyStep, USD_CURRENCY } from '../utils/currency';

const inputClass =
  'w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition';

const isMultiTier = (tier) => (tier.id || '').toLowerCase() === 'multi';
const isVipTier = (tier) => (tier.id || '').toLowerCase() === 'vip';

const PricingTiersEditor = ({
  tiers = [],
  basePrice = 0,
  baseCurrency = USD_CURRENCY,
  category = 'OTHER',
  onChange,
  language = 'en',
  t,
}) => {
  const safeTiers = Array.isArray(tiers) ? tiers : [];
  const base = Number(basePrice) || 0;
  const priceStep = getCurrencyStep(baseCurrency);
  const allowMultiControllers = category === 'CONSOLE';

  const multiTier = allowMultiControllers ? (safeTiers.find(isMultiTier) || null) : null;
  const vipTier = safeTiers.find(isVipTier) || null;
  const customTiers = safeTiers.filter((tier) => !isMultiTier(tier) && !isVipTier(tier));

  const emit = (nextMulti, nextVip, nextCustom) => {
    const merged = [];
    if (allowMultiControllers && nextMulti) merged.push(nextMulti);
    if (nextVip) merged.push(nextVip);
    merged.push(...nextCustom);
    onChange(merged);
  };

  const toggleMulti = (enabled) => {
    if (enabled) {
      emit(
        {
          id: 'multi',
          label: language === 'ar' ? 'رباعي (4 يدات)' : 'Multi (4P)',
          price: Number((base * 1.5).toFixed(2)),
        },
        vipTier,
        customTiers,
      );
    } else {
      emit(null, vipTier, customTiers);
    }
  };

  const toggleVip = (enabled) => {
    if (enabled) {
      emit(
        multiTier,
        {
          id: 'vip',
          label: 'VIP',
          price: Number((base * 2).toFixed(2)),
        },
        customTiers,
      );
    } else {
      emit(multiTier, null, customTiers);
    }
  };

  const updateMultiPrice = (val) => {
    if (!multiTier) return;
    emit({ ...multiTier, price: val }, vipTier, customTiers);
  };

  const updateVipPrice = (val) => {
    if (!vipTier) return;
    emit(multiTier, { ...vipTier, price: val }, customTiers);
  };

  const addCustomTier = () => {
    emit(multiTier, vipTier, [...customTiers, { id: '', label: '', price: base }]);
  };

  const updateCustomTier = (idx, field, val) => {
    const next = customTiers.map((tier, i) => (i === idx ? { ...tier, [field]: val } : tier));
    emit(multiTier, vipTier, next);
  };

  const removeCustomTier = (idx) => {
    emit(multiTier, vipTier, customTiers.filter((_, i) => i !== idx));
  };

  return (
    <div className="pt-3 border-t border-gray-200/70 dark:border-gray-700/70 space-y-3">
      <div>
        <p className="text-[11px] font-extrabold uppercase tracking-wider text-gray-400">
          <i className="fas fa-layer-group me-1.5" />
          {t('pricing_tiers')}
        </p>
        <p className="text-[11px] text-gray-400 mt-0.5">{t('pricing_tiers_hint')}</p>
      </div>

      {/* One-time boolean toggles: 4 Controllers (only for CONSOLE) and VIP */}
      <div className={`grid grid-cols-1 ${allowMultiControllers ? 'sm:grid-cols-2' : ''} gap-2.5`}>
        {allowMultiControllers && (
          <div
            className={`rounded-xl border p-3 transition ${
              multiTier
                ? 'border-indigo-400/60 bg-indigo-500/10'
                : 'dark:border-gray-700 border-gray-200 dark:bg-gray-900/40 bg-white'
            }`}
          >
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-xs font-bold dark:text-gray-200 text-gray-700 flex items-center gap-2">
                <i className="fas fa-gamepad text-indigo-500" />
                {t('enable_multi_4p')}
              </span>
              <input
                type="checkbox"
                checked={Boolean(multiTier)}
                onChange={(e) => toggleMulti(e.target.checked)}
                className="h-4 w-4 rounded text-indigo-600 focus:ring-indigo-500"
              />
            </label>
            {multiTier && (
              <div className="mt-2.5">
                <label className="block text-[10px] font-bold text-gray-400 mb-1">
                  {t('tier_price')} ({baseCurrency})
                </label>
                <input
                  type="number"
                  step={priceStep}
                  min="0"
                  value={multiTier.price ?? ''}
                  onChange={(e) => updateMultiPrice(parseFloat(e.target.value) || 0)}
                  className={inputClass}
                />
              </div>
            )}
          </div>
        )}

        <div
          className={`rounded-xl border p-3 transition ${
            vipTier
              ? 'border-amber-400/60 bg-amber-500/10'
              : 'dark:border-gray-700 border-gray-200 dark:bg-gray-900/40 bg-white'
          }`}
        >
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-xs font-bold dark:text-gray-200 text-gray-700 flex items-center gap-2">
              <i className="fas fa-crown text-amber-500" />
              {t('enable_vip_mode')}
            </span>
            <input
              type="checkbox"
              checked={Boolean(vipTier)}
              onChange={(e) => toggleVip(e.target.checked)}
              className="h-4 w-4 rounded text-amber-500 focus:ring-amber-500"
            />
          </label>
          {vipTier && (
            <div className="mt-2.5">
              <label className="block text-[10px] font-bold text-gray-400 mb-1">
                {t('tier_price')} ({baseCurrency})
              </label>
              <input
                type="number"
                step={priceStep}
                min="0"
                value={vipTier.price ?? ''}
                onChange={(e) => updateVipPrice(parseFloat(e.target.value) || 0)}
                className={inputClass}
              />
            </div>
          )}
        </div>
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
