// ============================================================================
// FILE: src/services/pushRegistration.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Clean-room Push Notification Device Registration service:
//     - Defines `PushTokenAdapter` so native push SDKs (or test doubles) can
//       supply real OS push tokens without installing native packages here.
//     - Generates and persists a stable per-install `RTX_DEVICE_ID`.
//     - Registers the device token with `POST /api/v2/devices` via `apiClient`
//       (never hardcoding tokens and failing closed/skipping cleanly when
//       unauthenticated or when no push adapter is registered).
// ============================================================================

import { apiClient } from '../api/apiClient';
import { captureActiveBrokerSession } from '../state/activeBrokerSession';

export const RTX_DEVICE_ID_STORAGE_KEY = 'RTX_DEVICE_ID';

export type PushPlatform = 'ios' | 'android' | 'web' | 'unknown';
export type PushProvider = 'expo' | 'fcm' | 'apns' | 'custom';

export type PushTokenResult =
  | {
      available: true;
      token: string;
      provider: PushProvider;
      platform?: PushPlatform;
    }
  | {
      available: false;
      reason: 'native_push_adapter_not_registered' | 'permission_denied' | 'unavailable';
      message?: string;
    };

export interface PushTokenAdapter {
  readonly id: string;
  getPushToken(): Promise<PushTokenResult>;
}

export interface DeviceRegistrationStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export interface DeviceRegistrationPayload {
  device_id: string;
  push_token: string;
  platform: PushPlatform;
  provider: PushProvider;
  app_version?: string;
}

export interface DeviceRegistrationResponse {
  registered: boolean;
  device_id: string;
  message?: string;
}

export type RegisterPushDeviceResult =
  | {
      status: 'registered';
      deviceId: string;
      response: DeviceRegistrationResponse;
    }
  | {
      status: 'skipped';
      deviceId: string;
      reason:
        | 'unauthenticated'
        | 'native_push_adapter_not_registered'
        | 'permission_denied'
        | 'unavailable'
        | 'empty_token';
      message?: string;
    };

export type RegisterPushDeviceOptions = {
  signal?: AbortSignal;
  appVersion?: string;
  platform?: PushPlatform;
  storage?: DeviceRegistrationStorage;
  request?: (endpoint: string, init: RequestInit) => Promise<Response>;
  hasSession?: () => boolean;
};

const UNAVAILABLE_PUSH_ADAPTER: PushTokenAdapter = Object.freeze({
  id: 'unavailable',
  async getPushToken(): Promise<PushTokenResult> {
    return {
      available: false,
      reason: 'native_push_adapter_not_registered',
      message: 'Push notification token adapter is not registered on this build.',
    };
  },
});

let registeredAdapter: PushTokenAdapter = UNAVAILABLE_PUSH_ADAPTER;
const inFlightDeviceIdPromises = new WeakMap<object, Promise<string>>();

export function registerPushTokenAdapter(adapter: PushTokenAdapter | null): void {
  registeredAdapter = adapter ?? UNAVAILABLE_PUSH_ADAPTER;
}

export function getPushTokenAdapter(): PushTokenAdapter {
  return registeredAdapter;
}

const resolveCurrentPlatform = (): PushPlatform => {
  try {
    const rn = require('react-native') as { Platform?: { OS?: string } };
    const os = rn.Platform?.OS;
    if (os === 'ios' || os === 'android' || os === 'web') {
      return os;
    }
  } catch {
    // Non-React Native runtime (e.g., Node unit tests).
  }
  return 'unknown';
};

const resolveDefaultStorage = (): DeviceRegistrationStorage => {
  const mod = require('@react-native-async-storage/async-storage') as {
    default?: DeviceRegistrationStorage;
  };
  if (!mod.default) {
    throw new Error('AsyncStorage is unavailable in this environment.');
  }
  return mod.default;
};

/** Generates a random clean-room `RTX_DEVICE_ID` without deterministic/hardcoded values. */
export function generateRtxDeviceId(): string {
  const cryptoObj = globalThis.crypto as
    | { randomUUID?: () => string; getRandomValues?: (arr: Uint8Array) => Uint8Array }
    | undefined;

  if (typeof cryptoObj?.randomUUID === 'function') {
    return `rtx5-${cryptoObj.randomUUID()}`;
  }

  const bytes = new Uint8Array(16);
  if (typeof cryptoObj?.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }

  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `rtx5-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Reads or creates & persists the install-scoped `RTX_DEVICE_ID`. */
export async function getOrCreateRtxDeviceId(
  storage: DeviceRegistrationStorage = resolveDefaultStorage(),
): Promise<string> {
  const existingInFlight = inFlightDeviceIdPromises.get(storage);
  if (existingInFlight) {
    return existingInFlight;
  }

  const operation = (async () => {
    const existing = await storage.getItem(RTX_DEVICE_ID_STORAGE_KEY).catch(() => null);
    if (typeof existing === 'string' && existing.trim().length > 0) {
      return existing.trim();
    }

    const generated = generateRtxDeviceId();
    await storage.setItem(RTX_DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  })().finally(() => {
    inFlightDeviceIdPromises.delete(storage);
  });

  inFlightDeviceIdPromises.set(storage, operation);
  return operation;
}

/**
 * Registers the current device's push token with `POST /api/v2/devices`.
 * Skips cleanly when unauthenticated or when no push token adapter is available.
 */
export async function registerPushDevice(
  options: RegisterPushDeviceOptions = {},
): Promise<RegisterPushDeviceResult> {
  const storage = options.storage ?? resolveDefaultStorage();
  const deviceId = await getOrCreateRtxDeviceId(storage);

  const sessionReady = options.hasSession
    ? options.hasSession()
    : Boolean(captureActiveBrokerSession());
  if (!sessionReady) {
    return {
      status: 'skipped',
      deviceId,
      reason: 'unauthenticated',
      message: 'Sign in to register this device for push notifications.',
    };
  }

  const tokenResult = await registeredAdapter.getPushToken();
  if (!tokenResult.available) {
    return {
      status: 'skipped',
      deviceId,
      reason: tokenResult.reason,
      message: tokenResult.message,
    };
  }

  const normalizedToken = tokenResult.token.trim();
  if (!normalizedToken) {
    return {
      status: 'skipped',
      deviceId,
      reason: 'empty_token',
      message: 'Push token adapter returned an empty token.',
    };
  }

  const payload: DeviceRegistrationPayload = {
    device_id: deviceId,
    push_token: normalizedToken,
    platform: tokenResult.platform ?? options.platform ?? resolveCurrentPlatform(),
    provider: tokenResult.provider,
    ...(options.appVersion?.trim() ? { app_version: options.appVersion.trim() } : {}),
  };

  const requestFn = options.request ?? apiClient;
  const response = await requestFn('/devices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: options.signal,
  });

  const parsed = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    const serverMessage =
      (typeof parsed?.message === 'string' && parsed.message.trim())
      || (typeof parsed?.error === 'string' && parsed.error.trim())
      || 'Failed to register device for push notifications';
    throw new Error(`API Error ${response.status}: ${serverMessage}`);
  }

  return {
    status: 'registered',
    deviceId,
    response: {
      registered: parsed?.registered !== false,
      device_id:
        typeof parsed?.device_id === 'string' && parsed.device_id.trim()
          ? parsed.device_id.trim()
          : deviceId,
      ...(typeof parsed?.message === 'string' && parsed.message.trim()
        ? { message: parsed.message.trim() }
        : {}),
    },
  };
}
