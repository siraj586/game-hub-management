import { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  BASE_CURRENCY,
  convertMoney,
  formatCurrencyAmount,
  getCurrencyOptions,
  roundMoney,
} from '../utils/currency';
import { formatDuration, formatSessionTitle } from '../utils/helpers';

const QUICK_HOURS = [
  { value: 0.5, labelKey: 'extend_half_hour' },
  { value: 1, labelKey: 'extend_one_hour' },
  { value: 1.5, labelKey: 'extend_one_half_hour' },
  { value: 2, labelKey: 'extend_two_hours' },
  { value: 3, labelKey: 'extend_three_hours' },
];

const inputClass =
  'w-full px-3 py-2.5 rounded-xl border text-sm dark:bg-gray-800 bg-white dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition';

export const ExtendSessionModal = ({ session, onClose }) => {
  const { extendSession, currencySettings, t } = useApp();
  const [mode, setMode] = useState('hours');
  const [durationHours, setDurationHours] = useState('1');
  const [prepaidAmount, setPrepaidAmount] = useState('');
  const [paymentCurrency, setPaymentCurrency] = useState(BASE_CURRENCY);
  const [saving, setSaving] = useState(false);

  const currencyOptions = useMemo(() => getCurrencyOptions(currencySettings), [currencySettings]);

  if (!session) return null;

  const selectedCurrency = currencyOptions.some((opt) => opt.code === paymentCurrency)
    ? paymentCurrency
    : BASE_CURRENCY;
  const hourlyRate = Number(session.effectiveRate ?? session.pricePerHour ?? 0);

  const parsedHours = Number(durationHours);
  const parsedAmount = Number(prepaidAmount);
  const isHoursValid = mode === 'hours' && Number.isFinite(parsedHours) && parsedHours > 0;
  const isAmountValid = mode === 'amount' && Number.isFinite(parsedAmount) && parsedAmount > 0;
  const canSubmit = !saving && (isHoursValid || isAmountValid);

  const previewAddedUsd = isHoursValid
    ? roundMoney(parsedHours * hourlyRate)
    : isAmountValid
      ? convertMoney(parsedAmount, selectedCurrency, BASE_CURRENCY, currencySettings)
      : null;

  const localCurrencyOption = currencyOptions.length > 1 ? currencyOptions[1] : null;
  const previewAddedLocal =
    previewAddedUsd !== null && localCurrencyOption
      ? convertMoney(previewAddedUsd, BASE_CURRENCY, localCurrencyOption.code, currencySettings)
      : null;

  const previewAddedHours =
    isAmountValid && previewAddedUsd !== null && hourlyRate > 0
      ? roundMoney(previewAddedUsd / hourlyRate)
      : null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;

    const payload =
      mode === 'hours'
        ? { durationHours: parsedHours }
        : { prepaidAmount: parsedAmount, paymentCurrency: selectedCurrency };

    setSaving(true);
    const ok = await extendSession(session.id, payload);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-3">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center shrink-0">
              <i className="fas fa-clock text-base" />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-extrabold dark:text-white text-gray-800 truncate">
                {t('extend_session_title')}
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {formatSessionTitle(session, t)} · {session.stationId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-gray-100 dark:bg-gray-800">
            <button
              type="button"
              onClick={() => setMode('hours')}
              className={`py-2 rounded-lg text-xs font-bold transition ${
                mode === 'hours'
                  ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 shadow-sm'
                  : 'text-gray-500 dark:text-gray-400'
              }`}
            >
              {t('extend_by_hours')}
            </button>
            <button
              type="button"
              onClick={() => setMode('amount')}
              className={`py-2 rounded-lg text-xs font-bold transition ${
                mode === 'amount'
                  ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 shadow-sm'
                  : 'text-gray-500 dark:text-gray-400'
              }`}
            >
              {t('extend_by_amount')}
            </button>
          </div>

          {mode === 'hours' ? (
            <div className="space-y-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2">
                  {t('quick_extend')}
                </p>
                <div className="flex flex-wrap gap-2">
                  {QUICK_HOURS.map(({ value: hrs, labelKey }) => {
                    const active = Number(durationHours) === hrs;
                    return (
                      <button
                        key={hrs}
                        type="button"
                        onClick={() => setDurationHours(String(hrs))}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                          active
                            ? 'bg-indigo-500 text-white border-indigo-500'
                            : 'dark:bg-gray-800 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-gray-300 text-gray-700 hover:border-indigo-400'
                        }`}
                      >
                        + {t(labelKey)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                  {t('additional_hours')}
                </label>
                <input
                  type="number"
                  step="0.25"
                  min="0.25"
                  value={durationHours}
                  onChange={(e) => setDurationHours(e.target.value)}
                  className={inputClass}
                  autoFocus
                />
              </div>

              {isHoursValid && (
                <div className="rounded-xl p-3 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200/70 dark:border-indigo-500/30 flex items-center justify-between text-sm">
                  <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                    {t('added_cost_preview')}
                  </span>
                  <div className="text-end font-black text-indigo-600 dark:text-indigo-300">
                    <div>{formatCurrencyAmount(previewAddedUsd, BASE_CURRENCY)}</div>
                    {previewAddedLocal !== null && (
                      <div className="text-xs font-bold opacity-80">
                        ≈ {formatCurrencyAmount(previewAddedLocal, localCurrencyOption.code)}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                    {t('currency')}
                  </label>
                  <select
                    value={selectedCurrency}
                    onChange={(e) => setPaymentCurrency(e.target.value)}
                    className={inputClass}
                  >
                    {currencyOptions.map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                    {t('additional_amount')}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={prepaidAmount}
                    onChange={(e) => setPrepaidAmount(e.target.value)}
                    className={inputClass}
                    autoFocus
                  />
                </div>
              </div>

              {isAmountValid && previewAddedHours !== null && (
                <div className="rounded-xl p-3 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200/70 dark:border-indigo-500/30 flex items-center justify-between text-sm">
                  <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                    {t('added_time_preview')}
                  </span>
                  <div className="text-end font-black text-indigo-600 dark:text-indigo-300">
                    <div>{formatDuration(previewAddedHours * 60)}</div>
                    <div className="text-xs font-bold opacity-80">
                      {formatCurrencyAmount(previewAddedUsd, BASE_CURRENCY)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-bold dark:text-gray-200 text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="px-5 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-600 disabled:opacity-50 text-white text-sm font-black transition flex items-center gap-2"
            >
              {saving ? <i className="fas fa-spinner fa-spin" /> : <i className="fas fa-plus" />}
              {t('confirm_extend')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const TransferStationModal = ({ session, onClose }) => {
  const { devices, isStationActive, transferSessionStation, language, t } = useApp();

  const availableOptions = useMemo(
    () =>
      devices.flatMap((device) =>
        (device.stations || [])
          .filter(
            (st) =>
              !st.isStopped &&
              !isStationActive(st.code) &&
              st.code !== session?.stationId,
          )
          .map((st) => ({
            code: st.code,
            displayName: st.displayName || st.code,
            deviceId: device.id,
            deviceName: device.name,
            basePrice: Number(device.base_price || 0),
            pricingStrategy: device.pricing_strategy || 'HOURLY',
            pricingTiers: device.pricing_tiers || [],
          })),
      ),
    [devices, isStationActive, session?.stationId],
  );

  const [selectedCode, setSelectedCode] = useState(() => availableOptions[0]?.code || '');
  const [targetTierId, setTargetTierId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  if (!session) return null;

  const activeCode = availableOptions.some((opt) => opt.code === selectedCode)
    ? selectedCode
    : availableOptions[0]?.code || '';
  const selectedOption = availableOptions.find((opt) => opt.code === activeCode);
  const selectedTargetTier = (selectedOption?.pricingTiers || []).find((tier) => tier.id === targetTierId) || null;
  const targetPrice = selectedTargetTier
    ? Number(selectedTargetTier.price || 0)
    : Number(selectedOption?.basePrice || 0);
  const currentRate = Number(session.effectiveRate ?? session.pricePerHour ?? 0);
  const rateChanges =
    Boolean(selectedOption) &&
    selectedOption.pricingStrategy === 'HOURLY' &&
    targetPrice !== currentRate;

  const quickReasons =
    language === 'ar'
      ? ['عطل في يد التحكم', 'مشكلة شاشة / صوت', 'طلب الزبون', 'ترقية الجهاز']
      : ['Controller issue', 'Screen / Audio issue', 'Customer request', 'Upgrade station'];

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!activeCode || saving) return;

    setSaving(true);
    const ok = await transferSessionStation(session.id, {
      stationId: activeCode,
      pricingTierId: selectedTargetTier?.id || '',
      reason: reason.trim(),
    });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-3">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-cyan-500/10 text-cyan-500 flex items-center justify-center shrink-0">
              <i className="fas fa-right-left text-base" />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-extrabold dark:text-white text-gray-800 truncate">
                {t('transfer_session_title')}
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {formatSessionTitle(session, t)} · {t('current_station')}: {session.stationId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {availableOptions.length === 0 ? (
            <div className="rounded-xl p-4 bg-gray-50 dark:bg-gray-800 text-sm text-center text-gray-500 dark:text-gray-400">
              {t('no_available_stations')}
            </div>
          ) : (
            <>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                  {t('target_station')}
                </label>
                <select
                  value={activeCode}
                  onChange={(e) => {
                    setSelectedCode(e.target.value);
                    setTargetTierId('');
                  }}
                  className={inputClass}
                >
                  {availableOptions.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.code} — {opt.deviceName} ({formatCurrencyAmount(opt.basePrice, BASE_CURRENCY)}/hr)
                    </option>
                  ))}
                </select>
              </div>

              {(selectedOption?.pricingTiers || []).length > 0 && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                    {t('pricing_mode')}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setTargetTierId('')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                        !selectedTargetTier
                          ? 'bg-cyan-600 text-white border-cyan-600'
                          : 'dark:bg-gray-800 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-gray-200 text-gray-700'
                      }`}
                    >
                      {t('standard_rate')} (${selectedOption.basePrice.toFixed(2)})
                    </button>
                    {selectedOption.pricingTiers.map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        onClick={() => setTargetTierId(tier.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                          selectedTargetTier?.id === tier.id
                            ? 'bg-cyan-600 text-white border-cyan-600'
                            : 'dark:bg-gray-800 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-gray-200 text-gray-700'
                        }`}
                      >
                        {tier.label} (${Number(tier.price || 0).toFixed(2)})
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {rateChanges && (
                <div className="rounded-xl p-3 border border-amber-500/40 bg-amber-500/10 text-xs font-bold text-amber-700 dark:text-amber-300 flex items-center gap-2">
                  <i className="fas fa-triangle-exclamation shrink-0" />
                  <span>
                    {t('price_change_notice')
                      .replace('{old}', formatCurrencyAmount(currentRate, BASE_CURRENCY))
                      .replace('{new}', formatCurrencyAmount(targetPrice, BASE_CURRENCY))}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                  {t('transfer_reason_optional')}
                </label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t('transfer_reason_placeholder')}
                  className={inputClass}
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {quickReasons.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setReason(chip)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-cyan-500/10 hover:text-cyan-600 dark:hover:text-cyan-400 transition"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-bold dark:text-gray-200 text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={!activeCode || saving}
              className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 text-white text-sm font-black transition flex items-center gap-2"
            >
              {saving ? <i className="fas fa-spinner fa-spin" /> : <i className="fas fa-right-left" />}
              {t('confirm_transfer')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const ChangeTierModal = ({ session, onClose }) => {
  const { devices, changeSessionTier, t } = useApp();
  const [selectedTierId, setSelectedTierId] = useState(() => session?.pricingTier?.id || '');
  const [saving, setSaving] = useState(false);

  if (!session) return null;

  const device = devices.find((d) => d.id === session.deviceType);
  const tiers = device?.pricing_tiers || [];
  const basePrice = Number(device?.base_price || 0);
  const currentTierId = session.pricingTier?.id || '';
  const hasChange = selectedTierId !== currentTierId;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!hasChange || saving) return;
    setSaving(true);
    const ok = await changeSessionTier(session.id, selectedTierId);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-3">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
              <i className="fas fa-tags text-base" />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-extrabold dark:text-white text-gray-800 truncate">
                {t('change_pricing_tier')}
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {formatSessionTitle(session, t)} · {session.stationId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setSelectedTierId('')}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-bold transition ${
                selectedTierId === ''
                  ? 'border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'dark:border-gray-700 border-gray-200 dark:bg-gray-800/60 bg-gray-50 dark:text-gray-200 text-gray-700 hover:border-amber-400'
              }`}
            >
              <span>{t('standard_rate')}</span>
              <span className="font-mono">{formatCurrencyAmount(basePrice, BASE_CURRENCY)}</span>
            </button>

            {tiers.map((tier) => (
              <button
                key={tier.id}
                type="button"
                onClick={() => setSelectedTierId(tier.id)}
                className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-bold transition ${
                  selectedTierId === tier.id
                    ? 'border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'dark:border-gray-700 border-gray-200 dark:bg-gray-800/60 bg-gray-50 dark:text-gray-200 text-gray-700 hover:border-amber-400'
                }`}
              >
                <span>{tier.label}</span>
                <span className="font-mono">{formatCurrencyAmount(tier.price, BASE_CURRENCY)}</span>
              </button>
            ))}
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-bold dark:text-gray-200 text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={!hasChange || saving}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-sm font-black transition flex items-center gap-2"
            >
              {saving ? <i className="fas fa-spinner fa-spin" /> : <i className="fas fa-check" />}
              {t('save_changes')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
