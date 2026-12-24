// ============================================================================
// FILE: src/state/terminalJournalState.ts
//
// WHAT THIS FILE DOES:
// Defines the persisted Zustand store (`useTerminalJournalState`) and domain
// logging helpers for the local MT5-style Terminal Journal (`Trades`,
// `Accounts`, `Actions`, `Terminal`, `Network`, `Notes`).
//
// Key capabilities:
// - Retains up to 500 entries within a 90-day rolling window, persisted to
//   AsyncStorage via `createDeferredJsonStorage` and sanitized via
//   `sanitizeTerminalJournalMessage`.
// - Tracks in-flight trade and account requests (`pendingRequests`) so when
//   the HTTP response arrives, both the result row and the original request
//   row receive the measured round-trip latency (`latencyMs`).
// - Matches backend realtime WebSocket execution events by `client_order_id`
//   (`executionWatches`) to emit `origin: 'Terminal'` (`Order executed` /
//   `Close executed`) rows alongside `origin: 'Gateway'` rows.
//
// WHAT THIS DOES IN THE UI:
// - Directly feeds the local log rows, source filter tabs, severity badges,
//   `Gateway` / `Terminal` origin tags, and `LATENCY` column (`latencyMs` in
//   0.1 ms precision) rendered on the Journal screen (`JournalScreen.tsx`).
// ============================================================================

// Import AsyncStorage to persist terminal journal entries on device.
import AsyncStorage from '@react-native-async-storage/async-storage';

// Import `create` from Zustand to construct the reactive journal store.
import { create } from 'zustand';

// Import `persist` middleware from Zustand to connect the store to deferred JSON storage.
import { persist } from 'zustand/middleware';

// Import the deferred JSON storage adapter so journal writes never block UI frames.
import { createDeferredJsonStorage } from './deferredJsonStorage';

// Import burst state + coalescer so 50-100 trade bursts defer AsyncStorage serialization and UI notifications.
import {
  isMarketOrderBurstActive,
  subscribeMarketOrderBurst,
} from '../api/orders/marketOrderInFlight';
import { installBurstCoalescedSubscribe } from './storeBurstCoalescer';
import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame';

// Import helper to resolve the active trading account login when a caller omits `accountLogin`.
import { resolveTradingLogin } from './tradingLogin';

// Import sanitizer to strip tokens and URL secrets before persisting journal messages.
import { sanitizeTerminalJournalMessage } from './terminalJournalSecurity';

// Import high-resolution monotonic clock helper for measuring execution latency.
import { getApiLatencyNow } from '../utils/apiLatency';
import { registerMemoryPressureListener } from '../utils/memoryPressure';
import { recordTradeJournalLatencyMs } from './connectionLatency';

// UI: Category tabs/filters available on the Journal screen.
export type TerminalJournalSource = 'Trades' | 'Accounts' | 'Actions' | 'Terminal' | 'Network' | 'Notes';

// UI: Severity level controlling row icon and badge color in the Journal UI.
export type TerminalJournalLevel = 'info' | 'success' | 'error';

/**
 * Which side reported a trade row: `Gateway` rows come from the phone's own
 * request/response with the trading gateway; `Terminal` rows come from the
 * backend's realtime execution event for that same command.
 */
// UI: Origin label displayed on trade journal rows (`Gateway` vs `Terminal`).
export type TerminalJournalOrigin = 'Gateway' | 'Terminal';

// Shape of a single persisted terminal journal row.
export type TerminalJournalEntry = {
  // Unique identifier for FlatList keying and latency back-patching.
  id: string;

  // ISO-8601 creation timestamp displayed in the journal row's timestamp column.
  createdAt: string;

  // UI: Source category (`Trades`, `Accounts`, etc.) used by Journal filter tabs.
  source: TerminalJournalSource;

  // UI: Severity level (`info`, `success`, `error`) used for visual styling.
  level: TerminalJournalLevel;

  // UI: Redacted human-readable log message displayed in the journal row.
  message: string;

  // Optional account login string used to scope entries to the active account on the Journal screen.
  accountLogin?: string;

  /** Request-to-result time of the trade command this entry reports (0.1 ms). */
  // UI: Round-trip latency in milliseconds displayed in the Journal's LATENCY column.
  latencyMs?: number;

  // UI: Optional origin badge (`Gateway` or `Terminal`).
  origin?: TerminalJournalOrigin;
};

// Input shape accepted by `addEntry` (`id` and `createdAt` are auto-generated if omitted).
type TerminalJournalEntryInput = Omit<TerminalJournalEntry, 'id' | 'createdAt'> & {
  id?: string;
  createdAt?: string;
};

// Input payload describing a market order request for journal formatting and latency pairing.
type MarketOrderJournalPayload = {
  account_login?: string | number;
  symbol?: string;
  side?: string;
  volume?: number;
  price_sl?: number | null;
  price_tp?: number | null;

  /** Date.now() when the order request started; drives the entry latency. */
  started_at_ms?: number;
};

// Subset of market order HTTP response fields used to format fill prices and tickets in the journal.
type MarketOrderJournalResponse = {
  account_login?: string | number;
  symbol?: string;
  side?: string;
  volume?: number;
  price?: number;
  price_open?: number;
  price_current?: number;
  ticket?: string | number;
  order_ticket?: string | number;
  position_ticket?: string | number;
  message?: string;
  status?: string;
};

