import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { authSecurityPlatform } from './authSecurityPlatform.ts';

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

test('password verification rejects excessive work factors and malformed hash encodings', () => {
  const password = 'BoundedPassword!123';
  const valid = authSecurityPlatform.hashPassword(password);
  const parts = valid.split('$');
  assert.equal(authSecurityPlatform.verifyPassword(password, valid), true);
  assert.equal(authSecurityPlatform.verifyPassword(password, 'v2$999999999$' + parts[2] + '$' + parts[3]), false);
  assert.equal(authSecurityPlatform.verifyPassword(password, 'v2$120000$bad-salt$' + parts[3]), false);
  assert.equal(authSecurityPlatform.verifyPassword(password, valid + '$extra'), false);
  assert.equal(authSecurityPlatform.verifyPassword(password, 'x'.repeat(513)), false);
  assert.equal(authSecurityPlatform.verifyPassword('x'.repeat(1025), valid), false);
  assert.throws(() => authSecurityPlatform.hashPassword('x'.repeat(1025)), /PASSWORD_INVALID/);
});

test('malformed or tampered v2 encryption envelopes fail closed without CBC downgrade', () => {
  const encrypted = authSecurityPlatform.encryptSecret('authenticated-payload');
  assert.throws(() => authSecurityPlatform.decryptSecret('v2:malformed', encrypted.iv), /ENCRYPTED_SECRET_INVALID/);
  const parts = encrypted.ciphertext.split(':');
  parts[3] = '0'.repeat(32);
  assert.throws(() => authSecurityPlatform.decryptSecret(parts.join(':'), encrypted.iv));
  assert.throws(() => authSecurityPlatform.decryptSecret('v2:' + 'a'.repeat(131201), encrypted.iv), /ENCRYPTED_SECRET_INVALID/);
});
