// ============================================================================
// FILE: src/market/quoteStreamIntegrity.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Validates each incoming WebSocket quote tick (`evaluateQuoteStreamTick`)
//   before it is allowed to update any state store, UI row cache, or chart candle:
//     1. Session Identity Gate: Inspects the raw message envelope (and nested
//        `data`, `payload`, `quote`, `tick`, `session` objects) for any explicit
//        `broker_id`, `account_login`, or `session_epoch` fields. If any present
//        field disagrees with the active session `identity`, the tick is rejected
//        (`'wrong_broker'`, `'wrong_account'`, or `'wrong_epoch'`).
//     2. Monotonic Ordering & Deduplication Gate: Compares the tick against the
//        symbol's previous accepted `QuoteOrderCursor`. Rejects ticks that move
//        backward in time (`'backward_time'`), carry a smaller sequence number
//        (`'lower_sequence'`), or repeat the exact same `tickId` or
//        `(timestampMs, sequence, bid, ask)` tuple (`'duplicate'`).
//     3. Returns `{ accepted: true, cursor }` with a new frozen `QuoteOrderCursor`
//        when the tick passes all checks.
// ============================================================================

// Type representing the active `{ brokerId, accountLogin, sessionEpoch }` session identity.
import type { ActiveBrokerSessionIdentity } from '../state/activeBrokerSession';

// Type representing a normalized quote tick produced by `quoteTickNormalizer`.
import type { NormalizedQuoteFeedUpdate } from '../api/ws/quoteTickNormalizer';

// Helper that normalizes Unix seconds, milliseconds, or microseconds into epoch milliseconds.
import { normalizeQuoteTickTimestampToMs } from '../api/ws/quoteTimestamp';
import { isQuoteStatusExecutable } from './quotePolicy';

// Per-symbol ordering cursor recording the last accepted tick's timestamp, sequence, tickId, bid, and ask.
export type QuoteOrderCursor = Readonly<{
  timestampMs: number;
  sequence?: number;
  tickId?: string;
  bid: number;
  ask: number;
  executable?: boolean;
}>;

// Discriminated union returned by `evaluateQuoteStreamTick`.
export type QuoteStreamAcceptance =
  | { accepted: true; cursor: QuoteOrderCursor }
  | {
    accepted: false;
    reason:
    | 'wrong_broker'
    | 'wrong_account'
    | 'wrong_epoch'
    | 'backward_time'
    | 'lower_sequence'
    | 'duplicate';
  };

// Narrowing helper: returns `value` as a plain key-value record if it is a non-null, non-array object, else `null`.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

// Collects the root object plus any nested `data`, `payload`, `quote`, `tick`, and `session` records.
const collectRecords = (value: unknown): Record<string, unknown>[] => {
  const root = asRecord(value);
  if (!root) return [];

  // Extract first-level nested candidate containers.
  const first = [root.data, root.payload, root.quote, root.tick, root.session]
    .map(asRecord)
    .filter((record): record is Record<string, unknown> => Boolean(record));

  // Extract second-level `session` objects inside any first-level container.
  const nestedSessions = first
    .map((record) => asRecord(record.session))
    .filter((record): record is Record<string, unknown> => Boolean(record));

  return [root, ...first, ...nestedSessions];
};

// Collects all unique non-empty string/number values found under `keys` across `records`.
const collectIdentityValues = (
  records: readonly Record<string, unknown>[],
  keys: readonly string[],
): string[] => {
  const values = new Set<string>();
  for (const record of records) {
    for (const key of keys) {
      const raw = record[key];
      if (typeof raw === 'string' || typeof raw === 'number') {
        const value = String(raw).trim();
        if (value) values.add(value);
      }
    }
  }

  return [...values];
};

// Parses `value` into a non-negative safe integer sequence number, or `undefined` if absent/invalid.
const parseSequence = (value: string | number | undefined): number | undefined => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
};

