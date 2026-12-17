// Small touch feedback and confirmation sound helpers.
// Everything here is optional: if the native touch module or any sound
// player is missing, the helpers quietly do nothing instead of crashing.
// This keeps the file safe to load in plain Node and in tests.

import {
  isDeviceSilent,
  isTradeSoundsEnabled,
  playTradeSound,
  wasTradeSoundRecentlyPlayed,
} from '../../../services/tradeSoundEngine';

// Picks up the native touch feedback module only when it is actually present.
// The lookup happens lazily on each call so loading this file never fails.
function getNativeHaptics(): {
  impactAsync?: (style?: unknown) => unknown;
  notificationAsync?: (type?: unknown) => unknown;
  ImpactFeedbackStyle?: { Light?: unknown; Medium?: unknown; Heavy?: unknown };
  NotificationFeedbackType?: { Success?: unknown; Warning?: unknown; Error?: unknown };
} | null {
  try {
    const fromGlobal =
      (globalThis as any)?.expo?.modules?.ExpoHaptics ??
      (globalThis as any)?.ExpoHaptics;
    if (fromGlobal) return fromGlobal;
  } catch {
    // Ignore and try the other lookup below.
  }
  try {
    const core = require('expo-modules-core');
    const mod = core?.requireOptionalNativeModule?.('ExpoHaptics');
    if (mod) return mod;
  } catch {
    // Native module is not available in this environment.
  }
  return null;
}

// Tiny synthesized click sound encoded as a data URI, used only when a
// browser-style Audio player happens to be available on globalThis.
function buildClickDataUri(frequency: number): string {
  const sampleRate = 22050;
  const durationSeconds = 0.09;
  const sampleCount = Math.floor(sampleRate * durationSeconds);
  const bytesPerSample = 2;
  const dataSize = sampleCount * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < sampleCount; i += 1) {
    const t = i / sampleRate;
    const envelope = Math.exp(-t * 30);
    const sample = Math.sin(2 * Math.PI * frequency * t) * envelope * 0.5;
    view.setInt16(44 + i * bytesPerSample, Math.floor(sample * 32767), true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

// Shortest feedback tap, for plain button presses.
export function triggerLightHaptic(): void {
  try {
    const native = getNativeHaptics();
    if (!native) return;
    const style = native.ImpactFeedbackStyle?.Light;
    const maybePromise = native.impactAsync?.(style);
    if (maybePromise && typeof (maybePromise as any).catch === 'function') {
      (maybePromise as any).catch(() => undefined);
    }
  } catch {
    // Touch feedback is best-effort only.
  }
}

// Stronger feedback used when something needs attention.
export function triggerWarningHaptic(): void {
  try {
    const native = getNativeHaptics();
    if (!native) return;
    const type = native.NotificationFeedbackType?.Warning;
    let maybePromise: unknown;
    if (native.notificationAsync) {
      maybePromise = native.notificationAsync(type);
    } else if (native.impactAsync) {
      maybePromise = native.impactAsync(native.ImpactFeedbackStyle?.Heavy);
    }
    if (maybePromise && typeof (maybePromise as any).catch === 'function') {
      (maybePromise as any).catch(() => undefined);
    }
  } catch {
    // Touch feedback is best-effort only.
  }
}

// Confirmation feedback used after a successful action.
export function triggerSuccessHaptic(): void {
  try {
    const native = getNativeHaptics();
    if (!native) return;
    const type = native.NotificationFeedbackType?.Success;
    let maybePromise: unknown;
    if (native.notificationAsync) {
      maybePromise = native.notificationAsync(type);
    } else if (native.impactAsync) {
      maybePromise = native.impactAsync(native.ImpactFeedbackStyle?.Medium);
    }
    if (maybePromise && typeof (maybePromise as any).catch === 'function') {
      (maybePromise as any).catch(() => undefined);
    }
  } catch {
    // Touch feedback is best-effort only.
  }
}

// Plays confirmation haptic + delegates to the cross-platform trade sound
// engine unless the underlying market order / position close already played
// its canonical Buy / Sell / Close chime within the last 450 ms.
export function playTradeExecutionSound(side: 'BUY' | 'SELL'): void {
  try {
    if (!isTradeSoundsEnabled() || isDeviceSilent()) {
      return;
    }
    triggerSuccessHaptic();
    if (wasTradeSoundRecentlyPlayed(450)) {
      return;
    }
    const kind = side === 'SELL' ? 'sell' : 'buy';
    if (playTradeSound(kind, { triggerHaptic: false })) {
      return;
    }
    const AudioCtor = (globalThis as any)?.Audio;
    if (typeof AudioCtor !== 'function') return;
    const frequency = side === 'BUY' ? 880 : 587;
    const player = new AudioCtor(buildClickDataUri(frequency));
    const maybePromise = player?.play?.();
    if (maybePromise && typeof maybePromise.catch === 'function') {
      maybePromise.catch(() => undefined);
    }
  } catch {
    // Sound is best-effort only.
  }
}
