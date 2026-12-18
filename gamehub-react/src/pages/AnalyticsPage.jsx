import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { useApp } from '../context/AppContext';
import {
  formatDuration,
  formatSessionCustomer,
  formatSessionNumber,
  getRevenueTrend,
} from '../utils/helpers';
import {
  baseToComparison,
  canManageCurrencySettings,
  convertMoney,
  defaultCurrencySettings,
  formatCurrencyAmount,
  getBaseCurrency,
  getComparisonCurrency,
  getCurrencyOptions,
  isComparisonCurrencyEnabled,
  SYP_CURRENCY,
  USD_CURRENCY,
} from '../utils/currency';
import StatCard from '../components/StatCard';
import { formatTierName } from '../utils/pricing';

const shiftIsoDate = (isoDate, deltaDays) => {
  const [y, m, d] = (isoDate || new Date().toISOString().slice(0, 10)).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
};

const DETAIL_PAGE_SIZE = 15;

const TablePager = ({ page, totalPages, totalItems, onPageChange, t }) => {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 border-t dark:border-gray-700 border-gray-200 dark:bg-gray-900/40 bg-gray-50 text-xs">
      <span className="text-gray-500 dark:text-gray-400 font-semibold">
        {t('page_of').replace('{page}', page).replace('{total}', totalPages)} ({totalItems})
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          className="px-2.5 py-1 rounded-lg border dark:border-gray-700 border-gray-200 dark:bg-gray-800 bg-white dark:text-gray-200 text-gray-700 font-bold disabled:opacity-40 transition"
        >
          {t('previous_page')}
        </button>
        <button
          type="button"
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          className="px-2.5 py-1 rounded-lg border dark:border-gray-700 border-gray-200 dark:bg-gray-800 bg-white dark:text-gray-200 text-gray-700 font-bold disabled:opacity-40 transition"
        >
          {t('next_page')}
        </button>
      </div>
    </div>
  );
};

