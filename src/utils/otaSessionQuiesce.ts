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

import { logStartupDiagnostic } from './startupDiagnostics';

const DEFAULT_OTA_QUIESCE_TIMEOUT_MS = 2500;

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
 * Drains in-flight auth rotations and flushes persisted user/session state
 * before calling `Updates.reloadAsync()`. Never throws and always returns
 * within `timeoutMs` so OTA reload can never stall.
 */
export async function prepareForOtaReload(
  timeoutMs = DEFAULT_OTA_QUIESCE_TIMEOUT_MS,
): Promise<void> {
  const startedAt = Date.now();
  logStartupDiagnostic('updates.reload.quiesce.started', { timeoutMs });

  await withTimeout(
    (async () => {
      // 1. Suspend all real-time WebSockets & binary fast-lane first so reconnect loops
      //    do not start a brand-new `/auth/refresh` or keep native sockets open during teardown.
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

      // 4. Cancel remaining in-flight non-auth HTTP tasks so native iOS URLSession /
      //    ExpoFetchModule tasks are already torn down before `Updates.reloadAsync()`.
      try {
        const { brokerApi } = await import('../api/brokerApi');
        brokerApi.abortInFlightRequests();
      } catch {
        // Non-fatal in minimal test/recovery contexts.
      }
    })(),
    timeoutMs,
  );

  logStartupDiagnostic('updates.reload.quiesce.finished', {
    elapsedMs: Date.now() - startedAt,
  });
}
