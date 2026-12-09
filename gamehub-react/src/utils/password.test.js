import test from 'node:test';
import assert from 'node:assert/strict';
import { isPasswordAcceptable } from './password.js';

test('rejects short, numeric-only and username passwords', () => {
  assert.equal(isPasswordAcceptable('abc12', 'sami'), false);
  assert.equal(isPasswordAcceptable('123456789', 'sami'), false);
  assert.equal(isPasswordAcceptable('SamiSami', 'samisami'), false);
  assert.equal(isPasswordAcceptable('Strong-pass-77', 'sami'), true);
});
