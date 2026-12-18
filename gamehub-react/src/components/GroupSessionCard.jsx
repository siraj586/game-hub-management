import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  formatDuration,
  formatRemaining,
  formatSessionTitle,
  getActiveDurationMs,
  getDeviceColorTone,
  groupOrders,
} from '../utils/helpers';
import { computeGroupTotals, computeSessionDisplayCost } from '../utils/groupSessions';
import { hasAnyPermission, hasPermission } from '../utils/permissions';
import { formatTierName } from '../utils/pricing';

const getSessionTimerText = (session, now) => {
  if (session.endTime) {
    return formatDuration(session.durationMinutes || 0);
  }
  const activeMs = getActiveDurationMs(session, now);
  if (session.sessionType === 'PRE' && session.plannedEndTime) {
    const plannedEnd = new Date(session.plannedEndTime);
    let remainingMs = plannedEnd - now;
    if (session.isPaused && session.lastPauseTime) {
      remainingMs += now - new Date(session.lastPauseTime);
    }
    return remainingMs > 0 ? formatRemaining(remainingMs) : '00:00:00';
  }
  return formatRemaining(activeMs);
};

const GroupSessionCard = ({
  group,
  onOpenBuffet,
  onOpenExtend,
  onOpenTransfer,
  onOpenChangeTier,
  onOpenAddStation,
  onOpenEndGroup,
}) => {
  const {
    darkMode,
    devices,
    formatBaseMoney,
    togglePauseSession,
    toggleGroupPause,
    endSession,
    convertSessionToOpen,
    removeOrderFromSession,
    removeStationFromGroup,
    permissions,
    showConfirm,
    t,
  } = useApp();

  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const canStartSession = hasPermission(permissions, 'can_start_session');
  const canPauseSession = hasPermission(permissions, 'can_pause_session');
  const canResumeSession = hasPermission(permissions, 'can_resume_session');
  const canEndSession = hasPermission(permissions, 'can_end_session');
  const canAddOrder = hasPermission(permissions, 'can_add_session_order');
  const canRemoveOrder = hasPermission(permissions, 'can_remove_session_order');
  const canRemoveFromGroup = hasAnyPermission(permissions, ['can_start_session', 'can_end_session']);

  const firstSession = group.activeSessions[0] || group.sessions[0];
  const totals = computeGroupTotals(group.sessions, now);
  const allActivePaused =
    group.activeSessions.length > 0 && group.activeSessions.every((s) => s.isPaused);

  const handleEndSingle = async (session) => {
    const confirmed = await showConfirm({
      title: t('end_this_station'),
      message: `${t('confirm_end_session_now')} (${session.stationId})`,
      confirmText: t('end_this_station'),
      variant: 'danger',
    });
    if (!confirmed) return;
    await endSession(session.id);
  };

  const handleRemoveFromGroup = async (session) => {
    const confirmed = await showConfirm({
      title: t('group_remove_station'),
      message: t('confirm_remove_group_station').replace('{station}', session.stationId),
      confirmText: t('dialog_remove'),
      variant: 'danger',
    });
    if (!confirmed) return;
    await removeStationFromGroup(session.id);
  };

  // Takes back one unit of a grouped line (the newest row).
  const handleRemoveOrder = async (sessionId, group) => {
    const message = group.quantity > 1
      ? t('confirm_remove_one_order').replace('{item}', group.name).replace('{left}', group.quantity - 1)
      : t('confirm_remove_order').replace('{item}', group.name);
    const confirmed = await showConfirm({
      title: t('dialog_remove'),
      message,
      confirmText: t('dialog_remove'),
      variant: 'danger',
    });
    if (!confirmed) return;
    removeOrderFromSession(sessionId, group.lastOrderId, 1);
  };

  const title = firstSession ? formatSessionTitle(firstSession, t) : t('group_session_label');

  return (
    <div className="md:col-span-2 rounded-2xl overflow-hidden shadow-lg border-l-8 border-l-indigo-500 border dark:border-indigo-500/30 border-indigo-200 bg-white dark:bg-gray-800/90 transition-all">
      {/* Unified Group Header */}
      <div className="p-4 sm:p-5 bg-gradient-to-r from-indigo-500/10 via-violet-500/5 to-transparent border-b dark:border-gray-700 border-gray-200 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-indigo-600 text-white text-xs font-black shadow-sm">
              <i className="fas fa-layer-group" />
              {title}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              {t('group_active_stations').replace('{count}', totals.activeCount)}
            </span>
            {totals.endedCount > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-500/15 text-gray-500 dark:text-gray-300">
                {t('group_ended_stations').replace('{count}', totals.endedCount)}
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {t('group_breakdown')} · {group.sessions.map((s) => s.stationId).join(' · ')}
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="text-end">
            <p className="text-[10px] font-bold uppercase text-gray-400">{t('group_total')}</p>
            <p className="text-2xl font-black text-amber-500 font-mono">
              {formatBaseMoney(totals.totalCost)}
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {canStartSession && (
              <button
                type="button"
                onClick={onOpenAddStation}
                className="px-3 py-2 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30 hover:bg-indigo-600 hover:text-white text-xs font-bold transition flex items-center gap-1.5"
              >
                <i className="fas fa-plus" />
                {t('group_add_station')}
              </button>
            )}
            {(allActivePaused ? canResumeSession : canPauseSession) && group.activeSessions.length > 0 && (
              <button
                type="button"
                onClick={() => toggleGroupPause(group.groupId, allActivePaused ? 'resume' : 'pause')}
                className={`px-3 py-2 rounded-xl text-white text-xs font-bold transition flex items-center gap-1.5 shadow-sm ${
                  allActivePaused
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-amber-500 hover:bg-amber-600'
                }`}
              >
                <i className={`fas ${allActivePaused ? 'fa-play' : 'fa-pause'}`} />
                {allActivePaused ? t('group_resume_all') : t('group_pause_all')}
              </button>
            )}
            {canEndSession && group.activeSessions.length > 0 && (
              <button
                type="button"
                onClick={onOpenEndGroup}
                className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-black transition flex items-center gap-1.5 shadow-md"
              >
                <i className="fas fa-power-off" />
                {t('group_end_all')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Per-Station Rows inside the Group */}
      <div className="divide-y dark:divide-gray-700/80 divide-gray-200">
        {group.sessions.map((session) => {
          const isEnded = Boolean(session.endTime);
          const deviceConfig = devices.find((d) => d.id === session.deviceType);
          const hasPricingTiers = (deviceConfig?.pricing_tiers || []).length > 0;
          const customDeviceColor = session.deviceColor || deviceConfig?.color || '';
          const deviceTone = getDeviceColorTone(session.deviceType, darkMode, customDeviceColor);
          const stationCost = computeSessionDisplayCost(session, now);
          const timerText = getSessionTimerText(session, now);
          const billingSegments = session.billingSegments || [];
          const canPauseOrResumeThis = session.isPaused ? canResumeSession : canPauseSession;

          return (
            <div
              key={session.id}
              className={`p-3.5 sm:px-5 flex flex-col gap-2.5 transition ${
                isEnded
                  ? 'bg-gray-50/70 dark:bg-gray-900/40 opacity-80'
                  : session.isPaused
                    ? 'bg-amber-500/5'
                    : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Left: Station identity + rate + timer */}
                <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                  <span
                    className="text-sm font-black px-2.5 py-1 rounded-xl tracking-wide shadow-sm"
                    style={{
                      backgroundColor: deviceTone.backgroundColor,
                      color: deviceTone.textColor,
                      border: `1px solid ${deviceTone.borderColor}`,
                    }}
                  >
                    {deviceConfig?.name || session.deviceType}
                    <span className="ms-1.5 font-mono">({session.stationId})</span>
                  </span>

                  {session.pricingTier?.label && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30">
                      {formatTierName(session.pricingTier.label, t)}
                    </span>
                  )}

                  {isEnded ? (
                    <span className="text-[10px] font-black px-2 py-0.5 rounded bg-gray-500/20 text-gray-500 dark:text-gray-300">
                      {t('station_ended_badge')}
                    </span>
                  ) : session.isPaused ? (
                    <span className="text-[10px] font-black px-2 py-0.5 rounded bg-yellow-400/20 text-yellow-600 dark:text-yellow-400 animate-pulse">
                      {t('paused')}
                    </span>
                  ) : session.sessionType === 'POST' ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-500/15 text-blue-600 dark:text-blue-400">
                      {t('open_time')}
                    </span>
                  ) : null}

                  <span className="text-xs text-gray-400 font-mono">
                    {formatBaseMoney(session.effectiveRate || 0)}/h
                  </span>
                </div>

                {/* Right: Per-station timer + cost + actions */}
                <div className="flex items-center gap-3 flex-wrap justify-end ms-auto">
                  <div className="flex items-center gap-3">
                    <span
                      className={`font-mono font-bold text-base ${
                        isEnded
                          ? 'text-gray-500 dark:text-gray-400'
                          : session.isPaused
                            ? 'text-yellow-500'
                            : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {timerText}
                    </span>
                    <span className="font-mono font-black text-base text-amber-500 min-w-[74px] text-end">
                      {formatBaseMoney(stationCost)}
                    </span>
                  </div>

                  {!isEnded && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {canAddOrder && onOpenBuffet && (
                        <button
                          type="button"
                          onClick={() => onOpenBuffet(session)}
                          title={t('add_buffet_to_session')}
                          className="w-8 h-8 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs flex items-center justify-center transition"
                        >
                          <i className="fas fa-mug-hot" />
                        </button>
                      )}
                      {canStartSession && session.sessionType === 'PRE' && (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenExtend(session)}
                            title={t('extend_time')}
                            className="w-8 h-8 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-xs flex items-center justify-center transition"
                          >
                            <i className="fas fa-clock" />
                          </button>
                          <button
                            type="button"
                            onClick={() => convertSessionToOpen(session.id)}
                            title={t('convert_to_open')}
                            className="w-8 h-8 rounded-lg bg-violet-500 hover:bg-violet-600 text-white text-xs flex items-center justify-center transition"
                          >
                            <i className="fas fa-infinity" />
                          </button>
                        </>
                      )}
                      {canStartSession && hasPricingTiers && (
                        <button
                          type="button"
                          onClick={() => onOpenChangeTier(session)}
                          title={t('change_pricing_tier')}
                          className="w-8 h-8 rounded-lg bg-amber-500/80 hover:bg-amber-600 text-white text-xs flex items-center justify-center transition"
                        >
                          <i className="fas fa-tags" />
                        </button>
                      )}
                      {canStartSession && (
                        <button
                          type="button"
                          onClick={() => onOpenTransfer(session)}
                          title={t('transfer_station')}
                          className="w-8 h-8 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-xs flex items-center justify-center transition"
                        >
                          <i className="fas fa-right-left" />
                        </button>
                      )}
                      {canPauseOrResumeThis && (
                        <button
                          type="button"
                          onClick={() => togglePauseSession(session)}
                          title={session.isPaused ? t('resume') : t('pause')}
                          className={`w-8 h-8 rounded-lg text-white text-xs flex items-center justify-center transition ${
                            session.isPaused
                              ? 'bg-emerald-600 hover:bg-emerald-700'
                              : 'bg-yellow-500 hover:bg-yellow-600'
                          }`}
                        >
                          <i className={`fas ${session.isPaused ? 'fa-play' : 'fa-pause'}`} />
                        </button>
                      )}
                      {canEndSession && (
                        <button
                          type="button"
                          onClick={() => handleEndSingle(session)}
                          title={t('end_this_station')}
                          className="w-8 h-8 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs flex items-center justify-center transition"
                        >
                          <i className="fas fa-flag-checkered" />
                        </button>
                      )}
                      {canRemoveFromGroup && (
                        <button
                          type="button"
                          onClick={() => handleRemoveFromGroup(session)}
                          title={t('group_remove_station')}
                          className="w-8 h-8 rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-300 hover:bg-red-600 hover:text-white text-xs flex items-center justify-center transition"
                        >
                          <i className="fas fa-trash-can" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Transfer / Pricing-tier billing segments for this station */}
              {billingSegments.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {billingSegments.map((seg, idx) => (
                    <span
                      key={`${seg.station}-${idx}`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                        seg.isCurrent
                          ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-600 dark:text-cyan-300'
                          : 'bg-gray-500/10 border-gray-500/20 dark:text-gray-300 text-gray-600'
                      }`}
                    >
                      <i
                        className={`fas ${
                          seg.isCurrent
                            ? 'fa-play'
                            : seg.changeType === 'tier_change'
                              ? 'fa-tags'
                              : 'fa-right-left'
                        } text-[9px] opacity-70`}
                      />
                      <span>
                        {seg.station} · {formatTierName(seg.pricingTier, t)}
                      </span>
                      {!seg.isCurrent && (
                        <span className="opacity-75">
                          ({formatDuration(seg.durationMinutes)} · {formatBaseMoney(seg.cost || 0)})
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {/* Orders attached to this station */}
              {session.orders && session.orders.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {groupOrders(session.orders).map((group) => (
                    <div
                      key={group.key}
                      className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] dark:text-amber-200 text-amber-700"
                    >
                      <i className="fas fa-coffee opacity-60" />
                      <span className="font-medium whitespace-nowrap">
                        {group.quantity > 1 && <span className="font-black">{group.quantity}× </span>}
                        {group.name}
                        {group.note ? <span className="ms-1 opacity-75 font-normal">({group.note})</span> : null}
                      </span>
                      <span className="opacity-60">{formatBaseMoney(group.total)}</span>
                      {!isEnded && canRemoveOrder && (
                        <button
                          type="button"
                          onClick={() => handleRemoveOrder(session.id, group)}
                          className="ms-1 text-red-500 hover:text-red-700"
                          title={t('dialog_remove')}
                          aria-label={`${t('dialog_remove')} ${group.name}`}
                        >
                          <i className={`fas ${group.quantity > 1 ? 'fa-minus' : 'fa-times'}`} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default GroupSessionCard;
