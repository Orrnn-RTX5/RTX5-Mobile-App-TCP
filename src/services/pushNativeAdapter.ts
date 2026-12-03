// ============================================================================
// FILE: src/services/pushNativeAdapter.ts
// ============================================================================
// Bridges `pushRegistration.ts` to `expo-notifications` + `expo-constants` and
// manages notification display behavior and authenticated device registration.
// ============================================================================

import {
  registerPushDevice,
  registerPushTokenAdapter,
  type PushProvider,
  type PushTokenAdapter,
  type PushTokenResult,
  type RegisterPushDeviceOptions,
  type RegisterPushDeviceResult,
} from './pushRegistration';

export interface ExpoNotificationsModule {
  AndroidImportance?: {
    MAX?: number;
    HIGH?: number;
    DEFAULT?: number;
  };
  getPermissionsAsync(): Promise<{ status?: string; granted?: boolean; canAskAgain?: boolean }>;
  requestPermissionsAsync(): Promise<{ status?: string; granted?: boolean; canAskAgain?: boolean }>;
  getExpoPushTokenAsync(options?: { projectId?: string }): Promise<{ data?: string; type?: string }>;
  getDevicePushTokenAsync(): Promise<{ data?: unknown; type?: string }>;
  setNotificationChannelAsync?(
    channelId: string,
    channel: {
      name: string;
      importance: number;
      vibrationPattern?: number[];
      lightColor?: string;
    },
  ): Promise<unknown>;
  setNotificationHandler?(handler: {
    handleNotification: () => Promise<{
      shouldShowAlert: boolean;
      shouldPlaySound: boolean;
      shouldSetBadge: boolean;
      shouldShowBanner?: boolean;
      shouldShowList?: boolean;
    }>;
  }): void;
  addNotificationResponseReceivedListener?(
    listener: (response: {
      notification?: {
        request?: {
          content?: {
            data?: Record<string, unknown>;
          };
        };
      };
    }) => void,
  ): { remove?: () => void };
}

export interface PushAdapterEnvironmentDeps {
  loadNotifications?: () => ExpoNotificationsModule | null;
  getProjectId?: () => string | undefined;
  getPlatform?: () => 'ios' | 'android' | 'web';
}

const defaultLoadNotifications = (): ExpoNotificationsModule | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-notifications') as ExpoNotificationsModule | undefined;
    if (
      mod &&
      typeof mod.getPermissionsAsync === 'function' &&
      typeof mod.requestPermissionsAsync === 'function'
    ) {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
};

const defaultGetProjectId = (): string | undefined => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const constantsMod = require('expo-constants') as {
      default?: {
        expoConfig?: { extra?: { eas?: { projectId?: unknown } } };
        easConfig?: { projectId?: unknown };
      };
      expoConfig?: { extra?: { eas?: { projectId?: unknown } } };
      easConfig?: { projectId?: unknown };
    };
    const root = constantsMod?.default ?? constantsMod;
    const raw =
      root?.expoConfig?.extra?.eas?.projectId ??
      root?.easConfig?.projectId;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  } catch {
    return undefined;
  }
};

const defaultGetPlatform = (): 'ios' | 'android' | 'web' => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } };
    const os = rn?.Platform?.OS;
    if (os === 'ios' || os === 'android') {
      return os;
    }
  } catch {
    // Non-RN test environment falls through to web
  }
  return 'web';
};

function isPermissionGranted(statusResult: { status?: string; granted?: boolean } | null | undefined): boolean {
  if (!statusResult) return false;
  return statusResult.granted === true || statusResult.status === 'granted';
}

export function createExpoPushTokenAdapter(deps: PushAdapterEnvironmentDeps = {}): PushTokenAdapter | null {
  const loadNotifications = deps.loadNotifications ?? defaultLoadNotifications;
  const getProjectId = deps.getProjectId ?? defaultGetProjectId;
  const getPlatform = deps.getPlatform ?? defaultGetPlatform;

  const notifications = loadNotifications();
  if (!notifications) {
    return null;
  }

  return {
    id: 'expo-notifications',

    async getPushToken(): Promise<PushTokenResult> {
      const platform = getPlatform();
      if (platform === 'web') {
        return {
          available: false,
          reason: 'unavailable',
          message: 'Push notifications are not supported on web.',
        };
      }

      try {
        if (platform === 'android' && typeof notifications.setNotificationChannelAsync === 'function') {
          const importance = notifications.AndroidImportance?.HIGH ?? notifications.AndroidImportance?.MAX ?? 4;
          await notifications.setNotificationChannelAsync('default', {
            name: 'Trading & Account Alerts',
            importance,
            vibrationPattern: [0, 250, 250, 250],
            lightColor: '#347DFF',
          }).catch(() => {});
        }

        let permissions = await notifications.getPermissionsAsync();
        if (!isPermissionGranted(permissions)) {
          if (permissions.canAskAgain === false) {
            return {
              available: false,
              reason: 'permission_denied',
              message: 'Notification permissions denied.',
            };
          }
          permissions = await notifications.requestPermissionsAsync();
        }

        if (!isPermissionGranted(permissions)) {
          return {
            available: false,
            reason: 'permission_denied',
            message: 'Notification permissions denied.',
          };
        }

        const projectId = getProjectId();
        if (typeof notifications.getExpoPushTokenAsync === 'function') {
          try {
            const expoToken = await notifications.getExpoPushTokenAsync(
              projectId ? { projectId } : undefined,
            );
            if (typeof expoToken?.data === 'string' && expoToken.data.trim()) {
              return {
                available: true,
                token: expoToken.data.trim(),
                provider: 'expo',
                platform,
              };
            }
          } catch {
            // Fallback to native FCM/APNS device push token when EAS project credentials aren't configured locally.
          }
        }

        if (typeof notifications.getDevicePushTokenAsync === 'function') {
          const deviceToken = await notifications.getDevicePushTokenAsync();
          const rawData = typeof deviceToken?.data === 'string' ? deviceToken.data.trim() : '';
          if (rawData) {
            const provider: PushProvider = platform === 'ios' ? 'apns' : 'fcm';
            return {
              available: true,
              token: rawData,
              provider,
              platform,
            };
          }
        }

        return {
          available: false,
          reason: 'unavailable',
          message: 'Device push token unavailable.',
        };
      } catch (error) {
        return {
          available: false,
          reason: 'unavailable',
          message: error instanceof Error && error.message ? error.message : 'Push token lookup failed.',
        };
      }
    },
  };
}

