// =============================================================================
// FILE: src/features/quotes/useQuoteCryptoFallback.ts
//
// What this file does:
// Low-churn React hook that wires `quoteCryptoFallback.ts` to the in-memory
// live quote store (`useLiveQuotes.ts`) without re-rendering `QuotesScreen` on
// individual price ticks.
//
// Performance guarantees:
// - Subscribes to `subscribeLiveQuoteSnapshots` only while `active` is true.
// - Calls `setState` ONLY when the discrete display/subscription signature
//   actually transitions (0 parent re-renders during steady weekday ticking,
//   and 0 parent re-renders once Saturday crypto fallback has settled).
// - Uses bounded one-shot `setTimeout` timers only (never `setInterval`), all
//   cleaned up immediately when Quotes blurs or unmounts.
// - Remembers confirmed crypto-fallback state per broker+account session so
//   switching tabs (Quotes -> Chart -> Quotes) on a weekend never flashes dead
//   main symbols again.
// =============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCachedInstrumentMeta } from '../../api/instruments';
import { isCryptoSymbol, normalizeQuoteSymbolKey } from '../../domain/symbols';
import {
  buildQuoteFallbackContext,
  CRYPTO_PROBE_DELAY_MS,
  DEFAULT_CRYPTO_FALLBACK_MAX_COUNT,
  isCryptoQuoteSymbol,
  MAIN_SYMBOL_DATA_GRACE_MS,
  resolveCatalogFallbackCryptoSymbols,
  resolveQuoteDisplayFallbackDecision,
  type QuoteDisplayFallbackMode,
} from './quoteCryptoFallback';
import { resolveQuoteFeedSymbols } from './quoteWatchlistDefaults';
import {
  getCurrentLiveQuoteSnapshot,
  subscribeLiveQuoteSnapshots,
} from './useLiveQuotes';

export type UseQuoteCryptoFallbackParams = Readonly<{
  watchlistSymbols: readonly string[];
  watchlistFeedSymbols: readonly string[];
  catalogSymbols: readonly string[];
  active: boolean;
  /** Stable across token rotations; changes on broker/account switch or logout. */
  sessionScopeKey: string;
  /** Changes on credential rotation as well, so snapshot listeners re-attach. */
  credentialScopeKey: string;
  /** Authenticated session namespace for optional InstrumentMeta category lookup. */
  instrumentMetaNamespace: string;
  dismissedSymbols: ReadonlySet<string>;
  /**
   * Symbols the user explicitly added this session. They stay visible during
   * crypto-only fallback instead of being silently hidden.
   */
  protectedSymbols?: readonly string[];
}>;

export type QuoteCryptoFallbackState = Readonly<{
  mode: QuoteDisplayFallbackMode;
  displaySymbols: readonly string[];
  extraDisplaySymbols: readonly string[];
  subscriptionExtraFeedSymbols: readonly string[];
}>;

// Session-scoped memory of confirmed crypto-only fallback so tab switches on
// Saturday stay on crypto immediately without re-running the 2.5 s grace delay.
// Cleared automatically when any main symbol ticks live or when the session
// scope changes.
const confirmedCryptoFallbackSessions = new Set<string>();
const MAX_CONFIRMED_FALLBACK_SESSIONS = 16;

const markSessionCryptoFallbackConfirmed = (sessionScopeKey: string): void => {
  if (!sessionScopeKey) return;
  if (confirmedCryptoFallbackSessions.size >= MAX_CONFIRMED_FALLBACK_SESSIONS) {
    confirmedCryptoFallbackSessions.clear();
  }
  confirmedCryptoFallbackSessions.add(sessionScopeKey);
};

const clearSessionCryptoFallbackConfirmed = (sessionScopeKey: string): void => {
  if (!sessionScopeKey) return;
  confirmedCryptoFallbackSessions.delete(sessionScopeKey);
};

const isSessionCryptoFallbackConfirmed = (sessionScopeKey: string): boolean =>
  Boolean(sessionScopeKey) && confirmedCryptoFallbackSessions.has(sessionScopeKey);

