// =============================================================================
// FILE: src/features/specification/useSymbolSpecification.ts
//
// WHAT THIS FILE DOES (in simple words):
// React hook (`useSymbolSpecification`) + background prefetcher
// (`prefetchSymbolSpecification`) that loads the full contract specification for
// a trading symbol (contract size, spread, margin rates, swap rates, commission
// tiers, and trading hours).
//
// HOW IT STAYS INSTANT & SESSION-ISOLATED:
// - Caches verified broker specifications in memory strictly keyed by the
//   immutable active broker session namespace (`brokerId:accountLogin:epoch:nonce`)
//   so opening Properties renders on Frame 1 with zero loading spinner on cache
//   hit, while never leaking data across accounts or brokers.
// - Deduplicates concurrent prefetch + mount requests via an in-flight map so
//   tapping Properties while a sheet-settle or Quote Details prefetch is already
//   running joins that exact network request instead of restarting it.
// - Silently revalidates stale cached entries in the background without flashing
//   a loading spinner.
// =============================================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getInstrumentSpecification } from '../../api/specification';
import { getCachedInstrumentMeta } from '../../api/instrumentMeta';
import { useActiveBrokerQuerySession } from '../../query/authenticatedQueryScope';
import {
  getActiveBrokerSession,
  subscribeActiveBrokerSession,
} from '../../state/activeBrokerSession';
import { useUserPreferences } from '../../state/userPreferences';
import { getPublicSpecificationSource } from './symbolSpecificationModel';
import { warmSymbolSpecificationCaches } from './symbolSpecificationPresentation';

// Lifecycle status of the symbol specification lookup.
export type SpecificationRequestStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

// Data returned to specification screens and popups.
export interface UseSymbolSpecificationResult {
  symbol: string;
  instrument: unknown;
  fallbackInstrument: unknown;
  requestStatus: SpecificationRequestStatus;
  requestKey: string | null;
  retry: () => void;
}

type CachedSpecificationEntry = Readonly<{
  scopeKey: string;
  symbol: string;
  instrument: Readonly<Record<string, unknown>>;
  fetchedAt: number;
}>;

const MAX_SPEC_CACHE_ENTRIES = 64;
const SPEC_FRESH_TTL_MS = 60_000;
const SPEC_STALE_MAX_MS = 10 * 60_000;

interface InFlightSpecificationEntry {
  promise: Promise<Readonly<Record<string, unknown>> | null>;
  controller: AbortController;
  consumers: number;
  isPrefetch: boolean;
}

const specificationCache = new Map<string, CachedSpecificationEntry>();
const inFlightSpecifications = new Map<string, InFlightSpecificationEntry>();

// Drop cached specifications from previous sessions whenever the active broker session changes.
subscribeActiveBrokerSession((event) => {
  const nextScope = event.activeSession?.cacheNamespace;
  if (!nextScope) {
    specificationCache.clear();
    inFlightSpecifications.forEach((entry) => entry.controller.abort());
    inFlightSpecifications.clear();
    return;
  }

  for (const [key, entry] of specificationCache.entries()) {
    if (entry.scopeKey !== nextScope) {
      specificationCache.delete(key);
    }
  }
});

const buildScopeKey = (
  cacheNamespace: string | null | undefined,
  brokerId: string | null | undefined,
  brokerServerUrl: string | null | undefined,
  accountLogin: string | number | null | undefined,
) => {
  if (cacheNamespace) return cacheNamespace;
  return [
    brokerId || 'default',
    brokerServerUrl || 'default',
    accountLogin || 'guest',
  ].join('|');
};

const getCachedSpecification = (requestKey: string | null): CachedSpecificationEntry | null => {
  if (!requestKey) return null;
  const entry = specificationCache.get(requestKey);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > SPEC_STALE_MAX_MS) {
    specificationCache.delete(requestKey);
    return null;
  }
  return entry;
};

const writeCachedSpecification = (
  requestKey: string,
  scopeKey: string,
  symbol: string,
  instrument: Readonly<Record<string, unknown>>,
): CachedSpecificationEntry => {
  if (specificationCache.size >= MAX_SPEC_CACHE_ENTRIES && !specificationCache.has(requestKey)) {
    const oldestKey = specificationCache.keys().next().value;
    if (oldestKey) {
      specificationCache.delete(oldestKey);
    }
  }

  const entry: CachedSpecificationEntry = {
    scopeKey,
    symbol,
    instrument,
    fetchedAt: Date.now(),
  };

  specificationCache.delete(requestKey);
  specificationCache.set(requestKey, entry);
  return entry;
};