// Input payload describing a position SL/TP/trailing-stop modification request.
type PositionModifyJournalPayload = {
  price_sl?: number | null;
  price_tp?: number | null;
  trailing_stop?: number | null;
  trailing_step?: number | null;
};

// Subset of position close/modify HTTP response fields used for journal formatting.
type PositionJournalResponse = {
  account_login?: string | number;
  symbol?: string;
  side?: string;
  volume?: number;
  volume_closed?: number;
  volume_total?: number;
  price?: number;
  price_open?: number;
  price_close?: number;
  price_current?: number;
  price_sl?: number | null;
  price_tp?: number | null;
  ticket?: string | number;
  order_ticket?: string | number;
  position_ticket?: string | number;
  message?: string;
  status?: string;
};

// Realtime event payload when a server-side Stop Loss or Take Profit closes a position.
export type ProtectionTriggeredJournalPayload = {
  ticket?: string | number;
  position_ticket?: string | number;
  account_login?: string | number;
  symbol?: string;
  price_close?: number | string;
  price?: number | string;
  reason?: string;
  type?: string;
  event?: string;
};

// Shape of the `useTerminalJournalState` Zustand store.
type TerminalJournalState = {
  // UI: Newest-first list of journal entries rendered on the Journal screen.
  entries: TerminalJournalEntry[];

  // UI: Prepends a new sanitized entry to `entries` and prunes expired/excess rows.
  addEntry: (entry: TerminalJournalEntryInput) => void;

  // UI: Clears all local journal entries when the user taps Clear in the Journal screen.
  clearEntries: () => void;

  // UI: Back-fills `latencyMs` onto an existing request row once its response arrives.
  setEntryLatency: (id: string, latencyMs: number) => void;

  // Prunes entries older than 90 days or beyond the 500-entry cap.
  pruneExpiredEntries: (nowMs?: number) => void;
};

// Maximum number of journal entries retained in memory and AsyncStorage.
const TERMINAL_JOURNAL_MAX_ENTRIES = 500;

// Rolling retention window in days for journal entries.
const TERMINAL_JOURNAL_RETENTION_DAYS = 90;

// Monotonically cycling counter appended to generated entry IDs to prevent same-millisecond collisions.
let journalEntrySequence = 0;

// Request rows waiting for their result, keyed per command. The result's
// latency is also written back onto the request row, like the web terminal.
const pendingRequests = new Map<string, {
  startedAtMs: number;
  entryId: string;

  /** Measured gateway round trip (send -> HTTP response), when reported. */
  gatewayLatencyMs?: number;
}>();

// Maximum number of in-flight requests tracked simultaneously in `pendingRequests`.
const PENDING_REQUEST_MAX = 50;

/** Latency is kept to 0.1 ms, the precision the web terminal shows. */
function roundLatencyMs(latencyMs: number): number {
  return Math.max(0, Math.round(latencyMs * 10) / 10);
}

// Computes whole-flow elapsed milliseconds from `startedAtMs` to `Date.now()`.
function measureLatencyMs(startedAtMs: number | undefined): number | undefined {
  if (typeof startedAtMs !== 'number' || !Number.isFinite(startedAtMs)) {
    return undefined;
  }

  return Math.max(0, Math.round(Date.now() - startedAtMs));
}

// Registers a newly started request row in `pendingRequests`, evicting the oldest entry if over 50.
function markRequestStarted(key: string, entryId: string, startedAtMs = Date.now()): void {
  pendingRequests.delete(key);
  pendingRequests.set(key, { startedAtMs, entryId });
  if (pendingRequests.size > PENDING_REQUEST_MAX) {
    const oldestKey = pendingRequests.keys().next().value;
    if (oldestKey !== undefined) pendingRequests.delete(oldestKey);
  }
}

// Consumes a pending request by `key`, back-fills its request row's `latencyMs`, and returns the latency.
function takeRequestLatencyMs(key: string): number | undefined {
  const pending = pendingRequests.get(key);
  if (!pending) {
    return undefined;
  }

  pendingRequests.delete(key);

  // Prefer the gateway round trip, which is what the web terminal reports.
  // The whole-flow time also counts symbol retries and async fill polling.
  const latencyMs = pending.gatewayLatencyMs ?? measureLatencyMs(pending.startedAtMs);
  if (latencyMs !== undefined) {
    useTerminalJournalState.getState().setEntryLatency(pending.entryId, latencyMs);
  }

  return latencyMs;
}

// Records the measured HTTP gateway round-trip duration onto a pending request entry.
function noteGatewayLatencyMs(key: string, durationMs: number): void {
  const pending = pendingRequests.get(key);
  if (pending && Number.isFinite(durationMs) && durationMs >= 0) {
    // Last response wins: after a symbol retry, the accepted attempt is last.
    pending.gatewayLatencyMs = Math.round(durationMs * 100) / 100;
  }
}

/** Reports the POST /orders round trip for the journal's LATENCY column. */
export function recordMarketOrderGatewayLatency(
  payload: Pick<MarketOrderJournalPayload, 'started_at_ms'>,
  durationMs: number,
): void {
  noteGatewayLatencyMs(`order:${payload.started_at_ms}`, durationMs);
}

/** Reports the close-position request round trip for the LATENCY column. */
export function recordClosePositionGatewayLatency(ticketId: string | number, durationMs: number): void {
  noteGatewayLatencyMs(`close:${ticketId}`, durationMs);
}