const AnalyticsPage = () => {
  const {
    sessions,
    devices,
    analytics,
    permissions,
    currencySettings,
    baseCurrency,
    language,
    checkAutoEnd,
    saveCurrencySettings,
    showAlert,
    t,
  } = useApp();

  const [calculatorAmount, setCalculatorAmount] = useState('1');
  const [calculatorFrom, setCalculatorFrom] = useState(baseCurrency);
  const [calculatorTo, setCalculatorTo] = useState(baseCurrency);
  const [analyticsPeriod, setAnalyticsPeriod] = useState('today');
  const [analyticsSource, setAnalyticsSource] = useState('all');
  const [singleDay, setSingleDay] = useState(new Date().toISOString().slice(0, 10));
  const [rangeStart, setRangeStart] = useState(new Date().toISOString().slice(0, 10));
  const [rangeEnd, setRangeEnd] = useState(new Date().toISOString().slice(0, 10));
  const [selectedDetailDate, setSelectedDetailDate] = useState(new Date().toISOString().slice(0, 10));
  const [filteredAnalytics, setFilteredAnalytics] = useState(analytics);
  const [tempCurrency, setTempCurrency] = useState({ ...defaultCurrencySettings, ...(currencySettings || {}) });
  const [savingCurrency, setSavingCurrency] = useState(false);

  // New UI state
  const [detailTab, setDetailTab] = useState('sessions');
  const [expandedSessionId, setExpandedSessionId] = useState(null);
  const [breakdownPage, setBreakdownPage] = useState(1);
  const [detailSearch, setDetailSearch] = useState('');
  const [sessionsPage, setSessionsPage] = useState(1);
  const [salesPage, setSalesPage] = useState(1);
  const [sessionSalesPage, setSessionSalesPage] = useState(1);

  useEffect(() => { checkAutoEnd(); }, [checkAutoEnd]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTempCurrency({ ...defaultCurrencySettings, ...(currencySettings || {}) });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [currencySettings]);

  const fetchAnalytics = useCallback(async () => {
    const params = {
      period: analyticsPeriod,
      source: analyticsSource,
      detail_date: analyticsPeriod === 'day' ? singleDay : selectedDetailDate,
    };
    if (analyticsPeriod === 'day') {
      params.date = singleDay;
    } else if (analyticsPeriod === 'custom') {
      params.start = rangeStart;
      params.end = rangeEnd;
    }
    try {
      const response = await axios.get('/analytics/', { params });
      setFilteredAnalytics(response.data);
      if (response.data?.detail?.date && response.data.detail.date !== selectedDetailDate) {
        setSelectedDetailDate(response.data.detail.date);
      }
    } catch {
      setFilteredAnalytics(analytics);
    }
  }, [analyticsPeriod, analyticsSource, singleDay, rangeStart, rangeEnd, selectedDetailDate, analytics]);

  // fetchAnalytics only sets state after its request resolves.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { fetchAnalytics(); }, [fetchAnalytics]);

  const activeSessions = sessions.filter((s) => !s.endTime);
  const activeAnalytics = filteredAnalytics || analytics;
  const activeBaseCurrency = activeAnalytics?.baseCurrency || baseCurrency;
  const currencyOptions = useMemo(() => getCurrencyOptions(currencySettings), [currencySettings]);
  const comparisonCurrency = activeAnalytics?.comparisonCurrency || getComparisonCurrency(currencySettings);
  const comparisonEnabled = isComparisonCurrencyEnabled(currencySettings);
  const isCurrencyOption = (code) => currencyOptions.some((o) => o.code === code);
  const calculatorFromCurrency = isCurrencyOption(calculatorFrom) ? calculatorFrom : activeBaseCurrency;
  const fallbackToCurrency = comparisonEnabled ? comparisonCurrency : activeBaseCurrency;
  const configuredToCurrency = isCurrencyOption(calculatorTo) ? calculatorTo : fallbackToCurrency;
  const calculatorToCurrency =
    comparisonEnabled && calculatorFromCurrency === activeBaseCurrency && configuredToCurrency === activeBaseCurrency
      ? comparisonCurrency
      : configuredToCurrency;

  const dailyBreakdown = activeAnalytics?.dailyBreakdown || [];
  const breakdownTotalPages = Math.max(1, Math.ceil(dailyBreakdown.length / DETAIL_PAGE_SIZE));
  const safeBreakdownPage = Math.min(breakdownPage, breakdownTotalPages);
  const visibleDailyBreakdown = dailyBreakdown.slice(
    (safeBreakdownPage - 1) * DETAIL_PAGE_SIZE,
    safeBreakdownPage * DETAIL_PAGE_SIZE,
  );

  const detail = activeAnalytics?.detail || { sessions: [], sales: [], sessionSales: [] };
  const detailSessions = detail.sessions || [];
  const detailSales = detail.sales || [];
  const detailSessionSales = detail.sessionSales || [];

  const detailQuery = detailSearch.trim().toLowerCase();
  const filteredDetailSessions = detailQuery
    ? detailSessions.filter((s) => {
        const customer = formatSessionCustomer(s, t).toLowerCase();
        const station = String(s.stationId || '').toLowerCase();
        const num = formatSessionNumber(s).toLowerCase();
        return customer.includes(detailQuery) || station.includes(detailQuery) || num.includes(detailQuery);
      })
    : detailSessions;
  const filteredDetailSales = detailQuery
    ? detailSales.filter((sale) => {
        const user = String(sale.username || '').toLowerCase();
        const itemsText = (sale.items || []).map((i) => `${i.name || ''} ${i.note || ''}`).join(' ').toLowerCase();
        return user.includes(detailQuery) || itemsText.includes(detailQuery) || String(sale.id).includes(detailQuery);
      })
    : detailSales;
  const filteredDetailSessionSales = detailQuery
    ? detailSessionSales.filter((ord) => {
        const station = String(ord.stationId || '').toLowerCase();
        const sessionName = String(ord.sessionName || '').toLowerCase();
        const itemName = `${ord.name || ''} ${ord.note || ''}`.toLowerCase();
        return station.includes(detailQuery) || sessionName.includes(detailQuery) || itemName.includes(detailQuery);
      })
    : detailSessionSales;

  const sessionsTotalPages = Math.max(1, Math.ceil(filteredDetailSessions.length / DETAIL_PAGE_SIZE));
  const safeSessionsPage = Math.min(sessionsPage, sessionsTotalPages);
  const visibleDetailSessions = filteredDetailSessions.slice(
    (safeSessionsPage - 1) * DETAIL_PAGE_SIZE,
    safeSessionsPage * DETAIL_PAGE_SIZE,
  );

  const salesTotalPages = Math.max(1, Math.ceil(filteredDetailSales.length / DETAIL_PAGE_SIZE));
  const safeSalesPage = Math.min(salesPage, salesTotalPages);
  const visibleDetailSales = filteredDetailSales.slice(
    (safeSalesPage - 1) * DETAIL_PAGE_SIZE,
    safeSalesPage * DETAIL_PAGE_SIZE,
  );

  const sessionSalesTotalPages = Math.max(1, Math.ceil(filteredDetailSessionSales.length / DETAIL_PAGE_SIZE));
  const safeSessionSalesPage = Math.min(sessionSalesPage, sessionSalesTotalPages);
  const visibleDetailSessionSales = filteredDetailSessionSales.slice(
    (safeSessionSalesPage - 1) * DETAIL_PAGE_SIZE,
    safeSessionSalesPage * DETAIL_PAGE_SIZE,
  );
  const todayRevenue = activeAnalytics ? (activeAnalytics.revenueBase ?? activeAnalytics.revenueUsd ?? activeAnalytics.completedRevenue ?? 0) : 0;
  const unknownCount = activeAnalytics?.unknownTransactionCount ?? 0;
  const netProfit = activeAnalytics ? activeAnalytics.netProfit : 0;
  const monthlyExpenses = activeAnalytics ? activeAnalytics.monthlyExpenses || 0 : 0;
  const salesCapital = dailyBreakdown.reduce((sum, day) => sum + Number(day.salesCapital || 0), 0);
  const sessionProductCost = dailyBreakdown.reduce((sum, day) => sum + Number(day.sessionProductCost || 0), 0);
  const selectedDaySummary = dailyBreakdown.find((day) => day.date === detail.date);
  const totalActive = activeAnalytics ? activeAnalytics.activeSessions : activeSessions.length;
  const revenueTrend = getRevenueTrend(activeAnalytics?.todayRevenue, activeAnalytics?.yesterdayRevenue);
  const canViewNetProfit = permissions?.view_analytics;
  const canManageCurrency = canManageCurrencySettings(permissions);
  const totalCapacity = devices.reduce((a, b) => a + b.count, 0);
  const calculatorResult = convertMoney(
    Number(calculatorAmount || 0),
    calculatorFromCurrency,
    calculatorToCurrency,
    currencySettings,
  );

  const formatUsd = (value) => formatCurrencyAmount(value, activeBaseCurrency);

  // Approximate comparison-only display in the opposite currency (USD <-> SYP)
  const formatLocalEstimate = (value) => {
    if (!comparisonEnabled) return null;
    const converted = baseToComparison(value, currencySettings);
    if (converted === null) return null;
    const amount = formatCurrencyAmount(converted, comparisonCurrency);
    return (
      <span title={t('estimate_disclaimer')}>
        {`≈ ${amount} (${t('comparison_only_badge')})`}
      </span>
    );
  };

  const actualLocalReceived = Number(activeAnalytics?.actualLocalReceived || 0);
  const revenueComparisonAmount = comparisonEnabled ? baseToComparison(todayRevenue, currencySettings) : null;
  const revenueLocalSecondary = comparisonEnabled ? (
    <>
      {actualLocalReceived > 0 && (
        <div>
          {`${t('actual_received_label')}: ${formatCurrencyAmount(actualLocalReceived, comparisonCurrency)}`}
        </div>
      )}
      {revenueComparisonAmount !== null && (
        <div className="font-semibold text-indigo-400 dark:text-indigo-300/80" title={t('estimate_disclaimer')}>
          {`≈ ${formatCurrencyAmount(revenueComparisonAmount, comparisonCurrency)} (${t('comparison_only_badge')})`}
        </div>
      )}
      {unknownCount > 0 && (
        <div>{t(unknownCount > 1 ? 'unknown_txns_excluded' : 'unknown_txn_excluded').replace('{count}', unknownCount)}</div>
      )}
    </>
  ) : unknownCount > 0 ? (
    t(unknownCount > 1 ? 'unknown_txns_excluded' : 'unknown_txn_excluded').replace('{count}', unknownCount)
  ) : null;

  // Badge showing transaction currency
  const PaymentBadge = ({ currency, paidAmount }) => {
    if (!currency || currency === 'UNKNOWN') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-black bg-amber-500/15 text-amber-500">
          <i className="fas fa-circle-question text-[9px]" />
          {t('unknown_currency')}
        </span>
      );
    }
    if (currency === activeBaseCurrency) {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-black bg-sky-500/15 text-sky-400">
          <i className={`fas ${activeBaseCurrency === USD_CURRENCY ? 'fa-dollar-sign' : 'fa-coins'} text-[9px]`} />
          {activeBaseCurrency}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-black bg-violet-500/15 text-violet-400">
        <i className="fas fa-coins text-[9px]" />
        {paidAmount != null
          ? formatCurrencyAmount(paidAmount, currency)
          : currency}
      </span>
    );
  };

  const swapCalculatorCurrencies = () => {
    setCalculatorFrom(calculatorToCurrency);
    setCalculatorTo(calculatorFromCurrency);
  };
  const tempBaseCurrency = getBaseCurrency(tempCurrency);
  const tempComparisonCurrency = tempBaseCurrency === SYP_CURRENCY ? USD_CURRENCY : SYP_CURRENCY;
  const canChangeBaseCurrency = tempCurrency.can_change_base_currency !== false;

  const updateCurrency = (field, value) => setTempCurrency((prev) => ({ ...prev, [field]: value }));
  const selectTempBaseCurrency = (nextBase) => {
    if (!canChangeBaseCurrency) return;
    const nextComp = nextBase === SYP_CURRENCY ? USD_CURRENCY : SYP_CURRENCY;
    setTempCurrency((prev) => ({
      ...prev,
      base_currency_code: nextBase,
      comparison_currency_code: nextComp,
      local_currency_code: prev.local_currency_enabled ? nextComp : '',
      local_currency_name: prev.local_currency_enabled
        ? nextComp === SYP_CURRENCY
          ? t('syrian_pound')
          : 'US Dollar'
        : '',
    }));
  };
  const toggleLocalCurrency = (enabled) =>
    setTempCurrency((prev) => {
      const curBase = getBaseCurrency(prev);
      const compCode = curBase === SYP_CURRENCY ? USD_CURRENCY : SYP_CURRENCY;
      return {
        ...prev,
        local_currency_enabled: enabled,
        local_currency_code: compCode,
        local_currency_name: compCode === SYP_CURRENCY ? t('syrian_pound') : 'US Dollar',
      };
    });

  const handleSaveCurrency = async () => {
    if (tempCurrency.local_currency_enabled) {
      if (!(Number(tempCurrency.local_units_per_usd) > 0)) {
        await showAlert(t('exchange_rate_required'));
        return;
      }
    }
    const payload = {
      base_currency_code: tempBaseCurrency,
      local_currency_enabled: Boolean(tempCurrency.local_currency_enabled),
      local_currency_code: tempCurrency.local_currency_enabled ? tempComparisonCurrency : '',
      local_currency_name: tempCurrency.local_currency_enabled
        ? tempComparisonCurrency === SYP_CURRENCY
          ? t('syrian_pound')
          : 'US Dollar'
        : '',
      local_units_per_usd: tempCurrency.local_units_per_usd || null,
    };
    setSavingCurrency(true);
    await saveCurrencySettings(payload);
    setSavingCurrency(false);
  };

  const toggleSession = (id) => setExpandedSessionId((prev) => (prev === id ? null : id));
  const isRtl = language === 'ar';
  const effectiveDetailTab =
    analyticsSource === 'sales'
      ? 'sales'
      : analyticsSource === 'sessions'
        ? 'sessions'
        : detailTab;

  const periodTabs = [
    { id: 'today', label: t('today') },
    { id: 'yesterday', label: t('yesterday') },
    { id: 'day', label: t('specific_day') },
    { id: 'this_week', label: t('this_week') },
    { id: 'this_month', label: t('this_month') },
    { id: 'custom', label: t('custom_range') },
  ];

  const sourceTabs = [
    { id: 'all', icon: 'fa-layer-group', label: t('source_all') },
    { id: 'sessions', icon: 'fa-gamepad', label: t('source_sessions') },
    { id: 'sales', icon: 'fa-shopping-cart', label: t('source_sales') },
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* ── Header ── */}
      <div className="flex justify-between items-start flex-wrap gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-black dark:text-white text-gray-800 flex items-center gap-2">
            <i className="fas fa-chart-pie text-indigo-500" />
            {t('nav_analytics')}
          </h2>
          <p className="text-sm dark:text-gray-500 text-gray-400 mt-1">{t('analytics_subtitle')}</p>
        </div>
      </div>

      {/* ── Organized Period & Source Filter Bar ── */}
      <div className="rounded-xl p-3 sm:p-4 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Date Period Pills */}
          <div className="space-y-1">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              {t('analytics_period')}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {periodTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAnalyticsPeriod(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition border ${
                    analyticsPeriod === tab.id
                      ? 'bg-indigo-500 text-white border-indigo-500 shadow-sm'
                      : 'dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-gray-300 text-gray-600 hover:border-indigo-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Source Filter Pills (All / Sessions / Sales) */}
          <div className="space-y-1">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              {t('analytics_source')}
            </span>
            <div className="inline-flex rounded-xl p-1 dark:bg-gray-900 bg-gray-100 border dark:border-gray-700 border-gray-200">
              {sourceTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAnalyticsSource(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition flex items-center gap-1.5 ${
                    analyticsSource === tab.id
                      ? 'bg-emerald-500 text-white shadow-sm'
                      : 'dark:text-gray-400 text-gray-600 hover:text-gray-800 dark:hover:text-gray-200'
                  }`}
                >
                  <i className={`fas ${tab.icon}`} />
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Specific Single Day Navigation (day by day) */}
        {analyticsPeriod === 'day' && (
          <div className="pt-2 border-t border-gray-100 dark:border-gray-700/70 flex flex-wrap items-end gap-2">
            <button
              type="button"
              onClick={() => setSingleDay((prev) => shiftIsoDate(prev, -1))}
              className="px-3 py-2 rounded-lg border dark:border-gray-700 border-gray-200 dark:bg-gray-900 bg-gray-50 dark:text-gray-200 text-gray-700 hover:border-indigo-400 transition text-sm font-bold"
              title={t('yesterday')}
            >
              <i className={`fas ${isRtl ? 'fa-chevron-right' : 'fa-chevron-left'}`} />
            </button>
            <label className="block">
              <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">
                {t('select_day')}
              </span>
              <input
                type="date"
                value={singleDay}
                onChange={(e) => setSingleDay(e.target.value)}
                className="rounded-lg px-3 py-2 text-sm dark:bg-gray-900 bg-gray-50 border dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </label>
            <button
              type="button"
              onClick={() => setSingleDay((prev) => shiftIsoDate(prev, 1))}
              className="px-3 py-2 rounded-lg border dark:border-gray-700 border-gray-200 dark:bg-gray-900 bg-gray-50 dark:text-gray-200 text-gray-700 hover:border-indigo-400 transition text-sm font-bold"
            >
              <i className={`fas ${isRtl ? 'fa-chevron-left' : 'fa-chevron-right'}`} />
            </button>
          </div>
        )}

        {/* Custom Range Picker */}
        {analyticsPeriod === 'custom' && (
          <div className="pt-2 border-t border-gray-100 dark:border-gray-700/70 flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">
                {t('date_from')}
              </span>
              <input
                type="date"
                value={rangeStart}
                onChange={(e) => setRangeStart(e.target.value)}
                className="rounded-lg px-3 py-2 text-sm dark:bg-gray-900 bg-gray-50 border dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">
                {t('date_to')}
              </span>
              <input
                type="date"
                value={rangeEnd}
                onChange={(e) => setRangeEnd(e.target.value)}
                className="rounded-lg px-3 py-2 text-sm dark:bg-gray-900 bg-gray-50 border dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </label>
          </div>
        )}
      </div>

      {/* ── KPI stat cards ── */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-5 gap-3 sm:gap-4">
        <StatCard
          title={t('total_revenue')}
          value={formatUsd(todayRevenue)}
          secondaryValue={revenueLocalSecondary}
          icon="fa-coins"
          trend={revenueTrend.text}
          trendUp={revenueTrend.up}
        />
        {canViewNetProfit && (
          <StatCard
            title={t('net_profit')}
            value={formatUsd(netProfit)}
            secondaryValue={formatLocalEstimate(netProfit)}
            icon="fa-chart-line"
            subText={monthlyExpenses > 0 ? t('after_monthly_expenses') : t('after_inventory')}
          />
        )}
        {canViewNetProfit && monthlyExpenses > 0 && (
          <StatCard
            title={t('monthly_expenses')}
            value={formatUsd(monthlyExpenses)}
            secondaryValue={formatLocalEstimate(monthlyExpenses)}
            icon="fa-receipt"
            subText={t('deducted_from_profit')}
          />
        )}
        {canViewNetProfit && (
          <StatCard
            title={t('sales_capital')}
            value={formatUsd(salesCapital)}
            secondaryValue={formatLocalEstimate(salesCapital)}
            icon="fa-boxes-stacked"
            subText={t('standalone_sales_cost')}
          />
        )}
        {canViewNetProfit && (
          <StatCard
            title={t('inventory_cost')}
            value={formatUsd(activeAnalytics?.totalCost || 0)}
            secondaryValue={formatLocalEstimate(activeAnalytics?.totalCost || 0)}
            icon="fa-box-open"
            subText={`${t('sales')}: ${formatUsd(salesCapital)} | ${t('sessions')}: ${formatUsd(sessionProductCost)}`}
          />
        )}
        <StatCard title={t('live_gamers')} value={totalActive} icon="fa-users" subText={t('currently_active')} />
        <StatCard
          title={t('stations_active')}
          value={`${activeSessions.length} / ${totalCapacity}`}
          icon="fa-gamepad"
          subText={t('total_capacity')}
        />
      </div>

      {/* ── Sales Breakdown: Tracked Inventory vs Made-to-Order Café ── */}
      {analyticsSource !== 'sessions' &&
        (analyticsSource === 'sales' ||
          Number(activeAnalytics?.madeToOrderRevenue || 0) > 0 ||
          Number(activeAnalytics?.trackedSalesRevenue || 0) > 0) && (
          <div className="rounded-xl p-4 sm:p-5 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-xs font-black uppercase tracking-widest dark:text-gray-400 text-gray-500 flex items-center gap-2">
                <i className="fas fa-chart-pie text-amber-500" />
                {t('sales_breakdown_title')}
              </h3>
              <span className="text-xs font-bold text-gray-400">
                {t('total')}: {formatUsd(activeAnalytics?.totalCafeRevenue || 0)}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Tracked Packaged Inventory Box */}
              <div className="rounded-xl border dark:border-indigo-500/30 border-indigo-200 bg-indigo-500/5 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-indigo-600 dark:text-indigo-300 flex items-center gap-1.5">
                    <i className="fas fa-box" />
                    {t('tracked_products_title')}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg dark:bg-gray-900/60 bg-white p-2.5 border dark:border-gray-700/60 border-gray-200">
                    <p className="text-[10px] font-bold uppercase text-gray-400">{t('revenue')}</p>
                    <p className="text-sm sm:text-base font-black text-emerald-500 font-mono mt-0.5">
                      {formatUsd(activeAnalytics?.trackedSalesRevenue || 0)}
                    </p>
                  </div>
                  <div className="rounded-lg dark:bg-gray-900/60 bg-white p-2.5 border dark:border-gray-700/60 border-gray-200">
                    <p className="text-[10px] font-bold uppercase text-gray-400">{t('capital')}</p>
                    <p className="text-sm sm:text-base font-black text-rose-500 font-mono mt-0.5">
                      {formatUsd(activeAnalytics?.trackedSalesCost || 0)}
                    </p>
                  </div>
                  <div className="rounded-lg dark:bg-gray-900/60 bg-white p-2.5 border dark:border-gray-700/60 border-gray-200">
                    <p className="text-[10px] font-bold uppercase text-gray-400">{t('tracked_net_profit')}</p>
                    <p className="text-sm sm:text-base font-black text-indigo-500 font-mono mt-0.5">
                      {formatUsd(activeAnalytics?.trackedSalesProfit || 0)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Made-to-Order Café Box */}
              <div className="rounded-xl border dark:border-emerald-500/30 border-emerald-200 bg-emerald-500/5 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-black text-emerald-600 dark:text-emerald-300 flex items-center gap-1.5">
                    <i className="fas fa-mug-hot" />
                    {t('made_to_order_sales_title')}
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                    {t('no_unit_cost_badge')}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-gray-400">{t('gross_revenue')}</p>
                    <p className="text-xl font-black text-emerald-500 font-mono">
                      {formatUsd(activeAnalytics?.madeToOrderRevenue || 0)}
                    </p>
                  </div>
                  <span className="text-xs font-bold px-2.5 py-1 rounded-lg dark:bg-gray-900/60 bg-white border dark:border-gray-700 border-gray-200 dark:text-gray-200 text-gray-700">
                    {t('cups_orders_sold').replace('{count}', activeAnalytics?.madeToOrderQuantity || 0)}
                  </span>
                </div>

                {(activeAnalytics?.topMadeToOrderItems || []).length > 0 ? (
                  <div className="pt-2 border-t dark:border-emerald-500/20 border-emerald-200/70">
                    <p className="text-[10px] font-bold uppercase text-gray-400 mb-1.5">
                      {t('top_made_to_order')}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {activeAnalytics.topMadeToOrderItems.map((item) => (
                        <span
                          key={item.name}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold dark:bg-gray-900/70 bg-white border dark:border-gray-700 border-gray-200 dark:text-gray-200 text-gray-700"
                        >
                          <span>{item.quantity}× {item.name}</span>
                          <span className="text-emerald-500 font-mono">{formatUsd(item.revenue)}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-gray-400">{t('no_made_to_order_sales')}</p>
                )}
              </div>
            </div>
          </div>
        )}

      {/* ── Daily breakdown + Day detail ── */}
      <div className="grid grid-cols-1 xl:grid-cols-[0.95fr_1.05fr] gap-4">

        {/* Daily breakdown table */}
        <div className="rounded-xl p-4 sm:p-5 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-sm flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h3 className="text-sm font-bold uppercase tracking-widest dark:text-gray-400 text-gray-500">
                {t('daily_reference')}
              </h3>
              <p className="text-xs dark:text-gray-500 text-gray-400 mt-0.5">{t('daily_reference_hint')}</p>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-black bg-cyan-500/10 text-cyan-500 shrink-0">
              {activeAnalytics?.dateRange?.start} — {activeAnalytics?.dateRange?.end}
            </span>
          </div>

          <div className="overflow-x-auto rounded-lg border dark:border-gray-700 border-gray-200">
            <table className="min-w-full text-sm">
              <thead className="dark:bg-gray-900/80 bg-gray-100 dark:text-gray-300 text-gray-600 text-xs uppercase tracking-wide">
                <tr>
                  <th className="px-3 py-2.5 text-left">{t('date')}</th>
                  <th className="px-3 py-2.5 text-right hidden sm:table-cell">{t('sessions')}</th>
                  <th className="px-3 py-2.5 text-right hidden sm:table-cell">{t('sales')}</th>
                  <th className="px-3 py-2.5 text-right">{t('revenue')}</th>
                  <th className="px-3 py-2.5 text-right hidden md:table-cell">{t('capital')}</th>
                  <th className="px-3 py-2.5 text-right">{t('profit')}</th>
                </tr>
              </thead>
              <tbody>
                {visibleDailyBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="py-8 text-center text-sm text-gray-500">{t('no_data_available')}</td>
                  </tr>
                ) : (
                  visibleDailyBreakdown.map((day) => {
                    const isSelected = day.date === detail.date;
                    return (
                      <tr
                        key={day.date}
                        onClick={() => {
                          setSelectedDetailDate(day.date);
                          setSessionsPage(1);
                          setSalesPage(1);
                          setSessionSalesPage(1);
                        }}
                        className={`border-b dark:border-gray-700 border-gray-200 cursor-pointer transition-colors ${
                          isSelected
                            ? 'dark:bg-indigo-500/15 bg-indigo-50'
                            : 'hover:dark:bg-gray-700/40 hover:bg-gray-50'
                        }`}
                      >
                        <td className="px-3 py-2.5 font-mono text-xs dark:text-white text-gray-800 whitespace-nowrap">
                          {isSelected && (
                            <i className="fas fa-caret-right text-indigo-500 me-1.5" />
                          )}
                          {day.date}
                        </td>
                        <td className="px-3 py-2.5 text-right text-gray-500 hidden sm:table-cell">
                          {day.sessionsCount}
                        </td>
                        <td className="px-3 py-2.5 text-right text-gray-500 hidden sm:table-cell">
                          {day.salesCount}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-emerald-500">
                          {formatUsd(day.totalRevenue)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-rose-500 hidden md:table-cell">
                          {formatUsd(day.totalCost)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-indigo-500">
                          {formatUsd(day.grossProfit)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            <TablePager
              page={safeBreakdownPage}
              totalPages={breakdownTotalPages}
              totalItems={dailyBreakdown.length}
              onPageChange={setBreakdownPage}
              t={t}
            />
          </div>
        </div>

        {/* Day detail — tabbed */}
        <div className="rounded-xl p-4 sm:p-5 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-sm flex flex-col gap-4">

          {/* Detail header */}
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h3 className="text-sm font-bold uppercase tracking-widest dark:text-gray-400 text-gray-500">
                {t('selected_day_details')}
              </h3>
              <p className="text-xs dark:text-gray-500 text-gray-400 mt-0.5">
                {detail.date || selectedDetailDate}
              </p>
            </div>
            {/* Day summary badges */}
            {selectedDaySummary && (
              <div className="flex flex-wrap gap-1.5 text-xs">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-500 font-bold">
                  {formatUsd(selectedDaySummary.totalRevenue)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-500 font-bold">
                  -{formatUsd(selectedDaySummary.totalCost)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-indigo-500/10 text-indigo-500 font-bold">
                  {formatUsd(selectedDaySummary.grossProfit)}
                </span>
                {Number(selectedDaySummary.actualUsdReceived) > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 text-sky-500 font-bold">
                    {formatUsd(selectedDaySummary.actualUsdReceived)}
                  </span>
                )}
                {Number(selectedDaySummary.actualLocalReceived) > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-violet-500/10 text-violet-500 font-bold">
                    {formatCurrencyAmount(selectedDaySummary.actualLocalReceived, comparisonCurrency)}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Tab bar */}
          <div className="flex rounded-lg overflow-hidden border dark:border-gray-700 border-gray-200 text-xs font-black uppercase tracking-widest">
            {analyticsSource !== 'sales' && (
              <button
                type="button"
                onClick={() => setDetailTab('sessions')}
                className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 transition ${
                  effectiveDetailTab === 'sessions'
                    ? 'bg-indigo-500 text-white'
                    : 'dark:bg-gray-900 bg-gray-50 dark:text-gray-400 text-gray-500 hover:dark:bg-gray-800 hover:bg-gray-100'
                }`}
              >
                <i className="fas fa-gamepad" />
                {t('sessions')}
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                  effectiveDetailTab === 'sessions' ? 'bg-white/20 text-white' : 'dark:bg-gray-700 bg-gray-200 dark:text-gray-300 text-gray-600'
                }`}>
                  {detailSessions.length}
                </span>
              </button>
            )}
            {analyticsSource !== 'sessions' && (
              <button
                type="button"
                onClick={() => setDetailTab('sales')}
                className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 transition ${
                  analyticsSource === 'all' ? 'border-s dark:border-gray-700 border-gray-200' : ''
                } ${
                  effectiveDetailTab === 'sales'
                    ? 'bg-indigo-500 text-white'
                    : 'dark:bg-gray-900 bg-gray-50 dark:text-gray-400 text-gray-500 hover:dark:bg-gray-800 hover:bg-gray-100'
                }`}
              >
                <i className="fas fa-shopping-cart" />
                {t('sales')}
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                  effectiveDetailTab === 'sales' ? 'bg-white/20 text-white' : 'dark:bg-gray-700 bg-gray-200 dark:text-gray-300 text-gray-600'
                }`}>
                  {detailSales.length + detailSessionSales.length}
                </span>
              </button>
            )}
          </div>

          {/* Detail search filter */}
          {(detailSessions.length > 0 || detailSales.length > 0 || detailSessionSales.length > 0) && (
            <div className="relative">
              <i className="fas fa-search absolute start-3 top-1/2 -translate-y-1/2 text-xs text-gray-400 pointer-events-none" />
              <input
                type="text"
                value={detailSearch}
                onChange={(e) => {
                  setDetailSearch(e.target.value);
                  setSessionsPage(1);
                  setSalesPage(1);
                  setSessionSalesPage(1);
                }}
                placeholder={t('filter_search')}
                className="w-full ps-8 pe-3 py-1.5 rounded-lg text-xs border dark:border-gray-700 border-gray-200 dark:bg-gray-900 bg-gray-50 dark:text-white text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          )}

          {/* Sessions tab */}
          {effectiveDetailTab === 'sessions' && (
            <div className="overflow-x-auto rounded-lg border dark:border-gray-700 border-gray-200">
              {visibleDetailSessions.length === 0 ? (
                <div className="py-10 text-center text-sm text-gray-500">
                  <i className="fas fa-gamepad text-2xl mb-2 block opacity-30" />
                  {t('no_completed_sessions')}
                </div>
              ) : (
                <>
                <table className="min-w-full text-xs">
                  <thead className="dark:bg-gray-900 bg-gray-100 dark:text-gray-400 text-gray-600 uppercase tracking-wide">
                    <tr>
                      <th className="px-3 py-2.5 text-left">{t('customer')}</th>
                      <th className="px-3 py-2.5 text-left hidden sm:table-cell">{t('station')}</th>
                      <th className="px-3 py-2.5 text-right hidden md:table-cell">{t('duration')}</th>
                      <th className="px-3 py-2.5 text-right">{t('total')}</th>
                      <th className="px-3 py-2.5 w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {visibleDetailSessions.map((session) => {
                      const isExpanded = expandedSessionId === session.id;
                      const hasOrders = session.orders && session.orders.length > 0;
                      const hasSegments = session.billingSegments && session.billingSegments.length > 1;
                      const isExpandable = hasOrders || hasSegments;
                      return (
                        <Fragment key={session.id}>
                          <tr
                            key={session.id}
                            className={`border-t dark:border-gray-700 border-gray-200 transition-colors ${
                              isExpandable ? 'cursor-pointer hover:dark:bg-gray-700/40 hover:bg-gray-50' : ''
                            } ${isExpanded ? 'dark:bg-gray-700/30 bg-gray-50' : ''}`}
                            onClick={() => isExpandable && toggleSession(session.id)}
                          >
                            <td className="px-3 py-2.5">
                              <div className="font-bold dark:text-white text-gray-800">
                                {formatSessionNumber(session)} {formatSessionCustomer(session, t)}
                              </div>
                              <div className="text-gray-400 mt-0.5 sm:hidden">{session.stationId}</div>
                              <div className="text-gray-400 mt-0.5">
                                {new Date(session.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                {' — '}
                                {new Date(session.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 dark:text-gray-300 text-gray-600 hidden sm:table-cell">
                              <div>{session.stationId}</div>
                              {hasSegments && (
                                <span className="inline-flex items-center gap-1 mt-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-600 dark:text-cyan-300">
                                  <i className="fas fa-right-left text-[9px]" />
                                  {t('transferred_badge')} ({session.billingSegments.length})
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right dark:text-gray-300 text-gray-600 hidden md:table-cell">
                              {formatDuration(session.durationMinutes)}
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <div className="font-bold text-emerald-500">{formatUsd(session.finalTotal)}</div>
                              {session.sessionProductRevenue > 0 && (
                                <div className="text-gray-400 font-normal text-[11px]">
                                  +{formatUsd(session.sessionProductRevenue)} {t('products')}
                                </div>
                              )}
                              <div className="mt-1 flex justify-end">
                                <PaymentBadge
                                  currency={session.paymentCurrency}
                                  paidAmount={session.paidAmount}
                                />
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              {isExpandable && (
                                <i className={`fas fa-chevron-${isExpanded ? 'up' : 'down'} text-gray-400 text-[10px]`} />
                              )}
                            </td>
                          </tr>
                          {isExpanded && isExpandable && (
                            <tr key={`${session.id}-details`} className="dark:bg-gray-900/50 bg-gray-50/80">
                              <td colSpan="5" className="px-4 py-3 space-y-3">
                                {hasSegments && (
                                  <div>
                                    <div className="text-[10px] font-black uppercase tracking-widest text-cyan-500 mb-2">
                                      <i className="fas fa-right-left me-1.5" />
                                      {t('session_segments')}
                                    </div>
                                    <div className="space-y-1.5">
                                      {session.billingSegments.map((seg, idx) => (
                                        <div
                                          key={`${seg.station}-${idx}`}
                                          className="flex justify-between items-center gap-2 text-xs"
                                        >
                                          <span className="dark:text-gray-300 text-gray-700">
                                            <span className="font-mono font-bold">{seg.station}</span>
                                            {' · '}
                                            {seg.deviceName || seg.deviceType}
                                            {' ('}
                                            {formatTierName(seg.pricingTier, t)}
                                            {') · '}
                                            {formatDuration(seg.durationMinutes)}
                                            {' @ '}
                                            {formatUsd(seg.hourlyRate)}/h
                                          </span>
                                          <span className="font-bold text-emerald-500 shrink-0">
                                            {formatUsd(seg.cost)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                {hasOrders && (
                                  <div>
                                    <div className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">
                                      {t('products')}
                                    </div>
                                    <div className="space-y-1.5">
                                      {session.orders.map((order) => (
                                        <div
                                          key={order.id}
                                          className="flex justify-between items-center text-xs"
                                        >
                                          <span className="dark:text-gray-300 text-gray-700">
                                            {order.quantity}× {order.name}
                                            {order.note ? <span className="text-gray-400 ms-1">({order.note})</span> : null}
                                          </span>
                                          <span className="font-bold text-emerald-500">
                                            {formatUsd(order.totalPrice)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
                <TablePager
                  page={safeSessionsPage}
                  totalPages={sessionsTotalPages}
                  totalItems={filteredDetailSessions.length}
                  onPageChange={setSessionsPage}
                  t={t}
                />
                </>
              )}
            </div>
          )}

          {/* Sales tab */}
          {effectiveDetailTab === 'sales' && (
            <div className="space-y-3">
              {(activeAnalytics?.standaloneSalesRevenue > 0 || activeAnalytics?.sessionSalesRevenue > 0) && (
                <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                  <span className="px-2.5 py-1 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                    <i className="fas fa-cash-register me-1" />
                    {t('direct_counter_sales')}: {formatUsd(activeAnalytics.standaloneSalesRevenue || 0)}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-300">
                    <i className="fas fa-mug-hot me-1" />
                    {t('session_cafe_orders')}: {formatUsd(activeAnalytics.sessionSalesRevenue || 0)}
                  </span>
                </div>
              )}

              {filteredDetailSales.length === 0 && filteredDetailSessionSales.length === 0 ? (
                <div className="rounded-lg border dark:border-gray-700 border-gray-200 py-10 text-center text-sm text-gray-500">
                  <i className="fas fa-shopping-cart text-2xl mb-2 block opacity-30" />
                  {t('no_sales_for_day')}
                </div>
              ) : (
                <>
                  {filteredDetailSales.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border dark:border-gray-700 border-gray-200">
                      <div className="px-3 py-2 text-[10px] font-black uppercase tracking-widest text-indigo-500 dark:bg-gray-900/60 bg-gray-50 border-b dark:border-gray-700 border-gray-200">
                        <i className="fas fa-cash-register me-1.5" />
                        {t('direct_counter_sales')} ({filteredDetailSales.length})
                      </div>
                      <table className="min-w-full text-xs">
                        <thead className="dark:bg-gray-900 bg-gray-100 dark:text-gray-400 text-gray-600 uppercase tracking-wide">
                          <tr>
                            <th className="px-3 py-2.5 text-left">{t('time')}</th>
                            <th className="px-3 py-2.5 text-left hidden sm:table-cell">{t('user')}</th>
                            <th className="px-3 py-2.5 text-left">{t('products')}</th>
                            <th className="px-3 py-2.5 text-right">{t('revenue')}</th>
                            <th className="px-3 py-2.5 text-right hidden md:table-cell">{t('capital')}</th>
                            <th className="px-3 py-2.5 text-right">{t('profit')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleDetailSales.map((sale) => (
                            <tr key={sale.id} className="border-t dark:border-gray-700 border-gray-200">
                              <td className="px-3 py-2.5 whitespace-nowrap dark:text-gray-300 text-gray-700">
                                <span className="font-mono text-gray-400">#{sale.id}</span>{' '}
                                {new Date(sale.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                {sale.isRefund && (
                                  <span className="ms-1.5 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 text-[10px] font-bold">
                                    {t('refund_badge').replace('{id}', sale.refundOf)}
                                  </span>
                                )}
                                <div className="text-gray-400 sm:hidden">{sale.username}</div>
                              </td>
                              <td className="px-3 py-2.5 dark:text-gray-300 text-gray-600 hidden sm:table-cell">
                                {sale.username}
                              </td>
                              <td className="px-3 py-2.5 max-w-[200px] dark:text-gray-300 text-gray-700 truncate">
                                {(sale.items || [])
                                  .map((item) => `${item.quantity}× ${item.name}${item.note ? ` (${item.note})` : ''}`)
                                  .join(', ') || '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <div className={`font-bold ${sale.isRefund ? 'text-rose-500' : 'text-emerald-500'}`}>{formatUsd(sale.totalPrice)}</div>
                                <div className="mt-1 flex justify-end">
                                  <PaymentBadge
                                    currency={sale.paymentCurrency}
                                    paidAmount={sale.paidAmount}
                                  />
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right text-rose-500 hidden md:table-cell">
                                {sale.isAllMadeToOrder ? (
                                  <span className="text-gray-400">—</span>
                                ) : (
                                  formatUsd(sale.totalCost)
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold text-indigo-500">
                                {sale.isAllMadeToOrder ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 text-[10px]">
                                    <i className="fas fa-mug-hot text-[9px]" />
                                    {t('open_stock_short')}
                                  </span>
                                ) : (
                                  formatUsd(sale.profit)
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <TablePager
                        page={safeSalesPage}
                        totalPages={salesTotalPages}
                        totalItems={filteredDetailSales.length}
                        onPageChange={setSalesPage}
                        t={t}
                      />
                    </div>
                  )}

                  {filteredDetailSessionSales.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border dark:border-gray-700 border-gray-200">
                      <div className="px-3 py-2 text-[10px] font-black uppercase tracking-widest text-amber-500 dark:bg-gray-900/60 bg-gray-50 border-b dark:border-gray-700 border-gray-200">
                        <i className="fas fa-mug-hot me-1.5" />
                        {t('session_cafe_orders')} ({filteredDetailSessionSales.length})
                      </div>
                      <table className="min-w-full text-xs">
                        <thead className="dark:bg-gray-900 bg-gray-100 dark:text-gray-400 text-gray-600 uppercase tracking-wide">
                          <tr>
                            <th className="px-3 py-2.5 text-left">{t('station')}</th>
                            <th className="px-3 py-2.5 text-left">{t('products')}</th>
                            <th className="px-3 py-2.5 text-right">{t('revenue')}</th>
                            <th className="px-3 py-2.5 text-right hidden md:table-cell">{t('capital')}</th>
                            <th className="px-3 py-2.5 text-right">{t('profit')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleDetailSessionSales.map((ord) => (
                            <tr key={`so-${ord.id}`} className="border-t dark:border-gray-700 border-gray-200">
                              <td className="px-3 py-2.5 whitespace-nowrap dark:text-gray-300 text-gray-700">
                                <span className="font-mono font-bold">{ord.stationId}</span>
                                <div className="text-[10px] text-gray-400 truncate max-w-[120px]">{ord.sessionName}</div>
                              </td>
                              <td className="px-3 py-2.5 dark:text-gray-300 text-gray-700">
                                <span>
                                  {ord.quantity}× {ord.name}
                                  {ord.note ? <span className="text-gray-400 ms-1">({ord.note})</span> : null}
                                </span>
                                {ord.isMadeToOrder && (
                                  <span className="ms-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 text-[9px] font-bold">
                                    <i className="fas fa-mug-hot text-[8px]" />
                                    {t('open_stock_short')}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold text-emerald-500">
                                {formatUsd(ord.totalPrice)}
                              </td>
                              <td className="px-3 py-2.5 text-right text-rose-500 hidden md:table-cell">
                                {ord.isMadeToOrder ? <span className="text-gray-400">—</span> : formatUsd(ord.totalCost)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold text-indigo-500">
                                {ord.isMadeToOrder ? <span className="text-gray-400">—</span> : formatUsd(ord.profit)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <TablePager
                        page={safeSessionSalesPage}
                        totalPages={sessionSalesTotalPages}
                        totalItems={filteredDetailSessionSales.length}
                        onPageChange={setSessionSalesPage}
                        t={t}
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Currency calculator + exchange rate ── */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.3fr_0.7fr] gap-4">
        <div className="rounded-xl p-4 sm:p-5 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-sm">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
            <div>
              <h3 className="text-sm font-bold uppercase tracking-widest dark:text-gray-400 text-gray-500">
                {t('currency_calculator')}
              </h3>
              <p className="text-xs dark:text-gray-500 text-gray-400 mt-1">
                {comparisonEnabled ? t('analytics_money_hint') : t('local_currency_disabled')}
              </p>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-black bg-indigo-500/10 text-indigo-500">
              {comparisonEnabled
                ? `1 ${USD_CURRENCY} = ${formatCurrencyAmount(
                    currencySettings.local_units_per_usd,
                    activeBaseCurrency === SYP_CURRENCY ? SYP_CURRENCY : comparisonCurrency,
                  )}`
                : activeBaseCurrency}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[1fr_0.9fr_auto_0.9fr] gap-3 items-end">
            <label className="block">
              <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">
                {t('amount')}
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={calculatorAmount}
                onChange={(e) => setCalculatorAmount(e.target.value)}
                className="w-full rounded-lg px-3 py-2.5 dark:bg-gray-900 bg-gray-50 border dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">
                {t('from_currency')}
              </span>
              <select
                value={calculatorFromCurrency}
                onChange={(e) => setCalculatorFrom(e.target.value)}
                className="w-full rounded-lg px-3 py-2.5 dark:bg-gray-900 bg-gray-50 border dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {currencyOptions.map((o) => (
                  <option key={o.code} value={o.code}>{o.label}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={swapCalculatorCurrencies}
              disabled={currencyOptions.length < 2}
              title={t('swap_currencies')}
              className="h-11 w-11 rounded-lg bg-indigo-500 text-white hover:bg-indigo-600 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center justify-center"
            >
              <i className="fas fa-right-left" />
            </button>
            <label className="block">
              <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">
                {t('to_currency')}
              </span>
              <select
                value={calculatorToCurrency}
                onChange={(e) => setCalculatorTo(e.target.value)}
                className="w-full rounded-lg px-3 py-2.5 dark:bg-gray-900 bg-gray-50 border dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {currencyOptions.map((o) => (
                  <option key={o.code} value={o.code}>{o.label}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-5 pt-5 border-t dark:border-gray-700 border-gray-100 flex justify-between items-center gap-3 flex-wrap">
            <span className="text-xs font-bold uppercase tracking-widest dark:text-gray-500 text-gray-400">
              {t('converted_amount')}
            </span>
            <span className="text-xl sm:text-2xl font-black text-emerald-500">
              {calculatorResult === null
                ? '--'
                : formatCurrencyAmount(calculatorResult, calculatorToCurrency)}
            </span>
          </div>
        </div>

        {/* Exchange rate card */}
        <div className="rounded-xl p-4 sm:p-5 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-sm">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-bold uppercase tracking-widest dark:text-gray-400 text-gray-500">
                {t('exchange_rate')}
              </h3>
              <p className="text-xs text-gray-400 mt-1">{t('exchange_rate_instruction')}</p>
            </div>
            {canManageCurrency && (
              <button
                type="button"
                onClick={handleSaveCurrency}
                disabled={savingCurrency}
                className="px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-black disabled:opacity-60 transition shrink-0"
              >
                <i className={`fas ${savingCurrency ? 'fa-spinner fa-spin' : 'fa-save'} me-1`} />
                {t('save_changes')}
              </button>
            )}
          </div>
          <div className="space-y-3">
            <div className="flex justify-between items-center border-b dark:border-gray-700 border-gray-100 pb-3 gap-2">
              <span className="text-sm font-bold dark:text-gray-300 text-gray-600">{t('base_currency_label')}</span>
              {canManageCurrency && canChangeBaseCurrency ? (
                <div className="inline-flex rounded-lg border dark:border-gray-700 border-gray-200 p-0.5 dark:bg-gray-900 bg-gray-100">
                  {[USD_CURRENCY, SYP_CURRENCY].map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => selectTempBaseCurrency(code)}
                      className={`px-3 py-1 rounded-md text-xs font-black transition ${
                        tempBaseCurrency === code
                          ? 'bg-emerald-500 text-white shadow-sm'
                          : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-white'
                      }`}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                  <i className="fas fa-lock text-[10px]" />
                  {activeBaseCurrency}
                </span>
              )}
            </div>
            {canManageCurrency && !canChangeBaseCurrency && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                <i className="fas fa-info-circle me-1" />
                {t('base_currency_locked_hint')}
              </p>
            )}
            {canManageCurrency ? (
              <>
                <label className="flex items-center justify-between gap-3 rounded-lg border dark:border-gray-700 border-gray-200 dark:bg-gray-900 bg-gray-50 px-3 py-2.5 text-sm font-bold text-gray-700 dark:text-gray-300 cursor-pointer">
                  <span>{t('enable_comparison_rate')} ({tempComparisonCurrency})</span>
                  <input
                    type="checkbox"
                    checked={Boolean(tempCurrency.local_currency_enabled)}
                    onChange={(e) => toggleLocalCurrency(e.target.checked)}
                    className="h-4 w-4"
                  />
                </label>
                {tempCurrency.local_currency_enabled && (
                  <div>
                    <label className="block">
                      <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">
                        {t('syp_per_one_usd')} (1 USD = ? SYP)
                      </span>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={tempCurrency.local_units_per_usd || ''}
                        onChange={(e) => updateCurrency('local_units_per_usd', e.target.value)}
                        placeholder="13800"
                        className="w-full rounded-lg px-3 py-2.5 dark:bg-gray-900 bg-gray-50 border dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </label>
                  </div>
                )}
              </>
            ) : (
              <div className="flex justify-between items-center border-b dark:border-gray-700 border-gray-100 pb-3">
                <span className="text-sm dark:text-gray-300 text-gray-600">
                  {t('comparison_only_badge')} ({comparisonCurrency})
                </span>
                <span className="font-black text-indigo-500">
                  {comparisonEnabled
                    ? `1 USD = ${formatCurrencyAmount(
                        currencySettings.local_units_per_usd,
                        activeBaseCurrency === SYP_CURRENCY ? SYP_CURRENCY : comparisonCurrency,
                      )}`
                    : '--'}
                </span>
              </div>
            )}
            <p className="text-xs text-gray-400 leading-relaxed">
              {t('configured_rate')}
              {comparisonEnabled ? `: 1 USD = ${Number(currencySettings.local_units_per_usd).toLocaleString()} SYP (${t('comparison_only_badge')})` : ''}
            </p>
          </div>
        </div>
      </div>

      {/* ── Most used stations ── */}
      {activeAnalytics?.mostUsedResources?.length > 0 && (
        <div className="rounded-xl p-4 sm:p-5 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-sm">
          <h3 className="text-sm font-bold uppercase tracking-widest dark:text-gray-400 text-gray-500 mb-4">
            {t('most_used_stations')}
          </h3>
          <ul className="space-y-1.5">
            {activeAnalytics.mostUsedResources.map((r, i) => (
              <li
                key={i}
                className="flex justify-between items-center py-2 border-b last:border-0 dark:border-gray-700 border-gray-100"
              >
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black text-gray-400 w-5 text-center">{i + 1}</span>
                  <span className="font-mono text-sm dark:text-white text-gray-800">{r.resource_unit__code}</span>
                  <span className="text-xs text-gray-400">{r.resource_unit__resource_type__name}</span>
                </div>
                <span className="text-xs font-black text-indigo-500">
                  {r.count} {t('sessions_count')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default AnalyticsPage;