const fetchAndCacheSpecification = (
  requestKey: string,
  scopeKey: string,
  normalizedSymbol: string,
  accountLogin: string | number | null,
  options?: { signal?: AbortSignal; isPrefetch?: boolean },
): Promise<Readonly<Record<string, unknown>> | null> => {
  const isPrefetch = Boolean(options?.isPrefetch);
  let entry = inFlightSpecifications.get(requestKey);

  if (!entry) {
    const controller = new AbortController();
    const requestPromise = getInstrumentSpecification(
      normalizedSymbol,
      accountLogin,
      controller.signal,
    )
      .then((instrument) => {
        if (instrument) {
          // Verify the broker session has not switched before persisting into the scoped cache.
          const currentScope = getActiveBrokerSession()?.cacheNamespace;
          if (!currentScope || currentScope === scopeKey) {
            writeCachedSpecification(requestKey, scopeKey, normalizedSymbol, instrument);
            warmSymbolSpecificationCaches(normalizedSymbol, instrument);
          }
        }
        return instrument;
      })
      .finally(() => {
        if (inFlightSpecifications.get(requestKey)?.promise === requestPromise) {
          inFlightSpecifications.delete(requestKey);
        }
      });

    entry = {
      promise: requestPromise,
      controller,
      consumers: 0,
      isPrefetch,
    };
    inFlightSpecifications.set(requestKey, entry);
  } else if (isPrefetch) {
    entry.isPrefetch = true;
  }

  const callerSignal = options?.signal;
  if (!callerSignal) {
    return entry.promise;
  }

  const activeEntry = entry;
  activeEntry.consumers += 1;
  let released = false;
  const releaseConsumer = (abortIfIdle: boolean) => {
    if (released) return;
    released = true;
    activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
    if (abortIfIdle && !activeEntry.isPrefetch && activeEntry.consumers === 0) {
      activeEntry.controller.abort();
      if (inFlightSpecifications.get(requestKey) === activeEntry) {
        inFlightSpecifications.delete(requestKey);
      }
    }
  };

  if (callerSignal.aborted) {
    releaseConsumer(true);
    return Promise.resolve(null);
  }

  const onAbort = () => releaseConsumer(true);
  callerSignal.addEventListener('abort', onAbort, { once: true });

  return activeEntry.promise.finally(() => {
    callerSignal.removeEventListener('abort', onAbort);
    releaseConsumer(false);
  });
};

/**
 * Quietly warms the authenticated contract specification for `symbol` before the
 * user opens Properties (called when the Quotes sheet settles, on Properties tap,
 * and while Quote Details is open). Safe no-op for guests or fresh cache hits.
 */
export function prefetchSymbolSpecification(symbol: string | null | undefined): void {
  const normalizedSymbol = String(symbol ?? '').trim().toUpperCase();
  if (!normalizedSymbol) return;

  const prefs = useUserPreferences.getState();
  const session = getActiveBrokerSession();
  const accountLogin = session?.accountLogin || prefs.accountDetails?.id || null;
  const isAuthenticated = Boolean(prefs.isLoggedIn && session && accountLogin);
  if (!isAuthenticated) return;

  const scopeKey = buildScopeKey(
    session?.cacheNamespace,
    prefs.brokerId,
    prefs.brokerServerUrl,
    accountLogin,
  );
  const requestKey = `${scopeKey}\u0000${normalizedSymbol}`;
  const cached = getCachedSpecification(requestKey);
  if (cached && Date.now() - cached.fetchedAt < SPEC_FRESH_TTL_MS) {
    warmSymbolSpecificationCaches(normalizedSymbol, cached.instrument);
    return;
  }

  void fetchAndCacheSpecification(requestKey, scopeKey, normalizedSymbol, accountLogin, {
    isPrefetch: true,
  }).catch(() => undefined);
}

