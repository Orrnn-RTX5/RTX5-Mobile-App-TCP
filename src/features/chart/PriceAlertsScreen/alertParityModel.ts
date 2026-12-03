// =============================================================================
// FILE: alertParityModel.ts
//
// Domain types, option tables, parsers/validators, and trigger evaluation engine
// for Price Alerts desktop parity (Source, Action, Sound, Expiration, Timeout,
// Max Iterations, client-only Time alerts, and Filter tabs).
// =============================================================================

import type { AlertCondition, PriceAlert } from '../../../api/alerts';

export type AlertSource = 'bid' | 'ask' | 'last' | 'time';
export type AlertAction = 'sound' | 'notification' | 'alert';
export type AlertSound = 'alert' | 'chime' | 'ok' | 'timeout';
export type AlertFilterTab = 'all' | 'active' | 'triggered';
export type AlertExpirationPreset = 'none' | '1h' | '4h' | '24h' | 'custom';

export interface AlertExtendedMetadata {
  source: AlertSource;
  action: AlertAction;
  sound: AlertSound;
  expiresAt: number | null;
  timeoutSec: number;
  maxIterations: number | null;
  targetTimeMs: number | null;
}

export interface ClientTimeAlert {
  id: number; // Negative IDs (-1, -2, ...) — strictly client-local, never sent to POST /api/v2/alerts
  symbol: string;
  condition: AlertCondition;
  price: number;
  message: string;
  triggered: boolean;
  triggeredAt: number | null;
  created_at: number;
  targetTimeMs: number;
}

export interface AlertTriggeredOverride {
  triggeredAt: number;
  lastTriggeredAt: number;
  triggerPrice: number;
  iterationCount: number;
  completed: boolean;
}

export interface AlertRuntimeState {
  disabledIds: number[];
  expiredIds: number[];
  triggeredOverrides: Record<number, AlertTriggeredOverride>;
}

export interface MergedPriceAlert extends PriceAlert {
  source: AlertSource;
  action: AlertAction;
  sound: AlertSound;
  expiresAt: number | null;
  timeoutSec: number;
  maxIterations: number | null;
  iterationCount: number;
  triggeredAt: number | null;
  lastTriggeredAt: number | null;
  enabled: boolean;
  expired: boolean;
  targetTimeMs: number | null;
  isLocalTimeAlert: boolean;
}

export const ALERT_METADATA_STORAGE_KEY_PREFIX = 'rtx_price_alert_metadata:v1';

export const ALERT_SOURCE_OPTIONS: readonly { value: AlertSource; label: string }[] = [
  { value: 'bid', label: 'Bid' },
  { value: 'ask', label: 'Ask' },
  { value: 'last', label: 'Last' },
  { value: 'time', label: 'Time' },
];

export const ALERT_ACTION_OPTIONS: readonly { value: AlertAction; label: string }[] = [
  { value: 'sound', label: 'Sound' },
  { value: 'notification', label: 'Notification' },
  { value: 'alert', label: 'Alert' },
];

export const ALERT_SOUND_OPTIONS: readonly { value: AlertSound; label: string }[] = [
  { value: 'alert', label: 'Alert' },
  { value: 'chime', label: 'Chime' },
  { value: 'ok', label: 'OK' },
  { value: 'timeout', label: 'Timeout' },
];

export const ALERT_MAX_ITERATION_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
  { value: '5', label: '5' },
  { value: '10', label: '10' },
  { value: '50', label: '50' },
  { value: '100', label: '100' },
  { value: '0', label: 'Unlimited' },
];

export const ALERT_FILTER_TABS: readonly { value: AlertFilterTab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'triggered', label: 'Triggered' },
];

