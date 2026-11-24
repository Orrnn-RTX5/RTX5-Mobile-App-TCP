// =============================================================================
// FILE: src/features/settings/JournalScreen/liveJournal.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides the `useJournalTrades` React hook for the local trade journal. It
// fetches today's closed trades from the broker (combining both the Deals API
// and the Position History API), merges them with any manually logged journal
// entries stored in Zustand (`useJournalState`), and automatically cleans up
// expired previous-day entries at midnight or when the app returns to the
// foreground.
//
// HOW IT WORKS:
// 1. Waits 8 seconds (`JOURNAL_QUERY_ACTIVATION_DELAY_MS`) plus one animation
//    frame before enabling the TanStack Query network fetches so opening the
//    Journal never slows down app startup or drawer animations.
// 2. Schedules a midnight timer and an `AppState` foreground listener to
//    advance the "today" window and prune expired manual entries.
// 3. Merges broker closed positions (converted via `mapClosedPositionToJournalEntry`)
//    with retained manual entries and exposes a `refetch()` helper.
//
// WORDS USED:
// - Deals vs. Position History: two broker endpoints that describe completed
//   trades; combining them ensures closed trades still appear even if one feed
//   is temporarily incomplete.
// - TanStack Query: the data-fetching library (`useDealsQuery`,
//   `usePositionHistoryQuery`) that handles caching, retries, and stale times.
// - Zustand (`useJournalState`): lightweight client-side state store holding
//   manually added journal entries.
// =============================================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { useDealsQuery } from '../../../query/deals';
import { useActiveBrokerQuerySession } from '../../../query/authenticatedQueryScope';
import { usePositionHistoryQuery } from '../../../query/positions';
import { useJournalState } from '../../../state/journalState';
import { useResolvedTradingLogin } from '../../../state/tradingLogin';
import {
  deriveClosedPositionsFromDeals,
  mergeClosedPositionSources,
} from '../../history/derivedClosedPositions';
import {
  mapClosedPositionToJournalEntry,
  mergeJournalEntries,
} from './liveJournalMapper';
import {
  filterClosedHistoryByRange,
  filterJournalEntriesByRetention,
  getJournalDayStartMs,
  getJournalNextDayStartMs,
} from './journalRetention';
import type { TradeJournalEntry } from './types';

// Timing constants for delayed startup fetches and cache freshness, plus a stable empty fallback array.
const JOURNAL_QUERY_ACTIVATION_DELAY_MS = 8000;
const JOURNAL_QUERY_STALE_TIME_MS = 60_000;
const EMPTY_MANUAL_ENTRIES: TradeJournalEntry[] = [];

// Waits for a short delay plus one animation frame after activation so heavy
// history queries do not run during navigation transitions or app startup.
function useDeferredJournalQueries(active: boolean, cacheKey: number | undefined) {
  const [ready, setReady] = useState(false);

  // Reset readiness whenever activation or account changes, then schedule the deferred enable timer.
  useEffect(() => {
    setReady(false);
    if (!active) {
      return undefined;
    }

    let cancelled = false;
    let frameId: number | null = null;
    const timerId = setTimeout(() => {
      if (typeof globalThis.requestAnimationFrame === 'function') {
        frameId = globalThis.requestAnimationFrame(() => {
          if (!cancelled) {
            setReady(true);
          }
        });

        return;
      }

      setReady(true);
    }, JOURNAL_QUERY_ACTIVATION_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timerId);
      if (frameId !== null) {
        globalThis.cancelAnimationFrame?.(frameId);
      }
    };
  }, [active, cacheKey]);

  return active && ready;
}

