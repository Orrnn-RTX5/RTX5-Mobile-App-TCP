import assert from 'node:assert/strict';
import test from 'node:test';

import {
  generateRtxDeviceId,
  getOrCreateRtxDeviceId,
  getPushTokenAdapter,
  registerPushDevice,
  registerPushTokenAdapter,
  RTX_DEVICE_ID_STORAGE_KEY,
  type DeviceRegistrationStorage,
  type PushTokenAdapter,
} from './pushRegistration';

function createMemoryStorage(initial: Record<string, string> = {}): DeviceRegistrationStorage & { map: Map<string, string> } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    async getItem(key: string) {
      return map.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('generateRtxDeviceId produces unique non-empty device identifiers', () => {
  const first = generateRtxDeviceId();
  const second = generateRtxDeviceId();
  assert.ok(first.startsWith('rtx5-'));
  assert.ok(second.startsWith('rtx5-'));
  assert.notEqual(first, second);
});

test('getOrCreateRtxDeviceId persists and reuses RTX_DEVICE_ID across calls', async () => {
  const storage = createMemoryStorage();
  const [a, b] = await Promise.all([
    getOrCreateRtxDeviceId(storage),
    getOrCreateRtxDeviceId(storage),
  ]);
  assert.equal(a, b);
  assert.equal(storage.map.get(RTX_DEVICE_ID_STORAGE_KEY), a);

  const c = await getOrCreateRtxDeviceId(storage);
  assert.equal(c, a);
});

test('registerPushDevice skips cleanly when unauthenticated or when no push adapter is registered', async () => {
  registerPushTokenAdapter(null);
  assert.equal(getPushTokenAdapter().id, 'unavailable');

  const storage = createMemoryStorage();
  const unauthenticated = await registerPushDevice({
    storage,
    hasSession: () => false,
  });
  assert.equal(unauthenticated.status, 'skipped');
  if (unauthenticated.status === 'skipped') {
    assert.equal(unauthenticated.reason, 'unauthenticated');
  }

  const noAdapter = await registerPushDevice({
    storage,
    hasSession: () => true,
  });
  assert.equal(noAdapter.status, 'skipped');
  if (noAdapter.status === 'skipped') {
    assert.equal(noAdapter.reason, 'native_push_adapter_not_registered');
  }
});

test('registerPushDevice posts RTX_DEVICE_ID and token to /devices when adapter and session exist', async () => {
  const storage = createMemoryStorage({ [RTX_DEVICE_ID_STORAGE_KEY]: 'rtx5-existing-device-id' });
  const requests: Array<{ endpoint: string; method?: string; body?: string }> = [];

  const mockAdapter: PushTokenAdapter = {
    id: 'mock-push',
    async getPushToken() {
      return {
        available: true,
        token: 'fcm-token-sample-xyz',
        provider: 'fcm',
        platform: 'android',
      };
    },
  };

  registerPushTokenAdapter(mockAdapter);
  try {
    const result = await registerPushDevice({
      storage,
      hasSession: () => true,
      appVersion: '1.1.85',
      request: async (endpoint, init) => {
        requests.push({
          endpoint,
          method: init.method,
          body: typeof init.body === 'string' ? init.body : undefined,
        });
        return new Response(
          JSON.stringify({ registered: true, device_id: 'rtx5-existing-device-id', message: 'ok' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    assert.equal(result.status, 'registered');
    if (result.status === 'registered') {
      assert.equal(result.deviceId, 'rtx5-existing-device-id');
      assert.equal(result.response.registered, true);
    }
    assert.equal(requests.length, 1);
    assert.equal(requests[0].endpoint, '/devices');
    assert.equal(requests[0].method, 'POST');
    assert.deepEqual(JSON.parse(requests[0].body!), {
      device_id: 'rtx5-existing-device-id',
      push_token: 'fcm-token-sample-xyz',
      platform: 'android',
      provider: 'fcm',
      app_version: '1.1.85',
    });
  } finally {
    registerPushTokenAdapter(null);
  }
});
