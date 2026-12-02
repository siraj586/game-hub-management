import { getActiveDurationMs } from './helpers.js';

export const computeSessionDisplayCost = (session, now = new Date()) => {
  if (!session) return 0;
  if (session.endTime) {
    return Number(session.finalTotal ?? session.totalCost ?? session.liveCost ?? 0);
  }
  if (session.sessionType === 'PRE') {
    return Number(session.liveCost ?? session.totalCost ?? 0);
  }
  const rate = Number(session.effectiveRate ?? session.pricePerHour ?? 0);
  const closedSegments = Array.isArray(session.billingSegments)
    ? session.billingSegments.filter((seg) => !seg.isCurrent)
    : [];
  const closedCost = closedSegments.reduce((sum, seg) => sum + Number(seg.cost || 0), 0);
  const offsetMs = Number(session.metadata?.segment_active_offset_ms || 0);
  const activeMs = getActiveDurationMs(session, now);
  const currentSegMs = Math.max(0, activeMs - offsetMs);
  const currentPlayCost = rate > 0 ? (currentSegMs / 3600000) * rate : Number(session.fixedPrice || 0);
  const ordersCost = Number(session.ordersCost || 0);
  const discount = Number(session.discount || 0);
  const computed = Math.max(0, closedCost + currentPlayCost + ordersCost - discount);
  const serverLive = Number(session.liveCost ?? session.totalCost ?? 0);
  return Math.max(computed, serverLive);
};

export const buildActiveSessionDisplayItems = (allSessions = []) => {
  const activeSessions = allSessions.filter((s) => !s.endTime);
  const activeGroupIds = new Set(
    activeSessions.map((s) => s.groupId).filter(Boolean),
  );

  const groupedBuckets = new Map();
  const displayItems = [];

  for (const session of activeSessions) {
    if (session.groupId && activeGroupIds.has(session.groupId)) {
      if (!groupedBuckets.has(session.groupId)) {
        const allGroupMembers = allSessions
          .filter((s) => s.groupId === session.groupId)
          .sort((a, b) => a.id - b.id);
        const groupItem = {
          kind: 'group',
          key: `group-${session.groupId}`,
          groupId: session.groupId,
          groupNumber: session.groupNumber ?? null,
          sessions: allGroupMembers,
          activeSessions: allGroupMembers.filter((s) => !s.endTime),
          endedSessions: allGroupMembers.filter((s) => Boolean(s.endTime)),
        };
        groupedBuckets.set(session.groupId, groupItem);
        displayItems.push(groupItem);
      }
    } else {
      displayItems.push({
        kind: 'single',
        key: `session-${session.id}`,
        session,
      });
    }
  }

  return displayItems;
};

export const computeGroupTotals = (groupSessions = [], now = new Date()) => {
  let totalCost = 0;
  let ordersCost = 0;
  let activeCount = 0;
  let endedCount = 0;
  for (const session of groupSessions) {
    totalCost += computeSessionDisplayCost(session, now);
    ordersCost += Number(session.ordersCost || 0);
    if (session.endTime) endedCount += 1;
    else activeCount += 1;
  }
  return {
    totalCost: Number(totalCost.toFixed(2)),
    ordersCost: Number(ordersCost.toFixed(2)),
    activeCount,
    endedCount,
  };
};

export const computeBulkPrepaidPreview = ({
  amount,
  stationCount,
  hourlyRate = 0,
  splitMode = 'total',
}) => {
  const numAmount = Number(amount);
  const count = Math.max(1, parseInt(stationCount, 10) || 1);
  const rate = Number(hourlyRate || 0);
  if (!Number.isFinite(numAmount) || numAmount <= 0) return null;

  const isTotal = splitMode !== 'per_station';
  const perStation = isTotal ? numAmount / count : numAmount;
  const groupTotal = isTotal ? numAmount : numAmount * count;
  const hoursPerStation = rate > 0 ? perStation / rate : null;

  return {
    perStation: Number(perStation.toFixed(2)),
    groupTotal: Number(groupTotal.toFixed(2)),
    hoursPerStation: hoursPerStation !== null ? Number(hoursPerStation.toFixed(2)) : null,
  };
};
