import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  buildTotpEnabledStorageKey,
  disableTraderTotp,
  enrollTraderTotp,
  getPersistedTotpEnabled,
  isTotpNotEnrolledError,
  isValidTotpOrRecoveryCode,
  redactTotpEnrollSecrets,
  sanitizeTotpCode,
  setPersistedTotpEnabled,
  verifyTraderTotp,
  type TotpStatusStorage,
} from './auth2fa';

test('enrollTraderTotp, verifyTraderTotp, and disableTraderTotp call /auth/2fa endpoints cleanly', async () => {
  const enrollResult = await enrollTraderTotp(
    { broker_id: 'demo-broker', account_name: '9003' },
    {
      requestFn: async (endpoint, init) => {
        assert.equal(endpoint, '/auth/2fa/enroll');
        assert.equal(init?.method, 'POST');
        return new Response(
          JSON.stringify({
            enrolled: true,
            enabled: false,
            secret: 'JBSWY3DPEHPK3PXP',
            otpauth_uri: 'otpauth://totp/RTX5:9003?secret=JBSWY3DPEHPK3PXP&issuer=RTX5',
            recovery_codes: ['CODE-1111-AAAA', 'CODE-2222-BBBB'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );
  assert.equal(enrollResult.enrolled, true);
  assert.equal(enrollResult.secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(enrollResult.recovery_codes.length, 2);
  assert.equal(redactTotpEnrollSecrets(), null);

  assert.equal(sanitizeTotpCode(' 12-34 56 '), '123456');
  assert.equal(sanitizeTotpCode('ab23-cd45-ef67'), 'AB23CD45EF67');
  assert.equal(isValidTotpOrRecoveryCode('123456'), true);
  assert.equal(isValidTotpOrRecoveryCode('AB23-CD45-EF67'), true);
  assert.equal(isValidTotpOrRecoveryCode('123'), false);

  await assert.rejects(
    () => verifyTraderTotp({ code: '123' }),
    /6-digit verification code/,
  );

  const verifyResult = await verifyTraderTotp(
    { broker_id: 'demo-broker', code: '654-321' },
    {
      requestFn: async (endpoint, init) => {
        assert.equal(endpoint, '/auth/2fa/verify');
        const body = JSON.parse(String(init?.body ?? '{}'));
        assert.equal(body.code, '654321');
        return new Response(
          JSON.stringify({ verified: true, enabled: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );
  assert.equal(verifyResult.verified, true);
  assert.equal(verifyResult.enabled, true);

  const recoveryVerifyResult = await verifyTraderTotp(
    { broker_id: 'demo-broker', code: 'ab23-cd45-ef67' },
    {
      requestFn: async (endpoint, init) => {
        assert.equal(endpoint, '/auth/2fa/verify');
        const body = JSON.parse(String(init?.body ?? '{}'));
        assert.equal(body.code, 'AB23CD45EF67');
        return new Response(
          JSON.stringify({ verified: true, enabled: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );
  assert.equal(recoveryVerifyResult.verified, true);

  const disableResult = await disableTraderTotp(
    { broker_id: 'demo-broker', code: 'wxyz-2345-abcd' },
    {
      requestFn: async (endpoint, init) => {
        assert.equal(endpoint, '/auth/2fa/disable');
        const body = JSON.parse(String(init?.body ?? '{}'));
        assert.equal(body.code, 'WXYZ2345ABCD');
        return new Response(
          JSON.stringify({ disabled: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );
  assert.equal(disableResult.disabled, true);
});

test('per-account totpEnabled persistence and 404 not_found detection work cleanly', async () => {
  const backing = new Map<string, string>();
  const memoryStorage: TotpStatusStorage = {
    getItem: async (key) => backing.get(key) ?? null,
    setItem: async (key, value) => {
      backing.set(key, value);
    },
    removeItem: async (key) => {
      backing.delete(key);
    },
  };

  assert.equal(buildTotpEnabledStorageKey({ brokerId: 'b1', accountLogin: '' }), null);

  await setPersistedTotpEnabled({ brokerId: 'broker-a', accountLogin: '9003' }, true, memoryStorage);
  assert.equal(await getPersistedTotpEnabled({ brokerId: 'broker-a', accountLogin: '9003' }, memoryStorage), true);
  assert.equal(await getPersistedTotpEnabled({ brokerId: 'broker-a', accountLogin: '9004' }, memoryStorage), false);

  await setPersistedTotpEnabled({ brokerId: 'broker-a', accountLogin: '9003' }, false, memoryStorage);
  assert.equal(await getPersistedTotpEnabled({ brokerId: 'broker-a', accountLogin: '9003' }, memoryStorage), false);

  await assert.rejects(
    () =>
      disableTraderTotp(
        { broker_id: 'demo-broker', code: '654321' },
        {
          requestFn: async () =>
            new Response(
              JSON.stringify({ error: 'not_found', message: '2FA not enrolled' }),
              { status: 404, headers: { 'Content-Type': 'application/json' } },
            ),
        },
      ),
    (err: unknown) => isTotpNotEnrolledError(err) === true,
  );
});

test('SecuritySettingsScreen wires 2FA enroll/verify/disable, recovery codes, persistence, and redacts secret', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/settings/SecuritySettingsScreen.tsx'),
    'utf8',
  );
  assert.match(source, /enrollTraderTotp\(/);
  assert.match(source, /verifyTraderTotp\(/);
  assert.match(source, /disableTraderTotp\(/);
  assert.match(source, /redactTotpEnrollSecrets\(\)/);
  assert.match(source, /getPersistedTotpEnabled\(/);
  assert.match(source, /setPersistedTotpEnabled\(/);
  assert.match(source, /isTotpNotEnrolledError\(/);
  assert.match(source, /isValidTotpOrRecoveryCode\(/);
  assert.match(source, /keyboardType="default"/);
  assert.doesNotMatch(source, /keyboardType="number-pad"/);
  assert.doesNotMatch(source, /\/auth\/2fa\/status/);
  assert.doesNotMatch(source, /console\.log\(.*secret/i);
});
