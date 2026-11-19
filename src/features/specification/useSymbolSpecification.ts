// =============================================================================
// FILE: src/features/specification/useSymbolSpecification.ts
//
// WHAT THIS FILE DOES (in simple words):
// React hook (`useSymbolSpecification`) that loads the full contract
// specification for a trading symbol (like `EURUSD` or `XAUUSD`) — including
// contract size, spread, margin rates, swap rates, commission tiers, and
// trading hours.
//
// HOW IT WORKS:
// - When the user is signed in, it fetches the fresh specification from the
//   broker API and cancels stale requests automatically if the user switches
//   symbols or accounts (`AbortController`).
// - When logged out (or while loading), it safely falls back to cached catalog
//   metadata so the Specification screen still renders immediately.
// =============================================================================

import { useEffect, useMemo, useState } from 'react';
import { getInstrumentSpecification } from '../../api/specification';
import { getCachedInstrumentMeta } from '../../api/instrumentMeta';
import { useActiveBrokerQuerySession } from '../../query/authenticatedQueryScope';
import { useUserPreferences } from '../../state/userPreferences';
import { getPublicSpecificationSource } from './symbolSpecificationModel';

// Lifecycle status of the symbol specification lookup.
export type SpecificationRequestStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

// Data returned to specification screens and popups.
export interface UseSymbolSpecificationResult {
  symbol: string;
  instrument: unknown;
  fallbackInstrument: unknown;
  requestStatus: SpecificationRequestStatus;
  requestKey: string | null;
}

// Loads the authoritative contract specification for one trading symbol.
// Signed-in accounts fetch live rules from the broker API (canceling stale
// requests on symbol/account switches); guests safely use cached catalog metadata.
export function useSymbolSpecification(
  symbol: string | null | undefined,
  active = true,
  catalogFallback?: unknown,
): UseSymbolSpecificationResult {
  const normalizedSymbol = String(symbol ?? '').trim().toUpperCase();
  const isLoggedIn = useUserPreferences(state => state.isLoggedIn);
  const selectedBrokerId = useUserPreferences(state => state.selectedBrokerId);
  const selectedBrokerServerUrl = useUserPreferences(state => state.selectedBrokerServerUrl);
  const activeAccountLogin = useUserPreferences(state => state.activeAccountLogin);
  const session = useActiveBrokerQuerySession();

  const accountLogin = session?.accountLogin || activeAccountLogin || null;
  const isAuthenticated = Boolean(isLoggedIn && session && accountLogin);

  // Build a unique key for the current broker + account so cached specs from
  // one account are never accidentally displayed under another account.
  const brokerAccountScopeKey = useMemo(() => {
    if (session?.cacheNamespace) return session.cacheNamespace;

    return [
      selectedBrokerId || 'default',
      selectedBrokerServerUrl || 'default',
      accountLogin || 'guest',
    ].join('|');
  }, [accountLogin, selectedBrokerId, selectedBrokerServerUrl, session?.cacheNamespace]);

  // Combine account scope and symbol into a single request identity key.
  const targetRequestKey = normalizedSymbol
    ? `${brokerAccountScopeKey}\u0000${normalizedSymbol}`
    : null;

  const [refreshedSpecification, setRefreshedSpecification] = useState<{
    scopeKey: string;
    symbol: string;
    instrument: Readonly<Record<string, unknown>>;
  } | null>(null);

  const [specificationRequestStatus, setSpecificationRequestStatus] =
    useState<SpecificationRequestStatus>('idle');
  const [specificationRequestKey, setSpecificationRequestKey] = useState<string | null>(null);

  // Fetch the latest broker specification whenever the view is active and the
  // symbol or authenticated account scope changes; cancel in-flight requests on cleanup.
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

    // Clear stale data from a different symbol or account before loading the new one.
    setRefreshedSpecification(prev =>
      prev && prev.scopeKey === brokerAccountScopeKey && prev.symbol === normalizedSymbol
        ? prev
        : null,
    );

    setSpecificationRequestKey(requestKey);
    setSpecificationRequestStatus('loading');

    const controller = new AbortController();

    void getInstrumentSpecification(normalizedSymbol, accountLogin, controller.signal)
      .then(instrument => {
        if (controller.signal.aborted) return;
        setSpecificationRequestKey(requestKey);
        if (!instrument) {
          setSpecificationRequestStatus('unavailable');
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
        if (controller.signal.aborted) return;
        setSpecificationRequestKey(requestKey);
        setSpecificationRequestStatus('error');
      });

    return () => {
      controller.abort();
    };
  }, [accountLogin, active, brokerAccountScopeKey, isAuthenticated, normalizedSymbol]);

  // Prepare sanitized static catalog metadata as a fallback (stripping volatile
  // live bid/ask fields so only contract identity metadata remains).
  const fallbackSource = useMemo(() => {
    const cachedMeta = normalizedSymbol
      ? getCachedInstrumentMeta(normalizedSymbol, session?.cacheNamespace)
      : undefined;

    const rawFallback = catalogFallback ?? cachedMeta;
    return getPublicSpecificationSource(rawFallback);
  }, [catalogFallback, normalizedSymbol, session?.cacheNamespace]);

  // Treat mismatched scope keys as still loading so the UI never flashes an
  // old symbol's ready status while the next request is spinning up.
  const isCurrentScopeMatch =
    Boolean(targetRequestKey) && specificationRequestKey === targetRequestKey;

  const resolvedStatus: SpecificationRequestStatus = !normalizedSymbol
    ? 'idle'
    : !isAuthenticated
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

    return undefined;
  }, [
    brokerAccountScopeKey,
    fallbackSource,
    isAuthenticated,
    normalizedSymbol,
    refreshedSpecification,
  ]);

  return {
    symbol: normalizedSymbol,
    instrument: authoritativeInstrument,
    fallbackInstrument: fallbackSource,
    requestStatus: resolvedStatus,
    requestKey: targetRequestKey,
  };
}
