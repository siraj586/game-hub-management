export const BASE_CURRENCY = 'USD';
export const USD_CURRENCY = 'USD';
export const SYP_CURRENCY = 'SYP';
export const SUPPORTED_BASE_CURRENCIES = [USD_CURRENCY, SYP_CURRENCY];

export const defaultCurrencySettings = {
  base_currency_code: USD_CURRENCY,
  comparison_currency_code: SYP_CURRENCY,
  can_change_base_currency: true,
  local_currency_enabled: false,
  local_currency_code: '',
  local_currency_name: '',
  local_units_per_usd: '',
};

export const getBaseCurrency = (settings = defaultCurrencySettings) =>
  (settings?.base_currency_code || USD_CURRENCY).toUpperCase();

export const getComparisonCurrency = (settings = defaultCurrencySettings) => {
  const base = getBaseCurrency(settings);
  if (base === SYP_CURRENCY) return USD_CURRENCY;
  return (settings?.comparison_currency_code || settings?.local_currency_code || SYP_CURRENCY).toUpperCase();
};

export const canManageCurrencySettings = (permissions = {}) =>
  Boolean(permissions.manage_settings);

export const isLocalCurrencyEnabled = (settings = defaultCurrencySettings) => {
  if (!settings?.local_currency_enabled || !(Number(settings.local_units_per_usd) > 0)) {
    return false;
  }
  const base = getBaseCurrency(settings);
  if (base === SYP_CURRENCY) return true;
  return Boolean(settings.local_currency_code);
};

export const isComparisonCurrencyEnabled = isLocalCurrencyEnabled;

export const getCurrencyOptions = (settings = defaultCurrencySettings) => {
  const base = getBaseCurrency(settings);
  const options = [{ code: base, label: base }];
  if (isLocalCurrencyEnabled(settings)) {
    const comp = getComparisonCurrency(settings);
    if (comp && comp !== base) {
      options.push({ code: comp, label: comp });
    }
  }
  return options;
};

export const roundMoney = (value) => {
  const number = Number(value || 0);
  return Math.round((number + Number.EPSILON) * 100) / 100;
};

export const usdToLocal = (usdAmount, settings = defaultCurrencySettings) => {
  if (!isLocalCurrencyEnabled(settings)) return null;
  return roundMoney(Number(usdAmount || 0) * Number(settings.local_units_per_usd));
};

export const localToUsd = (localAmount, settings = defaultCurrencySettings) => {
  if (!isLocalCurrencyEnabled(settings)) return null;
  return roundMoney(Number(localAmount || 0) / Number(settings.local_units_per_usd));
};

export const baseToComparison = (amount, settings = defaultCurrencySettings) => {
  if (!isLocalCurrencyEnabled(settings)) return null;
  const base = getBaseCurrency(settings);
  return base === SYP_CURRENCY ? localToUsd(amount, settings) : usdToLocal(amount, settings);
};

export const comparisonToBase = (amount, settings = defaultCurrencySettings) => {
  if (!isLocalCurrencyEnabled(settings)) return null;
  const base = getBaseCurrency(settings);
  return base === SYP_CURRENCY ? usdToLocal(amount, settings) : localToUsd(amount, settings);
};

export const convertMoney = (
  amount,
  fromCurrency,
  toCurrency,
  settings = defaultCurrencySettings
) => {
  const base = getBaseCurrency(settings);
  const fromCode = (fromCurrency || base).toUpperCase();
  const toCode = (toCurrency || base).toUpperCase();
  if (fromCode === toCode) return roundMoney(amount);

  const nonUsdCode =
    base === SYP_CURRENCY
      ? SYP_CURRENCY
      : (settings?.local_currency_code || '').toUpperCase();
  if (fromCode === USD_CURRENCY && nonUsdCode && toCode === nonUsdCode) {
    return usdToLocal(amount, settings);
  }
  if (nonUsdCode && fromCode === nonUsdCode && toCode === USD_CURRENCY) {
    return localToUsd(amount, settings);
  }
  return null;
};

export const formatCurrencyAmount = (amount, currency = USD_CURRENCY, options = {}) => {
  const code = (currency || USD_CURRENCY).toUpperCase();
  const defaultDigits = code === USD_CURRENCY ? 2 : 0;
  const minimumFractionDigits = options.minimumFractionDigits ?? defaultDigits;
  const maximumFractionDigits = options.maximumFractionDigits ?? defaultDigits;

  return `${Number(amount || 0).toLocaleString(undefined, {
    minimumFractionDigits,
    maximumFractionDigits,
  })} ${code}`;
};

export const getCurrencyStep = (currency = USD_CURRENCY) =>
  (currency || USD_CURRENCY).toUpperCase() === SYP_CURRENCY ? '500' : '0.25';

export const getFineCurrencyStep = (currency = USD_CURRENCY) =>
  (currency || USD_CURRENCY).toUpperCase() === SYP_CURRENCY ? '100' : '0.01';