export const ALERT_EXPIRATION_PRESETS: readonly { value: AlertExpirationPreset; label: string; durationMs?: number }[] = [
  { value: 'none', label: 'None' },
  { value: '1h', label: '1h', durationMs: 60 * 60 * 1000 },
  { value: '4h', label: '4h', durationMs: 4 * 60 * 60 * 1000 },
  { value: '24h', label: '24h', durationMs: 24 * 60 * 60 * 1000 },
  { value: 'custom', label: 'Custom' },
];

export const DEFAULT_ALERT_EXTENDED_METADATA: AlertExtendedMetadata = {
  source: 'bid',
  action: 'sound',
  sound: 'alert',
  expiresAt: null,
  timeoutSec: 10,
  maxIterations: 1,
  targetTimeMs: null,
};

const VALID_SOURCES = new Set<AlertSource>(['bid', 'ask', 'last', 'time']);
const VALID_ACTIONS = new Set<AlertAction>(['sound', 'notification', 'alert']);
const VALID_SOUNDS = new Set<AlertSound>(['alert', 'chime', 'ok', 'timeout']);

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Parses a timeout input in seconds (`int >= 0`).
 * Blank/null/undefined returns the default (`10`).
 * Malformed or negative or non-integer values return `null` (invalid).
 */
export function parseTimeoutSeconds(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) {
    return DEFAULT_ALERT_EXTENDED_METADATA.timeoutSec;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return DEFAULT_ALERT_EXTENDED_METADATA.timeoutSec;
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0) {
    return null;
  }
  return raw;
}

/**
 * Parses a date/time input string or epoch milliseconds.
 * Accepts ISO timestamps, `YYYY-MM-DD HH:mm[:ss]`, `HH:mm[:ss]` (resolved to next occurrence from `nowMs`),
 * or numeric epoch ms. Returns `null` when empty, a future epoch ms `> nowMs` when valid,
 * or `undefined` when malformed or not in the future.
 */
export function parseFutureTimestamp(
  raw: string | number | null | undefined,
  nowMs = Date.now(),
): number | null | undefined {
  if (raw === null || raw === undefined) return null;

  let ms: number | null = null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return undefined;
    ms = Math.trunc(raw);
  } else {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    if (/^\d+$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
      ms = Math.trunc(numeric);
    } else {
      const hhmmMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
      if (hhmmMatch) {
        const hour = Number(hhmmMatch[1]);
        const minute = Number(hhmmMatch[2]);
        const second = hhmmMatch[3] ? Number(hhmmMatch[3]) : 0;
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
          return undefined;
        }
        const candidate = new Date(nowMs);
        candidate.setHours(hour, minute, second, 0);
        if (candidate.getTime() <= nowMs) {
          candidate.setDate(candidate.getDate() + 1);
        }
        ms = candidate.getTime();
      } else {
        const localDateTimeMatch = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
        if (localDateTimeMatch) {
          const year = Number(localDateTimeMatch[1]);
          const month = Number(localDateTimeMatch[2]);
          const day = Number(localDateTimeMatch[3]);
          const hour = Number(localDateTimeMatch[4]);
          const minute = Number(localDateTimeMatch[5]);
          const second = localDateTimeMatch[6] ? Number(localDateTimeMatch[6]) : 0;
          const date = new Date(year, month - 1, day, hour, minute, second, 0);
          if (
            date.getFullYear() !== year
            || date.getMonth() !== month - 1
            || date.getDate() !== day
            || date.getHours() !== hour
            || date.getMinutes() !== minute
            || date.getSeconds() !== second
          ) {
            return undefined;
          }
          ms = date.getTime();
        } else {
          const parsed = Date.parse(trimmed);
          if (!Number.isFinite(parsed) || parsed <= 0) {
            return undefined;
          }
          ms = Math.trunc(parsed);
        }
      }
    }
  }

  if (ms === null || !Number.isFinite(ms) || ms <= nowMs) {
    return undefined;
  }
  return ms;
}

/**
 * Parses an expiration timestamp (`null` for no expiration, future epoch ms, or `undefined` if past/malformed).
 */
