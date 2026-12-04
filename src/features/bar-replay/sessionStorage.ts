/**
 * Per-account Bar Replay session persistence (schema v1) via AsyncStorage.
 *
 * Scoped per `brokerId + accountLogin` (or `'anonymous'` in guest mode).
 * Persists ONLY cursor & playback preferences:
 *   { version: 1, symbol, timeframe, cursorSec, status: 'paused'|'ready',
 *     speed, updateInterval, autoSelectInterval, savedAtMs }
 *
 * NEVER persists simulated positions, pending orders, closed trades, virtual balance,
 * or chart style/type. Auto-purges corrupted records on read.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import {
  isSymbolSupportedForReplay,
  isTimeframeSupportedForReplay,
  ORDERED_UPDATE_INTERVALS,
} from './aggregation';
import {
  REPLAY_SPEED_OPTIONS,
  type ReplaySavedSession,
  type ReplaySpeed,
  type ReplayUpdateInterval,
} from './types';

export const REPLAY_SESSION_STORAGE_PREFIX = 'rtx5-bar-replay-session-v1:';

const VALID_UPDATE_INTERVALS = new Set<string>(['auto', ...ORDERED_UPDATE_INTERVALS]);
const VALID_SPEEDS = new Set<number>(REPLAY_SPEED_OPTIONS);

export interface ReplayKeyValueStorage {
  getItem: (key: string) => Promise<string | null> | string | null;
  setItem: (key: string, value: string) => Promise<void> | void;
  removeItem: (key: string) => Promise<void> | void;
}

let customStorageOverride: ReplayKeyValueStorage | null = null;

export function __setReplaySessionStorageForTests(
  storage: ReplayKeyValueStorage | null,
): void {
  customStorageOverride = storage;
}

function getStorage(): ReplayKeyValueStorage {
  return customStorageOverride ?? AsyncStorage;
}

export function resolveCurrentReplayAccountScopeKey(overrideScope?: string): string {
  if (overrideScope && overrideScope.trim()) {
    return overrideScope.trim();
  }
  try {
    const active = captureActiveBrokerSession();
    if (active?.session) {
      const brokerId = active.session.brokerId || 'unknown';
      const login = active.session.accountLogin || 'guest';
      return `${brokerId}:${login}`;
    }
  } catch {
    // Fallback to anonymous scope in unit test / non-RN environments.
  }
  return 'anonymous';
}

export function buildReplaySessionStorageKey(accountScopeKey?: string): string {
  const scope = resolveCurrentReplayAccountScopeKey(accountScopeKey);
  return `${REPLAY_SESSION_STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

export function isValidSavedReplaySession(value: unknown): value is ReplaySavedSession {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;

  if (rec.version !== 1) return false;
  if (typeof rec.symbol !== 'string' || !isSymbolSupportedForReplay(rec.symbol)) return false;
  if (typeof rec.timeframe !== 'string' || !isTimeframeSupportedForReplay(rec.timeframe)) {
    return false;
  }
  if (typeof rec.cursorSec !== 'number' || !Number.isFinite(rec.cursorSec) || rec.cursorSec <= 0) {
    return false;
  }
  if (rec.status !== 'paused' && rec.status !== 'ready') return false;
  if (typeof rec.speed !== 'number' || !VALID_SPEEDS.has(rec.speed as ReplaySpeed)) return false;
  if (
    typeof rec.updateInterval !== 'string' ||
    !VALID_UPDATE_INTERVALS.has(rec.updateInterval as ReplayUpdateInterval)
  ) {
    return false;
  }
  if (typeof rec.autoSelectInterval !== 'boolean') return false;
  if (typeof rec.savedAtMs !== 'number' || !Number.isFinite(rec.savedAtMs)) return false;

  return true;
}

export async function saveReplaySession(
  session: Omit<ReplaySavedSession, 'version' | 'savedAtMs'> & { savedAtMs?: number },
  accountScopeKey?: string,
): Promise<ReplaySavedSession | null> {
  const normalized: ReplaySavedSession = {
    version: 1,
    symbol: session.symbol.trim(),
    timeframe: session.timeframe,
    cursorSec: Math.floor(session.cursorSec),
    status: session.status === 'ready' ? 'ready' : 'paused',
    speed: session.speed,
    updateInterval: session.updateInterval,
    autoSelectInterval: Boolean(session.autoSelectInterval),
    savedAtMs:
      session.savedAtMs !== undefined && Number.isFinite(session.savedAtMs)
        ? Math.floor(session.savedAtMs)
        : Date.now(),
  };

  if (!isValidSavedReplaySession(normalized)) {
    return null;
  }

  try {
    const key = buildReplaySessionStorageKey(accountScopeKey);
    await getStorage().setItem(key, JSON.stringify(normalized));
    return normalized;
  } catch {
    return null;
  }
}

export interface LoadReplaySessionOptions {
  accountScopeKey?: string;
  isSymbolAvailable?: (symbol: string) => boolean;
}

export async function loadReplaySession(
  options?: LoadReplaySessionOptions,
): Promise<ReplaySavedSession | null> {
  const key = buildReplaySessionStorageKey(options?.accountScopeKey);
  const storage = getStorage();

  try {
    const raw = await storage.getItem(key);
    if (!raw) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      await storage.removeItem(key);
      return null;
    }

    if (!isValidSavedReplaySession(parsed)) {
      await storage.removeItem(key);
      return null;
    }

    if (options?.isSymbolAvailable && !options.isSymbolAvailable(parsed.symbol)) {
      await storage.removeItem(key);
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export async function clearReplaySession(accountScopeKey?: string): Promise<void> {
  try {
    const key = buildReplaySessionStorageKey(accountScopeKey);
    await getStorage().removeItem(key);
  } catch {
    // Ignore storage removal errors safely.
  }
}