/** Reports the modify-position request round trip for the LATENCY column. */
export function recordModifyPositionGatewayLatency(ticketId: string | number, durationMs: number): void {
  noteGatewayLatencyMs(`modify:${ticketId}`, durationMs);
}

// Account flows log "<flow> requested ..." then "<flow> succeeded/failed ...".
// Longest prefixes first so "broker detail login" is not read as "login".
const ACCOUNT_FLOW_PREFIXES = ['broker detail login', 'demo account', 'account switch', 'login'];

// Maps an account journal message to its flow correlation key (e.g. `'account:login'`).
function getAccountFlowKey(message: string): string | undefined {
  const lower = message.toLowerCase();
  const prefix = ACCOUNT_FLOW_PREFIXES.find((candidate) => lower.startsWith(candidate));
  return prefix ? `account:${prefix}` : undefined;
}

// Generates a unique ID for a new terminal journal entry.
function createEntryId(source: TerminalJournalSource): string {
  journalEntrySequence = (journalEntrySequence + 1) % 100000;
  return `terminal-${source.toLowerCase()}-${Date.now()}-${journalEntrySequence}`;
}

// WeakMap caching parsed epoch millisecond timestamps per entry object so retention filtering avoids repeated `Date.parse` calls.
const parsedEntryTimeCache = new WeakMap<Pick<TerminalJournalEntry, 'createdAt'>, number>();

// Parses and caches `entry.createdAt` into epoch milliseconds.
function parseEntryTimeMs(entry: Pick<TerminalJournalEntry, 'createdAt'>): number {
  const cached = parsedEntryTimeCache.get(entry);
  if (cached !== undefined) {
    return cached;
  }

  const time = Date.parse(entry.createdAt);
  const resolved = Number.isFinite(time) ? time : 0;
  parsedEntryTimeCache.set(entry, resolved);

  return resolved;
}

// Computes local midnight (`00:00:00.000`) for `nowMs`.
function getLocalDayStartMs(nowMs: number): number {
  const date = new Date(nowMs);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

// Computes the earliest timestamp retained by the 90-day rolling window.
function getRetentionStartMs(nowMs: number): number {
  const date = new Date(getLocalDayStartMs(nowMs));
  date.setDate(date.getDate() - (TERMINAL_JOURNAL_RETENTION_DAYS - 1));
  return date.getTime();
}

// Filters `entries` to those within the 90-day retention window and caps the list at 500 entries.
function retainRecentEntries(entries: TerminalJournalEntry[], nowMs = Date.now()) {
  if (entries.length === 0) {
    return entries;
  }
  const retentionStartMs = getRetentionStartMs(nowMs);
  const capped = entries.length > TERMINAL_JOURNAL_MAX_ENTRIES
    ? entries.slice(0, TERMINAL_JOURNAL_MAX_ENTRIES)
    : entries;

  // Fast O(1) tail check for newest-first journal bursts: when both the newest and
  // oldest entry in the capped window are within 90 days (99.9% of live trade appends),
  // skip scanning and re-allocating a 400-element filtered copy on every single trade row.
  const firstTime = parseEntryTimeMs(capped[0]);
  const lastTime = parseEntryTimeMs(capped[capped.length - 1]);
  if (firstTime >= retentionStartMs && lastTime >= retentionStartMs) {
    return capped;
  }

  return capped.filter((entry) => parseEntryTimeMs(entry) >= retentionStartMs);
}

// Resolves a trimmed account login string from an explicit value or the active trading session.
function normalizeAccountLogin(value?: string | number): string | undefined {
  const explicit = value === undefined ? undefined : String(value).trim();
  if (explicit) {
    return explicit;
  }

  const resolved = resolveTradingLogin();

  return resolved === undefined ? undefined : String(resolved);
}

// Trims a symbol string, returning `undefined` when blank.
function normalizeSymbol(value: unknown): string | undefined {
  const symbol = typeof value === 'string' ? value.trim() : '';
  return symbol || undefined;
}

// Normalizes an order side value to `'buy'` or `'sell'`.
function normalizeSide(value: unknown): 'buy' | 'sell' {
  return String(value ?? '').toLowerCase() === 'sell' ? 'sell' : 'buy';
}

// Formats the MT5-style `'12345': ` login prefix prepended to journal messages.
function formatLoginPrefix(login?: string): string {
  return login ? `'${login}': ` : '';
}

// Formats a positive numeric trade volume to 2 decimal places, or returns `null` if invalid.
function formatVolume(value: unknown): string | null {
  const volume = typeof value === 'number' && Number.isFinite(value) ? value : Number(value);
  if (!Number.isFinite(volume) || volume <= 0) {
    return null;
  }

  return Number(volume.toFixed(2)).toFixed(2);
}

// Formats a trade volume or falls back to `'unknown volume'`.
function formatRequiredVolume(value: unknown): string {
  return formatVolume(value) ?? 'unknown volume';
}

// Formats a positive trade price with symbol-appropriate decimal precision (3 for JPY, 2 for XAU/large prices, 5 otherwise).
function formatPrice(value: unknown, symbol?: string): string | null {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }

  const upper = symbol?.toUpperCase() ?? '';
  const decimals = upper.includes('JPY') ? 3 : upper.includes('XAU') || Math.abs(numeric) >= 100 ? 2 : 5;

  return numeric.toFixed(decimals);
}