/** @internal Test helper to reset module-level session fallback continuity. */
export const __resetQuoteCryptoFallbackSessionCacheForTests = (): void => {
  confirmedCryptoFallbackSessions.clear();
};

const EMPTY_SYMBOLS: readonly string[] = Object.freeze([]);
const CRYPTO_FALLBACK_EVALUATE_THROTTLE_MS = 300;

type ScopedFallbackState = Readonly<{
  scopeKey: string;
  state: QuoteCryptoFallbackState;
}>;

const stringArraysEqual = (a: readonly string[], b: readonly string[]): boolean => {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
};

const isScopedFallbackStateEqual = (
  prev: ScopedFallbackState,
  nextScopeKey: string,
  nextState: QuoteCryptoFallbackState,
): boolean =>
  prev.scopeKey === nextScopeKey &&
  prev.state.mode === nextState.mode &&
  stringArraysEqual(prev.state.displaySymbols, nextState.displaySymbols) &&
  stringArraysEqual(prev.state.extraDisplaySymbols, nextState.extraDisplaySymbols) &&
  stringArraysEqual(prev.state.subscriptionExtraFeedSymbols, nextState.subscriptionExtraFeedSymbols);

/**
 * Resolves the Quotes screen's displayed symbols and any supplemental 24x7
 * crypto feed subscriptions, keeping main symbols by default and falling back
 * to crypto-only when main symbol market data is not coming from the backend.
 */
