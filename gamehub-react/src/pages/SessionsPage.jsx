import { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { hasPermission } from '../utils/permissions';
import { buildActiveSessionDisplayItems } from '../utils/groupSessions';
import SessionForm from '../components/SessionForm';
import ActiveSessionCard from '../components/ActiveSessionCard';
import GroupSessionCard from '../components/GroupSessionCard';
import SessionHistory from '../components/SessionHistory';
import SessionOrderModal from '../components/SessionOrderModal';
import FinalizeModal from '../components/FinalizeModal';
import {
  ChangeTierModal,
  ExtendSessionModal,
  TransferStationModal,
} from '../components/ActiveSessionModals';
import {
  AddStationToGroupModal,
  EndGroupModal,
} from '../components/GroupSessionModals';

const SessionsPage = ({ onOpenSettings, resetSetup }) => {
  const { sessions, devices, permissions, t } = useApp();
  const [orderSession, setOrderSession] = useState(null);
  const [finalizeSessionId, setFinalizeSessionId] = useState(null);
  const [extendSessionTarget, setExtendSessionTarget] = useState(null);
  const [transferSessionTarget, setTransferSessionTarget] = useState(null);
  const [changeTierTarget, setChangeTierTarget] = useState(null);
  const [addStationGroupId, setAddStationGroupId] = useState(null);
  const [endGroupId, setEndGroupId] = useState(null);

  const activeSessions = useMemo(() => sessions.filter((s) => !s.endTime), [sessions]);
  const displayItems = useMemo(() => buildActiveSessionDisplayItems(sessions), [sessions]);
  const addStationGroup = useMemo(
    () => displayItems.find((item) => item.kind === 'group' && item.groupId === addStationGroupId) || null,
    [displayItems, addStationGroupId],
  );
  const endGroupTarget = useMemo(
    () => displayItems.find((item) => item.kind === 'group' && item.groupId === endGroupId) || null,
    [displayItems, endGroupId],
  );
  const canStartSession = hasPermission(permissions, 'can_start_session');
  const canAddOrder = hasPermission(permissions, 'can_add_session_order');

  if (devices.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh]">
        <div className="bg-white/95 dark:bg-gray-800/95 rounded-3xl p-10 max-w-lg text-center shadow-2xl border border-gray-200 dark:border-gray-700">
          <i className="fas fa-cogs text-5xl text-indigo-500 mb-4" />
          <h2 className="text-2xl font-extrabold dark:text-white text-gray-800 mb-3">
            {t('system_not_configured')}
          </h2>
          <p className="text-gray-500 dark:text-gray-400 mb-6 text-sm">{t('configure_devices_hint')}</p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="w-full py-4 rounded-xl bg-indigo-600 text-white font-bold mb-3"
          >
            <i className="fas fa-magic me-2" />
            {t('quick_config')}
          </button>
          <button
            type="button"
            onClick={resetSetup}
            className="w-full py-3 rounded-xl border dark:border-gray-600 border-gray-300 font-bold dark:text-gray-300 text-gray-600"
          >
            {t('rerun_setup')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
        <div className="xl:col-span-1">
          {canStartSession && (
            <div className="rounded-2xl shadow-xl p-5 dark:bg-gray-800/80 bg-white/90 border dark:border-gray-700 border-gray-200">
              <h3 className="text-lg font-bold flex items-center gap-2 dark:text-white text-gray-800 mb-0">
                <i className="fas fa-play-circle text-green-500" />
                {t('start_session')}
              </h3>
              <SessionForm />
            </div>
          )}
          {canAddOrder && activeSessions.length > 0 && (
            <p className="mt-4 text-xs text-center dark:text-gray-500 text-gray-400 px-2">
              <i className="fas fa-hand-pointer me-1" />
              {t('tap_session_for_buffet')}
            </p>
          )}
        </div>

        <div className="xl:col-span-2 space-y-8">
          <div>
            <div className="flex items-center gap-2 mb-3">
              <i className="fas fa-tv text-rose-500 text-xl" />
              <h2 className="text-xl font-bold dark:text-white text-gray-800">{t('live_session_monitor')}</h2>
              <span
                className={`text-xs px-2 py-0.5 rounded-full ${
                  activeSessions.length ? 'bg-green-500/20 text-green-400' : 'bg-gray-500/20 text-gray-400'
                }`}
              >
                {activeSessions.length} {t('active')}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {displayItems.map((item) =>
                item.kind === 'group' ? (
                  <GroupSessionCard
                    key={item.key}
                    group={item}
                    onOpenBuffet={canAddOrder ? (s) => setOrderSession(s) : undefined}
                    onOpenExtend={(s) => setExtendSessionTarget(s)}
                    onOpenTransfer={(s) => setTransferSessionTarget(s)}
                    onOpenChangeTier={(s) => setChangeTierTarget(s)}
                    onOpenAddStation={() => setAddStationGroupId(item.groupId)}
                    onOpenEndGroup={() => setEndGroupId(item.groupId)}
                  />
                ) : (
                  <ActiveSessionCard
                    key={item.key}
                    session={item.session}
                    onOpenBuffet={canAddOrder ? () => setOrderSession(item.session) : undefined}
                    onOpenExtend={() => setExtendSessionTarget(item.session)}
                    onOpenTransfer={() => setTransferSessionTarget(item.session)}
                    onOpenChangeTier={() => setChangeTierTarget(item.session)}
                  />
                ),
              )}
            </div>
            {activeSessions.length === 0 && (
              <div className="rounded-2xl p-8 text-center dark:bg-gray-800/40 bg-white/60 border dark:border-gray-700 border-gray-200">
                <i className="fas fa-hourglass-half text-4xl text-gray-500 mb-2" />
                <p className="dark:text-gray-400 text-gray-500">{t('no_active')}</p>
              </div>
            )}
          </div>
          <SessionHistory onViewReceipt={(id) => setFinalizeSessionId(id)} />
        </div>
      </div>

      <SessionOrderModal session={orderSession} onClose={() => setOrderSession(null)} />
      {extendSessionTarget && (
        <ExtendSessionModal
          session={extendSessionTarget}
          onClose={() => setExtendSessionTarget(null)}
        />
      )}
      {transferSessionTarget && (
        <TransferStationModal
          session={transferSessionTarget}
          onClose={() => setTransferSessionTarget(null)}
        />
      )}
      {changeTierTarget && (
        <ChangeTierModal
          session={changeTierTarget}
          onClose={() => setChangeTierTarget(null)}
        />
      )}
      {addStationGroup && (
        <AddStationToGroupModal
          group={addStationGroup}
          onClose={() => setAddStationGroupId(null)}
        />
      )}
      {endGroupTarget && (
        <EndGroupModal
          group={endGroupTarget}
          onClose={() => setEndGroupId(null)}
        />
      )}
      {finalizeSessionId && (
        <FinalizeModal sessionId={finalizeSessionId} onClose={() => setFinalizeSessionId(null)} />
      )}
    </>
  );
};

export default SessionsPage;