// Formats optional `sl` and `tp` stop prices for a market order journal message.
function formatStops(payload: MarketOrderJournalPayload): string {
  const symbol = normalizeSymbol(payload.symbol);
  const parts: string[] = [];
  const sl = formatPrice(payload.price_sl, symbol);
  const tp = formatPrice(payload.price_tp, symbol);
  if (sl) parts.push(`sl: ${sl}`);
  if (tp) parts.push(`tp: ${tp}`);

  return parts.length > 0 ? `, ${parts.join(', ')}` : '';
}

// Builds the human-readable market order description (e.g. `market BUY 0.01 EURUSD, sl: 1.08000`).
function buildMarketOrderText(payload: MarketOrderJournalPayload): string {
  const side = normalizeSide(payload.side).toUpperCase();
  const symbol = normalizeSymbol(payload.symbol);
  const symbolText = symbol ? ` ${symbol}` : '';

  return `market ${side} ${formatRequiredVolume(payload.volume)}${symbolText}${formatStops(payload)}`;
}

// Extracts a string ticket number from an order or position response payload.
function getOrderTicket(response?: MarketOrderJournalResponse | PositionJournalResponse): string | undefined {
  const ticket = response?.order_ticket ?? response?.ticket ?? response?.position_ticket;
  return ticket === undefined || ticket === null ? undefined : String(ticket);
}

// Extracts a readable error message from an unknown error or Axios-like response object.
function getErrorMessage(error: unknown): string {
  const source = error as {
    message?: unknown;
    response?: { data?: { message?: unknown; error?: unknown } };
    data?: { message?: unknown; error?: unknown };
  };

  const message =
    source?.response?.data?.message ??
    source?.response?.data?.error ??
    source?.data?.message ??
    source?.data?.error ??
    source?.message;

  return typeof message === 'string' && message.trim() ? message.trim() : 'request failed';
}

// Coalesce foreground terminal journal writes into a 2s window (app backgrounding
// still calls `flushTerminalJournalStorage()` immediately) to prevent 150 KB
// AsyncStorage rewrites on every tap or trade log event.
const TERMINAL_JOURNAL_IDLE_FLUSH_DEBOUNCE_MS = 2_000;

// Defers AsyncStorage JSON serialization while an order burst is actively running.
const scheduleTerminalJournalFlush = (action: () => void): (() => void) => {
  if (!isMarketOrderBurstActive()) {
    let cancelFrame: (() => void) | null = null;
    const debounceTimer = setTimeout(() => {
      cancelFrame = scheduleAfterVisualFrame(action);
    }, TERMINAL_JOURNAL_IDLE_FLUSH_DEBOUNCE_MS);
    (debounceTimer as { unref?: () => void }).unref?.();
    return () => {
      clearTimeout(debounceTimer);
      cancelFrame?.();
      cancelFrame = null;
    };
  }

  let done = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unsubscribe: (() => void) | null = null;
  let cancelFrame: (() => void) | null = null;
  const finish = () => {
    if (done) return;
    done = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }

    cancelFrame = scheduleAfterVisualFrame(action);
  };

  unsubscribe = subscribeMarketOrderBurst(() => {
    if (!isMarketOrderBurstActive()) {
      finish();
    }
  });

  timer = setTimeout(finish, 2500);
  (timer as { unref?: () => void }).unref?.();

  return () => {
    done = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }

    cancelFrame?.();
    cancelFrame = null;
  };
};

// Create the deferred JSON storage adapter for `terminalJournalEntries` in AsyncStorage.
const terminalJournalPersistence = createDeferredJsonStorage<Pick<TerminalJournalState, 'entries'>>(
  AsyncStorage,
  error => console.error('[Journal] Terminal journal storage failed', error),
  scheduleTerminalJournalFlush,
);

// Suppresses disk writes while trimming in-memory rows under OS `memoryWarning`
// so AsyncStorage retains the full pre-trim journal history.
let suppressTerminalJournalPersistWrite = false;

const memoryTrimSafeTerminalJournalStorage: typeof terminalJournalPersistence.storage = {
  getItem: (name) => terminalJournalPersistence.storage.getItem(name),
  setItem: (name, value) => {
    if (suppressTerminalJournalPersistWrite) {
      return;
    }
    return terminalJournalPersistence.storage.setItem(name, value);
  },
  removeItem: (name) => terminalJournalPersistence.storage.removeItem(name),
};

// Export the manual flush helper for tests and shutdown hooks.
export const flushTerminalJournalStorage = terminalJournalPersistence.flush;

