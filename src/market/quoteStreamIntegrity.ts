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

// Per-symbol ordering cursor recording the last accepted tick's source revision,
// timestamp, sequence, tickId, bid, and ask.
export type QuoteOrderCursor = Readonly<{
  sourceRevision?: number;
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
    | 'stale_source_revision'
    | 'backward_time'
    | 'lower_sequence'
    | 'duplicate';
  };

// Narrowing helper: returns `value` as a plain key-value record if it is a non-null, non-array object, else `null`.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

// Hoisted identity field key constants (no per-tick array literals).
const BROKER_ID_KEYS = ['broker_id', 'brokerId'] as const;
const ACCOUNT_LOGIN_KEYS = ['account_login', 'accountLogin'] as const;
const SESSION_EPOCH_KEYS = ['session_epoch', 'sessionEpoch'] as const;
const NESTED_RECORD_KEYS = ['data', 'payload', 'quote', 'tick', 'session'] as const;

// 1-slot cache for lowercased active brokerId so steady-state ticks skip repeated `.toLowerCase()`.
let cachedExpectedBrokerRaw = '';
let cachedExpectedBrokerLower = '';
const getExpectedBrokerLower = (brokerId: string): string => {
  if (brokerId === cachedExpectedBrokerRaw) {
    return cachedExpectedBrokerLower;
  }
  cachedExpectedBrokerRaw = brokerId;
  cachedExpectedBrokerLower = brokerId.toLowerCase();
  return cachedExpectedBrokerLower;
};

const hasBrokerMismatchOnRecord = (
  record: Record<string, unknown>,
  expectedBrokerLower: string,
): boolean => {
  for (let i = 0; i < BROKER_ID_KEYS.length; i += 1) {
    const raw = record[BROKER_ID_KEYS[i]];
    if (typeof raw === 'string' || typeof raw === 'number') {
      const value = String(raw).trim();
      if (value && value.toLowerCase() !== expectedBrokerLower) {
        return true;
      }
    }
  }
  return false;
};

const hasAccountMismatchOnRecord = (
  record: Record<string, unknown>,
  expectedAccountLogin: string,
): boolean => {
  for (let i = 0; i < ACCOUNT_LOGIN_KEYS.length; i += 1) {
    const raw = record[ACCOUNT_LOGIN_KEYS[i]];
    if (typeof raw === 'string' || typeof raw === 'number') {
      const value = String(raw).trim();
      if (value && value !== expectedAccountLogin) {
        return true;
      }
    }
  }
  return false;
};

const hasEpochMismatchOnRecord = (
  record: Record<string, unknown>,
  expectedSessionEpoch: number,
): boolean => {
  for (let i = 0; i < SESSION_EPOCH_KEYS.length; i += 1) {
    const raw = record[SESSION_EPOCH_KEYS[i]];
    if (typeof raw === 'string' || typeof raw === 'number') {
      const value = String(raw).trim();
      if (value && Number(value) !== expectedSessionEpoch) {
        return true;
      }
    }
  }
  return false;
};

// Zero-allocation identity mismatch check across root, first-level nested
// containers (`data`, `payload`, `quote`, `tick`, `session`), and second-level
// `session` records. Preserves exact precedence: broker -> account -> epoch.
const findIdentityMismatch = (
  raw: unknown,
  identity: ActiveBrokerSessionIdentity,
): 'wrong_broker' | 'wrong_account' | 'wrong_epoch' | null => {
  const root = asRecord(raw);
  if (!root) return null;

  const expectedBrokerLower = getExpectedBrokerLower(identity.brokerId);

  // Fast path: probe direct fields on `root` and check whether any nested container exists.
  const nestedData = asRecord(root.data);
  const nestedPayload = asRecord(root.payload);
  const nestedQuote = asRecord(root.quote);
  const nestedTick = asRecord(root.tick);
  const nestedSession = asRecord(root.session);

  // 1. Check broker_id / brokerId across root first; if flat (common case), skip nested probes.
  if (hasBrokerMismatchOnRecord(root, expectedBrokerLower)) {
    return 'wrong_broker';
  }

  if (!nestedData && !nestedPayload && !nestedQuote && !nestedTick && !nestedSession) {
    if (hasAccountMismatchOnRecord(root, identity.accountLogin)) {
      return 'wrong_account';
    }
    if (hasEpochMismatchOnRecord(root, identity.sessionEpoch)) {
      return 'wrong_epoch';
    }
    return null;
  }

  // Nested container path (still zero array / Set allocations):
  // Pass 1: broker mismatch across all first-level containers + their nested `.session`.
  for (let i = 0; i < NESTED_RECORD_KEYS.length; i += 1) {
    const child = asRecord(root[NESTED_RECORD_KEYS[i]]);
    if (!child) continue;
    if (hasBrokerMismatchOnRecord(child, expectedBrokerLower)) return 'wrong_broker';
    const childSession = asRecord(child.session);
    if (childSession && hasBrokerMismatchOnRecord(childSession, expectedBrokerLower)) {
      return 'wrong_broker';
    }
  }

  // Pass 2: account mismatch across root + first-level containers + their nested `.session`.
  if (hasAccountMismatchOnRecord(root, identity.accountLogin)) return 'wrong_account';
  for (let i = 0; i < NESTED_RECORD_KEYS.length; i += 1) {
    const child = asRecord(root[NESTED_RECORD_KEYS[i]]);
    if (!child) continue;
    if (hasAccountMismatchOnRecord(child, identity.accountLogin)) return 'wrong_account';
    const childSession = asRecord(child.session);
    if (childSession && hasAccountMismatchOnRecord(childSession, identity.accountLogin)) {
      return 'wrong_account';
    }
  }

  // Pass 3: session epoch mismatch across root + first-level containers + their nested `.session`.
  if (hasEpochMismatchOnRecord(root, identity.sessionEpoch)) return 'wrong_epoch';
  for (let i = 0; i < NESTED_RECORD_KEYS.length; i += 1) {
    const child = asRecord(root[NESTED_RECORD_KEYS[i]]);
    if (!child) continue;
    if (hasEpochMismatchOnRecord(child, identity.sessionEpoch)) return 'wrong_epoch';
    const childSession = asRecord(child.session);
    if (childSession && hasEpochMismatchOnRecord(childSession, identity.sessionEpoch)) {
      return 'wrong_epoch';
    }
  }

  return null;
};

