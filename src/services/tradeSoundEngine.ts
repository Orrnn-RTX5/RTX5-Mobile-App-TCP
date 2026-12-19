// =============================================================================
// FILE: src/services/tradeSoundEngine.ts
//
// Central, pure-JS trade execution sound dispatcher for Buy, Sell, and Close
// Trade confirmations across Android, iOS, and Web.
//
// Design properties:
//   - Zero top-level React Native imports: 100% safe to import in Node unit
//     tests and pure API modules (`placeMarketOrder.ts`, `positions/index.ts`,
//     `positions/closeBy.ts`).
//   - Deduplicates by explicit `dedupeKey` (2 s window), coalesces rapid bursts,
//     and supports batch-scoped suppression (`beginTradeSoundBatch`) so a
//     sequential bulk close across 20 positions plays strictly 1 settlement chime
//     regardless of how long the broker round-trips take.
//   - Queues sounds briefly (2.5 s TTL) if a trade completes while the hidden
//     native `<TradeSoundHost />` WebView is waking up, then flushes instantly
//     once `SOUND_READY` arrives.
//   - Syncs crisp optional native haptics (`ExpoHaptics` when statically linked)
//     and falls back cleanly to browser `Audio` on Web.
// =============================================================================

import { buildTradeSoundDataUri, type TradeSoundKind } from './tradeSoundWav';

export type { TradeSoundKind } from './tradeSoundWav';

export interface TradeSoundHostController {
  readonly isReady: () => boolean;
  readonly play: (kind: TradeSoundKind) => void;
}

export interface PlayTradeSoundOptions {
  /** Optional unique id (client_order_id / ticket) preventing duplicate playback. */
  readonly dedupeKey?: string | number | null;
  /** Whether to also trigger optional native success haptics (default true). */
  readonly triggerHaptic?: boolean;
  /** Override clock for deterministic unit tests. */
  readonly nowMs?: number;
}

const DEDUPE_WINDOW_MS = 2_000;
const MAX_DEDUPE_KEYS = 64;
const CLOSE_BURST_COALESCE_MS = 260;
const OPEN_BURST_COALESCE_MS = 110;
const QUEUED_SOUND_TTL_MS = 2_500;
const MAX_QUEUED_SOUNDS = 3;

let soundsEnabled = true;
let deviceSilent = false;
let deviceSilentResolver: (() => boolean) | null = null;
let registeredNativeAudioPlayer: ((kind: TradeSoundKind) => void) | null = null;
let activeNativeHost: TradeSoundHostController | null = null;
const wakeupListeners = new Set<() => void>();
const recentKeys = new Map<string, number>();
const lastPlayedAtByKind: Record<TradeSoundKind, number> = {
  buy: 0,
  sell: 0,
  close: 0,
};
let lastAnyPlayedAt = 0;

interface QueuedSound {
  readonly kind: TradeSoundKind;
  readonly queuedAt: number;
}

interface ActiveSoundBatch {
  played: boolean;
}

const activeBatchesByKind: Record<TradeSoundKind, Set<ActiveSoundBatch>> = {
  buy: new Set(),
  sell: new Set(),
  close: new Set(),
};

let pendingQueue: QueuedSound[] = [];

function triggerOptionalSuccessHaptic(): void {
  try {
    const g = globalThis as Record<string, any>;
    let nativeHaptics: any = g?.expo?.modules?.ExpoHaptics ?? g?.ExpoHaptics ?? null;
    if (!nativeHaptics) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const core = require('expo-modules-core') as { requireOptionalNativeModule?: (name: string) => unknown };
      nativeHaptics = core?.requireOptionalNativeModule?.('ExpoHaptics') ?? null;
    }
    if (!nativeHaptics) return;
    let res: unknown;
    if (typeof nativeHaptics.notificationAsync === 'function') {
      res = nativeHaptics.notificationAsync(nativeHaptics.NotificationFeedbackType?.Success);
    } else if (typeof nativeHaptics.impactAsync === 'function') {
      res = nativeHaptics.impactAsync(nativeHaptics.ImpactFeedbackStyle?.Medium);
    }
    if (res && typeof (res as Promise<unknown>).catch === 'function') {
      (res as Promise<unknown>).catch(() => undefined);
    }
  } catch {
    // Optional haptics module may be absent in older binaries or Node tests.
  }
}

