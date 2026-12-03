import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildActiveSessionDisplayItems,
  computeBulkPrepaidPreview,
  computeGroupTotals,
  computeSessionDisplayCost,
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

    // Edge cases: zero/negative amounts and zero hourly rate
    assert.equal(computeBulkPrepaidPreview({ amount: 0, stationCount: 3, hourlyRate: 5 }), null);
    assert.equal(computeBulkPrepaidPreview({ amount: -10, stationCount: 3, hourlyRate: 5 }), null);
    assert.deepEqual(
      computeBulkPrepaidPreview({ amount: 10, stationCount: 3, hourlyRate: 0, splitMode: 'total' }),
      { perStation: 3.33, groupTotal: 10, hoursPerStation: null },
    );
  });

  it('computes live POSTPAID display cost accurately across closed transfer segments, pauses, and orders', () => {
    const start = new Date('2026-12-03T10:00:00Z');
    const now = new Date('2026-12-03T11:15:00Z'); // 75m elapsed
    // 15m paused => 60m active; first 30m closed on PC ($2.00), next 30m on PS ($6/hr => $3.00), orders $2, discount $0.50 => $6.50
    const cost = computeSessionDisplayCost(
      {
        sessionType: 'POST',
        endTime: null,
        startTime: start.toISOString(),
        totalPausedMs: 15 * 60 * 1000,
        effectiveRate: '6.00',
        ordersCost: '2.00',
        discount: '0.50',
        liveCost: '0',
        metadata: { segment_active_offset_ms: 30 * 60 * 1000 },
        billingSegments: [
          { station: 'PC-01', cost: '2.00', isCurrent: false },
          { station: 'PS-01', cost: '0.00', isCurrent: true },
        ],
      },
      now,
    );
    assert.equal(Number(cost.toFixed(2)), 6.5);
  });
});
