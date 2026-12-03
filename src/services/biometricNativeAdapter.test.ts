import assert from 'node:assert/strict';
import test from 'node:test';

import {
  authenticateWithBiometrics,
  checkBiometricAvailability,
  getBiometricAuthAdapter,
} from './biometricAuth.ts';
import {
  installExpoBiometricAdapter,
  resetNativeBiometricInstallerForTests,
  type ExpoLocalAuthenticationModule,
} from './biometricNativeAdapter.ts';
import {
  BIOMETRIC_RELOCK_GRACE_MS,
  shouldInitialLockOnLaunch,
  shouldRelockOnAppStateReturn,
} from './biometricLockPolicy.ts';

test('installExpoBiometricAdapter maps native hardware, enrolled state, types, and auth errors', async () => {
  resetNativeBiometricInstallerForTests();

  const stubMod: ExpoLocalAuthenticationModule = {
    AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
    async hasHardwareAsync() {
      return true;
    },
    async isEnrolledAsync() {
      return true;
    },
    async supportedAuthenticationTypesAsync() {
      return [2, 1, 2];
    },
    async authenticateAsync(options) {
      if (options?.promptMessage === 'Cancel Case') {
        return { success: false, error: 'user_cancel' };
      }
      if (options?.promptMessage === 'Lockout Case') {
        return { success: false, error: 'lockout' };
      }
      return { success: true };
    },
  };

  try {
    assert.equal(installExpoBiometricAdapter(() => stubMod), true);
    assert.equal(getBiometricAuthAdapter().id, 'expo-local-authentication');

    const availability = await checkBiometricAvailability();
    assert.deepEqual(availability, {
      available: true,
      enrolled: true,
      supportedTypes: ['facial', 'fingerprint'],
    });

    assert.deepEqual(
      await authenticateWithBiometrics({ promptMessage: 'Unlock RTX5' }),
      { success: true },
    );

    const cancelled = await authenticateWithBiometrics({ promptMessage: 'Cancel Case' });
    assert.equal(cancelled.success, false);
    if (!cancelled.success) assert.equal(cancelled.error, 'cancelled');

    const lockedOut = await authenticateWithBiometrics({ promptMessage: 'Lockout Case' });
    assert.equal(lockedOut.success, false);
    if (!lockedOut.success) assert.equal(lockedOut.error, 'lockout');
  } finally {
    resetNativeBiometricInstallerForTests();
  }
});

test('biometricLockPolicy ignores iOS inactive flicker and only relocks after true background grace window', () => {
  assert.equal(shouldInitialLockOnLaunch(true, true), true);
  assert.equal(shouldInitialLockOnLaunch(true, false), false);
  assert.equal(shouldInitialLockOnLaunch(false, true), false);

  // iOS Face ID popup briefly puts app into 'inactive' then 'active' -> must NOT re-lock
  assert.equal(
    shouldRelockOnAppStateReturn({
      biometricLockEnabled: true,
      isLoggedIn: true,
      prevAppState: 'inactive',
      nextAppState: 'active',
      unlockInProgress: false,
      backgroundedAtMs: 1_000,
      nowMs: 10_000,
    }),
    false,
  );

  // Active unlock prompt -> never re-lock
  assert.equal(
    shouldRelockOnAppStateReturn({
      biometricLockEnabled: true,
      isLoggedIn: true,
      prevAppState: 'background',
      nextAppState: 'active',
      unlockInProgress: true,
      backgroundedAtMs: 1_000,
      nowMs: 10_000,
    }),
    false,
  );

  // Brief switch shorter than grace window -> no re-lock
  assert.equal(
    shouldRelockOnAppStateReturn({
      biometricLockEnabled: true,
      isLoggedIn: true,
      prevAppState: 'background',
      nextAppState: 'active',
      unlockInProgress: false,
      backgroundedAtMs: 1_000,
      nowMs: 1_000 + BIOMETRIC_RELOCK_GRACE_MS - 100,
    }),
    false,
  );

  // Genuine background >= grace window -> re-lock
  assert.equal(
    shouldRelockOnAppStateReturn({
      biometricLockEnabled: true,
      isLoggedIn: true,
      prevAppState: 'background',
      nextAppState: 'active',
      unlockInProgress: false,
      backgroundedAtMs: 1_000,
      nowMs: 1_000 + BIOMETRIC_RELOCK_GRACE_MS,
    }),
    true,
  );
});
