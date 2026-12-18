import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatDuration,
  formatOrderSummary,
  formatRemaining,
  formatSessionCustomer,
  formatSessionNumber,
  formatSessionTitle,
  getActiveDurationMs,
  getDeviceColorTone,
  getDeviceTintStyle,
  getRevenueTrend,
  groupOrders,
} from './helpers.js';

const arT = (key) => ({
  session_label_prefix: 'سيشن',
  group_session_label: 'جلسة جماعية',
}[key] || key);

describe('session formatting and duration helpers', () => {
  it('formats unnamed single, named single, and unnamed group sessions cleanly in Arabic', () => {
    assert.equal(
      formatSessionTitle({ dailyNumber: 1, autoNameKind: 'single', name: 'Session 1' }, arT),
      'سيشن 1',
    );
    assert.equal(
      formatSessionTitle({ dailyNumber: 2, name: 'أحمد' }, arT),
      'سيشن 2 - أحمد',
    );
    assert.equal(
      formatSessionCustomer({ dailyNumber: 3, autoNameKind: 'group', groupNumber: 1, name: 'Group Session 1' }, arT),
      'جلسة جماعية 1',
    );
    assert.equal(
      formatSessionNumber({ id: 999, dailyNumber: 4 }),
      '#4',
    );
  });

  it('computes active duration accurately across totalPausedMs and live pause without going negative', () => {
    const start = new Date('2026-12-03T10:00:00Z');
    const ref = new Date('2026-12-03T11:00:00Z');
    // 60m elapsed - 10m previous pause - 15m currently paused = 35m active
    const ms = getActiveDurationMs(
      {
        startTime: start.toISOString(),
        totalPausedMs: 10 * 60 * 1000,
        isPaused: true,
        lastPauseTime: new Date('2026-12-03T10:45:00Z').toISOString(),
        endTime: null,
      },
      ref,
    );
    assert.equal(ms, 35 * 60 * 1000);

    // Future start time clamps to 0
    assert.equal(
      getActiveDurationMs({ startTime: new Date('2026-12-03T12:00:00Z').toISOString() }, ref),
      0,
    );
    assert.equal(formatDuration(135), '2h 15m');
    assert.equal(formatRemaining(-500), '00:00:00');
    assert.equal(formatRemaining(3661 * 1000), '01:01:01');
  });

  it('resolves custom device colors and trend percentages cleanly', () => {
    const tone = getDeviceColorTone('PC', true, 'emerald');
    assert.equal(tone.textColor, '#ffffff');
    const style = getDeviceTintStyle('PC', false, { color: 'rose', includeBorder: false });
    assert.equal('borderColor' in style, false);
    assert.deepEqual(getRevenueTrend(150, 100), { text: '+50% vs yesterday', up: true });
    assert.deepEqual(getRevenueTrend(50, 100), { text: '-50% vs yesterday', up: false });
    assert.deepEqual(getRevenueTrend(0, 0), { text: '0% vs yesterday', up: true });
  });
});

describe('groupOrders', () => {
  it('merges taps of the same item into one line with a count', () => {
    const orders = Array.from({ length: 11 }, (_, i) => ({
      id: i + 1, inventory_item: 5, item_name: 'water', quantity: 1, unit_price: '2.00', total_price: '2.00',
    }));
    const [group, ...rest] = groupOrders(orders);
    assert.equal(rest.length, 0);
    assert.equal(group.quantity, 11);
    assert.equal(group.total, 22);
    assert.equal(group.lastOrderId, 11);
  });

  it('keeps different notes and prices apart', () => {
    const groups = groupOrders([
      { id: 1, inventory_item: 7, item_name: 'tea', quantity: 1, unit_price: '1.00', total_price: '1.00' },
      { id: 2, inventory_item: 7, item_name: 'tea', quantity: 2, unit_price: '1.00', total_price: '2.00', note: 'no sugar' },
      { id: 3, inventory_item: 7, item_name: 'tea', quantity: 1, unit_price: '1.50', total_price: '1.50' },
      { id: 4, inventory_item: 7, item_name: 'tea', quantity: 1, unit_price: '1.00', total_price: '1.00' },
    ]);
    assert.deepEqual(groups.map((g) => [g.quantity, g.note, g.total]), [[2, '', 2], [2, 'no sugar', 2], [1, '', 1.5]]);
  });

  it('summarizes by quantity, not by number of rows', () => {
    assert.equal(
      formatOrderSummary([{ id: 1, name: 'water', quantity: 3, price: 6 }, { id: 2, name: 'chips', quantity: 1, price: 2 }]),
      '3x water, chips',
    );
  });
});
