import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { useApp } from '../context/AppContext';

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

const errorText = (error, fallback) => error?.response?.data?.error || fallback;

const BusinessDayCard = () => {
  const { showAlert, t } = useApp();
  const [startHour, setStartHour] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    axios
      .get('/business-day-settings/')
      .then(({ data }) => {
        if (!cancelled) setStartHour(data.start_hour);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      await axios.patch('/business-day-settings/', { start_hour: startHour });
      await showAlert(t('business_day_saved'));
    } catch (error) {
      await showAlert(errorText(error, t('dialog_error')), { title: t('dialog_error'), variant: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl p-4 border border-gray-200 dark:border-gray-700 space-y-3">
      <div>
        <h3 className="font-extrabold text-gray-800 dark:text-white text-base">{t('business_day_title')}</h3>
        <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">{t('business_day_hint')}</p>
      </div>
      <div className="flex items-end gap-3">
        <label className="block">
          <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">
            {t('business_day_start')}
          </span>
          <select
            value={startHour ?? ''}
            disabled={startHour === null}
            onChange={(event) => setStartHour(Number(event.target.value))}
            className="px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white text-sm"
          >
            {HOURS.map((hour) => (
              <option key={hour} value={hour}>{`${String(hour).padStart(2, '0')}:00`}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={save}
          disabled={saving || startHour === null}
          className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-bold transition disabled:opacity-60"
        >
          {t('save_changes')}
        </button>
      </div>
    </div>
  );
};

const BackupsPanel = () => {
  const { showAlert, showConfirm, t } = useApp();
  const [backups, setBackups] = useState([]);
  const [directory, setDirectory] = useState('');
  const [syncConfig, setSyncConfig] = useState(null);
  const [syncPathInput, setSyncPathInput] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await axios.get('/backups/');
    setBackups(data.backups);
    setDirectory(data.directory);
    if (data.sync_folder) {
      setSyncConfig(data.sync_folder);
      setSyncPathInput(data.sync_folder.path || '');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    axios
      .get('/backups/')
      .then(({ data }) => {
        if (cancelled) return;
        setBackups(data.backups);
        setDirectory(data.directory);
        if (data.sync_folder) {
          setSyncConfig(data.sync_folder);
          setSyncPathInput(data.sync_folder.path || '');
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const showFailure = (error, fallback) =>
    showAlert(errorText(error, fallback), { title: t('dialog_error'), variant: 'danger' });

  const saveSyncFolder = async (targetPath) => {
    setSyncBusy(true);
    try {
      const { data } = await axios.patch('/backups/sync-folder/', { path: targetPath });
      setSyncConfig(data.sync_folder);
      setSyncPathInput(data.sync_folder?.path || '');
      await showAlert(targetPath ? t('gdrive_saved') : t('gdrive_disabled'));
    } catch (error) {
      await showFailure(error, t('backup_failed'));
    } finally {
      setSyncBusy(false);
    }
  };

  const syncNow = async () => {
    setSyncBusy(true);
    try {
      const { data } = await axios.post('/backups/sync-now/');
      if (data.sync_folder) setSyncConfig(data.sync_folder);
      await showAlert(t('gdrive_synced'));
    } catch (error) {
      await showFailure(error, t('backup_failed'));
    } finally {
      setSyncBusy(false);
    }
  };

  const autoDetect = async () => {
    setSyncBusy(true);
    try {
      const { data } = await axios.post('/backups/auto-detect/');
      setSyncConfig(data.sync_folder);
      setSyncPathInput(data.sync_folder?.path || '');
      if (data.sync_folder?.enabled) {
        await showAlert(t('gdrive_auto_found'));
      } else {
        await showAlert(t('gdrive_not_found'));
      }
    } catch (error) {
      await showFailure(error, t('backup_failed'));
    } finally {
      setSyncBusy(false);
    }
  };

  const createBackup = async () => {
    setBusy(true);
    try {
      await axios.post('/backups/');
      await load();
    } catch (error) {
      await showFailure(error, t('backup_failed'));
    } finally {
      setBusy(false);
    }
  };

  const download = async (name) => {
    try {
      const { data } = await axios.get(`/backups/${name}/download/`, { responseType: 'blob' });
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      await showFailure(error, t('backup_failed'));
    }
  };

  const restore = async (backup) => {
    const confirmed = await showConfirm({
      title: t('backup_restore'),
      message: t('confirm_restore').replace('{date}', new Date(backup.created_at).toLocaleString()),
      confirmText: t('backup_restore'),
      variant: 'danger',
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      await axios.post(`/backups/${backup.name}/restore/`);
      window.location.reload();
    } catch (error) {
      setBusy(false);
      await showFailure(error, t('restore_failed'));
    }
  };

  return (
    <div className="space-y-5">
      <BusinessDayCard />

      {/* Google Drive / External Sync Folder Card */}
      <div className="rounded-xl p-4 border border-gray-200 dark:border-gray-700 space-y-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h3 className="font-extrabold text-gray-800 dark:text-white text-base flex items-center gap-2">
              <i className="fab fa-google-drive text-emerald-500" />
              {t('gdrive_sync_title')}
            </h3>
            <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">{t('gdrive_sync_hint')}</p>
          </div>
          {syncConfig?.enabled && (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <i className="fas fa-circle-check me-1" />
              {syncConfig.auto_detected ? t('gdrive_auto_active') : t('active')}
            </span>
          )}
        </div>

        {(syncConfig?.detected_paths || []).length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold text-gray-500 dark:text-gray-400">{t('gdrive_detected')}</p>
            <div className="flex flex-wrap gap-1.5">
              {syncConfig.detected_paths.map((detectedPath) => (
                <button
                  key={detectedPath}
                  type="button"
                  onClick={() => setSyncPathInput(detectedPath)}
                  className="px-2.5 py-1 rounded-lg text-xs font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/20 transition"
                  dir="ltr"
                >
                  {detectedPath}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <label className="block">
            <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">
              {t('gdrive_folder_path')}
            </span>
            <input
              type="text"
              dir="ltr"
              value={syncPathInput}
              onChange={(e) => setSyncPathInput(e.target.value)}
              placeholder={t('gdrive_folder_placeholder')}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white text-sm font-mono"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => saveSyncFolder(syncPathInput)}
              disabled={syncBusy || !syncPathInput.trim()}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition disabled:opacity-50"
            >
              <i className="fas fa-floppy-disk me-2" />
              {t('gdrive_save')}
            </button>
            <button
              type="button"
              onClick={autoDetect}
              disabled={syncBusy}
              className="px-4 py-2 rounded-xl border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 text-sm font-bold transition disabled:opacity-50"
            >
              <i className="fas fa-wand-magic-sparkles me-2" />
              {t('gdrive_auto_detect')}
            </button>
            {syncConfig?.enabled && (
              <>
                <button
                  type="button"
                  onClick={syncNow}
                  disabled={syncBusy}
                  className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-bold transition disabled:opacity-50"
                >
                  <i className="fas fa-cloud-arrow-up me-2" />
                  {t('gdrive_sync_now')}
                </button>
                <button
                  type="button"
                  onClick={() => saveSyncFolder('')}
                  disabled={syncBusy}
                  className="px-3 py-2 rounded-xl border border-red-500/40 text-red-500 hover:bg-red-500/10 text-xs font-bold transition disabled:opacity-50"
                >
                  {t('gdrive_disable')}
                </button>
              </>
            )}
          </div>
        </div>

        {syncConfig?.last_sync_at && (
          <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
            {t('gdrive_last_sync')}: {new Date(syncConfig.last_sync_at).toLocaleString()}
          </p>
        )}
        {syncConfig?.last_sync_error && (
          <p className="text-[11px] text-red-500 font-semibold">{syncConfig.last_sync_error}</p>
        )}
      </div>

      <div className="rounded-xl p-4 border border-gray-200 dark:border-gray-700 space-y-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <h3 className="font-extrabold text-gray-800 dark:text-white text-base">{t('backups_title')}</h3>
            <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">{t('backups_hint')}</p>
            {directory && (
              <p className="text-[11px] font-mono text-gray-400 mt-1 break-all" dir="ltr">{directory}</p>
            )}
          </div>
          <button
            type="button"
            onClick={createBackup}
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-bold transition disabled:opacity-60"
          >
            <i className="fas fa-database me-2" />
            {t('backup_now')}
          </button>
        </div>

        {backups.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('no_backups')}</p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {backups.map((backup) => (
              <li key={backup.name} className="py-2 flex items-center justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="text-sm font-bold dark:text-gray-200 text-gray-800">
                    {new Date(backup.created_at).toLocaleString()}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400">
                    {t(`backup_kind_${backup.kind}`)} · {(backup.size / 1024).toFixed(0)} KB
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => download(backup.name)}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-bold dark:text-gray-200 text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition"
                  >
                    <i className="fas fa-download me-1" />
                    {t('backup_download')}
                  </button>
                  <button
                    type="button"
                    onClick={() => restore(backup)}
                    disabled={busy}
                    className="px-3 py-1.5 rounded-lg border border-red-500/50 text-red-500 text-xs font-bold hover:bg-red-500 hover:text-white transition disabled:opacity-60"
                  >
                    <i className="fas fa-rotate-left me-1" />
                    {t('backup_restore')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export default BackupsPanel;