export function parseExpirationTimestamp(
  raw: string | number | null | undefined,
  nowMs = Date.now(),
): number | null | undefined {
  return parseFutureTimestamp(raw, nowMs);
}

/**
 * Parses max iterations: `'0'` / `0` / `null` means unlimited (`null`);
 * positive integers return that count; malformed values return `undefined`.
 */
export function parseMaxIterations(raw: string | number | null | undefined): number | null | undefined {
  if (raw === null) return null;
  if (raw === undefined) return DEFAULT_ALERT_EXTENDED_METADATA.maxIterations;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return DEFAULT_ALERT_EXTENDED_METADATA.maxIterations;
    if (trimmed.toLowerCase() === 'unlimited' || trimmed === '0') return null;
    if (!/^\d+$/.test(trimmed)) return undefined;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : undefined;
  }
  if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0) return undefined;
  return raw === 0 ? null : raw;
}

/**
 * Normalizes untrusted or persisted metadata objects into a valid `AlertExtendedMetadata`.
 */
export function normalizeAlertExtendedMetadata(raw: unknown): AlertExtendedMetadata {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_ALERT_EXTENDED_METADATA };
  }
  const record = raw as Record<string, unknown>;

  const rawSource = String(record.source ?? '').trim().toLowerCase();
  const source: AlertSource = VALID_SOURCES.has(rawSource as AlertSource)
    ? (rawSource as AlertSource)
    : DEFAULT_ALERT_EXTENDED_METADATA.source;

  const rawAction = String(record.action ?? '').trim().toLowerCase();
  const action: AlertAction = VALID_ACTIONS.has(rawAction as AlertAction)
    ? (rawAction as AlertAction)
    : DEFAULT_ALERT_EXTENDED_METADATA.action;

  const rawSound = String(record.sound ?? '').trim().toLowerCase();
  const sound: AlertSound = VALID_SOUNDS.has(rawSound as AlertSound)
    ? (rawSound as AlertSound)
    : DEFAULT_ALERT_EXTENDED_METADATA.sound;

  const expiresRaw = toFiniteNumber(record.expiresAt);
  const expiresAt = expiresRaw !== null && expiresRaw > 0 ? Math.trunc(expiresRaw) : null;

  const timeoutParsed = record.timeoutSec === undefined || record.timeoutSec === null
    ? DEFAULT_ALERT_EXTENDED_METADATA.timeoutSec
    : parseTimeoutSeconds(record.timeoutSec as string | number);
  const timeoutSec = timeoutParsed !== null ? timeoutParsed : DEFAULT_ALERT_EXTENDED_METADATA.timeoutSec;

  const maxIterParsed = parseMaxIterations(
    record.maxIterations as string | number | null | undefined,
  );
  const maxIterations = maxIterParsed === undefined
    ? DEFAULT_ALERT_EXTENDED_METADATA.maxIterations
    : maxIterParsed;

  const targetTimeRaw = toFiniteNumber(record.targetTimeMs);
  const targetTimeMs = targetTimeRaw !== null && targetTimeRaw > 0 ? Math.trunc(targetTimeRaw) : null;

  return {
    source,
    action,
    sound,
    expiresAt,
    timeoutSec,
    maxIterations,
    targetTimeMs,
  };
}

export interface AlertQuoteSnapshot {
  bid?: number;
  ask?: number;
  last?: number;
}

/**
 * Resolves the live quote price for the requested source (`bid`, `ask`, or `last`).
 * Strictly requires a finite positive price `> 0` with NO fallback of `last` to `bid`.
 */
export function resolveQuotePriceForSource(
  quote: AlertQuoteSnapshot | undefined,
  source: Exclude<AlertSource, 'time'>,
): number | null {
  if (!quote) return null;
  if (source === 'bid') {
    const bid = Number(quote.bid);
    return Number.isFinite(bid) && bid > 0 ? bid : null;
  }
  if (source === 'ask') {
    const ask = Number(quote.ask);
    return Number.isFinite(ask) && ask > 0 ? ask : null;
  }
  const last = Number(quote.last);
  return Number.isFinite(last) && last > 0 ? last : null;
}