// Main hook returning today's combined broker closed trades and manual journal
// entries, plus a manual refetch callback and error state.
export function useJournalTrades(active = true) {
  const querySession = useActiveBrokerQuerySession();
  const accountLogin = useResolvedTradingLogin();
  const manualEntries = useJournalState((state) => (
    active ? state.manualEntries : EMPTY_MANUAL_ENTRIES
  ));

  const pruneExpiredEntries = useJournalState((state) => state.pruneExpiredEntries);
  const [retentionNowMs, setRetentionNowMs] = useState(() => Date.now());

  // Drawer visibility must not re-render the full Journal screen. The live
  // queries are already delayed and focus-scoped by the route lifecycle.
  const enabled = active && accountLogin !== undefined;
  const queriesActive = useDeferredJournalQueries(enabled, accountLogin);

  // Keeps the "today" retention clock accurate across midnight rollovers and app foreground resumes.
  useEffect(() => {
    if (!active) {
      return undefined;
    }

    let midnightTimer: ReturnType<typeof setTimeout> | null = null;

    const clearMidnightTimer = () => {
      if (midnightTimer) {
        clearTimeout(midnightTimer);
        midnightTimer = null;
      }
    };

    const isBackgroundState = (state: string | null | undefined) =>
      state === 'background' || (Platform.OS !== 'ios' && state !== 'active');

    // Refreshes the current timestamp and removes manual entries older than today.
    const updateRetentionClock = () => {
      const nowMs = Date.now();
      setRetentionNowMs(nowMs);
      pruneExpiredEntries(nowMs);
    };

    // Arms a one-shot timer targeting just past local midnight so yesterday's rows expire automatically.
    const scheduleMidnightCleanup = () => {
      clearMidnightTimer();
      if (isBackgroundState(AppState.currentState)) {
        return;
      }

      const nowMs = Date.now();
      const delayMs = Math.max(1000, getJournalNextDayStartMs(nowMs) - nowMs + 50);
      midnightTimer = setTimeout(() => {
        midnightTimer = null;
        if (isBackgroundState(AppState.currentState)) {
          return;
        }
        updateRetentionClock();
        scheduleMidnightCleanup();
      }, delayMs);
    };

    updateRetentionClock();
    scheduleMidnightCleanup();
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      // Ignore brief iOS 'inactive' overlays (alerts, Face ID, Control Center).
      if (Platform.OS === 'ios' && nextState === 'inactive') {
        return;
      }

      if (nextState === 'active') {
        updateRetentionClock();
        scheduleMidnightCleanup();
      } else {
        clearMidnightTimer();
      }
    });

    return () => {
      appStateSubscription.remove();
      clearMidnightTimer();
    };
  }, [active, pruneExpiredEntries]);

  // Query both broker Deals and Position History for today's Unix-second range.
  const journalFrom = Math.floor(getJournalDayStartMs(retentionNowMs) / 1000);
  const journalTo = Math.floor(getJournalNextDayStartMs(retentionNowMs) / 1000);
  const dealsQuery = useDealsQuery(accountLogin, {
    enabled: queriesActive,
    from: journalFrom,
    to: journalTo,
    refetchInterval: false,
    refetchOnMount: false,
    staleTime: JOURNAL_QUERY_STALE_TIME_MS,
    subscribed: active,
  });

  const positionHistoryQuery = usePositionHistoryQuery(accountLogin, {
    enabled: queriesActive,
    pageLimit: 1000,
    maxPages: 1,
    refetchInterval: false,
    refetchOnMount: false,
    staleTime: JOURNAL_QUERY_STALE_TIME_MS,
    subscribed: active,
  });

  const refetchDeals = dealsQuery.refetch;
  const refetchPositionHistory = positionHistoryQuery.refetch;

  // Rebuild closed positions from raw deal executions as a backup source.
  const derivedClosedPositions = useMemo(
    () => deriveClosedPositionsFromDeals(dealsQuery.data),
    [dealsQuery.data],
  );

  // Keep only position history rows closed within today's window.
  const rangedHistoryPositions = useMemo(
    () => filterClosedHistoryByRange(
      positionHistoryQuery.data ?? [],
      journalFrom,
      journalTo,
    ),
    [journalFrom, journalTo, positionHistoryQuery.data],
  );

  // Deduplicate and combine both broker history sources into a single closed-position list.
  const mergedClosedPositions = useMemo(
    () => mergeClosedPositionSources(rangedHistoryPositions, derivedClosedPositions),
    [derivedClosedPositions, rangedHistoryPositions],
  );

  // Map raw broker closed positions into the journal's standardized entry shape.
  const liveEntries = useMemo(
    () => mergedClosedPositions.map(mapClosedPositionToJournalEntry),
    [mergedClosedPositions],
  );

  // Enforce the "today only" retention filter on broker-imported entries.
  const retainedAccountEntries = useMemo(
    () => filterJournalEntriesByRetention(liveEntries, retentionNowMs),
    [liveEntries, retentionNowMs],
  );

  // Enforce the "today only" retention filter on manually logged entries.
  const retainedManualEntries = useMemo(
    () => filterJournalEntriesByRetention(manualEntries, retentionNowMs),
    [manualEntries, retentionNowMs],
  );

  // Combine broker trades and manual notes into one newest-first list for the UI.
  const trades = useMemo(
    () => mergeJournalEntries(retainedAccountEntries, retainedManualEntries),
    [retainedAccountEntries, retainedManualEntries],
  );

  // Refreshes both broker history queries in parallel and returns true if at least one succeeds.
  const refetch = useCallback(async () => {
    if (!enabled) {
      return false;
    }

    const [historyResult, dealsResult] = await Promise.all([
      refetchPositionHistory({ cancelRefetch: false }),
      refetchDeals({ cancelRefetch: false }),
    ]);

    return historyResult.isSuccess || dealsResult.isSuccess;
  }, [enabled, refetchDeals, refetchPositionHistory]);

  return {
    accountLogin,
    refreshScopeKey: querySession?.cacheNamespace ?? '',
    trades,
    liveEntries,
    manualEntries: retainedManualEntries,
    isError: enabled && retainedAccountEntries.length === 0
      && dealsQuery.isError
      && positionHistoryQuery.isError,
    refetch,
  };
}
