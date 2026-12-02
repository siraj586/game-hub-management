import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildActiveSessionDisplayItems,
  computeBulkPrepaidPreview,
  computeGroupTotals,
} from './groupSessions.js';

describe('groupSessions helpers', () => {
  it('groups active sessions by groupId and keeps already-ended siblings visible inside the group', () => {
    const sessions = [
      { id: 1, stationId: 'PC-01', groupId: 'grp1', groupNumber: 1, endTime: null, liveCost: '4.00', ordersCost: '1.00', sessionType: 'PRE' },
      { id: 2, stationId: 'PC-02', groupId: 'grp1', groupNumber: 1, endTime: '2026-12-02T10:30:00Z', finalTotal: '2.50', ordersCost: '0.00', sessionType: 'PRE' },
      { id: 3, stationId: 'PS-01', groupId: null, endTime: null, liveCost: '6.00', ordersCost: '0.00', sessionType: 'PRE' },
      { id: 4, stationId: 'PC-03', groupId: 'grp_old', groupNumber: 2, endTime: '2026-12-02T09:00:00Z', finalTotal: '3.00', ordersCost: '0.00', sessionType: 'PRE' },
    ];

    const items = buildActiveSessionDisplayItems(sessions);
    assert.equal(items.length, 2);
    assert.equal(items[0].kind, 'group');
    assert.equal(items[0].groupId, 'grp1');
    assert.equal(items[0].sessions.length, 2);
    assert.equal(items[0].activeSessions.length, 1);
    assert.equal(items[0].endedSessions.length, 1);
    assert.equal(items[1].kind, 'single');
    assert.equal(items[1].session.id, 3);
  });

  it('computes combined group totals across active and ended stations', () => {
    const groupSessions = [
      { id: 1, endTime: null, sessionType: 'PRE', liveCost: '4.50', ordersCost: '1.50' },
      { id: 2, endTime: '2026-12-02T10:30:00Z', sessionType: 'POST', finalTotal: '3.25', ordersCost: '0.50' },
    ];
    const totals = computeGroupTotals(groupSessions);
    assert.equal(totals.totalCost, 7.75);
    assert.equal(totals.ordersCost, 2.0);
    assert.equal(totals.activeCount, 1);
    assert.equal(totals.endedCount, 1);
  });

  it('previews bulk prepaid amounts for total-split and per-station modes', () => {
    const splitTotal = computeBulkPrepaidPreview({
      amount: 20,
      stationCount: 4,
      hourlyRate: 5,
      splitMode: 'total',
    });
    assert.deepEqual(splitTotal, { perStation: 5, groupTotal: 20, hoursPerStation: 1 });

    const perStation = computeBulkPrepaidPreview({
      amount: 5,
      stationCount: 4,
      hourlyRate: 5,
      splitMode: 'per_station',
    });
    assert.deepEqual(perStation, { perStation: 5, groupTotal: 20, hoursPerStation: 1 });
  });
});
