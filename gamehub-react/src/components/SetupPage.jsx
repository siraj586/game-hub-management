import { useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  defaultCurrencySettings,
  getBaseCurrency,
  getCurrencyStep,
  SYP_CURRENCY,
  USD_CURRENCY,
} from '../utils/currency';
import PricingTiersEditor from './PricingTiersEditor';
import DeviceColorPicker from './DeviceColorPicker';
import { CONTROLLER_TIER_IDS } from '../utils/pricing';

const STEP_DEVICE = 0;
const STEP_SYSTEM = 1;
const STEP_CAFE = 2;
const STEP_DONE = 3;

const getDefaultDevices = (language, baseCurrency = USD_CURRENCY) => {
  const isSyp = baseCurrency === SYP_CURRENCY;
  return [
    {
      id: 'PC',
      name: language === 'ar' ? '🖥️ كمبيوتر ألعاب' : '🖥️ Gaming PC',
      prefix: 'PC-',
      count: 4,
      pricing_strategy: 'HOURLY',
      base_price: isSyp ? 15000 : 3.0,
      color: 'blue',
      category: 'PC',
      pricing_tiers: [],
    },
    {
      id: 'PS',
      name: language === 'ar' ? '🎮 بلايستيشن' : '🎮 PlayStation',
      prefix: 'PS-',
      count: 2,
      pricing_strategy: 'HOURLY',
      base_price: isSyp ? 25000 : 5.0,
      color: 'rose',
      category: 'CONSOLE',
      pricing_tiers: [],
    },
  ];
};

const getDefaultCafe = (language, baseCurrency = USD_CURRENCY) => {
  const isSyp = baseCurrency === SYP_CURRENCY;
  return [
    {
      name: language === 'ar' ? '☕ قهوة' : '☕ Coffee',
      price: isSyp ? 10000 : 1.5,
      cost_price: isSyp ? 4000 : 0.5,
      stock: 100,
      minStock: 10,
    },
    {
      name: language === 'ar' ? '🥤 مشروب غازي' : '🥤 Soda',
      price: isSyp ? 8000 : 1.0,
      cost_price: isSyp ? 4000 : 0.3,
      stock: 100,
      minStock: 10,
    },
    {
      name: language === 'ar' ? '🍕 قطعة بيتزا' : '🍕 Pizza Slice',
      price: isSyp ? 20000 : 2.5,
      cost_price: isSyp ? 10000 : 1.0,
      stock: 50,
      minStock: 5,
    },
  ];
};

const expenseOptions = [
  ['electricity', 'expense_electricity'],
  ['internet', 'expense_internet'],
  ['rent', 'expense_rent'],
  ['salaries', 'expense_salaries'],
  ['maintenance', 'expense_maintenance'],
  ['other', 'expense_other'],
];

// ─── Reusable small components ───────────────────────────────────────────────