let nativePushInstalled = false;
let foregroundHandlerConfigured = false;
const syncedSessionKeys = new Set<string>();
const inFlightSyncBySessionKey = new Map<string, Promise<RegisterPushDeviceResult>>();

export function installExpoPushTokenAdapter(deps: PushAdapterEnvironmentDeps = {}): boolean {
  if (nativePushInstalled) {
    return true;
  }
  const loadNotifications = deps.loadNotifications ?? defaultLoadNotifications;
  const notifications = loadNotifications();
  const adapter = createExpoPushTokenAdapter({ ...deps, loadNotifications: () => notifications });
  if (!adapter || !notifications) {
    return false;
  }

  registerPushTokenAdapter(adapter);
  if (!foregroundHandlerConfigured && typeof notifications.setNotificationHandler === 'function') {
    notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
    foregroundHandlerConfigured = true;
  }

  nativePushInstalled = true;
  return true;
}

export function subscribeExpoNotificationResponses(
  onNavigate: (pathname: string, params?: Record<string, string>) => void,
  loadNotifications: () => ExpoNotificationsModule | null = defaultLoadNotifications,
): () => void {
  const notifications = loadNotifications();
  if (!notifications || typeof notifications.addNotificationResponseReceivedListener !== 'function') {
    return () => {};
  }

  const subscription = notifications.addNotificationResponseReceivedListener((response) => {
    const data = response?.notification?.request?.content?.data;
    if (!data || typeof data !== 'object') {
      return;
    }
    const route = typeof data.route === 'string' ? data.route.trim() : '';
    const kind = typeof data.type === 'string' ? data.type.trim().toLowerCase() : '';
    const symbol = typeof data.symbol === 'string' ? data.symbol.trim() : '';

    if (route === '/mail' || kind === 'mail' || kind === 'mailbox') {
      onNavigate('/mail');
      return;
    }
    if (route === '/chart/alerts' || kind === 'price_alert' || kind === 'alert') {
      onNavigate('/chart/alerts', symbol ? { symbol } : undefined);
      return;
    }
    if (route && route.startsWith('/')) {
      onNavigate(route, symbol ? { symbol } : undefined);
    }
  });

  return () => {
    subscription?.remove?.();
  };
}

/**
 * Registers the current device push token once per `(sessionKey)` while signed in.
 * Passing `force = true` bypasses the session deduplication cache (used on manual Security retry).
 */
export type SyncAuthenticatedPushResult =
  | RegisterPushDeviceResult
  | { status: 'skipped'; deviceId: string; reason: 'already_registered_for_session' };

export async function syncAuthenticatedPushDeviceRegistration(
  sessionKey: string,
  options: RegisterPushDeviceOptions & { force?: boolean } = {},
): Promise<SyncAuthenticatedPushResult> {
  const trimmedKey = sessionKey.trim();
  if (!trimmedKey) {
    return { status: 'skipped', deviceId: '', reason: 'unauthenticated' };
  }
  if (!options.force && syncedSessionKeys.has(trimmedKey)) {
    const existing = inFlightSyncBySessionKey.get(trimmedKey);
    if (existing) {
      return existing;
    }
    return { status: 'skipped', deviceId: '', reason: 'already_registered_for_session' };
  }

  const existingInFlight = inFlightSyncBySessionKey.get(trimmedKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const promise = registerPushDevice(options)
    .then((result) => {
      if (result.status === 'registered') {
        syncedSessionKeys.add(trimmedKey);
      }
      return result;
    })
    .finally(() => {
      inFlightSyncBySessionKey.delete(trimmedKey);
    });

  inFlightSyncBySessionKey.set(trimmedKey, promise);
  return promise;
}

export function resetNativePushInstallerForTests(): void {
  nativePushInstalled = false;
  foregroundHandlerConfigured = false;
  syncedSessionKeys.clear();
  inFlightSyncBySessionKey.clear();
  registerPushTokenAdapter(null);
}
