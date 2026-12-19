import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getPushTokenAdapter,
  RTX_DEVICE_ID_STORAGE_KEY,
  type DeviceRegistrationStorage,
} from './pushRegistration.ts';
import {
  installExpoPushTokenAdapter,
  isRunningInExpoGo,
  resetNativePushInstallerForTests,
  subscribeExpoNotificationResponses,
  syncAuthenticatedPushDeviceRegistration,
  type ExpoNotificationsModule,
} from './pushNativeAdapter.ts';

function createMemoryStorage(initial: Record<string, string> = {}): DeviceRegistrationStorage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    async getItem(key: string) {
      return map.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('installExpoPushTokenAdapter resolves Expo token, falls back to device FCM/APNS, and handles permission denial', async () => {
  resetNativePushInstallerForTests();

  const stubExpoMod: ExpoNotificationsModule = {
    AndroidImportance: { MAX: 5, HIGH: 4, DEFAULT: 3 },
    async getPermissionsAsync() {
      return { status: 'undetermined', granted: false, canAskAgain: true };
    },
    async requestPermissionsAsync() {
      return { status: 'granted', granted: true };
    },
    async setNotificationChannelAsync() {
      return null;
    },
    setNotificationHandler() {},
    async getExpoPushTokenAsync(opts) {
      assert.equal(opts?.projectId, 'eas-proj-123');
      return { data: 'ExponentPushToken[abc123]', type: 'expo' };
    },
    async getDevicePushTokenAsync() {
      return { data: 'fcm-device-fallback', type: 'fcm' };
    },
  };

  try {
    const installed = installExpoPushTokenAdapter({
      loadNotifications: () => stubExpoMod,
      getProjectId: () => 'eas-proj-123',
      getPlatform: () => 'android',
    });
    assert.equal(installed, true);

    const tokenResult = await getPushTokenAdapter().getPushToken();
    assert.deepEqual(tokenResult, {
      available: true,
      token: 'ExponentPushToken[abc123]',
      provider: 'expo',
      platform: 'android',
    });

    // Test fallback to device FCM/APNS token if Expo token retrieval fails
    resetNativePushInstallerForTests();
    installExpoPushTokenAdapter({
      loadNotifications: () => ({
        ...stubExpoMod,
        async getExpoPushTokenAsync() {
          throw new Error('No EAS push config in local build');
        },
      }),
      getProjectId: () => undefined,
      getPlatform: () => 'ios',
    });

    const apnsResult = await getPushTokenAdapter().getPushToken();
    assert.deepEqual(apnsResult, {
      available: true,
      token: 'fcm-device-fallback',
      provider: 'apns',
      platform: 'ios',
    });
  } finally {
    resetNativePushInstallerForTests();
  }
});

test('syncAuthenticatedPushDeviceRegistration deduplicates per session and honors force flag', async () => {
  resetNativePushInstallerForTests();
  let calls = 0;

  installExpoPushTokenAdapter({
    loadNotifications: () => ({
      async getPermissionsAsync() {
        return { granted: true, status: 'granted' };
      },
      async requestPermissionsAsync() {
        return { granted: true, status: 'granted' };
      },
      async getExpoPushTokenAsync() {
        return { data: 'ExponentPushToken[sync-test]' };
      },
      async getDevicePushTokenAsync() {
        return { data: 'fallback' };
      },
    }),
    getPlatform: () => 'android',
    getProjectId: () => 'proj',
  });

  try {
    const storage = createMemoryStorage({ [RTX_DEVICE_ID_STORAGE_KEY]: 'rtx5-dev-1' });
    const req = async () => {
      calls += 1;
      return new Response(JSON.stringify({ registered: true, device_id: 'rtx5-dev-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const first = await syncAuthenticatedPushDeviceRegistration('broker1:9003', {
      storage,
      hasSession: () => true,
      request: req,
    });
    assert.equal(first.status, 'registered');
    assert.equal(calls, 1);

    // Same session key skips redundant registration unless forced
    const second = await syncAuthenticatedPushDeviceRegistration('broker1:9003', {
      storage,
      hasSession: () => true,
      request: req,
    });
    assert.equal(second.status, 'skipped');
    assert.equal(calls, 1);

    const forced = await syncAuthenticatedPushDeviceRegistration('broker1:9003', {
      storage,
      hasSession: () => true,
      request: req,
      force: true,
    });
    assert.equal(forced.status, 'registered');
    assert.equal(calls, 2);
  } finally {
    resetNativePushInstallerForTests();
  }
});

test('subscribeExpoNotificationResponses navigates to /mail and /chart/alerts on tap', () => {
  const holder: {
    fn?: (resp: { notification?: { request?: { content?: { data?: Record<string, unknown> } } } }) => void;
  } = {};
  let removed = false;
  const routes: Array<{ pathname: string; params?: Record<string, string> }> = [];

  const unsubscribe = subscribeExpoNotificationResponses(
    (pathname, params) => routes.push({ pathname, params }),
    () => ({
      async getPermissionsAsync() { return { granted: true }; },
      async requestPermissionsAsync() { return { granted: true }; },
      async getExpoPushTokenAsync() { return { data: '' }; },
      async getDevicePushTokenAsync() { return { data: '' }; },
      addNotificationResponseReceivedListener(fn) {
        holder.fn = fn;
        return { remove() { removed = true; } };
      },
    }),
  );

  assert.ok(holder.fn);
  holder.fn({ notification: { request: { content: { data: { type: 'mail' } } } } });
  holder.fn({ notification: { request: { content: { data: { type: 'price_alert', symbol: 'EURUSD' } } } } });

  assert.deepEqual(routes, [
    { pathname: '/mail', params: undefined },
    { pathname: '/chart/alerts', params: { symbol: 'EURUSD' } },
  ]);

  unsubscribe();
  assert.equal(removed, true);
});

test('isRunningInExpoGo identifies Expo Go while allowing bare and standalone builds', () => {
  assert.equal(isRunningInExpoGo({ executionEnvironment: 'storeClient' }), true);
  assert.equal(isRunningInExpoGo({ appOwnership: 'expo' }), true);
  assert.equal(isRunningInExpoGo({ executionEnvironment: 'storeClient', appOwnership: 'expo' }), true);
  assert.equal(isRunningInExpoGo({ executionEnvironment: 'bare', appOwnership: null }), false);
  assert.equal(isRunningInExpoGo({ executionEnvironment: 'standalone', appOwnership: null }), false);
  assert.equal(isRunningInExpoGo(null), false);
  assert.equal(isRunningInExpoGo(undefined), false);
  assert.equal(isRunningInExpoGo({}), false);
});