const StepIndicator = ({ current, t }) => {
  const steps = [
    t('setup_step_devices'),
    t('setup_step_settings'),
    t('setup_step_services'),
    t('setup_step_done'),
  ];
  return (
    <div className="flex items-center justify-center gap-0 mb-10">
      {steps.map((label, i) => (
        <div key={i} className="flex items-center">
          <div className="flex flex-col items-center">
            <div
              className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-sm transition-all duration-300
              ${
                i < current
                  ? 'bg-emerald-500 text-white'
                  : i === current
                    ? 'bg-indigo-500 text-white ring-4 ring-indigo-500/30'
                    : 'dark:bg-gray-700 bg-gray-200 dark:text-gray-400 text-gray-400'
              }`}
            >
              {i < current ? <i className="fas fa-check text-xs" /> : i + 1}
            </div>
            <span
              className={`text-[11px] sm:text-xs mt-1 font-medium
              ${i === current ? 'text-indigo-500' : 'dark:text-gray-500 text-gray-400'}`}
            >
              {label}
            </span>
          </div>
          {i < steps.length - 1 && (
            <div
              className={`w-10 sm:w-14 h-0.5 mb-4 mx-1 transition-all duration-500
              ${i < current ? 'bg-emerald-500' : 'dark:bg-gray-700 bg-gray-200'}`}
            />
          )}
        </div>
      ))}
    </div>
  );
};

// ─── Step 0: Devices ─────────────────────────────────────────────────────────

const DeviceStep = ({
  devices,
  setDevices,
  shopName,
  setShopName,
  baseCurrency,
  canChangeBaseCurrency,
  onSelectBaseCurrency,
  onNext,
  showAlert,
  language,
  t,
}) => {
  const isRtl = language === 'ar';
  const isSyp = baseCurrency === SYP_CURRENCY;
  const priceStep = getCurrencyStep(baseCurrency);

  const addDevice = (preset = null) => {
    const baseId = preset?.id || 'NEW';
    let newId = baseId;
    let c = 1;
    while (devices.some((d) => d.id === newId)) {
      newId = `${baseId}${c}`;
      c += 1;
    }
    const basePrefix = preset?.prefix || 'ND-';
    let newPrefix = basePrefix;
    let p = 1;
    while (devices.some((d) => (d.prefix || '').toUpperCase() === newPrefix.toUpperCase())) {
      const cleanBase = basePrefix.replace(/-$/, '');
      newPrefix = `${cleanBase}${p}-`;
      p += 1;
    }
    setDevices((prev) => [
      ...prev,
      {
        id: newId,
        name: preset?.name || t('new_device'),
        prefix: newPrefix,
        count: preset?.count || 1,
        pricing_strategy: 'HOURLY',
        base_price: preset?.base_price ?? (isSyp ? 25000 : 5.0),
        color: preset?.color || '',
        category: preset?.category || 'OTHER',
        pricing_tiers: [],
      },
    ]);
  };

  const update = (index, field, value) =>
    setDevices((prev) =>
      prev.map((d, i) => {
        if (i !== index) return d;
        const next = { ...d, [field]: value };
        if (field === 'category' && value !== 'CONSOLE') {
          next.pricing_tiers = (d.pricing_tiers || []).filter(
            tier => !CONTROLLER_TIER_IDS.includes((tier.id || '').toLowerCase())
          );
        }
        return next;
      }),
    );

  const remove = (index) => setDevices((prev) => prev.filter((_, i) => i !== index));

  const validate = async () => {
    if (!shopName.trim()) {
      await showAlert(t('setup_shop_required'));
      return;
    }
    if (devices.length === 0) {
      await showAlert(t('setup_device_required'));
      return;
    }
    const ids = new Set();
    for (const d of devices) {
      if (!d.id.trim() || !d.name.trim() || !d.prefix.trim()) {
        await showAlert(t('setup_fill_device_fields'));
        return;
      }
      if (ids.has(d.id.toLowerCase())) {
        await showAlert(t('setup_duplicate_id').replace('{id}', d.id));
        return;
      }
      ids.add(d.id.toLowerCase());
      for (const tier of d.pricing_tiers || []) {
        if (
          !(tier.label || '').trim() ||
          Number(tier.price) < 0 ||
          Number.isNaN(Number(tier.price))
        ) {
          await showAlert(t('tier_label_required'));
          return;
        }
      }
    }
    onNext();
  };

  return (
    <div>
      <div className="text-center mb-8">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-indigo-500/10 mb-4">
          <i className="fas fa-gamepad text-3xl text-indigo-500" />
        </div>
        <h2 className="text-2xl font-extrabold dark:text-white text-gray-800">
          {t('setup_device_title')}
        </h2>
        <p className="dark:text-gray-400 text-gray-500 mt-2 text-sm">
          {t('setup_device_subtitle')}
        </p>
      </div>

      <div className="mb-4 bg-indigo-50 dark:bg-indigo-900/20 p-4 rounded-xl border border-indigo-100 dark:border-indigo-500/30">
        <label className="block text-sm font-bold text-indigo-900 dark:text-indigo-300 mb-2">
          {t('shop_hall_name')}
        </label>
        <input
          value={shopName}
          onChange={(e) => setShopName(e.target.value)}
          placeholder={t('setup_shop_placeholder')}
          className="w-full px-4 py-3 rounded-lg border text-base font-bold dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      {/* Base Currency Selection (USD vs SYP) */}
      <div className="mb-6 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 rounded-xl border border-emerald-200 dark:border-emerald-500/30">
        <div className="flex items-center justify-between gap-2 mb-1">
          <label className="block text-sm font-extrabold text-emerald-900 dark:text-emerald-300">
            <i className="fas fa-coins me-1.5" />
            {t('choose_base_currency')}
          </label>
          <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            {baseCurrency}
          </span>
        </div>
        <p className="text-xs text-emerald-800/80 dark:text-emerald-200/70 mb-3">
          {t('choose_base_currency_hint')}
        </p>
        <div className="grid grid-cols-2 gap-2.5">
          {[
            {
              code: USD_CURRENCY,
              icon: 'fa-dollar-sign',
              title: t('base_currency_usd_title'),
              desc: t('base_currency_usd_desc'),
            },
            {
              code: SYP_CURRENCY,
              icon: 'fa-money-bill-wave',
              title: t('base_currency_syp_title'),
              desc: t('base_currency_syp_desc'),
            },
          ].map((opt) => {
            const active = baseCurrency === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                disabled={!canChangeBaseCurrency && !active}
                onClick={() => onSelectBaseCurrency(opt.code)}
                className={`p-3 rounded-xl border-2 text-start transition flex flex-col gap-1 ${
                  active
                    ? 'border-emerald-500 bg-emerald-500/15 dark:bg-emerald-500/20 shadow-sm'
                    : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/80 hover:border-emerald-400'
                } disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-sm dark:text-white text-gray-800 flex items-center gap-1.5">
                    <i className={`fas ${opt.icon} text-emerald-500`} />
                    {opt.title}
                  </span>
                  {active && <i className="fas fa-check-circle text-emerald-500 text-sm" />}
                </div>
                <span className="text-[11px] text-gray-500 dark:text-gray-400">{opt.desc}</span>
              </button>
            );
          })}
        </div>
        {!canChangeBaseCurrency && (
          <p className="mt-2 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
            <i className="fas fa-lock me-1" />
            {t('base_currency_locked_hint')}
          </p>
        )}
      </div>

      <div className="space-y-3 max-h-[380px] overflow-y-auto custom-scrollbar pe-1">
        {devices.map((d, i) => (
          <div
            key={i}
            className="rounded-xl border dark:border-gray-600 border-gray-200 dark:bg-gray-700/40 bg-gray-50 p-4"
          >
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label className="block text-[11px] font-semibold dark:text-gray-400 text-gray-500 mb-1">
                  {t('display_name')}
                </label>
                <input
                  value={d.name}
                  onChange={(e) => update(i, 'name', e.target.value)}
                  placeholder={t('setup_device_name_placeholder')}
                  className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold dark:text-gray-400 text-gray-500 mb-1">
                  {t('short_id')}
                </label>
                <input
                  dir="ltr"
                  value={d.id}
                  onChange={(e) => update(i, 'id', e.target.value.toUpperCase())}
                  placeholder="PS5"
                  className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3 mb-3">
              <div>
                <label className="block text-[11px] font-semibold dark:text-gray-400 text-gray-500 mb-1">
                  {t('device_category')}
                </label>
                <select
                  value={d.category || 'OTHER'}
                  onChange={(e) => update(i, 'category', e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border text-sm dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/50"
                >
                  <option value="PC">{t('cat_PC')}</option>
                  <option value="CONSOLE">{t('cat_CONSOLE')}</option>
                  <option value="TABLE">{t('cat_TABLE')}</option>
                  <option value="OTHER">{t('cat_OTHER')}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold dark:text-gray-400 text-gray-500 mb-1">
                  {t('station_prefix')}
                </label>
                <input
                  dir="ltr"
                  value={d.prefix}
                  onChange={(e) => update(i, 'prefix', e.target.value)}
                  placeholder="PS-"
                  className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold dark:text-gray-400 text-gray-500 mb-1">
                  {t('count')}
                </label>
                <input
                  type="number"
                  min="1"
                  value={d.count}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === '') {
                      update(i, 'count', '');
                      return;
                    }
                    const parsed = parseInt(raw, 10);
                    if (!Number.isNaN(parsed)) {
                      update(i, 'count', Math.max(0, parsed));
                    }
                  }}
                  onBlur={() => {
                    const parsed = parseInt(d.count, 10);
                    if (!parsed || parsed < 1) update(i, 'count', 1);
                  }}
                  className="w-full px-3 py-2 rounded-lg border text-sm font-mono dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-[11px] font-semibold dark:text-gray-400 text-gray-500 mb-1">
                  {t('pricing_strategy')}
                </label>
                <select
                  value={d.pricing_strategy}
                  onChange={(e) => update(i, 'pricing_strategy', e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/50"
                >
                  <option value="HOURLY">{t('hourly_rate')}</option>
                  <option value="FIXED">{t('fixed_price')}</option>
                  <option value="PER_GAME">{t('per_game')}</option>
                </select>
              </div>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold dark:text-gray-400 text-gray-500 mb-1">
                    {t('base_price')} ({baseCurrency})
                  </label>
                  <input
                    type="number"
                    step={priceStep}
                    min="0"
                    value={d.base_price}
                    onChange={(e) => update(i, 'base_price', parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/50"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => remove(i)}
                  className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 transition"
                >
                  <i className="fas fa-trash text-sm" />
                </button>
              </div>
            </div>
            <div className="mt-3 space-y-3">
              <DeviceColorPicker
                value={d.color || ''}
                onChange={(nextColor) => update(i, 'color', nextColor)}
                t={t}
              />
              <PricingTiersEditor
                tiers={d.pricing_tiers || []}
                basePrice={d.base_price}
                baseCurrency={baseCurrency}
                category={d.category || 'OTHER'}
                onChange={(nextTiers) => update(i, 'pricing_tiers', nextTiers)}
                language={language}
                t={t}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() =>
            addDevice({
              id: 'PC',
              name: language === 'ar' ? '🖥️ كمبيوتر ألعاب' : '🖥️ Gaming PC',
              prefix: 'PC-',
              count: 5,
              base_price: isSyp ? 15000 : 3.0,
              color: 'blue',
              category: 'PC',
            })
          }
          className="px-3 py-2 rounded-xl border dark:border-blue-500/40 border-blue-200 bg-blue-500/10 text-blue-600 dark:text-blue-300 text-xs font-bold hover:bg-blue-500/20 transition"
        >
          {t('preset_add_pc')}
        </button>
        <button
          type="button"
          onClick={() =>
            addDevice({
              id: 'PS5',
              name: language === 'ar' ? '🎮 بلايستيشن 5' : '🎮 PlayStation 5',
              prefix: 'PS-',
              count: 4,
              base_price: isSyp ? 25000 : 5.0,
              color: 'rose',
              category: 'CONSOLE',
            })
          }
          className="px-3 py-2 rounded-xl border dark:border-rose-500/40 border-rose-200 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs font-bold hover:bg-rose-500/20 transition"
        >
          {t('preset_add_ps')}
        </button>
        <button
          type="button"
          onClick={() =>
            addDevice({
              id: 'BL',
              name: language === 'ar' ? '🎱 بلياردو' : '🎱 Billiards',
              prefix: 'BL-',
              count: 2,
              base_price: isSyp ? 30000 : 6.0,
              color: 'emerald',
              category: 'TABLE',
            })
          }
          className="px-3 py-2 rounded-xl border dark:border-emerald-500/40 border-emerald-200 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-500/20 transition"
        >
          {t('preset_add_billiards')}
        </button>
        <button
          type="button"
          onClick={() => addDevice()}
          className="px-3 py-2 rounded-xl border-2 border-dashed dark:border-gray-600 border-gray-300 dark:text-gray-400 text-gray-500 hover:border-indigo-500 hover:text-indigo-500 transition text-xs font-bold"
        >
          <i className="fas fa-plus me-1.5" />
          {t('add_device')}
        </button>
      </div>

      <button
        type="button"
        onClick={validate}
        className="mt-6 w-full py-3.5 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-500 text-white font-bold flex items-center justify-center gap-2 hover:shadow-lg transition active:scale-95"
      >
        {t('next_settings')}
        <i className={`fas ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'}`} />
      </button>
    </div>
  );
};

// ─── Step 1: Core Settings ───────────────────────────────────────────────────

const SystemStep = ({
  currency,
  setCurrency,
  expenseSettings,
  setExpenseSettings,
  onNext,
  onBack,
  showAlert,
  language,
  t,
}) => {
  const isRtl = language === 'ar';
  const baseCurrency = getBaseCurrency(currency);
  const comparisonCurrency = baseCurrency === SYP_CURRENCY ? USD_CURRENCY : SYP_CURRENCY;

  const updateCurrency = (field, value) => {
    setCurrency((prev) => ({ ...prev, [field]: value }));
  };

  const toggleComparisonRate = (enabled) => {
    setCurrency((prev) => ({
      ...prev,
      local_currency_enabled: enabled,
      local_currency_code: comparisonCurrency,
      local_currency_name:
        comparisonCurrency === SYP_CURRENCY
          ? language === 'ar'
            ? 'الليرة السورية'
            : 'Syrian Pound'
          : language === 'ar'
            ? 'الدولار الأمريكي'
            : 'US Dollar',
    }));
  };

  const updateExpense = (field, value) => {
    setExpenseSettings((prev) => ({ ...prev, [field]: value }));
  };

  const validate = async () => {
    if (currency.local_currency_enabled && !(Number(currency.local_units_per_usd) > 0)) {
      await showAlert(t('exchange_rate_required'));
      return;
    }
    onNext();
  };

  return (
    <div>
      <div className="text-center mb-8">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-emerald-500/10 mb-4">
          <i className="fas fa-sliders-h text-3xl text-emerald-500" />
        </div>
        <h2 className="text-2xl font-extrabold dark:text-white text-gray-800">
          {t('core_settings')}
        </h2>
        <p className="dark:text-gray-400 text-gray-500 mt-2 text-sm">
          {t('core_settings_subtitle')}
        </p>
      </div>

      <div className="space-y-4">
        <div className="rounded-xl border dark:border-gray-600 border-gray-200 dark:bg-gray-700/40 bg-gray-50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b dark:border-gray-600/60 border-gray-200">
            <span className="text-xs font-bold dark:text-gray-300 text-gray-600">
              {t('base_currency_label')}
            </span>
            <span className="px-2.5 py-1 rounded-lg text-xs font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
              {baseCurrency === SYP_CURRENCY ? t('base_currency_syp_title') : t('base_currency_usd_title')}
            </span>
          </div>

          <label className="flex items-center gap-3 text-sm font-bold dark:text-gray-200 text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(currency.local_currency_enabled)}
              onChange={(e) => toggleComparisonRate(e.target.checked)}
              className="h-4 w-4"
            />
            <span>{t('enable_comparison_rate')} ({comparisonCurrency})</span>
          </label>
          <p className="text-xs dark:text-gray-400 text-gray-500">
            {t('exchange_rate_instruction')}
          </p>

          {currency.local_currency_enabled && (
            <div className="pt-1">
              <label className="block text-[11px] font-semibold dark:text-gray-400 text-gray-500 mb-1">
                {t('syp_per_one_usd')} (1 USD = ? SYP)
              </label>
              <input
                type="number"
                step="1"
                min="1"
                value={currency.local_units_per_usd || ''}
                onChange={(e) => updateCurrency('local_units_per_usd', e.target.value)}
                placeholder="13800"
                className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white"
              />
            </div>
          )}
        </div>

        <div className="rounded-xl border dark:border-gray-600 border-gray-200 dark:bg-gray-700/40 bg-gray-50 p-4">
          <h3 className="text-sm font-bold dark:text-gray-200 text-gray-700 mb-3">
            {t('monthly_expense_categories')}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {expenseOptions.map(([key, labelKey]) => (
              <label key={key} className="flex items-center gap-2 text-sm dark:text-gray-300 text-gray-600">
                <input
                  type="checkbox"
                  checked={Boolean(expenseSettings[key])}
                  onChange={(e) => updateExpense(key, e.target.checked)}
                  className="h-4 w-4"
                />
                {t(labelKey)}
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-6 flex gap-3">
        <button
          type="button"
          onClick={onBack}
          className="px-5 py-3 rounded-xl dark:bg-gray-700 bg-gray-200 dark:text-gray-300 text-gray-700 font-bold transition hover:opacity-80 flex items-center gap-2"
        >
          <i className={`fas ${isRtl ? 'fa-arrow-right' : 'fa-arrow-left'}`} />
          {t('back')}
        </button>
        <button
          type="button"
          onClick={validate}
          className="flex-1 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 text-white font-bold flex items-center justify-center gap-2 hover:shadow-lg transition active:scale-95"
        >
          {t('next_services')}
          <i className={`fas ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'}`} />
        </button>
      </div>
    </div>
  );
};

// ─── Step 2: Cafe / Services ─────────────────────────────────────────────────

const CafeStep = ({ cafeItems, setCafeItems, baseCurrency, onNext, onBack, showAlert, language, t }) => {
  const isRtl = language === 'ar';
  const isSyp = baseCurrency === SYP_CURRENCY;
  const priceStep = getCurrencyStep(baseCurrency);

  const add = (trackStock = true) =>
    setCafeItems((prev) => [
      ...prev,
      {
        name: '',
        price: isSyp ? 10000 : 1.0,
        cost_price: isSyp ? 5000 : 0.5,
        stock: trackStock ? 50 : 0,
        minStock: trackStock ? 5 : 0,
        trackStock,
      },
    ]);
  const update = (i, field, val) =>
    setCafeItems((prev) => prev.map((c, idx) => (idx === i ? { ...c, [field]: val } : c)));
  const remove = (i) => setCafeItems((prev) => prev.filter((_, idx) => idx !== i));

  const validate = async () => {
    for (const c of cafeItems) {
      if (!c.name.trim()) {
        await showAlert(t('setup_item_name_required'));
        return;
      }
      if (c.price < 0) {
        await showAlert(t('setup_price_nonnegative'));
        return;
      }
      if (c.stock < 0 || c.minStock < 0) {
        await showAlert(t('setup_stock_nonnegative'));
        return;
      }
    }
    onNext();
  };

  return (
    <div>
      <div className="text-center mb-8">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-amber-500/10 mb-4">
          <i className="fas fa-coffee text-3xl text-amber-500" />
        </div>
        <h2 className="text-2xl font-extrabold dark:text-white text-gray-800">
          {t('cafe_services')}
        </h2>
        <p className="dark:text-gray-400 text-gray-500 mt-2 text-sm">
          {t('cafe_services_subtitle')}
        </p>
      </div>

      <div className="space-y-3 max-h-[320px] overflow-y-auto custom-scrollbar pe-1">
        {cafeItems.map((c, i) => (
          <div
            key={i}
            className="grid grid-cols-12 gap-2 items-center rounded-xl border dark:border-gray-600 border-gray-200 dark:bg-gray-700/40 bg-gray-50 p-3"
          >
            <input
              value={c.name}
              onChange={(e) => update(i, 'name', e.target.value)}
              placeholder={t('setup_item_placeholder')}
              className="col-span-12 sm:col-span-4 px-2 py-2 rounded-lg border text-sm dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-amber-500/50"
            />
            <input
              type="number"
              step={priceStep}
              min="0"
              value={c.price}
              placeholder={`${t('sale_price_short')} (${baseCurrency})`}
              onChange={(e) => update(i, 'price', parseFloat(e.target.value) || 0)}
              className="col-span-6 sm:col-span-2 px-2 py-2 rounded-lg border text-[11px] font-bold text-amber-600 dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-amber-500/50"
              title={`${t('sale_price')} (${baseCurrency})`}
            />
            <input
              type="number"
              step={priceStep}
              min="0"
              disabled={c.trackStock === false}
              value={c.trackStock === false ? '' : c.cost_price}
              placeholder={c.trackStock === false ? '—' : `${t('cost_price_short')} (${baseCurrency})`}
              onChange={(e) => update(i, 'cost_price', parseFloat(e.target.value) || 0)}
              className="col-span-6 sm:col-span-2 px-2 py-2 rounded-lg border text-[11px] text-gray-500 dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-amber-500/50 disabled:opacity-40"
              title={`${t('cost_price')} (${baseCurrency})`}
            />
            <input
              type="number"
              step="1"
              min="0"
              disabled={c.trackStock === false}
              value={c.trackStock === false ? '' : c.stock}
              placeholder={c.trackStock === false ? t('open_stock_short') : t('stock')}
              onChange={(e) => update(i, 'stock', parseInt(e.target.value, 10) || 0)}
              className="col-span-5 sm:col-span-2 px-2 py-2 rounded-lg border text-[11px] font-mono dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white outline-none focus:ring-2 focus:ring-amber-500/50 disabled:opacity-50"
              title={t('stock_quantity')}
            />
            <button
              type="button"
              onClick={() => update(i, 'trackStock', c.trackStock === false)}
              title={c.trackStock === false ? t('made_to_order') : t('tracked_stock')}
              className={`col-span-5 sm:col-span-1 py-2 px-1.5 rounded-lg text-[10px] font-bold transition ${
                c.trackStock === false
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                  : 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
              }`}
            >
              <i className={`fas ${c.trackStock === false ? 'fa-mug-hot' : 'fa-box'}`} />
            </button>
            <div className="col-span-2 sm:col-span-1 flex justify-end">
              <button
                type="button"
                onClick={() => remove(i)}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 transition"
              >
                <i className="fas fa-trash text-xs" />
              </button>
            </div>
          </div>
        ))}
        {cafeItems.length === 0 && (
          <div className="text-center py-6 dark:text-gray-500 text-gray-400 text-sm">
            {t('no_items_yet')}
          </div>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => add(true)}
          className="py-2.5 rounded-xl border-2 border-dashed dark:border-gray-600 border-gray-300 dark:text-gray-400 text-gray-500 hover:border-amber-500 hover:text-amber-500 transition text-xs font-bold"
        >
          <i className="fas fa-box me-1.5" />
          + {t('tracked_stock')}
        </button>
        <button
          type="button"
          onClick={() => add(false)}
          className="py-2.5 rounded-xl border-2 border-dashed dark:border-emerald-500/40 border-emerald-300 text-emerald-600 dark:text-emerald-400 hover:border-emerald-500 transition text-xs font-bold"
        >
          <i className="fas fa-mug-hot me-1.5" />
          + {t('made_to_order')}
        </button>
      </div>

      <div className="mt-6 flex gap-3">
        <button
          type="button"
          onClick={onBack}
          className="px-5 py-3 rounded-xl dark:bg-gray-700 bg-gray-200 dark:text-gray-300 text-gray-700 font-bold transition hover:opacity-80 flex items-center gap-2"
        >
          <i className={`fas ${isRtl ? 'fa-arrow-right' : 'fa-arrow-left'}`} />
          {t('back')}
        </button>
        <button
          type="button"
          onClick={validate}
          className="flex-1 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 text-white font-bold flex items-center justify-center gap-2 hover:shadow-lg transition active:scale-95"
        >
          {t('finish_setup')} <i className="fas fa-check" />
        </button>
      </div>
    </div>
  );
};

// ─── Step 3: Done ────────────────────────────────────────────────────────────

const DoneStep = ({ devicesCount, cafeCount, onGo, t }) => (
  <div className="text-center py-4">
    <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-emerald-500/10 mb-6">
      <i className="fas fa-check-circle text-5xl text-emerald-500" />
    </div>
    <h2 className="text-2xl font-extrabold dark:text-white text-gray-800 mb-2">
      {t('setup_done_title')}
    </h2>
    <p className="dark:text-gray-400 text-gray-500 text-sm mb-8">
      {t('setup_done_summary').replace('{devices}', devicesCount).replace('{items}', cafeCount)}
    </p>
    <button
      type="button"
      onClick={onGo}
      className="w-full py-4 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 text-white font-bold text-lg flex items-center justify-center gap-2 hover:shadow-lg transition active:scale-95"
    >
      <i className="fas fa-rocket" /> {t('go_dashboard')}
    </button>
  </div>
);

// ─── Main SetupPage ──────────────────────────────────────────────────────────

const SetupPage = () => {
  const {
    saveSettings,
    saveMonthlyExpenseSettings,
    completeSetup,
    permissions,
    isAuthenticated,
    systemName: savedSystemName,
    currencySettings,
    monthlyExpenseSettings,
    language,
    toggleLanguage,
    showAlert,
    t,
  } = useApp();
  const initialBase = getBaseCurrency(currencySettings);
  const [step, setStep] = useState(STEP_DEVICE);
  const [currency, setCurrency] = useState({ ...defaultCurrencySettings, ...(currencySettings || {}) });
  const selectedBaseCurrency = getBaseCurrency(currency);
  const canChangeBaseCurrency = currencySettings?.can_change_base_currency !== false;
  const [devices, setDevices] = useState(() => getDefaultDevices(language, initialBase));
  const [cafeItems, setCafeItems] = useState(() => getDefaultCafe(language, initialBase));
  const [shopName, setShopName] = useState(savedSystemName || '');
  const [expenseSettings, setExpenseSettings] = useState({ ...(monthlyExpenseSettings || {}) });

  const handleSelectBaseCurrency = (nextCode) => {
    if (nextCode === selectedBaseCurrency || !canChangeBaseCurrency) return;
    const prevDefaults = getDefaultDevices(language, selectedBaseCurrency);
    const nextDefaults = getDefaultDevices(language, nextCode);
    const prevCafeDefaults = getDefaultCafe(language, selectedBaseCurrency);
    const nextCafeDefaults = getDefaultCafe(language, nextCode);

    // If prices are still matching the previous default presets, smoothly scale them to the new currency defaults
    if (JSON.stringify(devices.map((d) => d.base_price)) === JSON.stringify(prevDefaults.map((d) => d.base_price))) {
      setDevices(nextDefaults);
    }
    if (JSON.stringify(cafeItems.map((c) => c.price)) === JSON.stringify(prevCafeDefaults.map((c) => c.price))) {
      setCafeItems(nextCafeDefaults);
    }

    const nextComp = nextCode === SYP_CURRENCY ? USD_CURRENCY : SYP_CURRENCY;
    setCurrency((prev) => ({
      ...prev,
      base_currency_code: nextCode,
      comparison_currency_code: nextComp,
      local_currency_code: prev.local_currency_enabled ? nextComp : '',
      local_currency_name: prev.local_currency_enabled
        ? nextComp === SYP_CURRENCY
          ? language === 'ar'
            ? 'الليرة السورية'
            : 'Syrian Pound'
          : language === 'ar'
            ? 'الدولار الأمريكي'
            : 'US Dollar'
        : '',
    }));
  };

  const canSetup = permissions?.manage_settings;

  if (isAuthenticated && !canSetup) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 dark:bg-gray-900 bg-gray-50">
        <div className="bg-white dark:bg-gray-800 p-8 rounded-3xl shadow-xl max-w-md text-center border border-red-500/20">
          <i className="fas fa-exclamation-triangle text-5xl text-red-500 mb-4" />
          <h2 className="text-2xl font-bold dark:text-white text-gray-800 mb-2">
            {t('access_denied')}
          </h2>
          <p className="text-gray-500 dark:text-gray-400 mb-6">{t('setup_admin_only')}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full py-3 rounded-xl bg-indigo-600 text-white font-bold"
          >
            {t('return_to_app')}
          </button>
        </div>
      </div>
    );
  }

  const handleFinish = async () => {
    const settingsSaved = await saveSettings(devices, cafeItems, shopName, currency);
    if (!settingsSaved) return;
    const expenseSettingsSaved = await saveMonthlyExpenseSettings(expenseSettings);
    if (!expenseSettingsSaved) return;
    setStep(STEP_DONE);
  };

  const handleGo = () => {
    completeSetup();
  };

  return (
    <div className="min-h-screen flex flex-col">
      <div className="flex justify-end p-4 max-w-2xl w-full mx-auto">
        <button
          type="button"
          onClick={toggleLanguage}
          className="px-3 py-1.5 rounded-xl text-blue-500 dark:bg-gray-800 bg-white border dark:border-gray-700 border-gray-200 text-xs font-bold shadow-sm hover:opacity-85 transition flex items-center gap-1.5"
        >
          <i className="fas fa-globe" />
          {language === 'ar' ? 'English' : 'العربية'}
        </button>
      </div>

      <div className="flex-1 flex items-center justify-center p-4 pt-0">
        <div className="w-full max-w-lg">
          {/* Logo */}
          <div className="text-center mb-8">
            <div className="flex items-center justify-center gap-2 mb-1">
              <img src="/favicon.svg" alt="" className="w-10 h-10" />
              <h1 className="text-3xl font-extrabold dark:text-white text-gray-800">
                <span className="text-rose-500">{t('initial_setup')}</span>
              </h1>
            </div>
            <p className="text-sm dark:text-gray-500 text-gray-400 font-medium">
              {t('initial_setup_subtitle')}
            </p>
          </div>

          {/* Card */}
          <div className="rounded-3xl shadow-2xl p-6 sm:p-8 dark:bg-gray-800/90 bg-white/95 border dark:border-gray-700 border-gray-200">
            <StepIndicator current={step} t={t} />

            {step === STEP_DEVICE && (
              <DeviceStep
                devices={devices}
                setDevices={setDevices}
                shopName={shopName}
                setShopName={setShopName}
                baseCurrency={selectedBaseCurrency}
                canChangeBaseCurrency={canChangeBaseCurrency}
                onSelectBaseCurrency={handleSelectBaseCurrency}
                onNext={() => setStep(STEP_SYSTEM)}
                showAlert={showAlert}
                language={language}
                t={t}
              />
            )}
            {step === STEP_SYSTEM && (
              <SystemStep
                currency={currency}
                setCurrency={setCurrency}
                expenseSettings={expenseSettings}
                setExpenseSettings={setExpenseSettings}
                onNext={() => setStep(STEP_CAFE)}
                onBack={() => setStep(STEP_DEVICE)}
                showAlert={showAlert}
                language={language}
                t={t}
              />
            )}
            {step === STEP_CAFE && (
              <CafeStep
                cafeItems={cafeItems}
                setCafeItems={setCafeItems}
                baseCurrency={selectedBaseCurrency}
                onNext={handleFinish}
                onBack={() => setStep(STEP_SYSTEM)}
                showAlert={showAlert}
                language={language}
                t={t}
              />
            )}
            {step === STEP_DONE && (
              <DoneStep
                devicesCount={devices.length}
                cafeCount={cafeItems.length}
                onGo={handleGo}
                t={t}
              />
            )}
          </div>
        </div>
      </div>

      <footer className="py-6 text-center opacity-60">
        <p className="text-sm dark:text-gray-400 text-gray-500">
          &copy; {new Date().getFullYear()} GameHub Management &nbsp;|&nbsp;
          <span className="text-indigo-500 font-semibold">
            Designed by Siraj Masoud &amp; Saer Hamze
          </span>
        </p>
      </footer>
    </div>
  );
};

export default SetupPage;
