import { useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  STAFF_PERMISSION_GROUPS,
  emptyStaffPermissions,
  isOwnerUser,
} from '../utils/permissions';
import PasswordInput, { PasswordRules } from './PasswordInput';
import { isPasswordAcceptable } from '../utils/password';

const permissionGroupKey = (title) => ({
  Sessions: 'perm_group_sessions',
  'Orders & POS': 'perm_group_orders_pos',
  'Reports & Inventory': 'perm_group_reports_inventory',
}[title] || title);

const PermissionGrid = ({ value, onChange, disabled = false, t }) => (
  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
    {STAFF_PERMISSION_GROUPS.map(group => (
      <fieldset key={group.title} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
        <legend className="px-1 text-[11px] font-black uppercase tracking-widest text-gray-500">
          {t(permissionGroupKey(group.title))}
        </legend>
        <div className="mt-2 space-y-2">
          {group.permissions.map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 text-xs dark:text-gray-300 text-gray-700">
              <input
                type="checkbox"
                checked={Boolean(value?.[key])}
                disabled={disabled}
                onChange={e => onChange(key, e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>{t(`perm_${key}`) || label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    ))}
  </div>
);

const fieldClass =
  'w-full px-3 py-2 rounded-lg border dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white text-sm';
const labelClass = 'block text-xs font-bold text-gray-500 mb-1 uppercase';

const EditAccountForm = ({ user, onSave, onClose, t }) => {
  const [username, setUsername] = useState(user.username);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const name = username.trim();
    if (!name) return;
    if (password && !isPasswordAcceptable(password, name)) {
      setError(t('pw_not_strong_enough'));
      return;
    }
    if (password !== confirm) {
      setError(t('passwords_do_not_match'));
      return;
    }
    const payload = {};
    if (name !== user.username) payload.username = name;
    if (password) payload.password = password;
    if (Object.keys(payload).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    const ok = await onSave(user.id, payload);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <form onSubmit={handleSubmit} className="mb-4 p-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className={labelClass}>{t('username')}</label>
          <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} className={fieldClass} />
        </div>
        <div>
          <label className={labelClass}>{t('new_password')}</label>
          <PasswordInput value={password} onChange={setPassword} className={fieldClass} />
        </div>
        <div>
          <label className={labelClass}>{t('confirm_new_password')}</label>
          <PasswordInput value={confirm} onChange={setConfirm} className={fieldClass} />
        </div>
      </div>
      {password && (
        <>
          <PasswordRules password={password} confirm={confirm} username={username} t={t} />
          <p className="text-[11px] font-bold text-amber-500">
            <i className="fas fa-right-from-bracket me-1.5" />
            {t('password_reset_logs_user_out')}
          </p>
        </>
      )}
      {error && <p className="text-xs font-bold text-red-500">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="px-3 py-2 rounded-lg text-xs font-bold text-gray-500">
          {t('cancel')}
        </button>
        <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold disabled:opacity-50">
          {saving ? t('saving') : t('save_changes')}
        </button>
      </div>
    </form>
  );
};

const UserManagement = () => {
  const { users, currentUser, addUser, updateUser, deleteUser, t } = useApp();
  const [isAdding, setIsAdding] = useState(false);
  const [editingUserId, setEditingUserId] = useState(null);
  const [formError, setFormError] = useState('');
  const [savingUserId, setSavingUserId] = useState(null);
  const [permissionDrafts, setPermissionDrafts] = useState({});
  const [formData, setFormData] = useState({
    username: '',
    password: '',
    confirm: '',
    permissions: emptyStaffPermissions(),
  });

  const updateFormPermission = (key, checked) => {
    setFormData(prev => ({
      ...prev,
      permissions: { ...prev.permissions, [key]: checked },
    }));
  };

  const updateDraftPermission = (userId, key, checked) => {
    setPermissionDrafts(prev => ({
      ...prev,
      [userId]: { ...(prev[userId] || {}), [key]: checked },
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!isPasswordAcceptable(formData.password, formData.username)) {
      setFormError(t('pw_not_strong_enough'));
      return;
    }
    if (formData.password !== formData.confirm) {
      setFormError(t('passwords_do_not_match'));
      return;
    }
    const created = await addUser({
      username: formData.username,
      password: formData.password,
      role: 'STAFF',
      permissions: formData.permissions,
    });
    if (!created) return;
    setFormData({ username: '', password: '', confirm: '', permissions: emptyStaffPermissions() });
    setIsAdding(false);
  };

  const handleSavePermissions = async (user) => {
    setSavingUserId(user.id);
    await updateUser(user.id, {
      role: 'STAFF',
      permissions: {
        ...emptyStaffPermissions(),
        ...(user.permissions || {}),
        ...(permissionDrafts[user.id] || {}),
      },
    });
    setSavingUserId(null);
  };

  const roleLabel = (user) => {
    if (isOwnerUser(user)) return t('role_owner');
    if (user.role === 'STAFF') return t('role_staff');
    return user.role;
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="text-lg font-bold dark:text-white text-gray-800">{t('staff_accounts_permissions')}</h3>
        <button
          onClick={() => setIsAdding(!isAdding)}
          className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-bold hover:bg-indigo-700 transition"
        >
          {isAdding ? t('cancel') : t('add_staff_user')}
        </button>
      </div>

      {isAdding && (
        <form onSubmit={handleSubmit} className="p-4 bg-gray-50 dark:bg-gray-700/50 rounded-2xl border border-indigo-500/30 space-y-4 animate-fade-in-up">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">{t('username')}</label>
              <input
                type="text"
                required
                value={formData.username}
                onChange={e => setFormData({ ...formData, username: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border dark:bg-gray-800 bg-white dark:border-gray-600 border-gray-300 dark:text-white text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">{t('password')}</label>
              <PasswordInput
                value={formData.password}
                onChange={value => setFormData(prev => ({ ...prev, password: value }))}
                className={fieldClass}
              />
            </div>
            <div>
              <label className={labelClass}>{t('confirm_new_password')}</label>
              <PasswordInput
                value={formData.confirm}
                onChange={value => setFormData(prev => ({ ...prev, confirm: value }))}
                className={fieldClass}
              />
            </div>
          </div>
          {formData.password && (
            <PasswordRules password={formData.password} confirm={formData.confirm} username={formData.username} t={t} />
          )}
          {formError && <p className="text-xs font-bold text-red-500">{formError}</p>}
          <PermissionGrid value={formData.permissions} onChange={updateFormPermission} t={t} />
          <button type="submit" className="w-full py-2 bg-emerald-600 text-white rounded-xl font-bold text-sm">
            {t('create_staff_user')}
          </button>
        </form>
      )}

      <div className="space-y-4">
        {users.map(user => {
          const owner = isOwnerUser(user);
          const isStaff = user.role === 'STAFF';
          return (
            <div key={user.id} className="rounded-xl border border-gray-200 dark:border-gray-700 p-4 dark:bg-gray-800/40 bg-white">
              <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
                <div>
                  <p className="font-bold dark:text-white text-gray-800">{user.username}</p>
                  <span className={`inline-flex mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${owner ? 'bg-purple-500/20 text-purple-500' : 'bg-gray-500/20 text-gray-400'}`}>
                    {roleLabel(user)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {isStaff && (
                    <button
                      onClick={() => handleSavePermissions(user)}
                      disabled={savingUserId === user.id}
                      className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {savingUserId === user.id ? t('saving') : t('save_permissions')}
                    </button>
                  )}
                  {user.id !== currentUser?.id && (
                    <button
                      type="button"
                      onClick={() => setEditingUserId(editingUserId === user.id ? null : user.id)}
                      className="px-3 py-2 rounded-lg bg-indigo-500/10 text-indigo-500 text-xs font-bold hover:bg-indigo-500/20"
                    >
                      <i className="fas fa-pen me-1.5" />
                      {t('edit_account')}
                    </button>
                  )}
                  {!owner && user.id !== currentUser?.id && (
                    <button onClick={() => deleteUser(user.id)} className="text-red-400 hover:text-red-600 p-2">
                      <i className="fas fa-trash"></i>
                    </button>
                  )}
                </div>
              </div>

              {user.id === currentUser?.id && (
                <p className="text-[11px] text-gray-400 mb-2">{t('edit_own_from_profile')}</p>
              )}

              {editingUserId === user.id && (
                <EditAccountForm user={user} onSave={updateUser} onClose={() => setEditingUserId(null)} t={t} />
              )}

              {isStaff ? (
                <PermissionGrid
                  value={{
                    ...emptyStaffPermissions(),
                    ...(user.permissions || {}),
                    ...(permissionDrafts[user.id] || {}),
                  }}
                  onChange={(key, checked) => updateDraftPermission(user.id, key, checked)}
                  t={t}
                />
              ) : (
                <div className="text-xs text-gray-500 dark:text-gray-400 rounded-lg bg-gray-50 dark:bg-gray-900/50 p-3">
                  {t('owner_full_access')}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default UserManagement;
