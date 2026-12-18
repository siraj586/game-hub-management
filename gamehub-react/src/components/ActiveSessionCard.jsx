import { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  formatDuration,
  formatRemaining,
  formatSessionTitle,
  getActiveDurationMs,
  getDeviceColorTone,
  getDeviceTintStyle,
  groupOrders,
} from '../utils/helpers';
import { hasAnyPermission, hasPermission } from '../utils/permissions';
import { formatTierName } from '../utils/pricing';

const ActiveSessionCard = ({ session, onOpenBuffet, onOpenExtend, onOpenTransfer, onOpenChangeTier }) => {
  const {
    darkMode,
    devices,
    formatBaseMoney,
    togglePauseSession,
    endSession,
    convertSessionToOpen,
    removeOrderFromSession,
    permissions,
    showConfirm,
    t,
  } = useApp();
  const canAddOrder = hasPermission(permissions, 'can_add_session_order');
  const [display, setDisplay] = useState({ timer: '00:00:00', cost: 0, pulsing: false });
  const deviceConfig = devices.find((d) => d.id === session.deviceType);
  const hasPricingTiers = (deviceConfig?.pricing_tiers || []).length > 0;

  const canStartSession = hasPermission(permissions, 'can_start_session');
  const canPauseOrResume = session.isPaused
    ? hasPermission(permissions, 'can_resume_session')
    : hasPermission(permissions, 'can_pause_session');
  const canEndSession = hasPermission(permissions, 'can_end_session');
  const canRemoveOrder = hasPermission(permissions, 'can_remove_session_order');
  const canActOnSession = hasAnyPermission(permissions, [
    'can_start_session',
    'can_pause_session',
    'can_resume_session',
    'can_end_session',
  ]);
  const intervalRef = useRef(null);

  // Takes back one unit of a grouped line (the newest row), so "11× water" becomes 10.
  const handleRemoveOrder = async (group) => {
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
    removeOrderFromSession(session.id, group.lastOrderId, 1);
  };

  useEffect(() => {
    const update = () => {
      const now = new Date();
      const activeMs = getActiveDurationMs(session, now);
      const liveCost = Number(session.liveCost ?? session.finalTotal ?? session.totalCost ?? 0);
      let timerText = '00:00:00';
      let pulsing = false;

      if (session.sessionType === 'PRE' && session.plannedEndTime) {
        const plannedEnd = new Date(session.plannedEndTime);
        let remainingMs = plannedEnd - now;
        if (session.isPaused) remainingMs += (now - new Date(session.lastPauseTime));
        timerText = remainingMs > 0 ? formatRemaining(remainingMs) : '00:00:00';
        pulsing = remainingMs > 0 && remainingMs <= 600000 && !session.isPaused;
      } else {
        timerText = formatRemaining(activeMs);
      }

      setDisplay({ timer: timerText, cost: liveCost, pulsing });
    };

    update();
    intervalRef.current = setInterval(update, 1000);
    return () => clearInterval(intervalRef.current);
  }, [session]);

  const now = new Date();
  let remainingMs = null;
  let isExpired = false;
  if (session.sessionType === 'PRE' && session.plannedEndTime) {
    const plannedEnd = new Date(session.plannedEndTime);
    remainingMs = plannedEnd - now;
    if (session.isPaused) remainingMs += (now - new Date(session.lastPauseTime));
    isExpired = remainingMs <= 0 && !session.isPaused;
  }

  const borderColor = session.isPaused
    ? 'border-l-yellow-400 opacity-75'
    : isExpired
    ? 'border-l-red-500'
    : 'border-l-green-500';

  const timerColor = session.isPaused
    ? 'text-yellow-500'
    : isExpired
    ? 'text-red-400'
    : darkMode
    ? 'text-green-400'
    : 'text-green-600';
  const deviceColorKey = session.deviceType;
  const customDeviceColor = session.deviceColor || deviceConfig?.color || '';
  const deviceTint = getDeviceTintStyle(deviceColorKey, darkMode, {
    includeBorder: false,
    color: customDeviceColor,
  });
  const deviceTone = getDeviceColorTone(deviceColorKey, darkMode, customDeviceColor);
  const billingSegments = session.billingSegments || [];


  const handleEnd = async () => {
    const confirmed = await showConfirm({
      title: t('dialog_end'),
      message: t('confirm_end_session_now'),
      confirmText: t('dialog_end'),
      variant: 'danger',
    });
    if (!confirmed) return;
    endSession(session.id);
  };

  return (
    <div
      className={`rounded-xl overflow-hidden shadow-lg border-l-8 ${borderColor} border dark:border-gray-700 border-gray-200 transition-all`}
      style={deviceTint}
    >
      <div className="p-4">
        <div className="flex justify-between items-start gap-3">
          <div className="flex gap-3 min-w-0">
            {onOpenBuffet && canAddOrder && (
              <button
                type="button"
                onClick={onOpenBuffet}
                className="shrink-0 w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-lg hover:shadow-amber-500/40 hover:scale-105 active:scale-95 transition flex flex-col items-center justify-center ring-2 ring-amber-400/30"
                title={t('add_buffet_to_session')}
              >
                <i className="fas fa-mug-hot text-lg" />
                <span className="text-[8px] font-bold uppercase mt-0.5">{t('buffet')}</span>
              </button>
            )}
          <div className="min-w-0">
            {/* Prominent Station & Device Header for instant at-a-glance readability */}
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="text-base sm:text-lg font-black px-2.5 py-0.5 rounded-xl tracking-wide shadow-sm"
                style={{ backgroundColor: deviceTone.backgroundColor, color: deviceTone.textColor, border: `1px solid ${deviceTone.borderColor}` }}
              >
                <i className="fas fa-desktop me-1.5 text-sm opacity-80" />
                {deviceConfig?.name || session.deviceType}
                <span className="ms-1.5 font-mono opacity-90">({session.stationId})</span>
              </span>
              {session.pricingTier?.label && (
                <span className="text-xs font-extrabold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30">
                  {formatTierName(session.pricingTier.label, t)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              <p className="font-bold text-sm dark:text-gray-200 text-gray-700 truncate">
                {formatSessionTitle(session, t)}
              </p>
              {session.isPaused && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-yellow-400/20 text-yellow-600 dark:text-yellow-400 animate-pulse">{t('paused')}</span>
              )}
              {session.sessionType === 'POST' && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-500/20 text-blue-600 dark:text-blue-400">{t('open_time')}</span>
              )}
            </div>
            {billingSegments.length > 1 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {billingSegments.map((seg, idx) => (
                  <span
                    key={`${seg.station}-${idx}`}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                      seg.isCurrent
                        ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-600 dark:text-cyan-300'
                        : 'bg-gray-500/10 border-gray-500/20 dark:text-gray-300 text-gray-600'
                    }`}
                  >
                    <i className={`fas ${seg.isCurrent ? 'fa-play' : seg.changeType === 'tier_change' ? 'fa-tags' : 'fa-right-left'} text-[9px] opacity-70`} />
                    <span>
                      {seg.station}
                      {' · '}
                      {formatTierName(seg.pricingTier, t)}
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
            {session.orders && session.orders.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {groupOrders(session.orders).map((group) => (
                  <div key={group.key} className="group relative flex items-center gap-1.5 px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] dark:text-amber-200 text-amber-700 animate-fade-in">
                    <i className="fas fa-coffee opacity-60"></i>
                    <span className="font-medium whitespace-nowrap">
                      {group.quantity > 1 && <span className="font-black">{group.quantity}× </span>}
                      {group.name}
                      {group.note ? <span className="ms-1 opacity-75 font-normal">({group.note})</span> : null}
                    </span>
                    <span className="opacity-60">{formatBaseMoney(group.total)}</span>
                    {canRemoveOrder && (
                      <button
                        type="button"
                        onClick={() => handleRemoveOrder(group)}
                        className="ms-1 text-red-500 hover:text-red-700 transition-colors"
                        title={t('dialog_remove')}
                        aria-label={`${t('dialog_remove')} ${group.name}`}
                      >
                        <i className={`fas ${group.quantity > 1 ? 'fa-minus' : 'fa-times'}`}></i>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          </div>
          <div className="text-right shrink-0">
            <p className="text-xs dark:text-gray-400 text-gray-500">{t('est_total')}</p>
            <p className="text-xl font-bold text-amber-400">{formatBaseMoney(display.cost)}</p>
          </div>
        </div>

        <div className="mt-3 flex justify-between items-end gap-2 flex-wrap">
          <p className={`text-2xl font-mono font-bold tracking-wider timer-mono ${timerColor} ${display.pulsing ? 'pulse-ending' : ''}`}>
            {display.timer}
          </p>
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {canActOnSession && (
              <>
                {canStartSession && session.sessionType === 'PRE' && (
                  <>
                    <button
                      type="button"
                      onClick={onOpenExtend}
                      className="w-10 h-10 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white transition flex items-center justify-center shadow-md"
                      title={t('extend_time')}
                      aria-label={t('extend_time')}
                    >
                      <i className="fas fa-clock" />
                    </button>
                    <button
                      type="button"
                      onClick={() => convertSessionToOpen(session.id)}
                      className="w-10 h-10 rounded-lg bg-violet-500 hover:bg-violet-600 text-white transition flex items-center justify-center shadow-md"
                      title={t('convert_to_open')}
                      aria-label={t('convert_to_open')}
                    >
                      <i className="fas fa-infinity" />
                    </button>
                  </>
                )}
                {canStartSession && hasPricingTiers && (
                  <button
                    type="button"
                    onClick={onOpenChangeTier}
                    className="w-10 h-10 rounded-lg bg-amber-500 hover:bg-amber-600 text-white transition flex items-center justify-center shadow-md"
                    title={t('change_pricing_tier')}
                    aria-label={t('change_pricing_tier')}
                  >
                    <i className="fas fa-tags" />
                  </button>
                )}
                {canStartSession && (
                  <button
                    type="button"
                    onClick={onOpenTransfer}
                    className="w-10 h-10 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white transition flex items-center justify-center shadow-md"
                    title={t('transfer_station')}
                    aria-label={t('transfer_station')}
                  >
                    <i className="fas fa-right-left" />
                  </button>
                )}
                {canPauseOrResume && (
                  <button
                    onClick={() => togglePauseSession(session)}
                    className={`w-10 h-10 rounded-lg ${session.isPaused ? 'bg-green-600 hover:bg-green-700' : 'bg-yellow-500 hover:bg-yellow-600'} text-white transition flex items-center justify-center shadow-md`}
                    title={session.isPaused ? t('resume') : t('pause')}
                  >
                    <i className={`fas ${session.isPaused ? 'fa-play' : 'fa-pause'}`}></i>
                  </button>
                )}
                {canEndSession && (
                  <button
                    onClick={handleEnd}
                    className="px-4 py-2 h-10 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium transition flex items-center justify-center gap-2 shadow-md"
                  >
                    <i className="fas fa-power-off"></i> {t('end_session')}
                  </button>
                )}
              </>
            )}
            {!canActOnSession && (
              <span className="text-xs text-gray-400 italic">{t('view_only')}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ActiveSessionCard;
