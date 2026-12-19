// =============================================================================
// FILE: src/features/quotes/useWatchlistCandleVolumeBackfill.ts
//
// WHAT THIS FILE DOES (in simple words):
// Many broker `/ws/feed` ticks and `/quotes` snapshots omit trading volume
// (leaving "Vol: --" on the Quotes screen), while the broker's D1 (daily)
// candle endpoint carries the session's real `tick_volume` / `real_volume` /
// `volume`. This focus-gated, session-scoped hook performs a bounded one-shot
// D1 candle backfill for watchlist symbols that still lack a positive backend
// volume, and writes the resulting backend volume into `useLiveQuotes` so
// Quotes cards (`Vol: <value>`) display real volume across both logged-in and
// public demo sessions.
// =============================================================================

import { useEffect } from 'react';
import {
  getOrrnnDemoPublicCandles,
  ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
} from '../../api/orrnnDemoPublicMarket';
import { getCandleHistory } from '../../domain/candles/api/candles';
import { normalizeHistoryCandle } from '../../domain/candles/normalization/candleNormalizer';
import { candleMemoryCache } from '../../domain/candles/stream/candleMemoryCache';
import { normalizeQuoteSymbolKey } from '../../domain/symbols';
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  isActiveBrokerSessionOwnerStampCurrent,
} from '../../state/activeBrokerSession';
import { getPublicBrokerContext, isPublicBrokerContextCurrent } from '../../state/publicBrokerContext';
import {
  getCurrentLiveQuoteSnapshot,
  ingestLiveQuoteVolumeUpdate,
} from './useLiveQuotes';
import { shouldConserveDeviceMemory } from '../../utils/devicePerformanceTier';
import { isLowBandwidthNetwork, isOfflineNetwork } from '../../utils/networkQuality';

// Give direct WS ticks and REST /quotes a head start out of the cold-start
// critical path before fetching D1 candle volume for symbols lacking volume.
const CANDLE_VOLUME_BACKFILL_DELAY_MS = 2_000;
const CANDLE_VOLUME_BACKFILL_CONCURRENCY = 2;
const CANDLE_VOLUME_BACKFILL_MAX_SYMBOLS = 24;

// Tracks `(scopeKey|SYMBOL)` pairs already backfilled in this session so each
// symbol is queried at most once per active broker session (no polling loop).
let attemptedScopeKey = '';
const attemptedSymbols = new Set<string>();

const resolveBackfillScopeKey = (isPublicDemoMarket: boolean): string => {
  if (isPublicDemoMarket) {
    const publicContext = getPublicBrokerContext();
    return publicContext
      ? `${ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE}:${publicContext.cacheNamespace}`
      : '';
  }

  const owner = captureActiveBrokerSessionOwnerStamp();
  return owner
    ? `${owner.cacheNamespace}:${owner.credentialGeneration}:${owner.credentialIdentity}`
    : '';
};

const syncAttemptedScope = (scopeKey: string): void => {
  if (attemptedScopeKey !== scopeKey) {
    attemptedScopeKey = scopeKey;
    attemptedSymbols.clear();
  }
};

const hasPositiveBackendVolume = (symbol: string): boolean => {
  const snapshot = getCurrentLiveQuoteSnapshot(symbol);
  return (
    snapshot?.volumeSource === 'backend' &&
    typeof snapshot.volume === 'number' &&
    Number.isFinite(snapshot.volume) &&
    snapshot.volume > 0
  );
};

export type ExtractedCandleVolume = {
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
};

const hasPositiveExtractedVolume = (vol: ExtractedCandleVolume | null): boolean =>
  vol !== null &&
  ((vol.volume ?? 0) > 0 || (vol.tickVolume ?? 0) > 0 || (vol.realVolume ?? 0) > 0);

export const extractLatestCandleVolume = (
  candle: { volume?: number; tickVolume?: number; realVolume?: number } | null | undefined,
): ExtractedCandleVolume | null => {
  if (!candle) return null;
  const volume =
    typeof candle.volume === 'number' && Number.isFinite(candle.volume) && candle.volume >= 0
      ? candle.volume
      : undefined;
  const tickVolume =
    typeof candle.tickVolume === 'number' && Number.isFinite(candle.tickVolume) && candle.tickVolume >= 0
      ? candle.tickVolume
      : undefined;
  const realVolume =
    typeof candle.realVolume === 'number' && Number.isFinite(candle.realVolume) && candle.realVolume >= 0
      ? candle.realVolume
      : undefined;

  if (volume === undefined && tickVolume === undefined && realVolume === undefined) {
    return null;
  }

  return {
    ...(volume !== undefined ? { volume } : {}),
    ...(tickVolume !== undefined ? { tickVolume } : {}),
    ...(realVolume !== undefined ? { realVolume } : {}),
  };
};

/**
 * Scans candles backwards (newest to oldest) for the first bar with strictly
 * positive volume (`> 0`), falling back to a `0`-volume bar only if every bar
 * in the list has `0` volume. Prevents synthetic `volume: 0` newly opened UTC
 * daily bars from masking the previous bar's real volume.
 */
export const selectLatestPositiveCandleVolume = (
  candles: readonly ({ volume?: number; tickVolume?: number; realVolume?: number } | null | undefined)[],
): ExtractedCandleVolume | null => {
  let zeroFallback: ExtractedCandleVolume | null = null;
  for (let i = candles.length - 1; i >= 0; i -= 1) {
    const candidate = extractLatestCandleVolume(candles[i]);
    if (!candidate) continue;
    if (hasPositiveExtractedVolume(candidate)) {
      return candidate;
    }
    if (zeroFallback === null) {
      zeroFallback = candidate;
    }
  }
  return zeroFallback;
};

