// =============================================================================
// FILE: src/features/trade/modifyPositionCoordinator.ts
//
// WHAT THIS FILE DOES (in simple words):
// Wires the pure `ModifyPositionCoordinatorCore` engine to the real app:
// backend REST calls (`positionsApi`), Zustand open-positions store
// (`usePositionsState`), active broker session checks, telemetry logging,
// and a React hook (`useModifyPositionTicketState`) so screens can observe
// live Stop Loss / Take Profit save progress for any position ticket.
//
// HOW IT WORKS:
// - Creates one shared singleton `coordinator` instance with real network and
//   store callbacks (10s request timeout, 6s reconciliation timeout).
// - Subscribes to active broker session transitions so switching accounts or
//   brokers automatically cancels and resets stale in-flight modifications.
// - Exposes `submitModifyPosition` which verifies the broker supports editing
//   SL/TP on existing positions, checks the ticket belongs to the current
//   account, validates inputs, and hands the job to the coordinator.
// - Exposes `useModifyPositionTicketState` via React's `useSyncExternalStore`
//   so the UI re-renders whenever that ticket's save phase changes.
//
// WORDS USED:
// - SL / TP: Stop Loss and Take Profit protection price levels on an open trade.
// - Reconciliation: Reading the broker's latest open-positions list right after
//   a modify request so the app stores what the broker actually confirmed.
// - Protected mutation barrier: A temporary lock telling background position
//   pollers not to overwrite state while an active edit is being verified.
// - Fail-closed capability guard: Blocks the action up front if the connected
//   broker runtime does not advertise support for editing existing SL/TP.
// =============================================================================

import { useSyncExternalStore } from 'react';

import {
  normalizeModifyPositionRequest,
  normalizePositiveSafeIntegerPathSegment,
  positionsApi,
  type ModifyPositionRequest,
} from '../../api/positions';
import {
  captureActiveBrokerSession,
  subscribeActiveBrokerSession,
} from '../../state/activeBrokerSession';
import { usePositionsState } from '../../state/positionsState';
import { beginProtectedPositionsMutation } from '../../state/positionsMutationBarrier';
import {
  fingerprintMarketDataHost,
  recordMarketDataEvent,
} from '../../market/marketDataTelemetry';
import { assertActiveExistingPositionSltpAllowed } from '../../api/sltpCapabilityGuard';
import {
  ModifyPositionCoordinatorCore,
  type ModifyPositionCoordinatorResult,
  type TicketMutationState,
} from './modifyPositionCoordinatorCore';
import {
  buildModifyPositionSessionKey,
  handleModifyPositionSessionEvent,
} from './modifyPositionSessionKey';

// Maximum time to wait for the HTTP SL/TP modify request itself.
const MODIFY_POSITION_REQUEST_TIMEOUT_MS = 10_000;

// Live device reads normally complete in 1-2.4s and the observed slow healthy
// tail was just under 5s. Keep headroom without allowing reconciliation to
// hold the UI behind the 30-40s auth/request stalls reproduced on-device.
const MODIFY_POSITION_RECONCILIATION_TIMEOUT_MS = 6_000;

// Builds a unique key identifying the current broker + account session, or null when signed out.
export const captureModifyPositionSessionKey = (): string | null => {
  const capture = captureActiveBrokerSession();
  return capture ? buildModifyPositionSessionKey(capture.session) : null;
};

// Returns true if the supplied session key still matches the currently active trading session.
export const isModifyPositionSessionKeyCurrent = (sessionKey: string): boolean =>
  captureModifyPositionSessionKey() === sessionKey;

// Singleton coordinator connecting SL/TP modification state with live APIs, Zustand store, and telemetry.
const coordinator = new ModifyPositionCoordinatorCore({
  // Sends the SL/TP update request and records HTTP response timing telemetry.
  modify: (input, signal) => positionsApi.modifyPosition(
    input.ticket,
    input.request,
    {
      expectedSymbol: input.symbol,
      signal,
      timeoutMs: MODIFY_POSITION_REQUEST_TIMEOUT_MS,
      onResponseMetadata: (metadata) => {
        const capture = captureActiveBrokerSession();
        if (!capture || captureModifyPositionSessionKey() !== input.sessionKey) return;
        recordMarketDataEvent('modify_position', {
          phase: 'http_response',
          brokerId: capture.session.brokerId,
          apiHostFingerprint: fingerprintMarketDataHost(capture.session.apiBase),
          ticket: input.ticket,
          accountLogin: input.accountLogin,
          ...metadata,
        });
      },
    },
  ),

  // Fetches the latest open positions list from the broker to verify the updated SL/TP values.
  readPositions: async (input, signal) => (
    await positionsApi.getPositionsForReconciliation(
      input.accountLogin,
      {
        signal,
        timeoutMs: MODIFY_POSITION_RECONCILIATION_TIMEOUT_MS,
      },
    )
  ) as unknown as ReadonlyArray<Record<string, unknown>>,

  // Writes the broker-confirmed position back into the shared Zustand positions store.
  commitPosition: (position, input) => {
    usePositionsState.getState().applyPositionReconciliation(
      input.ticket,
      position,
      String(input.accountLogin),
    );
  },

  // Reads the currently confirmed SL/TP levels already stored locally for the target ticket.
  captureConfirmed: (input) => {
    const position = usePositionsState.getState().positions.find(
      (candidate) => String(candidate.id) === String(input.ticket),
    );

    if (!position) return undefined;
    const priceSl = Number(position.sl);
    const priceTp = Number(position.tp);

    return Object.freeze({
      price_sl: Number.isFinite(priceSl) && priceSl > 0 ? priceSl : 0,
      price_tp: Number.isFinite(priceTp) && priceTp > 0 ? priceTp : 0,
    });
  },
  isSessionCurrent: (sessionKey) =>
    captureModifyPositionSessionKey() === sessionKey,
  beginProtectedMutation: beginProtectedPositionsMutation,
  mutationTimeoutMs: MODIFY_POSITION_REQUEST_TIMEOUT_MS,
  reconciliationTimeoutMs: MODIFY_POSITION_RECONCILIATION_TIMEOUT_MS,

  // Emits structured diagnostic events for each coordinator phase while the session stays active.
  recordEvent: (phase, input, details) => {
    const capture = captureActiveBrokerSession();
    if (!capture || captureModifyPositionSessionKey() !== input.sessionKey) return;
    recordMarketDataEvent('modify_position', {
      phase,
      brokerId: capture.session.brokerId,
      apiHostFingerprint: fingerprintMarketDataHost(capture.session.apiBase),
      ticket: input.ticket,
      accountLogin: input.accountLogin,
      ...details,
    });
  },
});

