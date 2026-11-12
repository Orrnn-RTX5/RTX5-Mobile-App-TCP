// =============================================================================
// FILE: orderLatencyTelemetry.ts
//
// WHAT IT DOES
// "Order speed" measurement - a front door for other files.
// The real work happens in two other places:
//   - state/orderLatencyTelemetry.ts records how long each step of an order
//     took (these records are called "samples").
//   - the Journal model turns those samples into rows of the Journal screen.
// This file passes those tools on unchanged ("re-export") and adds helpers
// that decide WHICH SESSION a measurement belongs to, so measurements of
// different accounts never get mixed.
//
// WORDS USED
//   latency       = how long something took
//   session scope = a text label of one session, like
//                   "authenticated|12345|broker|server"
// =============================================================================

// Who is logged in right now.
import { captureActiveBrokerSession } from '../state/activeBrokerSession';
// Builds the session label used by the Journal, and gets the server name out
// of a server address.
import {
  buildJournalSessionScopeKey,
  journalServerUrlFromApiBase,
} from '../state/journalSessionScope';
// The real order-speed recorder (the store of samples).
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
// Journal helpers: format times, build and merge Journal rows, pick the time
// of the last trade.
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

// Pass all of these on unchanged, so other files can import them from here.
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

// Optional session details a caller can give: broker, server address, account.
export interface OrderLatencySessionScopeInput {
  brokerId?: string | null;
  serverUrl?: string | null;
  accountId?: string | number | null;
}

// Build a session label from the given details. Every part is trimmed;
// broker and server are made lower-case.
export const normalizeOrderLatencySessionScope = (
  input: OrderLatencySessionScopeInput = {},
): string => {
  // Clean up each part.
  const broker = String(input.brokerId ?? '').trim().toLowerCase();
  const server = journalServerUrlFromApiBase(String(input.serverUrl ?? ''))
    .trim()
    .toLowerCase();
  const account =
    input.accountId === null || input.accountId === undefined
      ? ''
      : String(input.accountId).trim();
  // Nothing was given: use the "anonymous" label.
  if (!account && !broker && !server) {
    return 'anonymous|||';
  }
  // Otherwise: "authenticated|account|broker|server".
  return `authenticated|${account}|${broker}|${server}`;
};

// Get the session label: from the given details if there are any, otherwise
// from the active session.
export const getOrderLatencySessionScope = (
  input?: OrderLatencySessionScopeInput,
): string => {
  if (input && (input.brokerId || input.serverUrl || input.accountId !== undefined)) {
    return normalizeOrderLatencySessionScope(input);
  }
  const active = captureActiveBrokerSession();
  return buildJournalSessionScopeKey(active?.session ?? null);
};

// Turn milliseconds into display text (uses the Journal's formatter).
export const formatOrderLatencyMs = (value?: number | null): string =>
  formatLatency(value);