/**
 * One-shot, focus-gated D1 candle volume backfill for the Quotes watchlist.
 * Never invents prices, never polls on a timer, and respects session boundaries.
 */
export function useWatchlistCandleVolumeBackfill(
  symbols: readonly string[],
  active: boolean,
  isPublicDemoMarket: boolean,
): void {
  const symbolsKey = symbols.join('|');

  useEffect(() => {
    if (
      !active ||
      symbols.length === 0 ||
      isLowBandwidthNetwork() ||
      isOfflineNetwork() ||
      shouldConserveDeviceMemory()
    ) {
      return;
    }

    const scopeKey = resolveBackfillScopeKey(isPublicDemoMarket);
    if (!scopeKey) {
      return;
    }

    syncAttemptedScope(scopeKey);

    let cancelled = false;
    const abortController = new AbortController();

    const runBackfill = async () => {
      if (
        cancelled ||
        isLowBandwidthNetwork() ||
        isOfflineNetwork() ||
        shouldConserveDeviceMemory() ||
        resolveBackfillScopeKey(isPublicDemoMarket) !== scopeKey
      ) {
        return;
      }

      const publicContext = isPublicDemoMarket ? getPublicBrokerContext() : null;
      const authCapture = isPublicDemoMarket ? null : captureActiveBrokerSession();
      const authOwner = isPublicDemoMarket ? null : captureActiveBrokerSessionOwnerStamp();

      if (isPublicDemoMarket ? !publicContext : !authCapture || !authOwner) {
        return;
      }

      const pendingSymbols: string[] = [];

      for (const rawSymbol of symbols) {
        const cleanSymbol = normalizeQuoteSymbolKey(rawSymbol);
        if (!cleanSymbol || attemptedSymbols.has(cleanSymbol)) {
          continue;
        }

        if (hasPositiveBackendVolume(rawSymbol)) {
          attemptedSymbols.add(cleanSymbol);
          continue;
        }

        // Fast path: if D1 candles are already warm in memory cache, scan backwards for
        // strictly positive volume (> 0) so synthetic volume=0 UTC bars do not block backfill.
        const cachedDaily = candleMemoryCache.get(rawSymbol, 'D1');
        const cachedVolume = selectLatestPositiveCandleVolume(cachedDaily);
        if (cachedVolume && hasPositiveExtractedVolume(cachedVolume)) {
          ingestLiveQuoteVolumeUpdate(rawSymbol, cachedVolume, { preferHigher: true });
          attemptedSymbols.add(cleanSymbol);
          continue;
        }

        pendingSymbols.push(rawSymbol);
        if (pendingSymbols.length >= CANDLE_VOLUME_BACKFILL_MAX_SYMBOLS) {
          break;
        }
      }

      if (pendingSymbols.length === 0) {
        return;
      }

      const isScopeStillCurrent = () => {
        if (
          cancelled ||
          isLowBandwidthNetwork() ||
          isOfflineNetwork() ||
          shouldConserveDeviceMemory()
        ) {
          return false;
        }
        if (isPublicDemoMarket) {
          return Boolean(publicContext && isPublicBrokerContextCurrent(publicContext));
        }

        return Boolean(authOwner && isActiveBrokerSessionOwnerStampCurrent(authOwner));
      };

      let cursor = 0;
      const worker = async () => {
        while (cursor < pendingSymbols.length && isScopeStillCurrent()) {
          const targetSymbol = pendingSymbols[cursor++];
          const cleanKey = normalizeQuoteSymbolKey(targetSymbol);
          if (!cleanKey || attemptedSymbols.has(cleanKey)) {
            continue;
          }

          attemptedSymbols.add(cleanKey);
          if (hasPositiveBackendVolume(targetSymbol)) {
            continue;
          }

          try {
            let latestVolume: { volume?: number; tickVolume?: number; realVolume?: number } | null = null;

            if (isPublicDemoMarket) {
              // Fetch 2 daily bars so if the newly opened UTC day bar has synthetic volume=0,
              // we still pick the most recent bar with strictly positive (> 0) volume.
              const res = await getOrrnnDemoPublicCandles(
                targetSymbol,
                '1d',
                2,
                abortController.signal,
              );
              const normalizedBars = res.candles.map((bar) => normalizeHistoryCandle(bar));
              latestVolume = selectLatestPositiveCandleVolume(normalizedBars);
            } else if (authCapture) {
              const res = await getCandleHistory(
                targetSymbol,
                'D1',
                2,
                {
                  cacheNamespace: authCapture.session.cacheNamespace,
                  signal: abortController.signal,
                },
              );
              const candidateBars = res.currentCandle
                ? [...res.candles, res.currentCandle]
                : res.candles;
              latestVolume = selectLatestPositiveCandleVolume(candidateBars);
            }

            if (latestVolume && isScopeStillCurrent()) {
              ingestLiveQuoteVolumeUpdate(targetSymbol, latestVolume, { preferHigher: true });
            }
          } catch {
            // Expected when offline, aborted on blur/unmount, or unsupported symbol.
          }
        }
      };

      const workerCount = Math.min(CANDLE_VOLUME_BACKFILL_CONCURRENCY, pendingSymbols.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    };

    const timer = setTimeout(() => {
      void runBackfill();
    }, CANDLE_VOLUME_BACKFILL_DELAY_MS);
    (timer as { unref?: () => void }).unref?.();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      abortController.abort();
    };
  }, [active, isPublicDemoMarket, symbolsKey]);
}
