import assert from 'node:assert/strict';
import test from 'node:test';
import {
  authenticateWithBiometrics,
  checkBiometricAvailability,
  getBiometricAuthAdapter,
  registerBiometricAuthAdapter,
  type BiometricAuthAdapter,
} from './biometricAuth.ts';

test('biometricAuth returns clean unavailable result when expo-local-authentication is not installed', async () => {
  registerBiometricAuthAdapter(null);
  assert.equal(getBiometricAuthAdapter().id, 'unavailable');

  const availability = await checkBiometricAvailability();
  assert.deepEqual(availability, {
    available: false,
    enrolled: false,
    supportedTypes: [],
    reason: 'expo_local_authentication_not_installed',
  });

  const result = await authenticateWithBiometrics({ promptMessage: 'Unlock RTX5' });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.error, 'not_available');
  }
});

test('biometricAuth delegates to a registered native/test adapter', async () => {
  const mockAdapter: BiometricAuthAdapter = {
    id: 'mock-native',
    async getAvailability() {
      return {
        available: true,
        enrolled: true,
        supportedTypes: ['facial'],
      };
    },
    async authenticate(options) {
      assert.equal(options.promptMessage, 'Unlock RTX5');
      return { success: true };
    },
  };

  registerBiometricAuthAdapter(mockAdapter);
  try {
    const availability = await checkBiometricAvailability();
    assert.equal(availability.available, true);
    assert.deepEqual(availability.supportedTypes, ['facial']);

    const result = await authenticateWithBiometrics({ promptMessage: 'Unlock RTX5' });
    assert.deepEqual(result, { success: true });
  } finally {
    registerBiometricAuthAdapter(null);
  }
});
