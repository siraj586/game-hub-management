import test from 'node:test';
import assert from 'node:assert/strict';
import { comboPrice, formatTierName, parseTierId, tierIdForLevel } from './pricing.js';

const tiers = [
  { id: 'multi', price: 9 },
  { id: 'vip', price: 10 },
  { id: 'vip_p3', price: 12 },
];

test('maps tier ids to level and controller count', () => {
  assert.deepEqual(parseTierId(''), { level: 'standard', players: 2 });
  assert.deepEqual(parseTierId('vip_p4'), { level: 'vip', players: 4 });
  assert.equal(parseTierId('happy_hour'), null);
});

test('an unpriced combination has no price', () => {
  assert.equal(comboPrice(tiers, 6, 'standard', 2), 6);
  assert.equal(comboPrice(tiers, 6, 'standard', 3), null);
  assert.equal(comboPrice(tiers, 6, 'vip', 3), 12);
});

test('switching level keeps the controller count when priced', () => {
  assert.equal(tierIdForLevel(tiers, 6, 'vip', 3), 'vip_p3');
  assert.equal(tierIdForLevel(tiers, 6, 'vip', 4), 'vip');
  assert.equal(tierIdForLevel(tiers, 6, 'standard', 3), '');
});

test('translates matrix and legacy labels, keeps custom ones', () => {
  const t = (key) => key;
  assert.equal(formatTierName('Multi (4P)', t), 'tier_std_4p');
  assert.equal(formatTierName(null, t), 'standard_rate');
  assert.equal(formatTierName('Happy hour', t), 'Happy hour');
});