// Loads the authoritative contract specification for one trading symbol.
// Serves fresh/warmed session-scoped specifications synchronously on frame 1
// (zero loading spinner) and silently revalidates stale entries in the background.
export function useSymbolSpecification(
  symbol: string | null | undefined,
  active = true,
  catalogFallback?: unknown,
): UseSymbolSpecificationResult {
  const normalizedSymbol = String(symbol ?? '').trim().toUpperCase();
  const isLoggedIn = useUserPreferences(state => state.isLoggedIn);
  const selectedBrokerId = useUserPreferences(state => state.brokerId);
  const selectedBrokerServerUrl = useUserPreferences(state => state.brokerServerUrl);
  const activeAccountLogin = useUserPreferences(state => state.accountDetails?.id ?? null);
  const session = useActiveBrokerQuerySession();

  const accountLogin = session?.accountLogin || activeAccountLogin || null;
  const isAuthenticated = Boolean(isLoggedIn && session && accountLogin);

  // Build a unique key for the current broker + account so cached specs from
  // one account are never accidentally displayed under another account.
  const brokerAccountScopeKey = useMemo(
    () => buildScopeKey(session?.cacheNamespace, selectedBrokerId, selectedBrokerServerUrl, accountLogin),
    [accountLogin, selectedBrokerId, selectedBrokerServerUrl, session?.cacheNamespace],
  );

  // Combine account scope and symbol into a single request identity key.
  const targetRequestKey = normalizedSymbol
    ? `${brokerAccountScopeKey}\u0000${normalizedSymbol}`
    : null;

  // Synchronous session-scoped cache lookup so warmed or revisited symbols paint immediately.
  const syncCachedEntry = isAuthenticated ? getCachedSpecification(targetRequestKey) : null;

  const [refreshedSpecification, setRefreshedSpecification] = useState<{
    scopeKey: string;
    symbol: string;
    instrument: Readonly<Record<string, unknown>>;
  } | null>(() =>
    syncCachedEntry
      ? {
          scopeKey: syncCachedEntry.scopeKey,
          symbol: syncCachedEntry.symbol,
          instrument: syncCachedEntry.instrument,
        }
      : null,
  );

  const [specificationRequestStatus, setSpecificationRequestStatus] =
    useState<SpecificationRequestStatus>(() => (syncCachedEntry ? 'ready' : 'idle'));
  const [specificationRequestKey, setSpecificationRequestKey] = useState<string | null>(() =>
    syncCachedEntry ? targetRequestKey : null,
  );
  const [retryNonce, setRetryNonce] = useState(0);

  const retry = useCallback(() => {
    setRetryNonce(prev => prev + 1);
  }, []);

  // Fetch (or join in-flight prefetch for) the broker specification whenever active.
  useEffect(() => {
    if (!active || !normalizedSymbol) {
      return undefined;
    }

    const requestKey = `${brokerAccountScopeKey}\u0000${normalizedSymbol}`;

    // Guests skip the private specification endpoint and immediately use public metadata.
    if (!isAuthenticated) {
      setRefreshedSpecification(null);
      setSpecificationRequestKey(requestKey);
      setSpecificationRequestStatus('ready');

      return undefined;
    }

    const cached = getCachedSpecification(requestKey);
    if (cached && retryNonce === 0) {
      setRefreshedSpecification({
        scopeKey: cached.scopeKey,
        symbol: cached.symbol,
        instrument: cached.instrument,
      });
      setSpecificationRequestKey(requestKey);
      setSpecificationRequestStatus('ready');

      // Fresh cache hit: skip redundant network request completely.
      if (Date.now() - cached.fetchedAt < SPEC_FRESH_TTL_MS) {
        return undefined;
      }
    } else if (!cached) {
      // Clear stale data from a different symbol or account before loading the new one.
      setRefreshedSpecification(prev =>
        prev && prev.scopeKey === brokerAccountScopeKey && prev.symbol === normalizedSymbol
          ? prev
          : null,
      );
      setSpecificationRequestKey(requestKey);
      setSpecificationRequestStatus('loading');
    }

    let cancelled = false;
    const abortController = new AbortController();

    void fetchAndCacheSpecification(requestKey, brokerAccountScopeKey, normalizedSymbol, accountLogin, {
      signal: abortController.signal,
    })
      .then(instrument => {
        if (cancelled) return;
        setSpecificationRequestKey(requestKey);
        if (!instrument) {
          if (!cached) {
            setSpecificationRequestStatus('unavailable');
          }
          return;
        }

        setRefreshedSpecification({
          scopeKey: brokerAccountScopeKey,
          symbol: normalizedSymbol,
          instrument,
        });

        setSpecificationRequestStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setSpecificationRequestKey(requestKey);
        if (!cached) {
          setSpecificationRequestStatus('error');
        }
      });

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [accountLogin, active, brokerAccountScopeKey, isAuthenticated, normalizedSymbol, retryNonce]);

  // Prepare sanitized static catalog metadata as a fallback (stripping volatile
  // live bid/ask fields so only contract identity metadata remains).
  const fallbackSource = useMemo(() => {
    const cachedMeta = normalizedSymbol
      ? getCachedInstrumentMeta(normalizedSymbol, session?.cacheNamespace)
      : undefined;

    const rawFallback = catalogFallback ?? cachedMeta;
    return getPublicSpecificationSource(rawFallback);
  }, [catalogFallback, normalizedSymbol, session?.cacheNamespace]);

  // Treat mismatched scope keys as still loading only when there is no synchronous cache match.
  const isCurrentScopeMatch =
    Boolean(targetRequestKey) && (Boolean(syncCachedEntry) || specificationRequestKey === targetRequestKey);

  const resolvedStatus: SpecificationRequestStatus = !normalizedSymbol
    ? 'idle'
    : !isAuthenticated
      ? 'ready'
      : syncCachedEntry
        ? 'ready'
        : !isCurrentScopeMatch
          ? 'loading'
          : specificationRequestStatus;

  // Return the server-confirmed specification for logged-in users (only when it
  // matches the current account and symbol), or the public catalog for guests.
  const authoritativeInstrument = useMemo(() => {
    if (!normalizedSymbol) return undefined;
    if (!isAuthenticated) {
      return fallbackSource;
    }

    if (
      refreshedSpecification &&
      refreshedSpecification.scopeKey === brokerAccountScopeKey &&
      refreshedSpecification.symbol === normalizedSymbol
    ) {
      return refreshedSpecification.instrument;
    }

    if (syncCachedEntry) {
      return syncCachedEntry.instrument;
    }

    return undefined;
  }, [
    brokerAccountScopeKey,
    fallbackSource,
    isAuthenticated,
    normalizedSymbol,
    refreshedSpecification,
    syncCachedEntry,
  ]);

  return {
    symbol: normalizedSymbol,
    instrument: authoritativeInstrument,
    fallbackInstrument: fallbackSource,
    requestStatus: resolvedStatus,
    requestKey: targetRequestKey,
    retry,
  };
}
