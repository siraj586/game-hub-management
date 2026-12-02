import { useState } from 'react';
import { useApp } from '../context/AppContext';
import { hasPermission } from '../utils/permissions';
import {
  BASE_CURRENCY,
  convertMoney,
  formatCurrencyAmount,
  getCurrencyOptions,
} from '../utils/currency';
import { computeBulkPrepaidPreview } from '../utils/groupSessions';

const getDeviceStations = (activeDevice) => {
  if (!activeDevice) return [];
  if (activeDevice.stations?.length) return activeDevice.stations;
  const opts = [];
  for (let i = 1; i <= activeDevice.count; i += 1) {
    const code = `${activeDevice.prefix}${i.toString().padStart(2, '0')}`;
    opts.push({ code, status: 'ACTIVE', isStopped: false, statusLabel: 'Working' });
  }
  return opts;
};

const SessionForm = () => {
  const {
    devices,
    addSession,
    bulkStartSessions,
    isStationActive,
    permissions,
    currencySettings,
    showAlert,
    t,
  } = useApp();
  const [name, setName] = useState('');
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedBulkStations, setSelectedBulkStations] = useState([]);

  const canStartSession = hasPermission(permissions, 'can_start_session');
  const [deviceType, setDeviceType] = useState('');
  const [stationId, setStationId] = useState('');
  const [selectedTierId, setSelectedTierId] = useState('');
  const [sessionType, setSessionType] = useState('PRE');
  const [durationHours, setDurationHours] = useState(1);
  const [paymentCurrency, setPaymentCurrency] = useState(BASE_CURRENCY);
  const [prepaidAmount, setPrepaidAmount] = useState('');
  const [prepaidSplitMode, setPrepaidSplitMode] = useState('total');

  const selectedDeviceType = deviceType || devices[0]?.id || '';
  const activeDevice = devices.find(d => d.id === selectedDeviceType);
  const strategy = activeDevice ? (activeDevice.pricing_strategy || 'HOURLY') : 'HOURLY';
  const pricingTiers = activeDevice?.pricing_tiers || [];
  const selectedTier = pricingTiers.find(tier => tier.id === selectedTierId) || null;
  const activePrice = selectedTier ? Number(selectedTier.price) : Number(activeDevice?.base_price || 0);
  const pricePerHour = activePrice;
  const fixedPrice = activePrice;
  const stations = getDeviceStations(activeDevice);
  const availableStations = stations.filter(st => !st.isStopped && !isStationActive(st.code));
  const validBulkStations = selectedBulkStations.filter(code =>
    availableStations.some(st => st.code === code),
  );
  const selectedStation = stations.find(station => station.code === stationId)
    || stations.find(station => !station.isStopped && !isStationActive(station.code))
    || stations[0];
  const selectedStationId = selectedStation?.code || '';
  const currencyOptions = getCurrencyOptions(currencySettings);
  const selectedPaymentCurrency = currencyOptions.some(option => option.code === paymentCurrency)
    ? paymentCurrency
    : BASE_CURRENCY;
  const prepaidUsdPreview = prepaidAmount
    ? convertMoney(prepaidAmount, selectedPaymentCurrency, BASE_CURRENCY, currencySettings)
    : null;
  const prepaidLocalPreview = prepaidUsdPreview !== null && selectedPaymentCurrency === BASE_CURRENCY && currencyOptions.length > 1
    ? convertMoney(prepaidUsdPreview, BASE_CURRENCY, currencyOptions[1].code, currencySettings)
    : null;
  const bulkPrepaidPreview =
    bulkMode && sessionType === 'PRE' && prepaidUsdPreview !== null && validBulkStations.length > 0
      ? computeBulkPrepaidPreview({
          amount: prepaidUsdPreview,
          stationCount: validBulkStations.length,
          hourlyRate: pricePerHour,
          splitMode: prepaidSplitMode,
        })
      : null;

  if (devices.length === 0) {
    return (
      <div className="mt-4 text-center text-sm text-gray-500 py-6 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-xl">
        {t('no_devices_configured')}<br />{t('add_devices_settings')}
      </div>
    );
  }

  const toggleBulkStation = (code) => {
    setSelectedBulkStations((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canStartSession) return;

    if (strategy === 'HOURLY' && pricePerHour < 0) { await showAlert(t('price_must_be_positive')); return; }
    if (strategy !== 'HOURLY' && fixedPrice < 0) { await showAlert(t('price_must_be_positive')); return; }
    if (strategy === 'HOURLY' && sessionType === 'PRE' && durationHours <= 0) { await showAlert(t('duration_must_be_positive')); return; }
    if (strategy === 'HOURLY' && sessionType === 'PRE' && prepaidAmount && Number(prepaidAmount) <= 0) { await showAlert(t('price_must_be_positive')); return; }

    const commonPayload = {
      name: name.trim(),
      deviceType: selectedDeviceType,
      sessionType: strategy === 'HOURLY' ? sessionType : 'POST',
      pricingTierId: selectedTier?.id || null,
      paymentCurrency: selectedPaymentCurrency,
      prepaidAmount: (strategy === 'HOURLY' && sessionType === 'PRE' && prepaidAmount) ? parseFloat(prepaidAmount) : null,
      durationHours: (strategy === 'HOURLY' && sessionType === 'PRE') ? parseFloat(durationHours) : null,
    };

    if (bulkMode) {
      if (validBulkStations.length === 0) {
        await showAlert(t('select_at_least_one_station'));
        return;
      }
      const ok = await bulkStartSessions({
        ...commonPayload,
        stationIds: validBulkStations,
        prepaidSplitMode,
      });
      if (ok) {
        setName('');
        setPrepaidAmount('');
        setSelectedTierId('');
        setSelectedBulkStations([]);
      }
      return;
    }

    if (!selectedDeviceType || !selectedStationId) { await showAlert(t('select_device_station')); return; }
    if (selectedStation?.isStopped) { await showAlert(`${t('station')} ${selectedStationId} is stopped.`); return; }
    if (isStationActive(selectedStationId)) { await showAlert(`${t('station')} ${selectedStationId} ${t('is_already_occupied')}`); return; }

    await addSession({
      ...commonPayload,
      stationId: selectedStationId,
    });
    setName('');
    setPrepaidAmount('');
    setSelectedTierId('');
  };

  return (
    <form onSubmit={handleSubmit} className="mt-4 space-y-4">
      {/* Single vs Bulk Start Mode Switch */}
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl dark:bg-gray-900/70 bg-gray-100 border dark:border-gray-700 border-gray-200">
        <button
          type="button"
          onClick={() => setBulkMode(false)}
          className={`py-2 rounded-lg text-xs font-extrabold transition flex items-center justify-center gap-1.5 ${
            !bulkMode
              ? 'bg-white dark:bg-gray-700 text-rose-500 shadow-sm'
              : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
          }`}
        >
          <i className="fas fa-play" />
          {t('single_session_mode')}
        </button>
        <button
          type="button"
          onClick={() => setBulkMode(true)}
          className={`py-2 rounded-lg text-xs font-extrabold transition flex items-center justify-center gap-1.5 ${
            bulkMode
              ? 'bg-white dark:bg-gray-700 text-indigo-500 shadow-sm'
              : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
          }`}
        >
          <i className="fas fa-layer-group" />
          {t('bulk_session_mode')}
        </button>
      </div>

      <div>
        <label className="block text-sm font-medium dark:text-gray-300 text-gray-700">
          {bulkMode ? t('group_customer_name') : t('customer_name')}
        </label>
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          className="mt-1 w-full px-4 py-2 rounded-xl border focus:ring-2 focus:ring-rose-500 outline-none transition dark:bg-gray-700 bg-gray-50 dark:border-gray-600 border-gray-300 dark:text-white text-gray-900"
          placeholder={t('leave_blank_auto_number')}
        />
      </div>

      <div className={`grid ${bulkMode ? 'grid-cols-1' : 'grid-cols-2'} gap-3 rounded-2xl border p-3 transition-colors dark:border-gray-600 border-gray-300`}>
        <div>
          <label className="block text-sm font-medium dark:text-gray-300 text-gray-700">{t('device_type')}</label>
          <select
            value={selectedDeviceType}
            onChange={e => {
              setDeviceType(e.target.value);
              setStationId('');
              setSelectedTierId('');
              setSelectedBulkStations([]);
            }}
            className="mt-1 w-full px-3 py-2 rounded-xl border focus:ring-rose-500 dark:bg-gray-700 bg-white dark:border-gray-600 border-gray-300 dark:text-white"
          >
            {devices.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        {!bulkMode ? (
          <div>
            <label className="block text-sm font-medium dark:text-gray-300 text-gray-700">{t('station')}</label>
            <select
              value={selectedStationId}
              onChange={e => setStationId(e.target.value)}
              className={`mt-1 w-full px-3 py-2 rounded-xl border focus:ring-rose-500 dark:bg-gray-700 bg-white dark:border-gray-600 dark:text-white ${isStationActive(selectedStationId) ? 'border-red-500' : 'border-gray-300'}`}
            >
              {stations.map(st => (
                <option key={st.code} value={st.code} disabled={st.isStopped || isStationActive(st.code)}>
                  {st.code} {st.isStopped ? '[Stopped]' : isStationActive(st.code) ? `[${t('active')}]` : ''}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-xs font-bold dark:text-gray-300 text-gray-700">
                {t('select_stations')} ({validBulkStations.length}/{availableStations.length})
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedBulkStations(availableStations.map((st) => st.code))}
                  disabled={availableStations.length === 0}
                  className="px-2 py-1 rounded-lg text-[11px] font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/20 disabled:opacity-40 transition"
                >
                  {t('select_all_available')}
                </button>
                {validBulkStations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedBulkStations([])}
                    className="px-2 py-1 rounded-lg text-[11px] font-bold bg-gray-200/70 dark:bg-gray-700 text-gray-600 dark:text-gray-300 transition"
                  >
                    {t('clear_selection')}
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {stations.map((st) => {
                const disabled = st.isStopped || isStationActive(st.code);
                const selected = validBulkStations.includes(st.code);
                return (
                  <button
                    key={st.code}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleBulkStation(st.code)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold border transition ${
                      disabled
                        ? 'opacity-40 cursor-not-allowed dark:bg-gray-800 bg-gray-100 dark:border-gray-700 border-gray-200 dark:text-gray-500 text-gray-400 line-through'
                        : selected
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                          : 'dark:bg-gray-700/60 bg-white dark:border-gray-600 border-gray-300 dark:text-gray-200 text-gray-700 hover:border-indigo-400'
                    }`}
                  >
                    {st.code}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {pricingTiers.length > 0 && (
        <div>
          <label className="block text-sm font-medium dark:text-gray-300 text-gray-700 mb-1.5">
            {t('pricing_mode')}
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedTierId('')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                !selectedTier
                  ? 'bg-rose-500 text-white border-rose-500 shadow-sm'
                  : 'dark:bg-gray-700/60 bg-gray-50 dark:border-gray-600 border-gray-300 dark:text-gray-200 text-gray-700 hover:border-rose-400'
              }`}
            >
              {t('standard_rate')} (${Number(activeDevice?.base_price || 0).toFixed(2)})
            </button>
            {pricingTiers.map((tier) => {
              const active = selectedTier?.id === tier.id;
              return (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => setSelectedTierId(tier.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-rose-500 text-white border-rose-500 shadow-sm'
                      : 'dark:bg-gray-700/60 bg-gray-50 dark:border-gray-600 border-gray-300 dark:text-gray-200 text-gray-700 hover:border-rose-400'
                  }`}
                >
                  {tier.label} (${Number(tier.price || 0).toFixed(2)})
                </button>
              );
            })}
          </div>
        </div>
      )}

      {strategy === 'HOURLY' ? (
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-sm font-medium dark:text-gray-300 text-gray-700">{t('type')}</label>
            <select
              value={sessionType}
              onChange={e => setSessionType(e.target.value)}
              className="mt-1 w-full px-3 py-2 rounded-xl border focus:ring-rose-500 dark:bg-gray-700 bg-white dark:border-gray-600 border-gray-300 dark:text-white"
            >
              <option value="PRE">{t('prepaid')}</option>
              <option value="POST">{t('postpaid')}</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium dark:text-gray-300 text-gray-700">{t('price_hr')}</label>
            <input
              type="number"
              step="0.5"
              value={pricePerHour}
              disabled={true}
              className="mt-1 w-full px-4 py-2 rounded-xl border focus:ring-rose-500 dark:bg-gray-700 bg-gray-100 dark:border-gray-600 border-gray-300 dark:text-gray-400 text-gray-500 opacity-80 cursor-not-allowed"
              title={t('price_edit_settings_only')}
            />
          </div>
          <div>
            <label className="block text-sm font-medium dark:text-gray-300 text-gray-700">{t('hrs')}</label>
            <input
              type="number"
              step="0.25"
              min="0.25"
              value={durationHours}
              onChange={e => setDurationHours(e.target.value)}
              disabled={sessionType === 'POST'}
              className={`mt-1 w-full px-4 py-2 rounded-xl border focus:ring-rose-500 dark:bg-gray-700 bg-gray-50 dark:border-gray-600 border-gray-300 dark:text-white transition-opacity ${sessionType === 'POST' ? 'opacity-50 cursor-not-allowed' : ''}`}
            />
          </div>
          <div className="col-span-3 grid grid-cols-3 gap-3">
            <div>
              <label className="block text-sm font-medium dark:text-gray-300 text-gray-700">Currency</label>
              <select
                value={selectedPaymentCurrency}
                onChange={e => setPaymentCurrency(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-xl border focus:ring-rose-500 dark:bg-gray-700 bg-white dark:border-gray-600 border-gray-300 dark:text-white"
              >
                {currencyOptions.map(option => (
                  <option key={option.code} value={option.code}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="col-span-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="block text-sm font-medium dark:text-gray-300 text-gray-700">Prepaid Amount</label>
                {bulkMode && sessionType === 'PRE' && (
                  <div className="inline-flex rounded-lg border dark:border-gray-600 border-gray-300 overflow-hidden text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setPrepaidSplitMode('total')}
                      className={`px-2 py-0.5 transition ${
                        prepaidSplitMode === 'total'
                          ? 'bg-indigo-600 text-white'
                          : 'dark:bg-gray-800 bg-gray-100 dark:text-gray-300 text-gray-600'
                      }`}
                    >
                      {t('prepaid_split_total')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrepaidSplitMode('per_station')}
                      className={`px-2 py-0.5 transition ${
                        prepaidSplitMode === 'per_station'
                          ? 'bg-indigo-600 text-white'
                          : 'dark:bg-gray-800 bg-gray-100 dark:text-gray-300 text-gray-600'
                      }`}
                    >
                      {t('prepaid_split_per_station')}
                    </button>
                  </div>
                )}
              </div>
              <input
                type="number"
                step="0.01"
                min="0"
                value={prepaidAmount}
                onChange={e => setPrepaidAmount(e.target.value)}
                disabled={sessionType === 'POST'}
                className={`mt-1 w-full px-4 py-2 rounded-xl border focus:ring-rose-500 dark:bg-gray-700 bg-gray-50 dark:border-gray-600 border-gray-300 dark:text-white transition-opacity ${sessionType === 'POST' ? 'opacity-50 cursor-not-allowed' : ''}`}
              />
              {sessionType === 'PRE' && prepaidAmount && (
                <div className="mt-1 space-y-0.5 text-xs dark:text-gray-400 text-gray-500">
                  {bulkPrepaidPreview ? (
                    <p className="font-bold text-indigo-600 dark:text-indigo-300">
                      {t('prepaid_group_preview')
                        .replace('{perStation}', formatCurrencyAmount(bulkPrepaidPreview.perStation, BASE_CURRENCY))
                        .replace('{hours}', bulkPrepaidPreview.hoursPerStation ?? '—')
                        .replace('{total}', formatCurrencyAmount(bulkPrepaidPreview.groupTotal, BASE_CURRENCY))}
                    </p>
                  ) : (
                    <p>
                      {prepaidUsdPreview === null
                        ? 'Set a valid exchange rate'
                        : `Converted: ${formatCurrencyAmount(prepaidUsdPreview, BASE_CURRENCY)}${prepaidLocalPreview !== null ? ` / ${formatCurrencyAmount(prepaidLocalPreview, currencyOptions[1].code)}` : ''}`}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <div>
            <label className="block text-sm font-medium dark:text-gray-300 text-gray-700">
              {strategy === 'PER_GAME' ? t('price_per_game') : t('fixed_cost')}
            </label>
            <input
              type="number"
              step="0.5"
              value={fixedPrice}
              disabled={true}
              className="mt-1 w-full px-4 py-2 rounded-xl border focus:ring-rose-500 dark:bg-gray-700 bg-gray-100 dark:border-gray-600 border-gray-300 dark:text-gray-400 text-gray-500 opacity-80 cursor-not-allowed"
              title={t('price_edit_settings_only')}
            />
          </div>
        </div>
      )}

      <button
        type="submit"
        disabled={!canStartSession || (bulkMode && validBulkStations.length === 0)}
        className={`w-full py-3 rounded-xl text-white font-bold flex items-center justify-center gap-2 hover:shadow-lg transition transform active:scale-95 disabled:opacity-50 ${
          bulkMode
            ? 'bg-gradient-to-r from-indigo-600 to-indigo-500'
            : 'bg-gradient-to-r from-rose-600 to-rose-500'
        }`}
      >
        <i className={`fas ${bulkMode ? 'fa-layer-group' : 'fa-bolt'}`}></i>{' '}
        {bulkMode
          ? t('start_n_sessions').replace('{count}', validBulkStations.length)
          : t('start_session')}
      </button>
      <div className="mt-4 pt-3 text-xs flex justify-between dark:text-gray-400 text-gray-500">
        <span><i className="fas fa-info-circle"></i> {t('strategy')}: {strategy}</span>
      </div>
    </form>
  );
};

export default SessionForm;