// Evaluates whether a normalized quote tick belongs to `identity` and advances smoothly past `previous`.
export const evaluateQuoteStreamTick = (
  // Raw incoming payload object (inspected for optional broker/account/epoch fields).
  raw: unknown,

  // Normalized quote update fields (`bid`, `ask`, `timestamp`, `sequence`, `tickId`).
  update: NormalizedQuoteFeedUpdate,

  // Expected active broker session identity.
  identity: ActiveBrokerSessionIdentity,

  // Optional cursor from the previous accepted tick for this symbol.
  previous?: QuoteOrderCursor,

  // Fallback client receipt timestamp (`Date.now()`) when `update.timestamp` is absent.
  receivedAt: number = Date.now(),
): QuoteStreamAcceptance => {
  // Gather all nested envelope objects from `raw`.
  const records = collectRecords(raw);

  // Reject if any explicit `broker_id` / `brokerId` disagrees with `identity.brokerId` (case-insensitive).
  const brokers = collectIdentityValues(records, ['broker_id', 'brokerId']);
  if (brokers.some((value) => value.toLowerCase() !== identity.brokerId.toLowerCase())) {
    return { accepted: false, reason: 'wrong_broker' };
  }

  // Reject if any explicit `account_login` / `accountLogin` disagrees with `identity.accountLogin`.
  const accounts = collectIdentityValues(records, ['account_login', 'accountLogin']);
  if (accounts.some((value) => value !== identity.accountLogin)) {
    return { accepted: false, reason: 'wrong_account' };
  }

  // Reject if any explicit `session_epoch` / `sessionEpoch` disagrees with `identity.sessionEpoch`.
  const epochs = collectIdentityValues(records, ['session_epoch', 'sessionEpoch']);
  if (epochs.some((value) => Number(value) !== identity.sessionEpoch)) {
    return { accepted: false, reason: 'wrong_epoch' };
  }

  // Normalize tick timestamp to milliseconds (falling back to `receivedAt`), sequence, and optional `tickId`.
  const timestampMs = normalizeQuoteTickTimestampToMs(update.timestamp) ?? receivedAt;
  const sequence = parseSequence(update.sequence);
  const tickId = update.tickId?.trim() || undefined;
  const executable = isQuoteStatusExecutable(update);

  // If a `previous` cursor exists for this symbol, enforce monotonic time, sequence, and deduplication.
  if (previous) {
    // Reject ticks whose timestamp is older than the previous accepted tick.
    if (timestampMs < previous.timestampMs) {
      return { accepted: false, reason: 'backward_time' };
    }

    // Reject ticks whose sequence number is smaller than the previous accepted sequence number.
    if (
      sequence !== undefined &&
      previous.sequence !== undefined &&
      sequence < previous.sequence
    ) {
      return { accepted: false, reason: 'lower_sequence' };
    }

    // Reject duplicate ticks (same `tickId`, or identical `timestampMs`, `sequence`, `bid`, and `ask`),
    // EXCEPT when recovering from a non-executable (`stale`/`degraded`/`not_tradable`) state back to
    // an executable live quote at the same timestamp/price.
    const recoversToExecutable = previous.executable === false && executable === true;
    if (
      !recoversToExecutable &&
      (
        (tickId && tickId === previous.tickId) ||
        (
          timestampMs === previous.timestampMs &&
          sequence === previous.sequence &&
          update.bid === previous.bid &&
          update.ask === previous.ask
        )
      )
    ) {
      return { accepted: false, reason: 'duplicate' };
    }
  }

  // Tick is valid and fresh: return `accepted: true` with the new frozen `QuoteOrderCursor`.
  return {
    accepted: true,
    cursor: Object.freeze({
      timestampMs,
      ...(sequence === undefined ? {} : { sequence }),
      ...(tickId ? { tickId } : {}),
      bid: update.bid,
      ask: update.ask,
      executable,
    }),
  };
};