/**
 * Evaluates a single price alert condition against the current and previous prices.
 */
export function evaluateAlertCondition(
  condition: AlertCondition,
  targetPrice: number,
  currentPrice: number,
  previousPrice?: number,
): boolean {
  if (!Number.isFinite(targetPrice) || !Number.isFinite(currentPrice)) return false;
  if (condition === 'above') return currentPrice >= targetPrice;
  if (condition === 'below') return currentPrice <= targetPrice;
  if (currentPrice === targetPrice) return true;
  if (previousPrice === undefined || !Number.isFinite(previousPrice)) return false;
  return (previousPrice < targetPrice && currentPrice >= targetPrice)
    || (previousPrice > targetPrice && currentPrice <= targetPrice);
}

export type EvaluateAlertTriggerResult =
  | {
      triggered: true;
      triggerPrice: number;
      iterationCount: number;
      completed: boolean;
      nextOverride: AlertTriggeredOverride;
      expired: false;
    }
  | {
      triggered: false;
      reason: 'already_completed' | 'disabled' | 'expired' | 'cooldown' | 'no_quote' | 'not_met';
      expired: boolean;
    };

export const MIN_REPEAT_ALERT_COOLDOWN_MS = 1000;

export interface EvaluateAlertTriggerInput {
  alert: Pick<PriceAlert, 'id' | 'symbol' | 'condition' | 'price' | 'triggered'> & {
    targetTimeMs?: number | null;
  };
  metadata: AlertExtendedMetadata;
  runtime?: {
    disabled?: boolean;
    override?: AlertTriggeredOverride;
  };
  quote?: AlertQuoteSnapshot;
  previousPrice?: number;
  nowMs?: number;
}

/**
 * Resolves effective cooldown in ms. Repeating alerts (`maxIterations !== 1`)
 * always enforce at least `MIN_REPEAT_ALERT_COOLDOWN_MS` (1s) so `timeoutSec === 0`
 * can never exhaust iterations or spin in a sub-second render loop.
 */
export function resolveEffectiveAlertCooldownMs(
  metadata: Pick<AlertExtendedMetadata, 'timeoutSec' | 'maxIterations'>,
): number {
  const isRepeating = metadata.maxIterations === null || metadata.maxIterations > 1;
  if (!isRepeating) {
    return 0;
  }
  const configuredMs = Number.isFinite(metadata.timeoutSec) && metadata.timeoutSec > 0
    ? Math.floor(metadata.timeoutSec * 1000)
    : 0;
  return Math.max(configuredMs, MIN_REPEAT_ALERT_COOLDOWN_MS);
}

/**
 * Evaluates whether an alert should fire at `nowMs`, enforcing enabled state,
 * expiration, cooldown (`timeoutSec`, >= 1s when repeating), `maxIterations`, and
 * strict price/time matching.
 */