// Create the persisted `useTerminalJournalState` Zustand store.
export const useTerminalJournalState = create<TerminalJournalState>()(
  persist(
    (set) => ({
      entries: [],

      // UI: Sanitizes and prepends a new journal row to the Journal screen list.
      addEntry: (entry) =>
        set((state) => {
          const createdAt = entry.createdAt ?? new Date().toISOString();
          const next: TerminalJournalEntry = {
            id: entry.id ?? createEntryId(entry.source),
            createdAt,
            source: entry.source,
            level: entry.level,

            // The terminal journal is persisted in AsyncStorage. Treat every
            // caller message as untrusted backend text and strip credentials
            // and URL query values before it can reach disk/support exports.
            message: sanitizeTerminalJournalMessage(entry.message),
            accountLogin: entry.accountLogin,
            ...(typeof entry.latencyMs === 'number' && Number.isFinite(entry.latencyMs)
              ? { latencyMs: roundLatencyMs(entry.latencyMs) }
              : {}),
            ...(entry.origin ? { origin: entry.origin } : {}),
          };

          if (next.source === 'Trades' && typeof next.latencyMs === 'number') {
            recordTradeJournalLatencyMs({
              latencyMs: next.latencyMs,
              accountLogin: next.accountLogin,
              createdAt: next.createdAt,
            });
          }

          return {
            entries: retainRecentEntries([next, ...state.entries]),
          };
        }),

      // UI: Clears all local journal entries from the Journal screen.
      clearEntries: () => set({ entries: [] }),

      // UI: Updates `latencyMs` on an existing request row so its LATENCY badge appears in the Journal UI.
      setEntryLatency: (id, latencyMs) =>
        set((state) => {
          const index = state.entries.findIndex((entry) => entry.id === id);
          if (index < 0 || !Number.isFinite(latencyMs)) {
            return state;
          }

          const entries = state.entries.slice();
          const roundedLatency = roundLatencyMs(latencyMs);
          entries[index] = { ...entries[index], latencyMs: roundedLatency };

          if (entries[index].source === 'Trades') {
            recordTradeJournalLatencyMs({
              latencyMs: roundedLatency,
              accountLogin: entries[index].accountLogin,
              createdAt: new Date().toISOString(),
            });
          }

          return { entries };
        }),

      // Filters out entries older than 90 days or beyond the 500-row cap.
      pruneExpiredEntries: (nowMs = Date.now()) =>
        set((state) => ({ entries: retainRecentEntries(state.entries, nowMs) })),
    }),
    {
      name: 'terminalJournalEntries',
      storage: memoryTrimSafeTerminalJournalStorage,
      partialize: (state) => ({ entries: state.entries }),
    },
  ),
);

installBurstCoalescedSubscribe(useTerminalJournalState, {
  fallbackMs: 1000,
  maxDeferMs: 2500,
});

const MEMORY_WARNING_MAX_TERMINAL_JOURNAL_ENTRIES = 50;
const TRADE_BURST_MAX_TERMINAL_JOURNAL_ENTRIES = 150;

registerMemoryPressureListener((reason) => {
  const isSevereTrim = reason === 'memoryWarning' || reason === 'manual';
  const isTradeTrim = (reason as string) === 'tradeClose' || (reason as string) === 'tradeBurst';
  if (!isSevereTrim && !isTradeTrim) {
    return;
  }

  // Prune stale execution watches and cap in-flight latency tracking maps.
  pruneExecutionWatches(getApiLatencyNow());
  while (pendingRequests.size > 20) {
    const oldestKey = pendingRequests.keys().next().value;
    if (oldestKey === undefined) break;
    pendingRequests.delete(oldestKey);
  }

  const maxEntries = isSevereTrim
    ? MEMORY_WARNING_MAX_TERMINAL_JOURNAL_ENTRIES
    : TRADE_BURST_MAX_TERMINAL_JOURNAL_ENTRIES;

  if (useTerminalJournalState.getState().entries.length <= maxEntries) {
    return;
  }

  // Flush any unsaved entries first, then trim ONLY the in-memory Zustand list
  // while leaving AsyncStorage persistence intact.
  void flushTerminalJournalStorage();
  suppressTerminalJournalPersistWrite = true;
  try {
    useTerminalJournalState.setState((state) => {
      if (state.entries.length <= maxEntries) {
        return state;
      }
      return {
        entries: state.entries.slice(0, maxEntries),
      };
    });
  } finally {
    suppressTerminalJournalPersistWrite = false;
  }
});

// Convenience imperative wrapper around `useTerminalJournalState.getState().addEntry`.
export function addTerminalJournalEntry(entry: TerminalJournalEntryInput): void {
  useTerminalJournalState.getState().addEntry(entry);
}

// UI: Records a general app action or account flow event in the Terminal Journal, automatically pairing account request/result latencies.
export function recordAppActionJournalEvent({
  message,
  source = 'Actions',
  level = 'info',
  accountLogin,
}: {
  message: string;
  source?: TerminalJournalSource;
  level?: TerminalJournalLevel;
  accountLogin?: string | number;
}): void {
  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    return;
  }

  const login = normalizeAccountLogin(accountLogin);
  const id = createEntryId(source);
  const flowKey = source === 'Accounts' ? getAccountFlowKey(trimmedMessage) : undefined;
  let latencyMs: number | undefined;
  if (flowKey && /\brequested\b/i.test(trimmedMessage)) {
    markRequestStarted(flowKey, id);
  } else if (flowKey) {
    latencyMs = takeRequestLatencyMs(flowKey);
  }

  addTerminalJournalEntry({
    id,
    source,
    level,
    accountLogin: login,
    latencyMs,
    message: `${formatLoginPrefix(login)}${trimmedMessage}`,
  });
}

// UI: Records an `'Accounts'` source entry in the Terminal Journal.
export function recordAccountJournalEvent(
  message: string,
  options?: {
    level?: TerminalJournalLevel;
    accountLogin?: string | number;
  },
): void {
  recordAppActionJournalEvent({
    source: 'Accounts',
    level: options?.level ?? 'info',
    accountLogin: options?.accountLogin,
    message,
  });
}

// Consumes the tracked latency for a market order request (falling back to `measureLatencyMs(payload.started_at_ms)`).
function takeOrderLatencyMs(payload: MarketOrderJournalPayload): number | undefined {
  return takeRequestLatencyMs(`order:${payload.started_at_ms}`) ?? measureLatencyMs(payload.started_at_ms);
}