interface Rtx5NativeTradeSoundModule {
  readonly playTradeSound?: (kind: TradeSoundKind) => void;
}

function getNativeTradeSoundModule(): Rtx5NativeTradeSoundModule | null {
  try {
    const g = globalThis as Record<string, any>;
    const globalMod = g?.NativeModules?.Rtx5DeviceAudio ?? null;
    if (globalMod && typeof globalMod.playTradeSound === 'function') {
      return globalMod as Rtx5NativeTradeSoundModule;
    }
    // Keep pure Node unit tests free of React Native module resolution unless running inside RN.
    if (
      typeof process !== 'undefined' &&
      process?.versions?.node &&
      !g?.__fbBatchedBridge &&
      !g?.nativeModuleProxy
    ) {
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { NativeModules?: Record<string, unknown> };
    const mod = rn?.NativeModules?.Rtx5DeviceAudio as Rtx5NativeTradeSoundModule | undefined;
    return mod && typeof mod.playTradeSound === 'function' ? mod : null;
  } catch {
    return null;
  }
}

/**
 * Registers an optional direct native playback callback (e.g. bound from
 * `NativeModules.Rtx5DeviceAudio.playTradeSound`) so confirmed trade cues
 * play on Android AudioTrack / iOS native audio with zero WebView overhead.
 */
export function setNativeTradeSoundPlayer(
  player: ((kind: TradeSoundKind) => void) | null,
): void {
  registeredNativeAudioPlayer = typeof player === 'function' ? player : null;
}

/**
 * Returns true when the native binary exposes `NativeModules.Rtx5DeviceAudio.playTradeSound`,
 * allowing zero-latency native playback without ever mounting the hidden audio WebView.
 */
export function hasNativeTradeSoundPlayback(): boolean {
  if (registeredNativeAudioPlayer) return true;
  const mod = getNativeTradeSoundModule();
  return typeof mod?.playTradeSound === 'function';
}

function playViaNativeAudioModule(kind: TradeSoundKind): boolean {
  if (registeredNativeAudioPlayer) {
    try {
      registeredNativeAudioPlayer(kind);
      return true;
    } catch {
      return false;
    }
  }
  const mod = getNativeTradeSoundModule();
  if (typeof mod?.playTradeSound === 'function') {
    try {
      mod.playTradeSound(kind);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function playViaBrowserAudio(kind: TradeSoundKind): boolean {
  try {
    const AudioCtor = (globalThis as { Audio?: new (src: string) => { volume?: number; play?: () => Promise<void> | void } }).Audio;
    if (typeof AudioCtor !== 'function') return false;
    const player = new AudioCtor(buildTradeSoundDataUri(kind));
    player.volume = 0.9;
    const maybePromise = player.play?.();
    if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
      (maybePromise as Promise<void>).catch(() => undefined);
    }
    return true;
  } catch {
    return false;
  }
}

function pruneStaleDedupeKeys(now: number): void {
  if (recentKeys.size > 16) {
    for (const [key, ts] of recentKeys) {
      if (now - ts > DEDUPE_WINDOW_MS) {
        recentKeys.delete(key);
      }
    }
  }
  while (recentKeys.size > MAX_DEDUPE_KEYS) {
    const oldestKey = recentKeys.keys().next().value;
    if (oldestKey === undefined) break;
    recentKeys.delete(oldestKey);
  }
}

export function setTradeSoundsEnabled(enabled: boolean): void {
  soundsEnabled = Boolean(enabled);
  if (!soundsEnabled) {
    pendingQueue = [];
  }
}

export function isTradeSoundsEnabled(): boolean {
  return soundsEnabled;
}

/**
 * Updates cached device silent/vibrate/DND state (e.g. from native Android
 * AudioManager ringer-mode broadcasts). When true, trade sounds are suppressed
 * without altering the user's explicit in-app sound preference.
 */
export function setDeviceSilent(silent: boolean): void {
  deviceSilent = Boolean(silent);
  if (deviceSilent) {
    pendingQueue = [];
  }
}

/**
 * Registers an optional synchronous native probe (such as Android
 * `NativeModules.Rtx5DeviceAudio.isDeviceSilentSync`) so `playTradeSound`
 * checks the live hardware ringer/silent mode right before playing.
 */
export function setDeviceSilentResolver(resolver: (() => boolean) | null): void {
  deviceSilentResolver = typeof resolver === 'function' ? resolver : null;
}

/**
 * Returns true if the device is currently in Silent, Vibrate, or Total-Silence
 * Do Not Disturb mode according to either the live native probe or cached state.
 */
export function isDeviceSilent(): boolean {
  if (deviceSilentResolver) {
    try {
      const liveSilent = Boolean(deviceSilentResolver());
      deviceSilent = liveSilent;
      if (liveSilent) {
        pendingQueue = [];
      }
      return liveSilent;
    } catch {
      // Fall back to last cached silent state if native probe throws.
    }
  }
  return deviceSilent;
}

/**
 * Returns true if any canonical trade execution sound (buy/sell/close) played
 * within the last `withinMs` milliseconds. Used by legacy callers so they never
 * double-play or overwrite a close chime with an open tone.
 */
export function wasTradeSoundRecentlyPlayed(withinMs = 450, nowMs = Date.now()): boolean {
  return lastAnyPlayedAt > 0 && nowMs - lastAnyPlayedAt <= withinMs;
}

/**
 * Subscribes to lazy mount wakeups so `<TradeSoundHost />` mounts immediately
 * if a trade executes before the idle pre-warm timer or after a memory trim.
 */
export function subscribeTradeSoundWakeup(listener: () => void): () => void {
  wakeupListeners.add(listener);
  return () => {
    wakeupListeners.delete(listener);
  };
}

/**
 * Flushes any fresh queued trade sounds into the active native host once ready.
 */
export function flushPendingTradeSounds(nowMs = Date.now()): number {
  if (!soundsEnabled || isDeviceSilent()) {
    pendingQueue = [];
    return 0;
  }
  if (!activeNativeHost || !activeNativeHost.isReady() || pendingQueue.length === 0) {
    return 0;
  }
  const fresh = pendingQueue.filter((entry) => nowMs - entry.queuedAt <= QUEUED_SOUND_TTL_MS);
  pendingQueue = [];
  let flushed = 0;
  for (const entry of fresh) {
    try {
      activeNativeHost.play(entry.kind);
      flushed += 1;
    } catch {
      // Sound playback is best-effort and must never throw into trade flows.
    }
  }
  return flushed;
}

/**
 * Registers the mounted `<TradeSoundHost />` WebView controller. Returns an
 * unregister cleanup callback safe against out-of-order remounts.
 */
export function registerTradeSoundNativeHost(host: TradeSoundHostController | null): () => void {
  activeNativeHost = host;
  if (host && host.isReady()) {
    flushPendingTradeSounds();
  }
  return () => {
    if (activeNativeHost === host) {
      activeNativeHost = null;
    }
  };
}

/**
 * Opens a batch scope for a trade sound kind (for example a sequential bulk
 * close across many open positions). While any batch for `kind` is active, at
 * most ONE sound of `kind` plays across the entire batch regardless of total
 * wall-clock duration; subsequent plays of the same kind are suppressed until
 * the returned idempotent release callback runs. Other kinds (e.g. a concurrent
 * Buy/Sell during a Close batch) remain unaffected.
 */
export function beginTradeSoundBatch(kind: TradeSoundKind): () => void {
  const batch: ActiveSoundBatch = { played: false };
  activeBatchesByKind[kind].add(batch);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeBatchesByKind[kind].delete(batch);
  };
}

/**
 * Plays the canonical institutional sound for a confirmed Buy, Sell, or Close
 * trade action. Never throws; safe to call from API layers, hooks, or tests.
 */
export function playTradeSound(
  kind: TradeSoundKind,
  options: PlayTradeSoundOptions = {},
): boolean {
  if (!soundsEnabled || isDeviceSilent()) return false;

  // 0. Active batch guard: sequential multi-trade operations (bulk close,
  //    multiple close-by fallback) play at most 1 confirmation chime total.
  const activeBatches = activeBatchesByKind[kind];
  if (activeBatches.size > 0) {
    for (const batch of activeBatches) {
      if (batch.played) {
        return false;
      }
    }
  }

  const now = typeof options.nowMs === 'number' ? options.nowMs : Date.now();
  pruneStaleDedupeKeys(now);

  // 1. Explicit dedupe key guard (same client_order_id / ticket within 2 s).
  if (options.dedupeKey !== undefined && options.dedupeKey !== null) {
    const normalizedKey = String(options.dedupeKey).trim();
    if (normalizedKey) {
      const prevKeyTs = recentKeys.get(normalizedKey);
      if (prevKeyTs !== undefined && now - prevKeyTs < DEDUPE_WINDOW_MS) {
        return false;
      }
      recentKeys.delete(normalizedKey);
      recentKeys.set(normalizedKey, now);
      if (recentKeys.size > MAX_DEDUPE_KEYS) {
        const oldestKey = recentKeys.keys().next().value;
        if (oldestKey !== undefined) recentKeys.delete(oldestKey);
      }
    }
  }

  // 2. Per-kind burst coalescing (rapid overlapping closes play 1 clean chime).
  const minInterval = kind === 'close' ? CLOSE_BURST_COALESCE_MS : OPEN_BURST_COALESCE_MS;
  const lastForKind = lastPlayedAtByKind[kind];
  if (lastForKind > 0 && now - lastForKind < minInterval) {
    return false;
  }

  lastPlayedAtByKind[kind] = now;
  lastAnyPlayedAt = now;
  if (activeBatches.size > 0) {
    for (const batch of activeBatches) {
      batch.played = true;
    }
  }

  if (options.triggerHaptic !== false) {
    triggerOptionalSuccessHaptic();
  }

  // 3. Deliver directly to native AudioTrack / AVAudioPlayer module when available
  //    (0 ms latency, 0 WebView renderer processes, 100% OTA-safe fallback).
  if (playViaNativeAudioModule(kind)) {
    return true;
  }

  // 4. Deliver to warm native WebView audio host if ready.
  if (activeNativeHost && activeNativeHost.isReady()) {
    try {
      activeNativeHost.play(kind);
      return true;
    } catch {
      // Fall through to browser audio fallback if needed.
    }
  }

  // 5. Web browser playback when native host is absent.
  if (wakeupListeners.size === 0 && !activeNativeHost) {
    if (playViaBrowserAudio(kind)) {
      return true;
    }
    return false;
  }

  // 6. Native runtime whose hidden audio WebView is waking up: queue briefly & wake host.
  pendingQueue = pendingQueue
    .filter((entry) => now - entry.queuedAt <= QUEUED_SOUND_TTL_MS)
    .slice(-(MAX_QUEUED_SOUNDS - 1));
  pendingQueue.push({ kind, queuedAt: now });

  for (const listener of wakeupListeners) {
    try {
      listener();
    } catch {
      // Never allow listener errors to disrupt trade settlement.
    }
  }

  return true;
}

/** Resets module-level state for deterministic unit tests. */
export function resetTradeSoundEngineForTests(): void {
  soundsEnabled = true;
  deviceSilent = false;
  deviceSilentResolver = null;
  registeredNativeAudioPlayer = null;
  activeNativeHost = null;
  wakeupListeners.clear();
  recentKeys.clear();
  lastPlayedAtByKind.buy = 0;
  lastPlayedAtByKind.sell = 0;
  lastPlayedAtByKind.close = 0;
  lastAnyPlayedAt = 0;
  activeBatchesByKind.buy.clear();
  activeBatchesByKind.sell.clear();
  activeBatchesByKind.close.clear();
  pendingQueue = [];
}