export function evaluateAlertTrigger({
  alert,
  metadata,
  runtime,
  quote,
  previousPrice,
  nowMs = Date.now(),
}: EvaluateAlertTriggerInput): EvaluateAlertTriggerResult {
  const existingOverride = runtime?.override;
  if (alert.triggered || existingOverride?.completed) {
    return { triggered: false, reason: 'already_completed', expired: false };
  }

  if (runtime?.disabled) {
    return { triggered: false, reason: 'disabled', expired: false };
  }

  if (metadata.expiresAt !== null && nowMs >= metadata.expiresAt) {
    return { triggered: false, reason: 'expired', expired: true };
  }

  const effectiveCooldownMs = resolveEffectiveAlertCooldownMs(metadata);
  if (existingOverride && effectiveCooldownMs > 0) {
    const elapsedMs = nowMs - existingOverride.lastTriggeredAt;
    if (elapsedMs < effectiveCooldownMs) {
      return { triggered: false, reason: 'cooldown', expired: false };
    }
  }

  let matched = false;
  let triggerPrice = 0;

  if (metadata.source === 'time') {
    const targetTime = metadata.targetTimeMs ?? alert.targetTimeMs ?? null;
    if (targetTime !== null && nowMs >= targetTime) {
      matched = true;
    }
  } else {
    const currentPrice = resolveQuotePriceForSource(quote, metadata.source);
    if (currentPrice === null) {
      return { triggered: false, reason: 'no_quote', expired: false };
    }
    if (evaluateAlertCondition(alert.condition, alert.price, currentPrice, previousPrice)) {
      matched = true;
      triggerPrice = currentPrice;
    }
  }

  if (!matched) {
    return { triggered: false, reason: 'not_met', expired: false };
  }

  const iterationCount = (existingOverride?.iterationCount ?? 0) + 1;
  const completed = metadata.maxIterations !== null && iterationCount >= metadata.maxIterations;
  const nextOverride: AlertTriggeredOverride = {
    triggeredAt: existingOverride?.triggeredAt ?? nowMs,
    lastTriggeredAt: nowMs,
    triggerPrice,
    iterationCount,
    completed,
  };

  return {
    triggered: true,
    triggerPrice,
    iterationCount,
    completed,
    nextOverride,
    expired: false,
  };
}

/**
 * Merges a server alert or local time alert with stored metadata and runtime state.
 */
export function mergeAlertWithParityState(
  alert: PriceAlert | ClientTimeAlert,
  metadata: AlertExtendedMetadata | undefined,
  runtime: AlertRuntimeState,
): MergedPriceAlert {
  const isLocalTimeAlert = alert.id < 0 || 'targetTimeMs' in alert;
  const effectiveMeta: AlertExtendedMetadata = metadata
    ? normalizeAlertExtendedMetadata(metadata)
    : {
        ...DEFAULT_ALERT_EXTENDED_METADATA,
        action: isLocalTimeAlert ? 'sound' : 'notification',
        source: isLocalTimeAlert ? 'time' : DEFAULT_ALERT_EXTENDED_METADATA.source,
        targetTimeMs: 'targetTimeMs' in alert ? alert.targetTimeMs : null,
      };

  const override = runtime.triggeredOverrides[alert.id];
  const isDisabled = runtime.disabledIds.includes(alert.id);
  const triggered = alert.triggered || Boolean(override?.completed);
  const iterationCount = alert.triggered
    ? (override?.iterationCount ?? (effectiveMeta.maxIterations ?? 1))
    : (override?.iterationCount ?? 0);
  const expired = !triggered && runtime.expiredIds.includes(alert.id);
  const triggeredAt = ('triggeredAt' in alert ? alert.triggeredAt : null)
    ?? (triggered ? (override?.lastTriggeredAt ?? override?.triggeredAt ?? null) : null);

  return {
    id: alert.id,
    symbol: alert.symbol,
    condition: alert.condition,
    price: alert.price,
    message: alert.message,
    triggered,
    created_at: alert.created_at,
    source: effectiveMeta.source,
    action: effectiveMeta.action,
    sound: effectiveMeta.sound,
    expiresAt: effectiveMeta.expiresAt,
    timeoutSec: effectiveMeta.timeoutSec,
    maxIterations: effectiveMeta.maxIterations,
    iterationCount,
    triggeredAt,
    lastTriggeredAt: override?.lastTriggeredAt ?? triggeredAt ?? null,
    enabled: !isDisabled,
    expired,
    targetTimeMs: effectiveMeta.targetTimeMs ?? ('targetTimeMs' in alert ? alert.targetTimeMs : null),
    isLocalTimeAlert,
  };
}

/**
 * Formats an alert date/time input value (`YYYY-MM-DD HH:mm`) for default prefill.
 */
export function formatDateTimeInputValue(timestampMs: number): string {
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) return '';
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
