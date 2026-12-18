// =============================================================================
// FILE: alertActionDispatch.ts
//
// Client-side action dispatcher for triggered price and time alerts:
//   - 'sound': expo-haptics impact + Web Audio PCM WAV tone synthesis when available
//   - 'notification': dynamic/safe expo-notifications local notification scheduling
//   - 'alert': invokes the screen's in-app alert banner callback
// =============================================================================

import { formatBackendPrice } from '../../../utils/backendPrice';
import { formatBrokerTime } from '../../../utils/brokerTime';
import type { AlertSound, MergedPriceAlert } from './alertParityModel';

function buildSineWavDataUri(freqHz: number, durationMs: number, secondFreqHz?: number): string {
  const sampleRate = 8000;
  const totalSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const dataSize = totalSamples;
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      bytes[offset + i] = text.charCodeAt(i);
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const half = Math.floor(totalSamples / 2);
  for (let i = 0; i < totalSamples; i += 1) {
    const hz = secondFreqHz && i >= half ? secondFreqHz : freqHz;
    const envelope = Math.min(1, i / 120, (totalSamples - i) / 120);
    const sample = Math.sin((2 * Math.PI * hz * i) / sampleRate) * 0.65 * envelope;
    bytes[44 + i] = Math.max(0, Math.min(255, Math.round(128 + sample * 127)));
  }

  if (typeof btoa !== 'function') {
    return 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export const ALERT_SOUND_DATA_URIS: Record<AlertSound, string> = {
  alert: buildSineWavDataUri(880, 180),
  chime: buildSineWavDataUri(1046, 220, 1318),
  ok: buildSineWavDataUri(660, 150),
  timeout: buildSineWavDataUri(440, 240, 330),
};

export interface InAppAlertBannerPayload {
  id: string;
  alertId: number;
  title: string;
  body: string;
  triggeredAt: number;
}

export interface AlertDispatchDeps {
  loadHaptics?: () => {
    ImpactFeedbackStyle?: Record<string, unknown>;
    impactAsync?: (style?: unknown) => Promise<void>;
  } | null;
  loadNotifications?: () => {
    scheduleNotificationAsync?: (request: {
      content: {
        title: string;
        body: string;
        sound?: boolean;
        data?: Record<string, unknown>;
      };
      trigger: null;
    }) => Promise<unknown>;
  } | null;
  createAudio?: (uri: string) => { volume?: number; play?: () => Promise<void> | void } | null;
  onInAppAlert?: (banner: InAppAlertBannerPayload) => void;
  nowMs?: () => number;
}

function defaultLoadHaptics() {
  try {
    // OTA safety for shipped Store binaries (Play Store #102 / App Store #43) that do not
    // statically link ExpoHaptics: probe optionally before requiring `expo-haptics`.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expoCore = require('expo-modules-core') as { requireOptionalNativeModule?: (name: string) => unknown } | undefined;
    if (
      typeof expoCore?.requireOptionalNativeModule === 'function' &&
      !expoCore.requireOptionalNativeModule('ExpoHaptics')
    ) {
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-haptics') as {
      ImpactFeedbackStyle?: Record<string, unknown>;
      impactAsync?: (style?: unknown) => Promise<void>;
    };
  } catch {
    return null;
  }
}

function defaultLoadNotifications() {
  try {
    // Skip evaluating `expo-notifications` in Expo Go (SDK 53+ warns on import while
    // keeping native stub modules registered); preserve full scheduling in bare/standalone builds.
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const constantsMod = require('expo-constants') as {
        default?: { executionEnvironment?: unknown; appOwnership?: unknown };
        executionEnvironment?: unknown;
        appOwnership?: unknown;
      } | undefined;
      const constantsRoot = constantsMod?.default ?? constantsMod;
      if (
        constantsRoot?.executionEnvironment === 'storeClient' ||
        constantsRoot?.appOwnership === 'expo'
      ) {
        return null;
      }
    } catch {
      // Ignore missing expo-constants in non-Expo test runtimes.
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expoCore = require('expo-modules-core') as { requireOptionalNativeModule?: (name: string) => unknown } | undefined;
    if (
      typeof expoCore?.requireOptionalNativeModule === 'function' &&
      (
        expoCore.requireOptionalNativeModule('ExpoGo') ||
        !expoCore.requireOptionalNativeModule('ExpoNotificationsHandlerModule') ||
        !expoCore.requireOptionalNativeModule('ExpoNotificationScheduler')
      )
    ) {
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-notifications') as {
      scheduleNotificationAsync?: (request: {
        content: { title: string; body: string; sound?: boolean; data?: Record<string, unknown> };
        trigger: null;
      }) => Promise<unknown>;
    };
    return mod && typeof mod.scheduleNotificationAsync === 'function' ? mod : null;
  } catch {
    return null;
  }
}

function defaultCreateAudio(uri: string) {
  try {
    const AudioCtor = (globalThis as { Audio?: new (src: string) => { volume?: number; play?: () => Promise<void> | void } }).Audio;
    if (typeof AudioCtor === 'function') {
      return new AudioCtor(uri);
    }
  } catch {
    // Audio playback unavailable in headless/native non-Web environments.
  }
  return null;
}

export function formatAlertTriggerDescription(alert: MergedPriceAlert): { title: string; body: string } {
  const title = alert.symbol ? `${alert.symbol} Alert Triggered` : 'Time Alert Triggered';
  let baseDetail: string;
  if (alert.source === 'time') {
    const formattedTime = alert.targetTimeMs ? formatBrokerTime(alert.targetTimeMs) : 'Scheduled time';
    baseDetail = alert.symbol ? `${alert.symbol} at ${formattedTime}` : `Scheduled time ${formattedTime}`;
  } else {
    const conditionText = alert.condition === 'above'
      ? 'above'
      : alert.condition === 'cross'
        ? 'crossed'
        : 'below';
    baseDetail = `${alert.symbol} ${conditionText} ${formatBackendPrice(alert.price)} (${alert.source.toUpperCase()})`;
  }
  const note = alert.message.trim();
  const body = note ? `${baseDetail} — ${note}` : baseDetail;
  return { title, body };
}

export function playAlertSoundCue(
  sound: AlertSound = 'alert',
  deps: Pick<AlertDispatchDeps, 'loadHaptics' | 'createAudio'> = {},
): void {
  try {
    const haptics = (deps.loadHaptics ?? defaultLoadHaptics)();
    if (haptics && typeof haptics.impactAsync === 'function') {
      const style = sound === 'alert'
        ? haptics.ImpactFeedbackStyle?.Heavy
        : sound === 'ok'
          ? haptics.ImpactFeedbackStyle?.Light
          : haptics.ImpactFeedbackStyle?.Medium;
      const result = haptics.impactAsync(style);
      if (result && typeof result.catch === 'function') {
        void result.catch(() => {});
      }
    }
  } catch {
    // Ignore haptic hardware/test failures.
  }

  try {
    const uri = ALERT_SOUND_DATA_URIS[sound] ?? ALERT_SOUND_DATA_URIS.alert;
    const audio = (deps.createAudio ?? defaultCreateAudio)(uri);
    if (audio) {
      audio.volume = 0.35;
      const playPromise = audio.play?.();
      if (playPromise && typeof (playPromise as Promise<void>).catch === 'function') {
        void (playPromise as Promise<void>).catch(() => {});
      }
    }
  } catch {
    // Ignore Web Audio unavailability.
  }
}

export function scheduleLocalAlertNotification(
  alert: MergedPriceAlert,
  deps: Pick<AlertDispatchDeps, 'loadNotifications'> = {},
): void {
  try {
    const notifications = (deps.loadNotifications ?? defaultLoadNotifications)();
    if (!notifications || typeof notifications.scheduleNotificationAsync !== 'function') {
      return;
    }
    const { title, body } = formatAlertTriggerDescription(alert);
    const pending = notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: true,
        data: { alertId: alert.id, symbol: alert.symbol, source: alert.source },
      },
      trigger: null,
    });
    if (pending && typeof pending.catch === 'function') {
      void pending.catch(() => {});
    }
  } catch {
    // Ignore notification scheduling failures in headless/unsupported environments.
  }
}

export function dispatchAlertTriggerAction(
  alert: MergedPriceAlert,
  deps: AlertDispatchDeps = {},
): void {
  const now = (deps.nowMs ?? Date.now)();
  if (alert.action === 'sound') {
    playAlertSoundCue(alert.sound, deps);
    return;
  }
  if (alert.action === 'notification') {
    scheduleLocalAlertNotification(alert, deps);
    return;
  }
  if (alert.action === 'alert') {
    const { title, body } = formatAlertTriggerDescription(alert);
    deps.onInAppAlert?.({
      id: `${alert.id}:${now}:${alert.iterationCount}`,
      alertId: alert.id,
      title,
      body,
      triggeredAt: now,
    });
  }
}
