// =============================================================================
// FILE: src/services/orderLatencyTelemetry.ts
//
// WHAT THIS FILE DOES:
//   Service-layer facade for recording, scoping, and formatting order execution
//   latency telemetry:
//     1. Re-exports the ring-buffer sample store (`getOrderLatencySamples`,
//        `recordOrderLatencySample`, `subscribeOrderLatencySamples`, `traceIdFor`)
//        from `../state/orderLatencyTelemetry`.
//     2. Re-exports the Journal model helpers (`localJournalRow`,
//        `mergeJournalRows`, `mergeTerminalTradeJournalLogs`,
//        `scopedPlacementTerminalSamples`, `selectLastTradeLatencyMs`,
//        `serverTerminalStatus`) from the Journal feature module.
//     3. Provides `normalizeOrderLatencySessionScope`,
//        `getOrderLatencySessionScope`, and `formatOrderLatencyMs` so latency
//        samples are strictly partitioned by `authenticated|account|broker|server`.
//
// WHAT THIS DOES IN THE UI:
//   - Feeds the Settings -> Journal screen and trade execution latency displays
//     with per-session latency rows and formatted millisecond strings (e.g.
//     `"42 ms"`), ensuring latency logs from one account never appear under
//     another account.
// =============================================================================

// Active broker session reader used when no explicit session scope input is passed.
import { captureActiveBrokerSession } from '../state/activeBrokerSession';

// Helpers that build the canonical Journal session scope key and normalize API base URLs.
import {
  buildJournalSessionScopeKey,
  journalServerUrlFromApiBase,
} from '../state/journalSessionScope';

// Core order-latency sample store functions, constants, and types.
import {
  ORDER_LATENCY_BUFFER_LIMIT,
  getOrderLatencySamples,
  recordOrderLatencySample,
  resetOrderLatencyTelemetryForTests,
  subscribeOrderLatencySamples,
  traceIdFor,
  type OrderLatencyPhase,
  type OrderLatencySample,
  type OrderLatencySampleInput,
  type OrderTerminalStatus,
} from '../state/orderLatencyTelemetry';

// Journal screen model builders, mergers, latency selectors, and display formatter.
import {
  formatLatency,
  localJournalRow,
  mergeJournalRows,
  mergeTerminalTradeJournalLogs,
  scopedPlacementTerminalSamples,
  selectLastTradeLatencyMs,
  serverTerminalStatus,
  type JournalLogEntry,
} from '../features/settings/JournalScreen/serverJournal/journalModel';

// Re-export all core latency store functions, Journal model helpers, and types for callers across the app.
export {
  ORDER_LATENCY_BUFFER_LIMIT,
  getOrderLatencySamples,
  recordOrderLatencySample,
  resetOrderLatencyTelemetryForTests,
  subscribeOrderLatencySamples,
  traceIdFor,
  localJournalRow,
  mergeJournalRows,
  mergeTerminalTradeJournalLogs,
  scopedPlacementTerminalSamples,
  selectLastTradeLatencyMs,
  serverTerminalStatus,
  type OrderLatencyPhase,
  type OrderLatencySample,
  type OrderLatencySampleInput,
  type OrderTerminalStatus,
  type JournalLogEntry,
};

// Optional caller-provided session scope identifiers.
export interface OrderLatencySessionScopeInput {
  brokerId?: string | null;
  serverUrl?: string | null;
  accountId?: string | number | null;
}

// Normalizes `input` into a deterministic session scope key (`'anonymous|||'` or `'authenticated|<account>|<broker>|<server>'`).
export const normalizeOrderLatencySessionScope = (
  input: OrderLatencySessionScopeInput = {},
): string => {
  // Normalize `brokerId` to a trimmed lowercase string.
  const broker = String(input.brokerId ?? '').trim().toLowerCase();

  // Normalize `serverUrl` to its canonical origin/base and lowercase it.
  const server = journalServerUrlFromApiBase(String(input.serverUrl ?? ''))
    .trim()
    .toLowerCase();

  // Convert `accountId` to a trimmed string (or `''` when null/undefined).
  const account =
    input.accountId === null || input.accountId === undefined
      ? ''
      : String(input.accountId).trim();

  // Return the anonymous scope sentinel when all three identifiers are empty.
  if (!account && !broker && !server) {
    return 'anonymous|||';
  }

  // Return the composite authenticated scope key.
  return `authenticated|${account}|${broker}|${server}`;
};

// Resolves the session scope key from explicit `input` when provided, or from the currently active broker session.
export const getOrderLatencySessionScope = (
  input?: OrderLatencySessionScopeInput,
): string => {
  // If any scope field was explicitly provided by the caller, normalize and use `input`.
  if (input && (input.brokerId || input.serverUrl || input.accountId !== undefined)) {
    return normalizeOrderLatencySessionScope(input);
  }

  // Otherwise derive the scope key from the active broker session (`'anonymous|||'` when logged out).
  const active = captureActiveBrokerSession();
  return buildJournalSessionScopeKey(active?.session ?? null);
};

// Formats a numeric latency duration in milliseconds into a human-readable UI string via `formatLatency`.
export const formatOrderLatencyMs = (value?: number | null): string =>
  formatLatency(value);
