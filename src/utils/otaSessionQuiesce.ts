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
  abortInFlightSuspendableTimedFetches,
  setTimedFetchOtaReloadQuiesced,
} from './apiLatency';
import { logStartupDiagnostic } from './startupDiagnostics';
import { abortInFlightLoopbackBridgeReadyProbe } from './loopbackBridgeReady';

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

  // Best-effort, non-blocking recovery: if the OTA reload itself failed or
  // stalled, bring the suspended sockets and lifecycle-cancelled queries
  // back immediately instead of leaving Quotes waiting on stopped feeds.
  void (async () => {
    try {
      const [
        realtimeResult,
        accountResult,
        candlesResult,
        legacyResult,
        quotesResult,
        publicSocketResult,
        providersResult,
        sessionResult,
        publicContextResult,
      ] = await Promise.allSettled([
        import('../api/ws/BrokerRealtimeService'),
        import('../api/ws/accountSocket'),
        import('../domain/candles/ws/candlesSocket'),
        import('../api/ws/socket'),
        import('../api/ws/quotesSocket'),
        import('../api/ws/orrnnDemoPublicMarketSocket'),
        import('../state/providers/AppProviders'),
        import('../state/activeBrokerSession'),
        import('../state/publicBrokerContext'),
      ]);

      const valueOf = <T,>(result: PromiseSettledResult<T>): T | null =>
        result.status === 'fulfilled' ? result.value : null;
      const safeCall = (call: () => void): void => {
        try {
          call();
        } catch {
          // Best-effort recovery only: one stopped service must not block the rest.
        }
      };

      safeCall(() => valueOf(realtimeResult)?.brokerRealtimeService.resume());
      safeCall(() => valueOf(accountResult)?.accountWsService.resume());
      safeCall(() => valueOf(candlesResult)?.candlesWsService.resume());
      safeCall(() => valueOf(legacyResult)?.wsService.resume());

      let hasActiveSession = false;
      try {
        hasActiveSession = Boolean(valueOf(sessionResult)?.captureActiveBrokerSession());
      } catch {
        hasActiveSession = false;
      }

      if (hasActiveSession) {
        safeCall(() => valueOf(quotesResult)?.quotesWsService.connect());
      } else {
        let hasPublicContext = false;
        try {
          hasPublicContext = Boolean(valueOf(publicContextResult)?.getPublicBrokerContext());
        } catch {
          hasPublicContext = false;
        }
        if (hasPublicContext) {
          safeCall(() => valueOf(publicSocketResult)?.orrnnDemoPublicMarketSocket.rescan());
        }
      }

      const providers = valueOf(providersResult);
      if (providers) {
        try {
          const { appQueryClient, recoverLifecycleAbortedActiveQueries } = providers;
          await recoverLifecycleAbortedActiveQueries(appQueryClient);
        } catch {
          // Best-effort recovery only.
        }
      }
    } catch {
      // Best-effort recovery only: releasing the quiesce must never throw.
    }
  })().catch(() => undefined);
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

      // Immediately abort non-auth read/calculator fetches (e.g. `/broker/config`, `/quotes`)
      // before awaiting auth/storage flush so native iOS URLSession / ExpoFetchModule
      // HostObjects begin draining right away (`RTX5-MOBILE-4`).
      abortInFlightSuspendableTimedFetches();
      abortInFlightLoopbackBridgeReadyProbe();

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

      // 2. Flush any post-login / post-account-switch credential callbacks that are
      //    still queued for a later visual frame, then wait for any in-flight
      //    single-use refresh rotation, session mutation, and saved-password
      //    SecureStore writes (`rtx5_saved_account_pass.*` & `rtx5_saved_login`)
      //    to finish committing to disk before the JS runtime tears down.
      await import('../state/postAuthCredentialFlush')
        .then(({ flushPendingPostAuthCredentialWork }) => flushPendingPostAuthCredentialWork())
        .catch(() => undefined);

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
        import('../state/savedLoginCredentials')
          .then(({ waitForSavedLoginCredentialWrites }) => waitForSavedLoginCredentialWrites())
          .catch(() => undefined),
      ]);

      // 3. Flush coalesced preference, saved-accounts, & journal storage writes after auth/session drains.
      await Promise.allSettled([
        import('../state/savedAccounts')
          .then(({ flushSavedAccountsPersistence }) => flushSavedAccountsPersistence())
          .catch(() => undefined),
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
      abortInFlightLoopbackBridgeReadyProbe();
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
