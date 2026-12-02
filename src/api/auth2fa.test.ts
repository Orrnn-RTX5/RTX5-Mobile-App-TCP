import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  disableTraderTotp,
  enrollTraderTotp,
  redactTotpEnrollSecrets,
  sanitizeTotpCode,
  verifyTraderTotp,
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
            recovery_codes: ['CODE-1111', 'CODE-2222'],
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

  const disableResult = await disableTraderTotp(
    { broker_id: 'demo-broker', code: '654321' },
    {
      requestFn: async (endpoint) => {
        assert.equal(endpoint, '/auth/2fa/disable');
        return new Response(
          JSON.stringify({ disabled: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );
  assert.equal(disableResult.disabled, true);
});

test('SecuritySettingsScreen wires 2FA enroll/verify/disable and redacts secret after setup', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/settings/SecuritySettingsScreen.tsx'),
    'utf8',
  );
  assert.match(source, /enrollTraderTotp\(/);
  assert.match(source, /verifyTraderTotp\(/);
  assert.match(source, /disableTraderTotp\(/);
  assert.match(source, /redactTotpEnrollSecrets\(\)/);
  assert.doesNotMatch(source, /console\.log\(.*secret/i);
});
