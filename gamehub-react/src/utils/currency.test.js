import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BASE_CURRENCY,
  SYP_CURRENCY,
  USD_CURRENCY,
  baseToComparison,
  canManageCurrencySettings,
  comparisonToBase,
  convertMoney,
  formatCurrencyAmount,
  getBaseCurrency,
  getComparisonCurrency,
  getCurrencyOptions,
  isLocalCurrencyEnabled,
  localToUsd,
  usdToLocal,
} from './currency.js';

const enabledSettings = {
  base_currency_code: BASE_CURRENCY,
  local_currency_enabled: true,
  local_currency_code: 'SYP',
  local_currency_name: 'Syrian Pound',
  local_units_per_usd: '13800',
};

const sypBaseSettings = {
  base_currency_code: SYP_CURRENCY,
  local_currency_enabled: true,
  local_currency_code: USD_CURRENCY,
  local_currency_name: 'US Dollar',
  local_units_per_usd: '15000',
};

test('currency settings visibility is owner/settings gated', () => {
  assert.equal(canManageCurrencySettings({ manage_settings: true }), true);
  assert.equal(canManageCurrencySettings({ can_start_session: true }), false);
});

test('local currency options appear only when enabled with a positive rate', () => {
  assert.deepEqual(getCurrencyOptions({ local_currency_enabled: false }), [
    { code: 'USD', label: 'USD' },
  ]);
  assert.equal(isLocalCurrencyEnabled(enabledSettings), true);
  assert.deepEqual(getCurrencyOptions(enabledSettings), [
    { code: 'USD', label: 'USD' },
    { code: 'SYP', label: 'SYP' },
  ]);
});

test('conversion preview math uses configured manual rate', () => {
  assert.equal(localToUsd(27600, enabledSettings), 2);
  assert.equal(usdToLocal(2, enabledSettings), 27600);
  assert.equal(convertMoney(27600, 'SYP', 'USD', enabledSettings), 2);
  assert.equal(convertMoney(2, 'USD', 'SYP', enabledSettings), 27600);
  assert.equal(convertMoney(5, 'USD', 'USD', enabledSettings), 5);
});

test('SYP base currency resolves comparison to USD and converts both directions', () => {
  assert.equal(getBaseCurrency(sypBaseSettings), 'SYP');
  assert.equal(getComparisonCurrency(sypBaseSettings), 'USD');
  assert.equal(isLocalCurrencyEnabled(sypBaseSettings), true);
  assert.deepEqual(getCurrencyOptions(sypBaseSettings), [
    { code: 'SYP', label: 'SYP' },
    { code: 'USD', label: 'USD' },
  ]);
  assert.equal(baseToComparison(150000, sypBaseSettings), 10);
  assert.equal(comparisonToBase(10, sypBaseSettings), 150000);
  assert.equal(convertMoney(150000, 'SYP', 'USD', sypBaseSettings), 10);
  assert.equal(convertMoney(10, 'USD', 'SYP', sypBaseSettings), 150000);
  assert.equal(formatCurrencyAmount(25000, 'SYP').endsWith(' SYP'), true);
  assert.equal(formatCurrencyAmount(5.5, 'USD').endsWith(' USD'), true);
});