// Parses `value` into a non-negative safe integer sequence number, or `undefined` if absent/invalid.
const parseSequence = (value: string | number | undefined): number | undefined => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
};

// Parses `value` into a positive safe integer source revision, or `undefined` if absent/invalid.
const parseSourceRevision = (value: number | undefined): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;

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
  // Zero-allocation fast-path session identity verification.
  const mismatch = findIdentityMismatch(raw, identity);
  if (mismatch !== null) {
    return { accepted: false, reason: mismatch };
  }

  // Normalize tick timestamp to milliseconds (falling back to `receivedAt`), source revision,
  // sequence, and optional `tickId`.
  let timestampMs = normalizeQuoteTickTimestampToMs(update.timestamp) ?? receivedAt;
  const sourceRevision = parseSourceRevision(update.sourceRevision);
  const sequence = parseSequence(update.sequence);
  const tickId = update.tickId?.trim() || undefined;
  const executable = isQuoteStatusExecutable(update);

  // If a `previous` cursor exists for this symbol, follow the backend's ordering contract
  // (`tick_bridge.go` `compare_payload_order`):
  //   1. `source_revision` is authoritative across quote-source/LP failovers:
  //      - lower revision is strictly fenced (`stale_source_revision`);
  //      - higher revision supersedes the old source's clock/sequence baseline immediately.
  //   2. Within the same revision (or when revision is absent), enforce monotonic time,
  //      sequence, and deduplication.
  let sourceRevisionAdvanced = false;
  if (
    previous &&
    sourceRevision !== undefined &&
    previous.sourceRevision !== undefined &&
    sourceRevision !== previous.sourceRevision
  ) {
    if (sourceRevision < previous.sourceRevision) {
      return { accepted: false, reason: 'stale_source_revision' };
    }
    sourceRevisionAdvanced = true;
  }

  if (previous && !sourceRevisionAdvanced) {
    // Mixed-resolution tolerance: when a prior snapshot/tick carried millisecond
    // precision (e.g. `1790241466611`) and the next incremental tick arrives in
    // the exact same UTC second with Unix-second resolution (`1790241466` ->
    // `1790241466000`), clamp to `previous.timestampMs` instead of falsely
    // rejecting it as `backward_time`. Earlier seconds still reject as backward.
    if (timestampMs < previous.timestampMs) {
      const rawNumericTimestamp =
        typeof update.timestamp === 'number' && Number.isFinite(update.timestamp)
          ? update.timestamp
          : null;
      const isSameSecondUnixTruncation =
        rawNumericTimestamp !== null &&
        rawNumericTimestamp > 0 &&
        rawNumericTimestamp < 1e11 &&
        previous.timestampMs - timestampMs < 1_000 &&
        Math.floor(timestampMs / 1_000) === Math.floor(previous.timestampMs / 1_000);
      if (isSameSecondUnixTruncation) {
        timestampMs = previous.timestampMs;
      }
    }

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

  // Tick is valid and fresh: build frozen `QuoteOrderCursor` directly (no conditional spreads).
  const cursor: {
    sourceRevision?: number;
    timestampMs: number;
    sequence?: number;
    tickId?: string;
    bid: number;
    ask: number;
    executable?: boolean;
  } = {
    timestampMs,
    bid: update.bid,
    ask: update.ask,
    executable,
  };
  if (sourceRevision !== undefined) cursor.sourceRevision = sourceRevision;
  if (sequence !== undefined) cursor.sequence = sequence;
  if (tickId) cursor.tickId = tickId;

  return {
    accepted: true,
    cursor: Object.freeze(cursor),
  };
};
