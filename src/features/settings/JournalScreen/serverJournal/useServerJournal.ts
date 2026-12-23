// =============================================================================
// FILE: src/features/settings/JournalScreen/serverJournal/useServerJournal.ts
//
// WHAT THIS FILE DOES (in simple words):
// Manages all network fetching, caching, auto-refreshing, prewarming, and
// cancellation for the Server Journal (`GET /api/v2/journal`).
//
// HOW IT WORKS:
// 1. Account safety: watches `sessionScope` (active broker + account). The
//    moment the user switches accounts or logs out, the cache and state reset
//    immediately so Account A's logs can NEVER flash inside Account B.
// 2. Active lifecycle: while the Journal screen is visible and the app is in
//    the foreground (`interactionLifecycle.isForeground()`), it loads logs
//    immediately (showing any cached copy for that filter first) and polls
//    every 15 seconds (`JOURNAL_AUTO_REFRESH_MS`). When backgrounded or left,
//    it cancels in-flight HTTP requests with `AbortController` and stops
//    polling.
// 3. Stale-response guard: increments `requestSequenceRef` on every new fetch
//    so if an older slow response finishes late, it is safely ignored.
// 4. Hidden prewarm: when mounted off-screen (`prewarm: true`), waits 8 seconds
//    (`JOURNAL_HIDDEN_PREWARM_DELAY_MS`) and performs a single silent fetch per
//    account scope so opening the Journal the first time already shows rows.
//
// WORDS USED:
// - Session scope: unique identifier for the currently authenticated broker +
//   account; prevents cross-account data leaks.
// - AbortController: standard browser/React Native signal used to cancel an
//   in-flight HTTP request when filters change or the user leaves the screen.
// - Prewarm: fetching data once in the background after startup settles so the
//   screen appears populated instantly on first open.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';

import { getJournalLogs } from '../../../../api/journal';
import { interactionLifecycle } from '../../../../utils/interactionLifecycle';
import { isAndroidKeyboardGlidePaused } from '../../../../ui/components/androidKeyboardGlideState';
import { shouldConserveDeviceMemory } from '../../../../utils/devicePerformanceTier';
import { type JournalLogEntry } from './journalModel';
import { createJournalResultCache } from './journalResultCache';

type JournalLoadState = {
  serverLogs: JournalLogEntry[];
  hasLoaded: boolean;
  loadedRequestKey: string | null;
  loadedSessionScope: string | null;
  isLoading: boolean;
  isRefreshing: boolean;
  fetchError: string | null;
  errorRequestKey: string | null;
};

const INITIAL_STATE: JournalLoadState = {
  serverLogs: [],
  hasLoaded: false,
  loadedRequestKey: null,
  loadedSessionScope: null,
  isLoading: false,
  isRefreshing: false,
  fetchError: null,
  errorRequestKey: null,
};

// Builds a deterministic cache/request key from the active account scope plus
// server filter parameters (mode, type, and trimmed search string).
export const buildJournalRequestKey = (
  sessionScope: string,
  mode: number,
  type: number,
  filter = '',
) => JSON.stringify([sessionScope, mode, type, filter.trim()]);

export const JOURNAL_AUTO_REFRESH_MS = 15_000;

// Stagger foreground-return poll slightly so Frame 0 paints cleanly without competing with `bootstrapApp()`.
const JOURNAL_FOREGROUND_RESUME_STAGGER_MS = 350;

// Bounded server page size (server defaults to 1000 rows if omitted).
export const JOURNAL_DEFAULT_LIMIT = 250;

// The retained Journal waits this long after it is built (or after an account
// change) before its single hidden load, so it never competes with startup.
export const JOURNAL_HIDDEN_PREWARM_DELAY_MS = 8_000;

