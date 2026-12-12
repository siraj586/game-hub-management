import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { useApp } from '../context/AppContext';
import { isOwnerUser } from '../utils/permissions';

const PAGE_SIZE = 25;
const ACTION_TYPES = ['CREATE', 'UPDATE', 'DELETE', 'SECURITY'];

const inputClass =
  'px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40';

const actionBadgeClass = (type) => {
  switch (type) {
    case 'CREATE':
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';
    case 'DELETE':
      return 'bg-red-500/15 text-red-600 dark:text-red-400';
    case 'SECURITY':
      return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
    default:
      return 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400';
  }
};

const AuditLogsView = () => {
  const { users, clearAuditLogs, currentUser, t } = useApp();
  const isOwner = isOwnerUser(currentUser);

  const [logs, setLogs] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [actionType, setActionType] = useState('');
  const [username, setUsername] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, page_size: PAGE_SIZE };
      if (search.trim()) params.search = search.trim();
      if (actionType) params.action_type = actionType;
      if (username) params.username = username;
      if (startDate) params.start = startDate;
      if (endDate) params.end = endDate;

      const { data } = await axios.get('/audit-logs/', { params });
      if (Array.isArray(data)) {
        setLogs(data);
        setTotalCount(data.length);
      } else {
        setLogs(data.results || []);
        setTotalCount(Number(data.count || 0));
      }
    } catch {
      setLogs([]);
      setTotalCount(0);
    } finally {
      setLoading(false);
    }
  }, [page, search, actionType, username, startDate, endDate]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      fetchLogs();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [fetchLogs]);

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const hasFilters = Boolean(search || actionType || username || startDate || endDate);

  const resetFilters = () => {
    setSearch('');
    setActionType('');
    setUsername('');
    setStartDate('');
    setEndDate('');
    setPage(1);
  };

  const handleClear = async () => {
    await clearAuditLogs();
    setPage(1);
    await fetchLogs();
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <h3 className="text-lg font-bold dark:text-white text-gray-800">{t('system_activity_logs')}</h3>
          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-indigo-500/10 text-indigo-500">
            {t('showing_count').replace('{count}', totalCount)}
          </span>
        </div>
        {isOwner && (
          <button
            type="button"
            onClick={handleClear}
            className="px-4 py-2 border border-red-500/50 text-red-500 rounded-xl text-sm font-bold hover:bg-red-500 hover:text-white transition"
          >
            <i className="fas fa-trash-alt me-2" /> {t('clear_all_logs')}
          </button>
        )}
      </div>

      {/* Filter bar */}
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/50 p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
        <label className="block lg:col-span-2">
          <span className="block text-[10px] font-bold uppercase text-gray-400 mb-1">{t('filter_search')}</span>
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={t('filter_search')}
            className={`${inputClass} w-full`}
          />
        </label>

        <label className="block">
          <span className="block text-[10px] font-bold uppercase text-gray-400 mb-1">{t('filter_action')}</span>
          <select
            value={actionType}
            onChange={(e) => {
              setActionType(e.target.value);
              setPage(1);
            }}
            className={`${inputClass} w-full`}
          >
            <option value="">{t('filter_all')}</option>
            {ACTION_TYPES.map((type) => (
              <option key={type} value={type}>{t(`action_${type}`)}</option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="block text-[10px] font-bold uppercase text-gray-400 mb-1">{t('filter_user')}</span>
          <select
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              setPage(1);
            }}
            className={`${inputClass} w-full`}
          >
            <option value="">{t('filter_all')}</option>
            {(users || []).map((u) => (
              <option key={u.id} value={u.username}>{u.username}</option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="block text-[10px] font-bold uppercase text-gray-400 mb-1">{t('report_from')}</span>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setPage(1);
            }}
            className={`${inputClass} w-full`}
          />
        </label>

        <div className="flex items-end gap-1.5">
          <label className="block flex-1">
            <span className="block text-[10px] font-bold uppercase text-gray-400 mb-1">{t('report_to')}</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              className={`${inputClass} w-full`}
            />
          </label>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              title={t('filter_reset')}
              className="px-2.5 py-2 rounded-xl border border-gray-300 dark:border-gray-600 text-xs font-bold text-gray-500 hover:text-red-500 transition shrink-0"
            >
              <i className="fas fa-rotate-left" />
            </button>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="max-h-[420px] overflow-y-auto custom-scrollbar">
          <table className="w-full text-start text-sm">
            <thead className="bg-gray-50 dark:bg-gray-900 sticky top-0 z-10 text-[10px] uppercase font-black text-gray-400">
              <tr>
                <th className="px-4 py-3 text-start">{t('log_time')}</th>
                <th className="px-4 py-3 text-start">{t('log_user')}</th>
                <th className="px-4 py-3 text-start">{t('filter_action')}</th>
                <th className="px-4 py-3 text-start">{t('log_resource')}</th>
                <th className="px-4 py-3 text-start">{t('log_changes')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {loading ? (
                <tr>
                  <td colSpan="5" className="px-4 py-10 text-center text-gray-400">
                    <i className="fas fa-spinner fa-spin me-2" />
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan="5" className="px-4 py-10 text-center text-gray-400 opacity-60 italic">
                    {t('no_activity_logs')}
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="text-[12px] dark:text-gray-300 text-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700/30 transition">
                    <td className="px-4 py-3 whitespace-nowrap opacity-70 font-mono text-[11px]">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-bold text-indigo-500 whitespace-nowrap">
                      {log.username}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${actionBadgeClass(log.action_type)}`}>
                        {t(`action_${log.action_type}`) || log.action_type}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-semibold">
                      <span className="opacity-60">{log.resource_type}:</span> {log.resource_name}
                    </td>
                    <td className="px-4 py-3 italic">
                      {log.description}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination footer */}
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/60 flex items-center justify-between gap-3 flex-wrap">
            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">
              {t('page_of').replace('{page}', page).replace('{total}', totalPages)}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-bold dark:text-gray-200 text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 transition"
              >
                {t('previous_page')}
              </button>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-bold dark:text-gray-200 text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 transition"
              >
                {t('next_page')}
              </button>
            </div>
          </div>
        )}
      </div>

      <p className="text-[10px] text-gray-500 italic flex items-center gap-2">
        <i className="fas fa-info-circle" />
        {t('audit_logs_hint')}
      </p>
    </div>
  );
};

export default AuditLogsView;
