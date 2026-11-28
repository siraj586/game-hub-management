const inputClass =
  'w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition';

const PricingTiersEditor = ({ tiers = [], basePrice = 0, onChange, language = 'en', t }) => {
  const safeTiers = Array.isArray(tiers) ? tiers : [];
  const base = Number(basePrice) || 0;

  const addTier = (preset) => {
    const next = [...safeTiers, preset];
    onChange(next);
  };

  const updateTier = (tierIdx, field, value) => {
    const next = safeTiers.map((tier, idx) =>
      idx === tierIdx ? { ...tier, [field]: value } : tier,
    );
    onChange(next);
  };

  const removeTier = (tierIdx) => {
    onChange(safeTiers.filter((_, idx) => idx !== tierIdx));
  };

  return (
    <div className="pt-3 border-t border-gray-200/70 dark:border-gray-700/70 space-y-2.5">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-gray-400">
            <i className="fas fa-layer-group mr-1.5" />
            {t('pricing_tiers')}
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5">{t('pricing_tiers_hint')}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() =>
              addTier({
                id: 'multi',
                label: language === 'ar' ? 'رباعي (4 يدات)' : 'Multi (4P)',
                price: Number((base * 1.5).toFixed(2)),
              })
            }
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/20 transition"
          >
            {t('add_tier_multi')}
          </button>
          <button
            type="button"
            onClick={() =>
              addTier({
                id: 'vip',
                label: 'VIP',
                price: Number((base * 2).toFixed(2)),
              })
            }
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-300 hover:bg-amber-500/20 transition"
          >
            {t('add_tier_vip')}
          </button>
          <button
            type="button"
            onClick={() => addTier({ id: '', label: '', price: base })}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-gray-200/70 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600 transition"
          >
            {t('add_tier_custom')}
          </button>
        </div>
      </div>

      {safeTiers.length > 0 && (
        <div className="space-y-2">
          {safeTiers.map((tier, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center">
              <div className="col-span-7">
                <input
                  type="text"
                  value={tier.label ?? ''}
                  onChange={(e) => updateTier(idx, 'label', e.target.value)}
                  placeholder={t('tier_label')}
                  className={inputClass}
                />
              </div>
              <div className="col-span-4">
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  value={tier.price ?? ''}
                  onChange={(e) => updateTier(idx, 'price', parseFloat(e.target.value) || 0)}
                  placeholder={t('tier_price')}
                  className={inputClass}
                />
              </div>
              <div className="col-span-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => removeTier(idx)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 transition"
                >
                  <i className="fas fa-trash text-xs" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default PricingTiersEditor;