// Fast structural equality check so refreshes with unchanged server rows reuse
// the previous array reference and avoid rebuilding/re-sorting the entire table.
function areJournalLogListsEquivalent(
  previous: readonly JournalLogEntry[],
  next: readonly JournalLogEntry[],
): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let i = 0; i < previous.length; i += 1) {
    const a = previous[i];
    const b = next[i];
    if (
      a.id !== b.id ||
      a.datetime !== b.datetime ||
      a.datetime_ms !== b.datetime_ms ||
      a.code !== b.code ||
      a.type !== b.type ||
      a.source !== b.source ||
      a.message !== b.message ||
      a.latency_ms !== b.latency_ms
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Server journal load lifecycle: loads on focus, filter/session changes,
 * WebTerminal-compatible 15-second refresh, and manual refresh. The latest
 * request wins, stale responses are ignored, and the per-screen cache is
 * always cleared when the authenticated broker/account scope changes.
 */
const sharedJournalCache = createJournalResultCache();
let sharedJournalCacheScope: string | null = null;

export function useServerJournal({
  active,
  prewarm = false,
  isAuthenticated,
  sessionScope,
  mode,
  type,
  filter,
  timeRangeHours = 0,
  limit = JOURNAL_DEFAULT_LIMIT,
}: {
  /** The screen is visible; hidden screens make no requests. */
  active: boolean;

  /**
   * The only exception to the rule above: a hidden retained screen may make
   * ONE bounded load per account scope, so its first reveal already shows rows
   * instead of a spinner waiting on the network. It never polls while hidden.
   */
  prewarm?: boolean;
  isAuthenticated: boolean;
  sessionScope: string;
  mode: number;
  type: number;
  filter: string;
  timeRangeHours?: number;
  limit?: number;
}) {
  const requestKey = buildJournalRequestKey(
    sessionScope,
    mode,
    type,
    timeRangeHours > 0 ? `${filter.trim()}::h=${timeRangeHours}` : filter,
  );
  const initialCached =
    isAuthenticated && sharedJournalCacheScope === sessionScope
      ? sharedJournalCache.get(requestKey)
      : undefined;
  const [state, setState] = useState<JournalLoadState>(() => (initialCached ? { serverLogs: initialCached, hasLoaded: true, loadedRequestKey: requestKey, loadedSessionScope: sessionScope, isLoading: false, isRefreshing: false, fetchError: null, errorRequestKey: null } : INITIAL_STATE));
  const cacheRef = useRef(sharedJournalCache);
  const cacheScopeRef = useRef<string | null>(sharedJournalCacheScope);
  const loadedScopeRef = useRef<string | null>(initialCached ? sessionScope : null);
  const requestSequenceRef = useRef(0);
  const activeRequestRef = useRef<AbortController | null>(null);
  const loadRef = useRef<() => void>(() => { });

  useEffect(() => {
    // Retained screens must release the previous account's cached rows even
    // when they are hidden throughout an account switch or logout.
    if (cacheScopeRef.current !== sessionScope) {
      cacheRef.current.clear();
      sharedJournalCacheScope = sessionScope;
      cacheScopeRef.current = sessionScope;
      loadedScopeRef.current = null;
      setState(INITIAL_STATE);
    }
    if (sharedJournalCacheScope !== sessionScope) {
      sharedJournalCache.clear();
      sharedJournalCacheScope = sessionScope;
    }
  }, [sessionScope]);

  useEffect(() => {
    if (!active) {
      return undefined;
    }

    let disposed = false;
    let requestInFlight = false;
    if (cacheScopeRef.current !== sessionScope || sharedJournalCacheScope !== sessionScope) {
      cacheRef.current.clear();
      sharedJournalCacheScope = sessionScope;
      cacheScopeRef.current = sessionScope;
    }

    const cached = isAuthenticated ? cacheRef.current.get(requestKey) : undefined;
    const canReuse = isAuthenticated && loadedScopeRef.current === sessionScope;
    let hasSuccessful = cached !== undefined || canReuse;

    setState((previous) => {
      if (
        cached &&
        previous.serverLogs === cached &&
        previous.hasLoaded &&
        previous.loadedRequestKey === requestKey &&
        previous.loadedSessionScope === sessionScope &&
        !previous.isLoading &&
        !previous.isRefreshing &&
        previous.fetchError === null &&
        previous.errorRequestKey === null
      ) {
        return previous;
      }
      const base = { ...previous, fetchError: null, errorRequestKey: null, isRefreshing: false };
      if (cached) {
        return {
          ...base,
          serverLogs: cached,
          hasLoaded: true,
          loadedRequestKey: requestKey,
          loadedSessionScope: sessionScope,
          isLoading: false,
        };
      }

      if (!canReuse) {
        // Never let another account's rows flash under this scope.
        return {
          ...base,
          serverLogs: [],
          hasLoaded: false,
          loadedRequestKey: null,
          loadedSessionScope: null,
          isLoading: isAuthenticated,
        };
      }

      // Same scope: keep the current rows mounted during the reload.
      return { ...base, isLoading: false };
    });

    const load = async (showRefreshSpinner = false) => {
      if (disposed || !isAuthenticated || !interactionLifecycle.isForeground() || requestInFlight) return;
      requestInFlight = true;
      const sequence = ++requestSequenceRef.current;
      activeRequestRef.current?.abort();
      const controller = new AbortController();
      activeRequestRef.current = controller;
      // Only flip `isRefreshing: true` on explicit manual refreshes; silent
      // background auto-refreshes keep `isRefreshing: false` so unchanged logs
      // bail out with ZERO React re-renders below.
      if (!hasSuccessful || showRefreshSpinner) {
        setState((previous) => ({
          ...previous,
          ...(hasSuccessful ? { isRefreshing: true } : { isLoading: true }),
          fetchError: null,
          errorRequestKey: null,
        }));
      }

      try {
        const fromSec =
          timeRangeHours > 0
            ? Math.max(1, Math.floor(Date.now() / 1000) - Math.floor(timeRangeHours * 3600))
            : undefined;
        const data = await getJournalLogs({ mode, type, filter, from: fromSec, limit }, { signal: controller.signal });
        if (disposed || controller.signal.aborted || sequence !== requestSequenceRef.current) return;
        hasSuccessful = true;
        loadedScopeRef.current = sessionScope;
        let committedLogs = data.logs;
        setState((previous) => {
          const sameScope = previous.loadedSessionScope === sessionScope && previous.loadedRequestKey === requestKey;
          const nextLogs = sameScope && areJournalLogListsEquivalent(previous.serverLogs, data.logs)
            ? previous.serverLogs
            : data.logs;
          committedLogs = nextLogs;
          if (
            previous.serverLogs === nextLogs &&
            previous.hasLoaded &&
            previous.loadedRequestKey === requestKey &&
            previous.loadedSessionScope === sessionScope &&
            !previous.isLoading &&
            !previous.isRefreshing &&
            previous.fetchError === null &&
            previous.errorRequestKey === null
          ) {
            return previous;
          }

          return {
            ...previous,
            serverLogs: nextLogs,
            hasLoaded: true,
            loadedRequestKey: requestKey,
            loadedSessionScope: sessionScope,
            isLoading: false,
            isRefreshing: false,
            fetchError: null,
            errorRequestKey: null,
          };
        });
        cacheRef.current.set(requestKey, committedLogs);
      } catch (error) {
        if (disposed || controller.signal.aborted || sequence !== requestSequenceRef.current) return;
        const message = error instanceof Error && error.message ? error.message : 'Failed to load journal';
        setState((previous) => ({
          ...previous,
          isLoading: false,
          isRefreshing: false,
          fetchError: message,
          errorRequestKey: requestKey,
        }));
      } finally {
        if (sequence === requestSequenceRef.current) {
          requestInFlight = false;
          activeRequestRef.current = null;
        }

        if (!disposed && sequence === requestSequenceRef.current) {
          setState((previous) => (
            previous.isLoading || previous.isRefreshing
              ? { ...previous, isLoading: false, isRefreshing: false }
              : previous
          ));
        }
      }
    };

    let autoRefreshTimer: ReturnType<typeof setInterval> | undefined;
    let resumeLoadTimer: ReturnType<typeof setTimeout> | undefined;
    const clearResumeLoadTimer = () => {
      if (resumeLoadTimer !== undefined) {
        clearTimeout(resumeLoadTimer);
        resumeLoadTimer = undefined;
      }
    };

    loadRef.current = () => {
      clearResumeLoadTimer();
      void load(true);
    };

    const syncForeground = (phase?: 'suspend' | 'resume') => {
      if (isAuthenticated && interactionLifecycle.isForeground()) {
        if (autoRefreshTimer !== undefined) return;
        if (phase === 'resume') {
          clearResumeLoadTimer();
          resumeLoadTimer = setTimeout(() => {
            resumeLoadTimer = undefined;
            if (!disposed && isAuthenticated && interactionLifecycle.isForeground()) {
              void load(true);
            }
          }, JOURNAL_FOREGROUND_RESUME_STAGGER_MS);
        } else {
          // Show refresh indicator on initial focus refresh; keep 15s background polls silent.
          void load(true);
        }
        autoRefreshTimer = setInterval(() => {
          if (isAndroidKeyboardGlidePaused()) return;
          void load(false);
        }, JOURNAL_AUTO_REFRESH_MS);
      } else {
        clearResumeLoadTimer();
        if (autoRefreshTimer !== undefined) clearInterval(autoRefreshTimer);
        autoRefreshTimer = undefined;

        // A background response must not parse or update a retained screen.
        requestSequenceRef.current += 1;
        activeRequestRef.current?.abort();
        activeRequestRef.current = null;
        requestInFlight = false;
        setState((previous) => ({ ...previous, isLoading: false, isRefreshing: false }));
      }
    };

    const unsubscribeForeground = interactionLifecycle.register(syncForeground);
    syncForeground();

    return () => {
      // Leaving, hiding or re-keying aborts the in-flight request; a late
      // response is ignored by the sequence check.
      disposed = true;
      requestSequenceRef.current += 1;
      activeRequestRef.current?.abort();
      activeRequestRef.current = null;
      unsubscribeForeground();
      clearResumeLoadTimer();
      if (autoRefreshTimer !== undefined) clearInterval(autoRefreshTimer);
      loadRef.current = () => { };
    };
  }, [active, filter, isAuthenticated, mode, requestKey, sessionScope, type]);

  useEffect(() => {
    // Bounded hidden prewarm. Focus stays the only long-lived activator: this
    // runs once per account scope, never polls, yields to a real visit, and
    // skips speculative background downloads on 2 GB-class / low-memory phones.
    if (active || !prewarm || !isAuthenticated) {
      return undefined;
    }

    if (shouldConserveDeviceMemory()) {
      return undefined;
    }

    if (loadedScopeRef.current === sessionScope) {
      return undefined;
    }

    let disposed = false;
    const controller = new AbortController();
    const prewarmTimer = setTimeout(() => {
      if (disposed || !interactionLifecycle.isForeground()) return;
      const sequence = ++requestSequenceRef.current;
      const fromSec =
        timeRangeHours > 0
          ? Math.max(1, Math.floor(Date.now() / 1000) - Math.floor(timeRangeHours * 3600))
          : undefined;
      getJournalLogs({ mode, type, filter, from: fromSec, limit }, { signal: controller.signal })
        .then((data) => {
          if (disposed || controller.signal.aborted || sequence !== requestSequenceRef.current) return;
          if (cacheScopeRef.current !== sessionScope || sharedJournalCacheScope !== sessionScope) {
            cacheRef.current.clear();
            sharedJournalCacheScope = sessionScope;
            cacheScopeRef.current = sessionScope;
          }

          cacheRef.current.set(requestKey, data.logs);
          loadedScopeRef.current = sessionScope;
          setState((previous) => ({
            ...previous,
            serverLogs: data.logs,
            hasLoaded: true,
            loadedRequestKey: requestKey,
            loadedSessionScope: sessionScope,
            isLoading: false,
            isRefreshing: false,
            fetchError: null,
            errorRequestKey: null,
          }));
        })

        // A failed speculative load stays silent: the next real visit loads
        // again and owns the error state the user sees.
        .catch(() => undefined);
    }, JOURNAL_HIDDEN_PREWARM_DELAY_MS);

    return () => {
      // A visit, an account change or unmount cancels the speculative load.
      disposed = true;
      clearTimeout(prewarmTimer);
      controller.abort();
    };
  }, [active, filter, isAuthenticated, mode, prewarm, requestKey, sessionScope, type]);

  const manualRefresh = useCallback(() => {
    loadRef.current();
  }, []);

  const scopeHasLoaded = state.hasLoaded && state.loadedSessionScope === sessionScope;

  return {
    ...state,
    requestKey,
    scopeHasLoaded,
    responseMatchesRequest: state.loadedRequestKey === requestKey,
    scopeFetchError: state.errorRequestKey === requestKey ? state.fetchError : null,

    // Rows of another scope are never exposed, even for one render.
    serverLogs: scopeHasLoaded ? state.serverLogs : EMPTY_LOGS,
    manualRefresh,
  };
}

const EMPTY_LOGS: JournalLogEntry[] = [];