// UI: Logs a `'Trade started: market BUY/SELL ...'` request row and registers its start timestamp for latency pairing.
export function recordMarketOrderJournalRequest(payload: MarketOrderJournalPayload): void {
  const login = normalizeAccountLogin(payload.account_login);
  const id = createEntryId('Trades');
  if (payload.started_at_ms !== undefined) {
    markRequestStarted(`order:${payload.started_at_ms}`, id, payload.started_at_ms);
  }

  addTerminalJournalEntry({
    id,
    source: 'Trades',
    level: 'info',
    accountLogin: login,
    message: `${formatLoginPrefix(login)}Trade started: ${buildMarketOrderText(payload)}`,
  });
}

// UI: Logs the web-terminal Gateway pair (`Timing ...` and `Order ... filled`) when a market order HTTP request succeeds.
export function recordMarketOrderJournalSuccess(
  payload: MarketOrderJournalPayload,
  response?: MarketOrderJournalResponse,
): void {
  const login = normalizeAccountLogin(response?.account_login ?? payload.account_login);
  const symbol = normalizeSymbol(response?.symbol ?? payload.symbol);
  const side = normalizeSide(response?.side ?? payload.side);
  const responseVolume = response?.volume ?? payload.volume;

  // Web-terminal Gateway pair, both stamped with the gateway round trip:
  //   "Timing buy XAUUSD 0.01"          request timing of this trade
  //   "Order buy XAUUSD 0.01 filled"    the gateway's fill response
  // The Terminal "Order executed" row is written separately when the
  // backend's realtime execution event arrives (recordTerminalExecutionEvent).
  const latencyMs = takeOrderLatencyMs(payload);
  const tradeText = formatTradeText(side, symbol, responseVolume);
  addTerminalJournalEntry({
    source: 'Trades',
    level: 'success',
    accountLogin: login,
    latencyMs,
    origin: 'Gateway',
    message: `${formatLoginPrefix(login)}Timing ${tradeText}`,
  });

  const ticket = getOrderTicket(response);
  const price = formatPrice(response?.price ?? response?.price_open ?? response?.price_current, symbol);
  const priceText = price ? ` at ${price}` : '';
  const ticketText = ticket ? ` #${ticket}` : '';
  addTerminalJournalEntry({
    source: 'Trades',
    level: 'success',
    accountLogin: login,
    latencyMs,
    origin: 'Gateway',
    message: `${formatLoginPrefix(login)}Order ${tradeText} filled${priceText}${ticketText}`,
  });
}

