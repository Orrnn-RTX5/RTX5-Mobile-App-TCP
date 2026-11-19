import { useEffect, useMemo, useState } from 'react';
import { getInstrumentSpecification } from '../../api/specification';
import { getCachedInstrumentMeta } from '../../api/instrumentMeta';
import { useActiveBrokerQuerySession } from '../../query/authenticatedQueryScope';
import { useUserPreferences } from '../../state/userPreferences';
import { getPublicSpecificationSource } from './symbolSpecificationModel';

export type SpecificationRequestStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

export interface UseSymbolSpecificationResult {
  symbol: string;
  instrument: unknown;
  fallbackInstrument: unknown;
  requestStatus: SpecificationRequestStatus;
  requestKey: string | null;
}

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

  const brokerAccountScopeKey = useMemo(() => {
    if (session?.cacheNamespace) return session.cacheNamespace;

    return [
      selectedBrokerId || 'default',
      selectedBrokerServerUrl || 'default',
      accountLogin || 'guest',
    ].join('|');
  }, [accountLogin, selectedBrokerId, selectedBrokerServerUrl, session?.cacheNamespace]);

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

  useEffect(() => {
    if (!active || !normalizedSymbol) {
      return undefined;
    }

    const requestKey = `${brokerAccountScopeKey}\u0000${normalizedSymbol}`;

    if (!isAuthenticated) {
      setRefreshedSpecification(null);
      setSpecificationRequestKey(requestKey);
      setSpecificationRequestStatus('ready');

      return undefined;
    }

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

  const fallbackSource = useMemo(() => {
    const cachedMeta = normalizedSymbol
      ? getCachedInstrumentMeta(normalizedSymbol, session?.cacheNamespace)
      : undefined;

    const rawFallback = catalogFallback ?? cachedMeta;
    return getPublicSpecificationSource(rawFallback);
  }, [catalogFallback, normalizedSymbol, session?.cacheNamespace]);

  const isCurrentScopeMatch =
    Boolean(targetRequestKey) && specificationRequestKey === targetRequestKey;

  const resolvedStatus: SpecificationRequestStatus = !normalizedSymbol
    ? 'idle'
    : !isAuthenticated
      ? 'ready'
      : !isCurrentScopeMatch
        ? 'loading'
        : specificationRequestStatus;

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
