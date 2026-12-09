/* eslint-disable react-hooks/set-state-in-effect */
import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import PasswordInput, { PasswordRules } from './PasswordInput';
import { isPasswordAcceptable } from '../utils/password';
import { isOwnerUser } from '../utils/permissions';

const inputClass =
  'w-full px-3 py-2.5 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition';

const FieldGroup = ({ label, hint, children }) => (
  <div>
    <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-1.5">
      {label}
    </label>
    {children}
    {hint && <p className="text-[11px] text-gray-400 mt-1">{hint}</p>}
  </div>
);

const ProfileModal = ({ isOpen, onClose }) => {
  const { currentUser, systemName, updateOwnProfile, showAlert, t } = useApp();
  const isOwner = isOwnerUser(currentUser);

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [shopName, setShopName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setUsername(currentUser?.username || '');
      setEmail(currentUser?.email || '');
      setShopName(systemName || '');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setError('');
    }
  }, [isOpen, currentUser, systemName]);

  // Staff accounts are managed by the owner from the users panel.
  if (!isOpen || !isOwner) return null;

  const usernameChanged = username.trim() !== (currentUser?.username || '');
  const wantsPasswordChange = newPassword.length > 0;
  const needsCurrentPassword = usernameChanged || wantsPasswordChange;

  const handleSave = async () => {
    setError('');

    if (wantsPasswordChange && !isPasswordAcceptable(newPassword, username)) {
      setError(t('pw_not_strong_enough'));
      return;
    }
    if (wantsPasswordChange && newPassword !== confirmPassword) {
      setError(t('passwords_do_not_match'));
      return;
    }
    if (needsCurrentPassword && !currentPassword) {
      setError(t('current_password_required_hint'));
      return;
    }

    const payload = { email: email.trim() };
    if (usernameChanged) payload.username = username.trim();
    if (wantsPasswordChange) {
      payload.new_password = newPassword;
      payload.confirm_password = confirmPassword;
    }
    if (needsCurrentPassword) payload.current_password = currentPassword;
    if (shopName.trim() && shopName.trim() !== systemName) {
      payload.shop_name = shopName.trim();
    }

    setSaving(true);
    const result = await updateOwnProfile(payload);
    setSaving(false);

    if (result.success) {
      await showAlert(t(wantsPasswordChange ? 'password_changed_stay_logged_in' : 'profile_updated_success'));
      onClose();
    } else {
      setError(result.field === 'current_password' ? t('current_password_wrong') : result.message);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-3">
      <div className="bg-white dark:bg-gray-900 w-full max-w-md rounded-2xl overflow-hidden border border-gray-200 dark:border-gray-800 shadow-2xl flex flex-col max-h-[90vh]">

        <div className="shrink-0 px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center">
              <i className="fas fa-user-gear text-base" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold dark:text-white text-gray-800 leading-tight">
                {t('my_profile')}
              </h2>
              <p className="text-[11px] text-gray-400 mt-0.5">{t('profile_subtitle')}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <FieldGroup label={t('username')}>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className={inputClass}
            />
          </FieldGroup>

          <FieldGroup label={t('email_optional')}>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
              placeholder="name@example.com"
            />
          </FieldGroup>

          <FieldGroup label={t('shop_name_label')}>
            <input
              type="text"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className={inputClass}
            />
          </FieldGroup>

          <div className="pt-3 border-t border-gray-100 dark:border-gray-800 space-y-4">
            <p className="text-sm font-extrabold dark:text-white text-gray-800">
              <i className="fas fa-lock me-2 text-indigo-500" />
              {t('change_password_title')}
            </p>

            <FieldGroup label={t('current_password')} hint={t('current_password_required_hint')}>
              <PasswordInput
                value={currentPassword}
                onChange={setCurrentPassword}
                className={inputClass}
                autoComplete="current-password"
              />
            </FieldGroup>

            <FieldGroup label={t('new_password')} hint={t('leave_blank_to_keep_password')}>
              <PasswordInput value={newPassword} onChange={setNewPassword} className={inputClass} />
            </FieldGroup>

            {wantsPasswordChange && (
              <>
                <FieldGroup label={t('confirm_new_password')}>
                  <PasswordInput value={confirmPassword} onChange={setConfirmPassword} className={inputClass} />
                </FieldGroup>
                <PasswordRules password={newPassword} confirm={confirmPassword} username={username} t={t} />
              </>
            )}
          </div>

          {error && (
            <div className="px-3 py-2.5 rounded-lg bg-red-500/10 text-red-500 text-xs font-bold">
              {error}
            </div>
          )}
        </div>

        <div className="shrink-0 px-5 py-3.5 border-t border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 flex items-center justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 font-medium rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 transition"
          >
            {t('cancel')}
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-6 py-2.5 bg-indigo-500 hover:bg-indigo-600 active:scale-95 disabled:opacity-60 disabled:active:scale-100 text-white rounded-xl font-bold text-sm transition shadow-sm flex items-center gap-2"
          >
            {saving ? <i className="fas fa-spinner fa-spin" /> : <i className="fas fa-check" />}
            {t('save_changes')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ProfileModal;