// Formats `<side> <symbol> <volume>` with collapsed whitespace.
function formatTradeText(side: string, symbol: string | undefined, volume: unknown): string {
  return `${side} ${symbol ?? ''} ${formatRequiredVolume(volume)}`.replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------------------
// Terminal execution rows
//
// Each trade command carries a client_order_id that the backend echoes on the
// realtime position event it publishes once the terminal has executed it
// (contract v3: position_opened / _increased / _decreased / _reversed for an
// order, position_closed / _partial_close for a close). Matching that id gives
// the "Order executed" row: its latency is send -> that event on this phone,
// and its price/ticket are the backend's executed values from the event.
// ---------------------------------------------------------------------------

// Metadata stored while waiting for a realtime WebSocket execution event matching `clientOrderId`.
type ExecutionWatch = {
  kind: 'order' | 'close';
  sentAtMs: number;
  expiresAtMs: number;
  accountLogin?: string;
  side?: string;
  symbol?: string;
  volume?: number;
  ticket?: string;
};

// Map of active `ExecutionWatch` entries keyed by `clientOrderId`.
const executionWatches = new Map<string, ExecutionWatch>();

// The backend confirms asynchronously within ~30 s; anything later is stale.
const EXECUTION_WATCH_TTL_MS = 60_000;

// Maximum number of concurrent execution watches retained in memory.
const EXECUTION_WATCH_MAX = 50;

// Evicts expired watches and trims `executionWatches` to `EXECUTION_WATCH_MAX`.
function pruneExecutionWatches(nowMs: number): void {
  for (const [id, watch] of executionWatches) {
    if (watch.expiresAtMs <= nowMs) executionWatches.delete(id);
  }

  while (executionWatches.size > EXECUTION_WATCH_MAX) {
    const oldest = executionWatches.keys().next().value;
    if (oldest === undefined) break;
    executionWatches.delete(oldest);
  }
}

// Registers a new `ExecutionWatch` for `clientOrderId` with a 60-second TTL.
function addExecutionWatch(clientOrderId: string, watch: Omit<ExecutionWatch, 'expiresAtMs'>): void {
  const id = clientOrderId.trim();
  if (!id || !Number.isFinite(watch.sentAtMs)) return;
  pruneExecutionWatches(watch.sentAtMs);
  executionWatches.set(id, { ...watch, expiresAtMs: watch.sentAtMs + EXECUTION_WATCH_TTL_MS });
}

/** Call right before POST /orders with the attempt's client_order_id. */
export function watchMarketOrderExecution(
  clientOrderId: string,
  payload: MarketOrderJournalPayload,
  sentAtMs: number = getApiLatencyNow(),
): void {
  addExecutionWatch(clientOrderId, {
    kind: 'order',
    sentAtMs,
    accountLogin: normalizeAccountLogin(payload.account_login),
    side: normalizeSide(payload.side),
    symbol: normalizeSymbol(payload.symbol),
    volume: payload.volume,
  });
}

/** Call right before the close-position request with its client_order_id. */
export function watchClosePositionExecution(
  clientOrderId: string,
  ticketId: string | number,
  sentAtMs: number = getApiLatencyNow(),
): void {
  addExecutionWatch(clientOrderId, {
    kind: 'close',
    sentAtMs,
    accountLogin: normalizeAccountLogin(),
    ticket: String(ticketId),
  });
}

// Regex matching realtime event names that confirm market order execution.
const ORDER_EXECUTION_EVENT = /(opened|increased|decreased|reversed)$/;

// Regex matching realtime event names that confirm position close execution.
const CLOSE_EXECUTION_EVENT = /(closed|partial\.close)$/;

/**
 * Writes the Terminal "executed" row when a realtime position event echoes a
 * watched client_order_id. Returns true when a row was written.
 */
// UI: Appends the `origin: 'Terminal'` (`Order executed` or `Close executed`) row to the Journal screen when the realtime event arrives.
export function recordTerminalExecutionEvent(
  clientOrderId: string | undefined,
  eventName: string,
  eventData: unknown,
): boolean {
  const id = clientOrderId?.trim();
  if (!id) return false;
  const nowMs = getApiLatencyNow();
  pruneExecutionWatches(nowMs);
  const watch = executionWatches.get(id);
  if (!watch) return false;
  const name = eventName.toLowerCase();
  const matches = watch.kind === 'order'
    ? ORDER_EXECUTION_EVENT.test(name)
    : CLOSE_EXECUTION_EVENT.test(name);

  if (!matches) return false;
  executionWatches.delete(id);

  const row = (eventData && typeof eventData === 'object' && !Array.isArray(eventData)
    ? eventData
    : {}) as Record<string, unknown>;

  const symbol = normalizeSymbol(row.symbol) ?? watch.symbol;
  const ticketValue = row.ticket ?? row.position_ticket ?? watch.ticket;
  const ticketText = ticketValue === undefined || ticketValue === null || ticketValue === ''
    ? ''
    : ` #${String(ticketValue)}`;

  const login = normalizeAccountLogin(
    (row.account_login as string | number | undefined) ?? watch.accountLogin,
  );

  const latencyMs = nowMs - watch.sentAtMs;

  let message: string;
  if (watch.kind === 'order') {
    const side = row.side === undefined ? (watch.side ?? 'buy') : normalizeSide(row.side);
    const price = formatPrice(row.price_open ?? row.price, symbol);
    message = `Order executed ${formatTradeText(side, symbol, row.volume ?? watch.volume)}`
      + `${price ? ` at ${price}` : ''}${ticketText}`;
  } else {
    const price = formatPrice(row.price_close ?? row.price, symbol);
    message = `Close executed${ticketText}${symbol ? ` ${symbol}` : ''}${price ? ` at ${price}` : ''}`;
  }

  addTerminalJournalEntry({
    source: 'Trades',
    level: 'success',
    accountLogin: login,
    latencyMs,
    origin: 'Terminal',
    message: `${formatLoginPrefix(login)}${message}`,
  });

  return true;
}

// UI: Logs an error row in the Journal when a market order request fails.
export function recordMarketOrderJournalFailure(
  payload: MarketOrderJournalPayload,
  error: unknown,
): void {
  const login = normalizeAccountLogin(payload.account_login);
  addTerminalJournalEntry({
    source: 'Trades',
    level: 'error',
    accountLogin: login,
    latencyMs: takeOrderLatencyMs(payload),
    message: `${formatLoginPrefix(login)}${buildMarketOrderText(payload)} failed: ${getErrorMessage(error)}`,
  });
}

// UI: Logs a `'close position #<ticket>'` request row in the Journal and starts latency tracking.
export function recordClosePositionJournalRequest(
  ticketId: string | number,
  options?: { ticketBy?: string | number; volume?: number },
): void {
  const login = normalizeAccountLogin();
  const extra = options?.ticketBy
    ? ` by #${options.ticketBy}`
    : options?.volume
      ? ` volume ${formatRequiredVolume(options.volume)}`
      : '';

  const id = createEntryId('Trades');
  markRequestStarted(`close:${ticketId}`, id);
  addTerminalJournalEntry({
    id,
    source: 'Trades',
    level: 'info',
    accountLogin: login,
    message: `${formatLoginPrefix(login)}close position #${ticketId}${extra}`,
  });
}

// UI: Logs a `'position #<ticket> ... closed'` success row in the Journal with gateway latency.
export function recordClosePositionJournalSuccess(
  ticketId: string | number,
  response?: PositionJournalResponse,
): void {
  const login = normalizeAccountLogin(response?.account_login);
  const symbol = normalizeSymbol(response?.symbol);
  const ticket = getOrderTicket(response) ?? String(ticketId);
  const closePrice = formatPrice(response?.price_close ?? response?.price ?? response?.price_current, symbol);
  const volume = response?.volume_closed ?? response?.volume ?? response?.volume_total;
  const formattedVolume = formatVolume(volume);
  const volumeText = formattedVolume ? ` ${formattedVolume}` : '';
  const symbolText = symbol ? ` ${symbol}` : '';
  const priceText = closePrice ? ` at ${closePrice}` : '';
  addTerminalJournalEntry({
    source: 'Trades',
    level: 'success',
    accountLogin: login,
    latencyMs: takeRequestLatencyMs(`close:${ticketId}`),
    message: `${formatLoginPrefix(login)}position #${ticket}${volumeText}${symbolText} closed${priceText}`,
  });
}

// UI: Logs a `'close position #<ticket> failed: ...'` error row in the Journal with gateway latency.
export function recordClosePositionJournalFailure(
  ticketId: string | number,
  error: unknown,
): void {
  const login = normalizeAccountLogin();
  addTerminalJournalEntry({
    source: 'Trades',
    level: 'error',
    accountLogin: login,
    latencyMs: takeRequestLatencyMs(`close:${ticketId}`),
    message: `${formatLoginPrefix(login)}close position #${ticketId} failed: ${getErrorMessage(error)}`,
  });
}

/**
 * Records the broker's actual protection-close reason and fill price. This is
 * deliberately fed only by an owner-checked realtime terminal event; it never
 * predicts a close or derives a price from the requested SL/TP.
 */
// UI: Logs a `'position #<ticket> <symbol> SL/TP triggered ...'` row in the Journal when the broker triggers a stop.
export function recordProtectionTriggeredJournalEvent(
  payload: ProtectionTriggeredJournalPayload,
  accountLogin?: string | number,
): void {
  const ticketValue = payload.ticket ?? payload.position_ticket;
  const ticket = ticketValue === undefined || ticketValue === null
    ? ''
    : String(ticketValue).trim();

  if (!ticket) {
    return;
  }

  const login = normalizeAccountLogin(accountLogin ?? payload.account_login);
  const symbol = normalizeSymbol(payload.symbol);
  const normalizedEvent = String(payload.event ?? payload.type ?? '')
    .trim()
    .toLowerCase()
    .replace(/[.\s-]+/g, '_');

  const triggerLabel = normalizedEvent.includes('tp') ? 'TP' : 'SL';
  const backendReason = typeof payload.reason === 'string'
    ? payload.reason.trim().slice(0, 160)
    : '';

  const closePrice = formatPrice(payload.price_close ?? payload.price, symbol);
  const symbolText = symbol ? ` ${symbol}` : '';
  const reasonText = backendReason ? ` (${backendReason})` : '';
  const priceText = closePrice ? ` at ${closePrice}` : '';

  addTerminalJournalEntry({
    source: 'Trades',
    level: 'success',
    accountLogin: login,
    message: `${formatLoginPrefix(login)}position #${ticket}${symbolText} ${triggerLabel} triggered${reasonText}${priceText}`,
  });
}

// UI: Logs a `'modify position #<ticket>, ...'` request row in the Journal and starts latency tracking.
export function recordModifyPositionJournalRequest(
  ticketId: string | number,
  payload: PositionModifyJournalPayload,
): void {
  const login = normalizeAccountLogin();
  const parts: string[] = [];
  const sl = formatPrice(payload.price_sl);
  const tp = formatPrice(payload.price_tp);
  if (sl) parts.push(`sl: ${sl}`);
  if (tp) parts.push(`tp: ${tp}`);
  if (typeof payload.trailing_stop === 'number' && payload.trailing_stop > 0) {
    parts.push(`trailing stop: ${payload.trailing_stop}`);
  }

  const details = parts.length > 0 ? parts.join(', ') : 'remove sl/tp';
  const id = createEntryId('Trades');
  markRequestStarted(`modify:${ticketId}`, id);
  addTerminalJournalEntry({
    id,
    source: 'Trades',
    level: 'info',
    accountLogin: login,
    message: `${formatLoginPrefix(login)}modify position #${ticketId}, ${details}`,
  });
}

// UI: Logs a `'position #<ticket> <symbol> modified ...'` success row in the Journal with gateway latency.
export function recordModifyPositionJournalSuccess(
  ticketId: string | number,
  payload: PositionModifyJournalPayload,
  response?: PositionJournalResponse,
): void {
  const login = normalizeAccountLogin(response?.account_login);
  const symbol = normalizeSymbol(response?.symbol);
  const ticket = getOrderTicket(response) ?? String(ticketId);
  const sl = formatPrice(response?.price_sl ?? payload.price_sl, symbol);
  const tp = formatPrice(response?.price_tp ?? payload.price_tp, symbol);
  const symbolText = symbol ? ` ${symbol}` : '';
  const parts: string[] = [];
  if (sl) parts.push(`sl: ${sl}`);
  if (tp) parts.push(`tp: ${tp}`);
  addTerminalJournalEntry({
    source: 'Trades',
    level: 'success',
    accountLogin: login,
    latencyMs: takeRequestLatencyMs(`modify:${ticketId}`),
    message: `${formatLoginPrefix(login)}position #${ticket}${symbolText} modified${parts.length ? `, ${parts.join(', ')}` : ''}`,
  });
}

// UI: Logs a `'modify/remove sl/tp from position #<ticket> failed: ...'` error row in the Journal with gateway latency.
export function recordModifyPositionJournalFailure(
  ticketId: string | number,
  payload: PositionModifyJournalPayload,
  error: unknown,
): void {
  const login = normalizeAccountLogin();
  const request = payload.price_sl || payload.price_tp ? 'modify' : 'remove sl/tp from';
  addTerminalJournalEntry({
    source: 'Trades',
    level: 'error',
    accountLogin: login,
    latencyMs: takeRequestLatencyMs(`modify:${ticketId}`),
    message: `${formatLoginPrefix(login)}${request} position #${ticketId} failed: ${getErrorMessage(error)}`,
  });
}
