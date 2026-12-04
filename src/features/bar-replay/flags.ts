/**
 * Feature flags for Bar Replay (Phase 1) and Simulated Paper Trading (Phase 2).
 *
 * Defaults:
 * - ENABLE_BAR_REPLAY = true
 * - ENABLE_REPLAY_TRADING = true (requires ENABLE_BAR_REPLAY)
 * - REPLAY_ALLOW_TRADING_WHILE_PAUSED = true (allows bar-by-bar backtesting while paused or playing)
 *
 * Zero runtime overhead when disabled.
 */

export const REPLAY_ALLOW_TRADING_WHILE_PAUSED_DEFAULT = true;

interface BarReplayFlagOverrides {
  barReplay?: boolean;
  replayTrading?: boolean;
  allowTradingWhilePaused?: boolean;
}

let testFlagOverrides: BarReplayFlagOverrides | null = null;

function parseBooleanFlag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value !== 0 : undefined;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
      return true;
    }
    if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
      return false;
    }
  }
  return undefined;
}

function readGlobalRuntimeConfigValue(keys: readonly string[]): unknown {
  const g = globalThis as Record<string, unknown> | undefined;
  if (!g) return undefined;
  const containers = [
    g.__RTX5_RUNTIME_CONFIG__,
    g.__RTX_RUNTIME_CONFIG__,
    g.RUNTIME_CONFIG,
    g.__RUNTIME_CONFIG__,
  ];
  for (const container of containers) {
    if (container && typeof container === 'object') {
      const rec = container as Record<string, unknown>;
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(rec, key) && rec[key] !== undefined) {
          return rec[key];
        }
      }
    }
  }
  return undefined;
}

function readEnvFlag(envKeys: readonly string[]): unknown {
  const env = typeof process !== 'undefined' && process?.env ? process.env : undefined;
  if (!env) return undefined;
  for (const key of envKeys) {
    if (env[key] !== undefined) {
      return env[key];
    }
  }
  return undefined;
}

function resolveBooleanFlag(
  runtimeKeys: readonly string[],
  envKeys: readonly string[],
  defaultValue: boolean,
): boolean {
  const runtimeParsed = parseBooleanFlag(readGlobalRuntimeConfigValue(runtimeKeys));
  if (runtimeParsed !== undefined) return runtimeParsed;

  const envParsed = parseBooleanFlag(readEnvFlag(envKeys));
  if (envParsed !== undefined) return envParsed;

  return defaultValue;
}

export const ENABLE_BAR_REPLAY = resolveBooleanFlag(
  ['ENABLE_BAR_REPLAY', 'EXPO_PUBLIC_ENABLE_BAR_REPLAY', 'enableBarReplay'],
  ['EXPO_PUBLIC_ENABLE_BAR_REPLAY', 'ENABLE_BAR_REPLAY'],
  true,
);

export const ENABLE_REPLAY_TRADING =
  ENABLE_BAR_REPLAY &&
  resolveBooleanFlag(
    ['ENABLE_REPLAY_TRADING', 'EXPO_PUBLIC_ENABLE_REPLAY_TRADING', 'enableReplayTrading'],
    ['EXPO_PUBLIC_ENABLE_REPLAY_TRADING', 'ENABLE_REPLAY_TRADING'],
    true,
  );

export const REPLAY_ALLOW_TRADING_WHILE_PAUSED = resolveBooleanFlag(
  [
    'REPLAY_ALLOW_TRADING_WHILE_PAUSED',
    'EXPO_PUBLIC_REPLAY_ALLOW_TRADING_WHILE_PAUSED',
    'replayAllowTradingWhilePaused',
  ],
  ['EXPO_PUBLIC_REPLAY_ALLOW_TRADING_WHILE_PAUSED', 'REPLAY_ALLOW_TRADING_WHILE_PAUSED'],
  REPLAY_ALLOW_TRADING_WHILE_PAUSED_DEFAULT,
);

export function isBarReplayEnabled(): boolean {
  if (testFlagOverrides?.barReplay !== undefined) {
    return testFlagOverrides.barReplay;
  }
  return resolveBooleanFlag(
    ['ENABLE_BAR_REPLAY', 'EXPO_PUBLIC_ENABLE_BAR_REPLAY', 'enableBarReplay'],
    ['EXPO_PUBLIC_ENABLE_BAR_REPLAY', 'ENABLE_BAR_REPLAY'],
    true,
  );
}

export function isReplayTradingEnabled(): boolean {
  if (!isBarReplayEnabled()) return false;
  if (testFlagOverrides?.replayTrading !== undefined) {
    return testFlagOverrides.replayTrading;
  }
  return resolveBooleanFlag(
    ['ENABLE_REPLAY_TRADING', 'EXPO_PUBLIC_ENABLE_REPLAY_TRADING', 'enableReplayTrading'],
    ['EXPO_PUBLIC_ENABLE_REPLAY_TRADING', 'ENABLE_REPLAY_TRADING'],
    true,
  );
}

export function isReplayTradingAllowedWhilePaused(): boolean {
  if (testFlagOverrides?.allowTradingWhilePaused !== undefined) {
    return testFlagOverrides.allowTradingWhilePaused;
  }
  return resolveBooleanFlag(
    [
      'REPLAY_ALLOW_TRADING_WHILE_PAUSED',
      'EXPO_PUBLIC_REPLAY_ALLOW_TRADING_WHILE_PAUSED',
      'replayAllowTradingWhilePaused',
    ],
    ['EXPO_PUBLIC_REPLAY_ALLOW_TRADING_WHILE_PAUSED', 'REPLAY_ALLOW_TRADING_WHILE_PAUSED'],
    REPLAY_ALLOW_TRADING_WHILE_PAUSED_DEFAULT,
  );
}

/** @internal Test helper for deterministic flag toggling without mutating process.env. */
export function __setBarReplayFlagOverridesForTests(
  overrides: BarReplayFlagOverrides | null,
): void {
  testFlagOverrides = overrides;
}
