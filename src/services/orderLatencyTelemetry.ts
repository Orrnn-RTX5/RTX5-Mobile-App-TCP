import { captureActiveBrokerSession } from '../state/activeBrokerSession';
import {
  buildJournalSessionScopeKey,
  journalServerUrlFromApiBase,
} from '../state/journalSessionScope';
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

export interface OrderLatencySessionScopeInput {
  brokerId?: string | null;
  serverUrl?: string | null;
  accountId?: string | number | null;
}

export const normalizeOrderLatencySessionScope = (
  input: OrderLatencySessionScopeInput = {},
): string => {
  const broker = String(input.brokerId ?? '').trim().toLowerCase();
  const server = journalServerUrlFromApiBase(String(input.serverUrl ?? ''))
    .trim()
    .toLowerCase();
  const account =
    input.accountId === null || input.accountId === undefined
      ? ''
      : String(input.accountId).trim();
  if (!account && !broker && !server) {
    return 'anonymous|||';
  }
  return `authenticated|${account}|${broker}|${server}`;
};

export const getOrderLatencySessionScope = (
  input?: OrderLatencySessionScopeInput,
): string => {
  if (input && (input.brokerId || input.serverUrl || input.accountId !== undefined)) {
    return normalizeOrderLatencySessionScope(input);
  }
  const active = captureActiveBrokerSession();
  return buildJournalSessionScopeKey(active?.session ?? null);
};

export const formatOrderLatencyMs = (value?: number | null): string =>
  formatLatency(value);