export function useQuoteCryptoFallback({
  watchlistSymbols,
  watchlistFeedSymbols,
  catalogSymbols,
  active,
  sessionScopeKey,
  credentialScopeKey,
  instrumentMetaNamespace,
  dismissedSymbols,
  protectedSymbols,
}: UseQuoteCryptoFallbackParams): QuoteCryptoFallbackState {
  const isCrypto = useCallback(
    (symbol: string): boolean => {
      if (isCryptoSymbol(symbol)) {
        return true;
      }
      if (!instrumentMetaNamespace) {
        return false;
      }
      const meta = getCachedInstrumentMeta(symbol, instrumentMetaNamespace);
      return isCryptoQuoteSymbol(symbol, meta?.category ?? meta?.sector);
    },
    [instrumentMetaNamespace],
  );

  // Map watchlist display symbol -> exact broker feed symbol.
  const watchlistFeedByDisplay = useMemo(() => {
    const map = new Map<string, string>();
    for (let i = 0; i < watchlistSymbols.length; i += 1) {
      map.set(watchlistSymbols[i], watchlistFeedSymbols[i] ?? watchlistSymbols[i]);
    }
    return map;
  }, [watchlistSymbols, watchlistFeedSymbols]);

  // Pre-filter candidate broker crypto symbols once per catalog/watchlist change
  // so tick-triggered availability checks stay O(10) instead of scanning the
  // entire broker catalog.
  const fallbackCryptoCandidates = useMemo(
    () =>
      resolveCatalogFallbackCryptoSymbols({
        watchlistSymbols,
        catalogSymbols,
        dismissedSymbols,
        maxCount: DEFAULT_CRYPTO_FALLBACK_MAX_COUNT,
        isCrypto,
      }),
    [watchlistSymbols, catalogSymbols, dismissedSymbols, isCrypto],
  );

  const fallbackCryptoFeedByDisplay = useMemo(() => {
    const resolvedFeedSymbols = resolveQuoteFeedSymbols(fallbackCryptoCandidates, catalogSymbols);
    const map = new Map<string, string>();
    for (let i = 0; i < fallbackCryptoCandidates.length; i += 1) {
      map.set(
        fallbackCryptoCandidates[i],
        resolvedFeedSymbols[i] ?? fallbackCryptoCandidates[i],
      );
    }
    return map;
  }, [fallbackCryptoCandidates, catalogSymbols]);

  const monitoredFeedSymbols = useMemo(() => {
    const unique: string[] = [];
    const seen = new Set<string>();
    const append = (symbol: string) => {
      const key = normalizeQuoteSymbolKey(symbol);
      if (!key || seen.has(key)) return;
      seen.add(key);
      unique.push(symbol);
    };
    watchlistFeedSymbols.forEach(append);
    fallbackCryptoFeedByDisplay.forEach(append);
    return unique;
  }, [watchlistFeedSymbols, fallbackCryptoFeedByDisplay]);

  const monitoredFeedSymbolsKey = monitoredFeedSymbols.join('|');
  const watchlistSymbolsKey = watchlistSymbols.join('\x1f');
  const fallbackCandidatesKey = fallbackCryptoCandidates.join('\x1f');

  // Precompute watchlist partition, normalized keysets, and candidate pools once
  // per watchlist/candidate/dismissal change so throttled evaluations stay O(pool).
  const protectedSymbolsKey = (protectedSymbols ?? []).join('\x1f');
  const precomputedFallbackContext = useMemo(
    () =>
      buildQuoteFallbackContext({
        watchlistSymbols,
        catalogSymbols: fallbackCryptoCandidates,
        dismissedSymbols,
        maxFallbackCryptoCount: DEFAULT_CRYPTO_FALLBACK_MAX_COUNT,
        isCrypto,
        protectedSymbols,
      }),
    // protectedSymbolsKey changes exactly when the protected list changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [watchlistSymbols, fallbackCryptoCandidates, dismissedSymbols, isCrypto, protectedSymbolsKey],
  );

  const computeCurrentState = useCallback(
    (
      cryptoGraceElapsed: boolean,
      probeGraceElapsed: boolean,
      now = Date.now(),
    ) => {
      const getSnapshot = (symbol: string) => {
        const feedSymbol =
          watchlistFeedByDisplay.get(symbol) ??
          fallbackCryptoFeedByDisplay.get(symbol) ??
          symbol;
        return getCurrentLiveQuoteSnapshot(feedSymbol);
      };

      const decision = resolveQuoteDisplayFallbackDecision({
        watchlistSymbols,
        catalogSymbols: fallbackCryptoCandidates,
        getSnapshot,
        now,
        graceElapsed: cryptoGraceElapsed,
        probeGraceElapsed,
        previouslyConfirmedCryptoFallback: isSessionCryptoFallbackConfirmed(sessionScopeKey),
        dismissedSymbols,
        maxFallbackCryptoCount: DEFAULT_CRYPTO_FALLBACK_MAX_COUNT,
        isCrypto,
        precomputedContext: precomputedFallbackContext,
        protectedSymbols,
      });

      const subscriptionExtraFeedSymbols =
        decision.subscriptionExtraSymbols.length === 0
          ? EMPTY_SYMBOLS
          : decision.subscriptionExtraSymbols.map(
              (symbol) => fallbackCryptoFeedByDisplay.get(symbol) ?? symbol,
            );

      const nextState: QuoteCryptoFallbackState = {
        mode: decision.mode,
        displaySymbols: decision.displaySymbols,
        extraDisplaySymbols: decision.extraDisplaySymbols,
        subscriptionExtraFeedSymbols,
      };

      return { decision, nextState };
    },
    [
      dismissedSymbols,
      fallbackCryptoCandidates,
      fallbackCryptoFeedByDisplay,
      isCrypto,
      precomputedFallbackContext,
      protectedSymbolsKey,
      sessionScopeKey,
      watchlistFeedByDisplay,
      watchlistSymbols,
    ],
  );

  const [scopedFallback, setScopedFallback] = useState<ScopedFallbackState>(() => {
    const initialState: QuoteCryptoFallbackState = active
      ? computeCurrentState(false, false).nextState
      : {
          mode: 'main',
          displaySymbols: watchlistSymbols,
          extraDisplaySymbols: EMPTY_SYMBOLS,
          subscriptionExtraFeedSymbols: EMPTY_SYMBOLS,
        };
    return {
      scopeKey: sessionScopeKey,
      state: initialState,
    };
  });

  const lastCommittedRef = useRef<ScopedFallbackState>(scopedFallback);

  useEffect(() => {
    const commitIfChanged = (nextState: QuoteCryptoFallbackState) => {
      if (isScopedFallbackStateEqual(lastCommittedRef.current, sessionScopeKey, nextState)) {
        return;
      }
      const nextScoped: ScopedFallbackState = { scopeKey: sessionScopeKey, state: nextState };
      lastCommittedRef.current = nextScoped;
      setScopedFallback(nextScoped);
    };

    if (!active) {
      // While hidden or logged out, keep previously confirmed fallback display
      // only if the session hasn't changed and the watchlist still has symbols;
      // otherwise mirror the current watchlist with zero subscriptions/timers.
      const inactiveResult = computeCurrentState(false, false);
      commitIfChanged({
        mode: inactiveResult.nextState.mode === 'crypto_only' ? 'crypto_only' : 'main',
        displaySymbols:
          inactiveResult.nextState.mode === 'crypto_only'
            ? inactiveResult.nextState.displaySymbols
            : watchlistSymbols,
        extraDisplaySymbols:
          inactiveResult.nextState.mode === 'crypto_only'
            ? inactiveResult.nextState.extraDisplaySymbols
            : EMPTY_SYMBOLS,
        subscriptionExtraFeedSymbols: EMPTY_SYMBOLS,
      });
      return;
    }

    let cancelled = false;
    let cryptoGraceElapsed = false;
    let probeGraceElapsed = false;
    let cryptoGraceTimer: ReturnType<typeof setTimeout> | null = null;
    let probeGraceTimer: ReturnType<typeof setTimeout> | null = null;
    let mainExpiryTimer: ReturnType<typeof setTimeout> | null = null;
    let trailingEvaluateTimer: ReturnType<typeof setTimeout> | null = null;
    let lastEvaluateAt = 0;

    const clearCryptoGraceTimer = () => {
      if (cryptoGraceTimer !== null) {
        clearTimeout(cryptoGraceTimer);
        cryptoGraceTimer = null;
      }
    };

    const clearProbeGraceTimer = () => {
      if (probeGraceTimer !== null) {
        clearTimeout(probeGraceTimer);
        probeGraceTimer = null;
      }
    };

    const clearMainExpiryTimer = () => {
      if (mainExpiryTimer !== null) {
        clearTimeout(mainExpiryTimer);
        mainExpiryTimer = null;
      }
    };

    const clearTrailingEvaluateTimer = () => {
      if (trailingEvaluateTimer !== null) {
        clearTimeout(trailingEvaluateTimer);
        trailingEvaluateTimer = null;
      }
    };

    const evaluate = () => {
      if (cancelled) return;
      lastEvaluateAt = Date.now();
      clearTrailingEvaluateTimer();

      const { decision, nextState } = computeCurrentState(
        cryptoGraceElapsed,
        probeGraceElapsed,
        lastEvaluateAt,
      );

      if (decision.hasActiveMainData) {
        // Main market data IS arriving from backend: clear weekend/LP-off latch
        // and grace timers, and arm one low-churn expiry timer in case the
        // market closes while Quotes remains open.
        clearSessionCryptoFallbackConfirmed(sessionScopeKey);
        cryptoGraceElapsed = false;
        probeGraceElapsed = false;
        clearCryptoGraceTimer();
        clearProbeGraceTimer();

        if (mainExpiryTimer === null && decision.nextMainExpiryDelayMs !== null) {
          mainExpiryTimer = setTimeout(() => {
            mainExpiryTimer = null;
            evaluate();
          }, decision.nextMainExpiryDelayMs);
          (mainExpiryTimer as { unref?: () => void }).unref?.();
        }
      } else {
        clearMainExpiryTimer();

        if (decision.mode === 'crypto_only') {
          markSessionCryptoFallbackConfirmed(sessionScopeKey);
          clearCryptoGraceTimer();
          clearProbeGraceTimer();
        } else {
          // Only start the 2.5 s main-symbol grace timer once live/usable crypto
          // data has actually been observed, proving the backend feed is online.
          if (decision.hasActiveCryptoData && !cryptoGraceElapsed && cryptoGraceTimer === null) {
            cryptoGraceTimer = setTimeout(() => {
              cryptoGraceTimer = null;
              cryptoGraceElapsed = true;
              evaluate();
            }, MAIN_SYMBOL_DATA_GRACE_MS);
            (cryptoGraceTimer as { unref?: () => void }).unref?.();
          }

          // When the watchlist has main symbols and no live crypto ticks yet,
          // schedule a one-shot probe delay so watchlists without any crypto
          // symbols still discover 24x7 broker crypto feeds on weekends.
          if (
            precomputedFallbackContext.hasMainSymbols &&
            !decision.hasActiveCryptoData &&
            !probeGraceElapsed &&
            probeGraceTimer === null &&
            fallbackCryptoCandidates.length > 0
          ) {
            probeGraceTimer = setTimeout(() => {
              probeGraceTimer = null;
              probeGraceElapsed = true;
              evaluate();
            }, CRYPTO_PROBE_DELAY_MS);
            (probeGraceTimer as { unref?: () => void }).unref?.();
          }
        }
      }

      commitIfChanged(nextState);
    };

    // Leading + trailing coalescing (300 ms) so multi-symbol tick bursts and
    // pause-release flushes never run O(watchlist) checks on every tick.
    const scheduleEvaluate = () => {
      if (cancelled) return;
      const now = Date.now();
      const elapsed = now - lastEvaluateAt;
      if (elapsed >= CRYPTO_FALLBACK_EVALUATE_THROTTLE_MS) {
        evaluate();
        return;
      }
      if (trailingEvaluateTimer !== null) {
        return;
      }
      trailingEvaluateTimer = setTimeout(() => {
        trailingEvaluateTimer = null;
        evaluate();
      }, Math.max(1, CRYPTO_FALLBACK_EVALUATE_THROTTLE_MS - elapsed));
      (trailingEvaluateTimer as { unref?: () => void }).unref?.();
    };

    evaluate();

    const unsubscribe =
      monitoredFeedSymbols.length > 0
        ? subscribeLiveQuoteSnapshots(monitoredFeedSymbols, scheduleEvaluate)
        : () => {};

    return () => {
      cancelled = true;
      clearCryptoGraceTimer();
      clearProbeGraceTimer();
      clearMainExpiryTimer();
      clearTrailingEvaluateTimer();
      unsubscribe();
    };
  }, [
    active,
    computeCurrentState,
    credentialScopeKey,
    fallbackCandidatesKey,
    fallbackCryptoCandidates.length,
    monitoredFeedSymbols,
    monitoredFeedSymbolsKey,
    precomputedFallbackContext.hasMainSymbols,
    sessionScopeKey,
    watchlistSymbols,
    watchlistSymbolsKey,
  ]);

  // Never leak fallback symbols across broker/account switches even for a single
  // frame, and always mirror `watchlistSymbols` synchronously in normal mode.
  const isCurrentScope = scopedFallback.scopeKey === sessionScopeKey;
  const effectiveState = isCurrentScope ? scopedFallback.state : null;

  return useMemo<QuoteCryptoFallbackState>(() => {
    if (!effectiveState) {
      return {
        mode: 'main',
        displaySymbols: watchlistSymbols,
        extraDisplaySymbols: EMPTY_SYMBOLS,
        subscriptionExtraFeedSymbols: EMPTY_SYMBOLS,
      };
    }

    if (effectiveState.mode !== 'crypto_only') {
      return {
        mode: effectiveState.mode,
        displaySymbols: watchlistSymbols,
        extraDisplaySymbols: EMPTY_SYMBOLS,
        subscriptionExtraFeedSymbols: effectiveState.subscriptionExtraFeedSymbols,
      };
    }

    return effectiveState;
  }, [effectiveState, watchlistSymbols]);
}
