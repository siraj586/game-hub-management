// Mirrors the checks the server can express on the client. The server
// (AUTH_PASSWORD_VALIDATORS) stays authoritative, e.g. for common passwords.
export const passwordChecks = (password = '', username = '') => [
  { key: 'pw_rule_length', ok: password.length >= 8 },
  { key: 'pw_rule_not_numeric', ok: password.length > 0 && !/^\d+$/.test(password) },
  {
    key: 'pw_rule_not_username',
    ok: password.length > 0 && password.toLowerCase() !== username.trim().toLowerCase(),
  },
];

export const isPasswordAcceptable = (password, username) =>
  passwordChecks(password, username).every((check) => check.ok);
