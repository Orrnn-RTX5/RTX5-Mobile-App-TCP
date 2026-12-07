/**
 * ============================================================================
 * FILE: src/utils/otaSessionQuiesce.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * Prepares the app cleanly right before `Updates.reloadAsync()` restarts the JS
 * runtime into a newly installed OTA update so a logged-in user is NEVER logged
 * out or dropped to Guest Mode:
 *   1. Suspends live WebSockets so no new background `/auth/refresh` starts
 *      while the old JS runtime is shutting down.
 *   2. Waits (bounded) for any ALREADY in-flight `/auth/refresh` token rotation,
 *      broker session coordinator commit/restore, or saved-password write to
 *      finish committing to hardware SecureStore — preventing single-use
 *      refresh tokens from being revoked on the server without being saved.
 *   3. Flushes coalesced AsyncStorage writes (`useUserPreferences` and
 *      `terminalJournalState`) to disk before the runtime restarts.
 * ============================================================================
 */

import {
  abortAllInFlightTimedFetches,
  setTimedFetchOtaReloadQuiesced,
} from './apiLatency';
import { logStartupDiagnostic } from './startupDiagnostics';

const DEFAULT_OTA_QUIESCE_TIMEOUT_MS = 2500;
const OTA_NATIVE_TEARDOWN_SETTLE_MS = 140;

const delayMs = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise<void>((resolve) => setTimeout(resolve, ms));

const withTimeout = async (promise: Promise<unknown>, timeoutMs: number): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
};

/**
 * Releases the pre-reload network quiesce gate if `Updates.reloadAsync()` throws
 * or hits the stall recovery timeout so the user can retry cleanly.
 */
export function releaseOtaReloadQuiesce(): void {
  setTimedFetchOtaReloadQuiesced(false);
}

/**
 * Drains in-flight auth rotations, flushes persisted user/session state, stops all
 * active sockets/queries/streams, and lets native JSI HostObjects settle before
 * calling `Updates.reloadAsync()` (`RTX5-MOBILE-4`). Never throws and always
 * returns within `timeoutMs` so OTA reload can never stall.
 */
export async function prepareForOtaReload(
  timeoutMs = DEFAULT_OTA_QUIESCE_TIMEOUT_MS,
): Promise<void> {
  const startedAt = Date.now();
  logStartupDiagnostic('updates.reload.quiesce.started', { timeoutMs });

  await withTimeout(
    (async () => {
      // 1. Suspend all real-time WebSockets, binary fast-lane, latency probes,
      //    active Bar Replay timers, and TanStack Query fetches first so reconnect
      //    loops do not start a brand-new `/auth/refresh` or keep native sockets open.
      try {
        const [
          { brokerRealtimeService },
          { accountWsService },
          { candlesWsService },
          { wsService },
          { quotesWsService },
          { resetBinaryOrderFastLaneSocket },
        ] = await Promise.all([
          import('../api/ws/BrokerRealtimeService'),
          import('../api/ws/accountSocket'),
          import('../domain/candles/ws/candlesSocket'),
          import('../api/ws/socket'),
          import('../api/ws/quotesSocket'),
          import('../api/binaryTcpOrderClient'),
        ]);
        brokerRealtimeService.suspend();
        accountWsService.suspend();
        candlesWsService.suspend();
        wsService.suspend();
        quotesWsService.disconnect();
        resetBinaryOrderFastLaneSocket();
      } catch {
        // Non-fatal in minimal test/recovery contexts.
      }

      await Promise.allSettled([
        import('../state/connectionLatency')
          .then(({ abortInFlightGatewayLatencyProbe }) => abortInFlightGatewayLatencyProbe())
          .catch(() => undefined),
        import('../api/superAdminBrokerLogos')
          .then(({ abortInFlightSuperAdminLogoFetches }) => abortInFlightSuperAdminLogoFetches())
          .catch(() => undefined),
        import('./startupIoPrewarm')
          .then(({ abortStartupIoPrewarmFetch }) => abortStartupIoPrewarmFetch())
          .catch(() => undefined),
        import('../features/bar-replay/useReplayStore')
          .then(({ useReplayStore }) => useReplayStore.getState().teardownForSessionChange())
          .catch(() => undefined),
        import('../state/providers/AppProviders')
          .then(({ appQueryClient }) => appQueryClient.cancelQueries())
          .catch(() => undefined),
      ]);

      // 2. Wait for any in-flight single-use refresh rotation, session mutation,
      //    and saved-password SecureStore writes to finish committing to disk.
      await Promise.allSettled([
        import('../api/brokerApi')
          .then(({ brokerApi }) => brokerApi.waitForPendingRefreshes())
          .catch(() => undefined),
        import('../services/brokerSessionCoordinator')
          .then(({ waitForBrokerSessionCoordinatorIdle }) => waitForBrokerSessionCoordinatorIdle())
          .catch(() => undefined),
        import('../state/savedAccounts')
          .then(({ waitForSavedAccountCredentialWrites }) => waitForSavedAccountCredentialWrites())
          .catch(() => undefined),
      ]);

      // 3. Flush coalesced preference & journal storage writes after auth/session drains.
      await Promise.allSettled([
        import('../state/userPreferences')
          .then(({ flushUserPreferencesPersistence }) => flushUserPreferencesPersistence())
          .catch(() => undefined),
        import('../state/terminalJournalState')
          .then(({ flushTerminalJournalStorage }) => flushTerminalJournalStorage())
          .catch(() => undefined),
      ]);

      // 4. Block brand-new native HTTP fetches and cancel every remaining in-flight
      //    request/query so native iOS URLSession / ExpoFetchModule JSI HostObjects
      //    are never created or finalized concurrently across `Updates.reloadAsync()`.
      setTimedFetchOtaReloadQuiesced(true);
      try {
        const { brokerApi } = await import('../api/brokerApi');
        brokerApi.abortInFlightRequests();
      } catch {
        // Non-fatal in minimal test/recovery contexts.
      }
      abortAllInFlightTimedFetches();
      await Promise.allSettled([
        import('../state/connectionLatency')
          .then(({ abortInFlightGatewayLatencyProbe }) => abortInFlightGatewayLatencyProbe())
          .catch(() => undefined),
        import('../api/superAdminBrokerLogos')
          .then(({ abortInFlightSuperAdminLogoFetches }) => abortInFlightSuperAdminLogoFetches())
          .catch(() => undefined),
        import('./startupIoPrewarm')
          .then(({ abortStartupIoPrewarmFetch }) => abortStartupIoPrewarmFetch())
          .catch(() => undefined),
        import('../state/providers/AppProviders')
          .then(({ appQueryClient }) => appQueryClient.cancelQueries())
          .catch(() => undefined),
      ]);

      // 5. Give native iOS URLSession / ExpoFetchModule / WebSocket cancellation
      //    callbacks and Hermes HostObject destructors a bounded settle window on the
      //    old JS runtime before `Updates.reloadAsync()` tears down the runtime.
      const remainingMs = timeoutMs - (Date.now() - startedAt);
      const settleMs = Math.min(OTA_NATIVE_TEARDOWN_SETTLE_MS, Math.max(0, remainingMs));
      if (settleMs > 0) {
        await delayMs(settleMs);
      }
    })(),
    timeoutMs,
  );

  logStartupDiagnostic('updates.reload.quiesce.finished', {
    elapsedMs: Date.now() - startedAt,
  });
}