// Reset pending modifications whenever the user switches brokers or trading accounts.
subscribeActiveBrokerSession((event) => {
  // BrokerAPI rebinds an in-flight request to the exact refreshed credential
  // lease. Only a real broker/account transition may cancel reconciliation.
  handleModifyPositionSessionEvent(event.type, () => coordinator.resetSession());
});

// Parameters required to submit a Stop Loss / Take Profit change for one open position.
export type SubmitModifyPositionInput = Readonly<{
  ticket: string | number;
  symbol: string;
  accountLogin: string | number;
  request: ModifyPositionRequest;
}>;

// Validates capability + active session, then submits a position SL/TP change
// to the shared coordinator and resolves with the reconciled outcome.
export const submitModifyPosition = (
  input: SubmitModifyPositionInput,
): Promise<ModifyPositionCoordinatorResult> => {
  // Do not create coordinator state or a reconciliation job for a capability
  // that is fail-closed for the selected broker runtime.
  assertActiveExistingPositionSltpAllowed();
  const capture = captureActiveBrokerSession();
  if (!capture) {
    throw new Error('The active broker session is unavailable.');
  }

  const ticket = normalizePositiveSafeIntegerPathSegment(input.ticket, 'Position ticket');
  const accountLogin = normalizePositiveSafeIntegerPathSegment(input.accountLogin, 'Account login');
  const symbol = input.symbol.trim();
  if (!symbol) {
    throw new TypeError('Modify Position requires the selected position symbol.');
  }

  if (accountLogin.path !== capture.session.accountLogin) {
    throw new Error('The selected position does not belong to the active broker session.');
  }

  const request = normalizeModifyPositionRequest(input.request);
  recordMarketDataEvent('modify_position', {
    phase: 'user_action',
    brokerId: capture.session.brokerId,
    apiHostFingerprint: fingerprintMarketDataHost(capture.session.apiBase),
    ticket: ticket.numeric,
    accountLogin: accountLogin.numeric,
  });

  return coordinator.submit(Object.freeze({
    ticket: ticket.numeric,
    symbol,
    accountLogin: accountLogin.numeric,
    sessionKey: buildModifyPositionSessionKey(capture.session),
    request,
  }));
};

// Signals the coordinator that a socket event hinted a position changed, speeding up reconciliation.
export const notifyModifyPositionSocketHint = (
  tickets?: ReadonlyArray<string | number>,
  accountLogin?: string | number,
): void => {
  coordinator.notifyPositionsHint(tickets, accountLogin);
};

// Signals the coordinator that the live positions socket subscription became active.
export const notifyModifyPositionSocketSubscription = (): void => {
  coordinator.notifySocketSubscription();
};

// Synchronously reads the current modification status snapshot for a single ticket.
export const getModifyPositionTicketState = (
  ticket: string | number,
): TicketMutationState => coordinator.getTicketState(ticket);

// Registers a listener fired whenever the given ticket's modification status changes.
export const subscribeModifyPositionTicket = (
  ticket: string | number,
  listener: () => void,
): (() => void) => coordinator.subscribe(ticket, listener);

// React hook returning the live coordinator state (`phase`, `mutationInFlight`,
// `lastResult`, etc.) for a given position ticket.
export const useModifyPositionTicketState = (
  ticket: string | number | null | undefined,
): TicketMutationState => {
  const key = String(ticket ?? '');

  return useSyncExternalStore(
    (listener) => coordinator.subscribe(key, listener),
    () => coordinator.getTicketState(key),
    () => coordinator.getTicketState(key),
  );
};

export type {
  ModifyPositionCoordinatorResult,
  ModifyPositionCoordinatorResultStatus,
  ModifyPositionCoordinatorPhase,
  TicketMutationState,
} from './modifyPositionCoordinatorCore';
