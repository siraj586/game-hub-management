import { useState } from 'react';
import { passwordChecks } from '../utils/password';

const PasswordInput = ({ value, onChange, className, autoComplete = 'new-password', id }) => {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${className} pe-10`}
        autoComplete={autoComplete}
        dir="ltr"
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        className="absolute inset-y-0 end-0 w-10 flex items-center justify-center text-gray-400 hover:text-indigo-500"
        aria-label={visible ? 'Hide password' : 'Show password'}
      >
        <i className={`fas ${visible ? 'fa-eye-slash' : 'fa-eye'} text-xs`} />
      </button>
    </div>
  );
};

const Check = ({ ok, children }) => (
  <li className={`flex items-center gap-1.5 ${ok ? 'text-emerald-500' : 'text-gray-400'}`}>
    <i className={`fas ${ok ? 'fa-circle-check' : 'fa-circle'} text-[10px]`} />
    {children}
  </li>
);

export const PasswordRules = ({ password, confirm, username, t }) => (
  <ul className="text-[11px] font-semibold space-y-1">
    {passwordChecks(password, username).map((check) => (
      <Check key={check.key} ok={check.ok}>{t(check.key)}</Check>
    ))}
    <Check ok={confirm.length > 0 && password === confirm}>{t('pw_rule_match')}</Check>
  </ul>
);

export default PasswordInput;
