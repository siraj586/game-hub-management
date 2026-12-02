import { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { formatDuration, formatSessionTitle } from '../utils/helpers';
import { computeGroupTotals, computeSessionDisplayCost } from '../utils/groupSessions';
import { hasPermission } from '../utils/permissions';

export const AddStationToGroupModal = ({ group, onClose }) => {
  const { devices, isStationActive, addStationToGroup, t } = useApp();
  const [selectedStation, setSelectedStation] = useState('');
  const [selectedTierId, setSelectedTierId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const availableOptions = useMemo(() => {
    const list = [];
    for (const dev of devices) {
      const stations = dev.stations || [];
      for (const st of stations) {
        if (!st.isStopped && !isStationActive(st.code)) {
          list.push({
            code: st.code,
            deviceId: dev.id,
            deviceName: dev.name,
            basePrice: Number(dev.base_price || 0),
            pricingTiers: dev.pricing_tiers || [],
          });
        }
      }
    }
    return list;
  }, [devices, isStationActive]);

  const effectiveStation =
    availableOptions.find((o) => o.code === selectedStation) || availableOptions[0] || null;

  if (!group) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!effectiveStation) return;
    setSubmitting(true);
    const ok = await addStationToGroup(group.groupId, {
      stationId: effectiveStation.code,
      pricingTierId: selectedTierId || undefined,
    });
    setSubmitting(false);
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white dark:bg-gray-800 w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl shadow-2xl border dark:border-gray-700 border-gray-200 overflow-hidden animate-fade-in-up">
        <div className="p-5 border-b dark:border-gray-700 border-gray-200 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-widest text-indigo-500">
              <i className="fas fa-layer-group me-1.5" />
              {t('group_add_station')}
            </p>
            <h2 className="text-lg font-black dark:text-white text-gray-800 mt-0.5">
              {t('add_station_to_group_title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full dark:bg-gray-700 bg-gray-100 text-gray-500 hover:text-red-500 flex items-center justify-center"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {availableOptions.length === 0 ? (
            <p className="text-center text-sm text-gray-500 py-6">{t('no_available_stations')}</p>
          ) : (
            <>
              <div>
                <label className="block text-xs font-bold dark:text-gray-300 text-gray-700 mb-1.5">
                  {t('target_station')}
                </label>
                <select
                  value={effectiveStation?.code || ''}
                  onChange={(e) => {
                    setSelectedStation(e.target.value);
                    setSelectedTierId('');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border text-sm font-bold dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-300 dark:text-white"
                >
                  {availableOptions.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.deviceName} — {opt.code} (${opt.basePrice.toFixed(2)}/h)
                    </option>
                  ))}
                </select>
              </div>

              {effectiveStation && effectiveStation.pricingTiers.length > 0 && (
                <div>
                  <label className="block text-xs font-bold dark:text-gray-300 text-gray-700 mb-1.5">
                    {t('pricing_mode')}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedTierId('')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                        !selectedTierId
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-300 dark:text-gray-300 text-gray-700'
                      }`}
                    >
                      {t('standard_rate')} (${effectiveStation.basePrice.toFixed(2)})
                    </button>
                    {effectiveStation.pricingTiers.map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        onClick={() => setSelectedTierId(tier.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                          selectedTierId === tier.id
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-300 dark:text-gray-300 text-gray-700'
                        }`}
                      >
                        {tier.label} (${Number(tier.price || 0).toFixed(2)})
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl dark:bg-gray-700 bg-gray-100 dark:text-gray-300 text-gray-700 font-bold text-sm"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting || !effectiveStation}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm disabled:opacity-40"
            >
              <i className="fas fa-plus me-1.5" />
              {t('group_add_station')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const EndGroupModal = ({ group, onClose }) => {
  const { currencySettings, endGroupAll, permissions, t } = useApp();
  const dualCurrencyEnabled = currencySettings?.local_currency_enabled;
  const localCurrencyCode = currencySettings?.local_currency_code || 'LOCAL';
  const localRate = Number(currencySettings?.local_units_per_usd || 1);
  const canDiscount = hasPermission(permissions, 'can_apply_discount');

  const [paymentCurrency, setPaymentCurrency] = useState(dualCurrencyEnabled ? '' : 'USD');
  const [discount, setDiscount] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  if (!group) return null;

  const now = new Date();
  const totals = computeGroupTotals(group.sessions, now);
  const parsedDiscount = Math.max(0, Number(discount || 0));
  const finalTotal = Math.max(0, Number((totals.totalCost - parsedDiscount).toFixed(2)));
  const localTotal = Math.round(finalTotal * localRate);
  const currencyChosen = Boolean(paymentCurrency);
  const firstSession = group.activeSessions[0] || group.sessions[0];

  const handleConfirm = async () => {
    if (!currencyChosen) return;
    setSubmitting(true);
    const res = await endGroupAll(group.groupId, paymentCurrency, parsedDiscount);
    setSubmitting(false);
    if (res.success) onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white dark:bg-gray-800 w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl shadow-2xl border dark:border-gray-700 border-gray-200 overflow-hidden max-h-[90vh] flex flex-col animate-fade-in-up">
        <div className="p-5 border-b dark:border-gray-700 border-gray-200 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-widest text-rose-500">
              <i className="fas fa-receipt me-1.5" />
              {t('group_end_all_title')}
            </p>
            <h2 className="text-lg font-black dark:text-white text-gray-800 mt-0.5">
              {firstSession ? formatSessionTitle(firstSession, t) : t('group_session_label')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full dark:bg-gray-700 bg-gray-100 text-gray-500 hover:text-red-500 flex items-center justify-center"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="rounded-xl border dark:border-gray-700 border-gray-200 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="dark:bg-gray-900 bg-gray-100 text-gray-500 uppercase">
                <tr>
                  <th className="px-3 py-2 text-start">{t('station')}</th>
                  <th className="px-3 py-2 text-start">{t('duration')}</th>
                  <th className="px-3 py-2 text-end">{t('cafe_orders')}</th>
                  <th className="px-3 py-2 text-end">{t('total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-gray-700 divide-gray-100">
                {group.sessions.map((s) => {
                  const cost = computeSessionDisplayCost(s, now);
                  return (
                    <tr key={s.id} className="dark:text-gray-200 text-gray-700">
                      <td className="px-3 py-2 font-bold">
                        <span className="font-mono">{s.stationId}</span>
                        {s.endTime && (
                          <span className="ms-1.5 text-[10px] px-1.5 py-0.5 rounded bg-gray-500/20 text-gray-400">
                            {t('station_ended_badge')}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {formatDuration(s.durationMinutes || 0)}
                      </td>
                      <td className="px-3 py-2 text-end font-mono">
                        ${Number(s.ordersCost || 0).toFixed(2)}
                      </td>
                      <td className="px-3 py-2 text-end font-mono font-bold text-amber-500">
                        ${cost.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {canDiscount && (
            <div>
              <label className="block text-xs font-bold dark:text-gray-300 text-gray-700 mb-1">
                Discount ($)
              </label>
              <input
                type="number"
                min="0"
                step="0.25"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-300 dark:text-white"
              />
            </div>
          )}

          {dualCurrencyEnabled && (
            <div>
              <label className="block text-xs font-bold dark:text-gray-300 text-gray-700 mb-1">
                Payment Currency <span className="text-red-500">*</span>
              </label>
              <select
                value={paymentCurrency}
                onChange={(e) => setPaymentCurrency(e.target.value)}
                className={`w-full px-3 py-2.5 rounded-xl border text-sm font-bold dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-300 dark:text-white ${
                  !currencyChosen ? 'border-red-400' : ''
                }`}
              >
                <option value="">— select —</option>
                <option value="USD">USD (${finalTotal.toFixed(2)})</option>
                <option value={localCurrencyCode}>
                  {localCurrencyCode} ({localTotal.toLocaleString()})
                </option>
              </select>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t dark:border-gray-700 border-gray-200">
            <span className="text-sm font-bold text-gray-500">{t('group_total')}</span>
            <span className="text-2xl font-black text-emerald-500 font-mono">
              ${finalTotal.toFixed(2)} USD
            </span>
          </div>
        </div>

        <div className="p-4 border-t dark:border-gray-700 border-gray-200 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3 rounded-xl dark:bg-gray-700 bg-gray-100 dark:text-gray-300 text-gray-700 font-bold text-sm"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            disabled={submitting || !currencyChosen}
            onClick={handleConfirm}
            className="flex-1 py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-black text-sm disabled:opacity-40"
          >
            <i className="fas fa-check me-1.5" />
            {t('group_end_all')}
          </button>
        </div>
      </div>
    </div>
  );
};
