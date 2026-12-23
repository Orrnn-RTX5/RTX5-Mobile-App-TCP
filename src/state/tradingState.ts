// ============================================================================
// FILE: src/state/tradingState.ts
// WHAT THIS FILE DOES:
//   Defines the global `useTradingState` Zustand store holding real-time symbol
//   quotes (`quotes`), tick counter (`tickCount`), account summary snapshot
//   (`account`), and canonical chart-ready candlestick series (`candles`), along
//   with session teardown and feed-interruption helpers.
//
// WHAT THIS DOES IN THE UI:
//   - Drives the Market Watch / Quotes screen rows: live Bid & Ask prices,
//     up/down tick color flashes via `prevBid`/`prevAsk`, spread in points,
//     decimal formatting via `digits`, live volume display, and disabled/stale
//     execution indicators when the feed is interrupted.
//   - Drives the Chart screen's immediate candlestick render on mount/remount
//     from `candles["SYMBOL.TIMEFRAME"]`.
//   - Drives legacy/summary account balance, equity, margin, and floating PnL
//     consumers via `account`.
// ============================================================================

import { create } from 'zustand';
import { installBurstCoalescedSubscribe, type BurstCoalescedSubscribeController } from './storeBurstCoalescer';
import type { QuoteItem } from '../domain/tradingModels';
import type { Candle } from '../domain/candles/core/candleTypes';
import {
  MAX_CANDLE_CACHE_ENTRIES,
  MAX_CANDLE_SERIES_LENGTH,
} from '../domain/candles/core/candles';
import { normalizeSymbol, normalizeTimeframeStrict, normalizeTimestampToMs } from '../domain/candles/core/timeframeUtils';
import { sanitizeCandlesForChart } from '../domain/candles/normalization/chartAdapter';
import { hasQuotePriceChange } from '../utils/quotePriceChange';
import { calculateQuoteSpreadPoints, resolveQuoteDisplayDigits } from '../utils/quoteSpread';
import { resolveBackendQuoteVolume } from '../utils/quoteVolume';
import { registerMemoryPressureListener } from '../utils/memoryPressure';
import { getMemoryBudgetScale, shouldConserveDeviceMemory } from '../utils/devicePerformanceTier';

const getEffectiveMaxCandleCacheEntries = (): number => {
  const scale = getMemoryBudgetScale();
  if (scale >= 1) {
    return MAX_CANDLE_CACHE_ENTRIES;
  }
  return Math.min(
    MAX_CANDLE_CACHE_ENTRIES,
    Math.max(2, Math.round(MAX_CANDLE_CACHE_ENTRIES * scale)),
  );
};

const getEffectiveMaxCandleSeriesLength = (): number => {
  const scale = getMemoryBudgetScale();
  if (scale >= 1) {
    return MAX_CANDLE_SERIES_LENGTH;
  }
  return Math.min(
    MAX_CANDLE_SERIES_LENGTH,
    Math.max(600, Math.round(MAX_CANDLE_SERIES_LENGTH * scale)),
  );
};

// Bounds the number of cached `Symbol.Timeframe` candle arrays in memory to the capability-scaled cap, keeping `activeKey` and the newest entries.
const trimCandleCacheEntries = (
  entries: Record<string, Candle[]>,
  activeKey: string,
): Record<string, Candle[]> => {
  // Look up the newly written active series; if missing or cache size is within budget, return as-is.
  const activeEntry = entries[activeKey];
  const maxEntries = getEffectiveMaxCandleCacheEntries();
  if (!activeEntry || Object.keys(entries).length <= maxEntries) {
    return entries;
  }

  // Separate all entries other than `activeKey` and keep only the most recent `maxEntries - 1` entries.
  const olderEntries = Object.entries(entries).filter(([key]) => key !== activeKey);
  const keepOlderEntries = olderEntries.slice(
    Math.max(0, olderEntries.length - (maxEntries - 1)),
  );

  // Reconstruct the bounded cache object with `activeKey` placed at the end (most recently used).
  return Object.fromEntries([...keepOlderEntries, [activeKey, activeEntry]]);
};


/** Represents a single financial timeframe segment (a candlestick). */
export type { Candle };

/** High-level overview of the trading account's equity and margin usage. */
export type AccountSummary = {
  /** UI: Unrealized profit or loss across all open positions */
  floating: number;

  /** UI: Base currency code for the account (e.g., 'USD', 'EUR') */
  currency: string;

  /** UI: Settled cash balance excluding open positions */
  balance: number;

  /** UI: Total value of the account (balance + floating PnL) */
  equity: number;

  /** UI: Margin funds locked by open positions */
  margin: number;

  /** UI: Available margin funds for opening new positions */
  freeMargin: number;

  /** UI: Margin health indicator (equity / margin * 100) */
  marginLevel: number;

  /** UI: Optional credit or bonus funds provided by the broker */
  credit?: number;
};

/**
 * Global Zustand store managing real-time market data (quotes and candles) 
 * and generic account summaries.
 */
type TradingState = {
  /** UI: Dictionary of live quotes keyed by normalized symbol (e.g., 'EURUSD') rendered in Quotes & Order screens */
  quotes: Record<string, QuoteItem>;

  /** UI: Primitive counter — increments on every live price-changing tick for reliable React 19 re-renders */
  tickCount: number;

  /** UI: Current account summary snapshot */
  account: AccountSummary | null;

  /**
   * UI: Canonical chart-visible candle cache keyed by "Symbol.Timeframe" e.g. "EURUSD.H1".
   * This must remain the healed/merged series the chart can safely render on remount,
   * not a raw REST-history-only buffer.
   */
  candles: Record<string, Candle[]>;

  /** UI: Updates or merges live quote data for a specific symbol */
  setQuote: (symbol: string, data: Partial<QuoteItem>) => void;

  /** UI: Updates the overall account summary if any field changed */
  setAccount: (data: Partial<AccountSummary>) => void;

  /**
   * UI: Low-level cache write for canonical candle series only.
   * Raw history snapshots should be routed through `state/candleCache.ts`.
   */
  setCandleHistory: (symbol: string, timeframe: string, history: Candle[]) => void;

  /** Clears quote-only state when the credential/feed generation rotates. */
  resetQuoteMarketData: () => void;

  /** Atomically clears every account/session-scoped market-data value. */
  resetSessionMarketData: () => void;
};


let tradingBurstCoalescer: BurstCoalescedSubscribeController | null = null;

// UI: Global reactive market-data store consumed by Quotes, Chart, and Trade screens.
export const useTradingState = create<TradingState>((set, _get, api) => (
  // Conserving/low-RAM devices get steady-state notify coalescing (50ms) so a
  // burst of direct quote writes cannot re-render every subscriber per tick;
  // standard/high-RAM devices keep zero added latency (minNotifyIntervalMs: 0).
  tradingBurstCoalescer = installBurstCoalescedSubscribe(api, { fallbackMs: 50, minNotifyIntervalMs: shouldConserveDeviceMemory() ? 50 : 0 }),
  {
    quotes: {},
    tickCount: 0,
    account: null,
    candles: {},

    // UI: Merges an incoming WebSocket or REST quote tick into `state.quotes[normalizedSymbol]`.
    setQuote: (symbol, data) =>
      set((state) => {
        // Normalize symbol name (trim + uppercase); ignore empty symbols.
        const normalizedSymbol = normalizeSymbol(symbol);
        if (!normalizedSymbol) {
          return state;
        }

        // Look up any existing quote entry for this symbol.
        const existing = state.quotes[normalizedSymbol];

        const now = Date.now();
        const existingAny = existing as Record<string, unknown> | undefined;
        const dataAny = data as Record<string, unknown>;
        const changePctChanged =
          'changePct' in data && data.changePct !== existing?.changePct;
        const effectiveNow =
          typeof data.lastReceivedAt === 'number' && Number.isFinite(data.lastReceivedAt)
            ? data.lastReceivedAt
            : now;

        // Early return: if existing healthy quote has identical bid/ask, OHLC, volume,
        // metadata, no status changes, and a fresh receipt timestamp (<1s), skip object
        // allocations to cut Hermes GC churn during high-frequency duplicate WS ticks.
        if (
          existing &&
          !changePctChanged &&
          data.transport !== 'rest_snapshot' &&
          !existing.stale &&
          !existing.degraded &&
          !existing.sourceMismatch &&
          existing.tradable !== false &&
          data.bid === existing.bid &&
          data.ask === existing.ask &&
          data.rawBid === existing.rawBid &&
          data.rawAsk === existing.rawAsk &&
          data.spreadMarkup === existing.spreadMarkup &&
          (data.transport === undefined || data.transport === existing.transport) &&
          (data.degradationReason === undefined || data.degradationReason === existing.degradationReason) &&
          (data.digits === undefined || data.digits === existing.digits) &&
          (data.point === undefined || data.point === existing.point) &&
          (data.tickSize === undefined || data.tickSize === existing.tickSize) &&
          (data.volume === undefined || data.volume === existing.volume) &&
          (data.tickVolume === undefined || data.tickVolume === existing.tickVolume) &&
          (data.realVolume === undefined || data.realVolume === existing.realVolume) &&
          (data.volumeSource === undefined || data.volumeSource === existing.volumeSource) &&
          (data.sequence === undefined || data.sequence === existing.sequence) &&
          (data.tickId === undefined || data.tickId === existing.tickId) &&
          (data.source === undefined || data.source === existing.source) &&
          (data.authority === undefined || data.authority === existing.authority) &&
          (data.high === undefined || data.high === existing.high) &&
          (data.low === undefined || data.low === existing.low) &&
          (data.open === undefined || data.open === existing.open) &&
          (data.close === undefined || data.close === existing.close) &&
          (dataAny.bidHigh === undefined || dataAny.bidHigh === existingAny?.bidHigh) &&
          (dataAny.bidLow === undefined || dataAny.bidLow === existingAny?.bidLow) &&
          (dataAny.dailyOpen === undefined || dataAny.dailyOpen === existingAny?.dailyOpen) &&
          (dataAny.previousClose === undefined || dataAny.previousClose === existingAny?.previousClose) &&
          (dataAny.askHigh === undefined || dataAny.askHigh === existingAny?.askHigh) &&
          (dataAny.askLow === undefined || dataAny.askLow === existingAny?.askLow) &&
          (dataAny.high24h === undefined || dataAny.high24h === existingAny?.high24h) &&
          (dataAny.low24h === undefined || dataAny.low24h === existingAny?.low24h) &&
          (dataAny.dailyChange === undefined || dataAny.dailyChange === existingAny?.dailyChange) &&
          (dataAny.bidVolume === undefined || dataAny.bidVolume === existingAny?.bidVolume) &&
          (dataAny.askVolume === undefined || dataAny.askVolume === existingAny?.askVolume) &&
          (dataAny.last === undefined || dataAny.last === existingAny?.last) &&
          typeof existing.lastReceivedAt === 'number' &&
          now >= existing.lastReceivedAt &&
          effectiveNow >= existing.lastReceivedAt &&
          effectiveNow - existing.lastReceivedAt < 1_000
        ) {
          const hasMeaningfulUpdate =
            data.stale !== undefined ||
            data.tradable !== undefined ||
            data.degraded !== undefined ||
            data.sourceMismatch !== undefined ||
            data.sourceRevision !== undefined ||
            data.staleReason !== undefined ||
            data.marketState !== undefined ||
            data.ageMs !== undefined ||
            data.ageSec !== undefined;

          if (!hasMeaningfulUpdate) {
            return state;
          }
        }

        // Normalize the upstream broker/feed tick timestamp into epoch milliseconds.
        const feedTickAt = normalizeTimestampToMs(
          data.feedTickAt ?? data.lastTickAt ?? (data as Record<string, unknown>).timestamp ?? (data as Record<string, unknown>).time ?? (data as Record<string, unknown>).t,
        );

        // Resolve local receipt timestamp in epoch milliseconds.
        const lastReceivedAt =
          normalizeTimestampToMs(data.lastReceivedAt ?? (data as Record<string, unknown>).receivedAt) ??
          (Number.isFinite(data.bid) && Number.isFinite(data.ask) ? Date.now() : existing?.lastReceivedAt);

        // Check whether either `bid` or `ask` actually changed compared to `existing`.
        const priceChanged = hasQuotePriceChange(existing, data);

        // Update `lastPriceChangedAt` only when a price change occurred; otherwise keep the previous timestamp.
        const lastPriceChangedAt = priceChanged
          ? lastReceivedAt
          : existing?.lastPriceChangedAt;

        // Branch 1: First time seeing this symbol in the store.
        if (!existing) {
          const bid = Number(data.bid);
          const ask = Number(data.ask);

          // Volume/metadata repairs must never manufacture a price-less quote.
          if (!Number.isFinite(bid) || bid <= 0 || !Number.isFinite(ask) || ask < bid) {
            return state;
          }

          // Resolve display decimal precision (`digits`) and backend tick volume.
          const digits = resolveQuoteDisplayDigits(normalizedSymbol, bid, data.digits, data.point);
          const volume = resolveBackendQuoteVolume({ incoming: data.volume });
          const lastTickAt =
            feedTickAt ??
            (Number.isFinite(data.bid) && Number.isFinite(data.ask) ? Date.now() : undefined);

          // Construct the initial `QuoteItem` record without `delete` mutations so
          // Hermes keeps quote objects in fast monomorphic hidden classes.
          let newQuote: QuoteItem;
          if (volume === undefined && ('volume' in data || 'volumeSource' in data)) {
            const { volume: _dropVol, volumeSource: _dropVolSrc, ...cleanData } = data;
            newQuote = {
              ...cleanData,
              symbol: normalizedSymbol,
              feedTickAt: feedTickAt ?? undefined,
              lastTickAt,
              lastReceivedAt,
              lastPriceChangedAt,
            } as QuoteItem;
          } else {
            newQuote = {
              ...data,
              symbol: normalizedSymbol,
              feedTickAt: feedTickAt ?? undefined,
              lastTickAt,
              lastReceivedAt,
              lastPriceChangedAt,
            } as QuoteItem;
          }
          if (digits !== undefined) {
            newQuote.digits = digits;
          }

          // Do not seed live quote volume from static specs; volume is meaningful
          // only when the backend sends it for this quote stream.
          if (volume !== undefined) {
            newQuote.volume = volume;
            newQuote.volumeSource = 'backend';
          }

          // UI: Compute integer spread in points for display in the Quotes row.
          const spread = calculateQuoteSpreadPoints(newQuote.bid, newQuote.ask, digits);
          if (spread !== undefined) {
            newQuote.spread = spread;
          }

          return {
            quotes: {
              ...state.quotes,
              [normalizedSymbol]: newQuote,
            },
            tickCount: state.tickCount + (priceChanged ? 1 : 0),
          };
        }

        // Branch 2: Updating an existing quote entry.
        // Because they send identical bids/asks over WS often without changing ticks, compute delta:
        const incomingBid = data.bid;
        const incomingAsk = data.ask;

        // UI: Preserve the prior distinct `bid` and `ask` in `prevBid`/`prevAsk` so the UI can color-code uptick (blue/green) vs. downtick (red).
        const prevBidState = Number.isFinite(incomingBid) && incomingBid !== existing.bid ? existing.bid : existing.prevBid;
        const prevAskState = Number.isFinite(incomingAsk) && incomingAsk !== existing.ask ? existing.ask : existing.prevAsk;

        // Resolve updated display decimal precision (`digits`) preferring incoming backend digits.
        const digits = resolveQuoteDisplayDigits(
          normalizedSymbol,
          data.bid ?? existing.bid,
          data.digits ?? existing.digits,
          data.point ?? existing.point,
        );

        // Resolve backend volume, retaining previous backend volume when omitted on a partial tick.
        const volume = resolveBackendQuoteVolume({ incoming: data.volume, previous: existing });
        const lastTickAt =
          feedTickAt ??
          (Number.isFinite(data.bid) && Number.isFinite(data.ask) ? Date.now() : existing.lastTickAt);

        // UI: Recompute integer spread in points from the latest bid/ask/digits.
        const spread =
          calculateQuoteSpreadPoints(data.bid ?? existing.bid, data.ask ?? existing.ask, digits) ??
          existing.spread;

        const isLivePricedTick =
          Number.isFinite(incomingBid) &&
          Number.isFinite(incomingAsk) &&
          data.transport !== 'rest_snapshot';

        // Construct the updated `QuoteItem` without `delete` mutations so Hermes
        // preserves monomorphic hidden classes instead of dictionary mode.
        let updatedQuote: QuoteItem;
        if (
          volume === undefined &&
          ('volume' in existing || 'volumeSource' in existing || 'volume' in data || 'volumeSource' in data)
        ) {
          const { volume: _dropExistingVol, volumeSource: _dropExistingVolSrc, ...cleanExisting } = existing;
          const { volume: _dropDataVol, volumeSource: _dropDataVolSrc, ...cleanData } = data;
          updatedQuote = {
            ...cleanExisting,
            ...cleanData,
            symbol: normalizedSymbol,
            feedTickAt: feedTickAt ?? undefined,
            lastTickAt,
            lastReceivedAt,
            lastPriceChangedAt,
            spread,

            // Track previous prices
            prevBid: prevBidState,
            prevAsk: prevAskState,
          } as QuoteItem;
        } else {
          updatedQuote = {
            ...existing,
            ...data,
            symbol: normalizedSymbol,
            feedTickAt: feedTickAt ?? undefined,
            lastTickAt,
            lastReceivedAt,
            lastPriceChangedAt,
            spread,

            // Track previous prices
            prevBid: prevBidState,
            prevAsk: prevAskState,
          } as QuoteItem;
        }

        if (isLivePricedTick) {
          updatedQuote.transport = data.transport ?? (existing.transport === 'rest_snapshot' ? undefined : existing.transport);
          updatedQuote.stale = data.stale;
          updatedQuote.tradable = data.tradable;
          updatedQuote.sourceMismatch = data.sourceMismatch;
          updatedQuote.sourceRevision = data.sourceRevision;
          updatedQuote.staleReason = data.staleReason;
          updatedQuote.degraded = data.degraded;
          updatedQuote.degradationReason = data.degradationReason;
          updatedQuote.marketState = data.marketState;
          updatedQuote.ageMs = data.ageMs;
          updatedQuote.ageSec = data.ageSec;
        }
        if (digits !== undefined) {
          updatedQuote.digits = digits;
        }

        // Keep an old backend volume if the next tick omits it, and never
        // propagate volume values that came from static/default data.
        if (volume !== undefined) {
          updatedQuote.volume = volume;
          updatedQuote.volumeSource = 'backend';
        }

        return {
          quotes: {
            ...state.quotes,
            [normalizedSymbol]: updatedQuote,
          },
          tickCount: state.tickCount + (priceChanged ? 1 : 0),
        };
      }),

    // UI: Merges partial account summary fields, returning the existing state reference if every supplied field is unchanged.
    setAccount: (data) =>
      set((state) => {
        if (state.account && (Object.keys(data) as Array<keyof AccountSummary>)
          .every(key => Object.is(state.account![key], data[key]))) return state;

        return { account: state.account ? { ...state.account, ...data } : (data as AccountSummary) };
      }),

    // UI: Sanitizes, truncates to `MAX_CANDLE_SERIES_LENGTH`, and stores a canonical candle series for `SYMBOL.TIMEFRAME`.
    setCandleHistory: (symbol, timeframe, history) =>
      set((state) => {
        const normalizedSymbol = normalizeSymbol(symbol);
        const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
        if (!normalizedSymbol || !normalizedTimeframe) {
          return state;
        }

        const key = `${normalizedSymbol}.${normalizedTimeframe}`;

        // Sanitize candles for chart rendering and cap series length by memory budget.
        const normalizedHistory = sanitizeCandlesForChart(history).slice(-getEffectiveMaxCandleSeriesLength());

        // Move `key` to the newest insertion position in `nextCandles`.
        const nextCandles: Record<string, Candle[]> = {
          ...Object.fromEntries(Object.entries(state.candles).filter(([entryKey]) => entryKey !== key)),
          [key]: normalizedHistory,
        };

        // Trim oldest cached symbol/timeframe entries if over `MAX_CANDLE_CACHE_ENTRIES`.
        return {
          candles: trimCandleCacheEntries(nextCandles, key),
        };
      }),

    // Clears live quotes and tick counter without discarding cached candles or account summary.
    resetQuoteMarketData: () => {
      tradingBurstCoalescer?.reset();
      set({
        quotes: {},
        tickCount: 0,
      });
    },

    // Atomically resets all quotes, candles, account summary, and tick counter on logout/account switch.
    resetSessionMarketData: () => {
      tradingBurstCoalescer?.reset();
      set({
        quotes: {},
        candles: {},
        account: null,
        tickCount: 0,
      });
    },

  }
));

/** Public coordinator seam for atomic logout/account-switch teardown. */
export const resetSessionMarketData = (): void => {
  useTradingState.getState().resetSessionMarketData();
};

/** Public seam for invalidating old-generation quotes without clearing account/candles. */
export const resetQuoteMarketData = (): void => {
  useTradingState.getState().resetQuoteMarketData();
};

/**
 * UI: Retain display prices while denying execution (`stale: true, tradable: false, degraded: true`)
 * until the next valid feed update arrives.
 */
export const markQuoteMarketDataUnavailable = (symbol?: string): void => {
  // Normalize optional target symbol filter; `undefined` targets all cached quotes.
  const key = symbol === undefined ? undefined : normalizeSymbol(symbol);
  useTradingState.setState(state => {
    let changed = false;
    const quotes = Object.fromEntries(Object.entries(state.quotes).map(([candidate, quote]) => {
      // Leave quotes for other symbols or quotes already marked stale/non-tradable/degraded untouched.
      if ((key !== undefined && normalizeSymbol(candidate) !== key) ||
        (quote.stale === true && quote.tradable === false && quote.degraded === true)) {
        return [candidate, quote];
      }

      changed = true;
      return [candidate, { ...quote, stale: true, tradable: false, degraded: true }];
    }));

    // Avoid notifying subscribers if no quote entry actually changed.
    return changed ? { quotes } : state;
  });
};

// Under memory pressure or backgrounding, retain only the most recently accessed candle context(s)
// and cap the live quote dictionary so 198-symbol broker feeds do not bloat RAM on constrained devices
// (disk + REST + live WS repopulate seamlessly as symbols are revisited).
registerMemoryPressureListener((reason) => {
  const current = useTradingState.getState();
  if (Object.keys(current.candles).length === 0 && Object.keys(current.quotes).length === 0) {
    return;
  }
  const scale = getMemoryBudgetScale();
  const conserving = shouldConserveDeviceMemory();
  const maxKeepCandles =
    reason === 'memoryWarning' || reason === 'manual'
      ? 1
      : conserving
        ? 1
        : Math.max(1, Math.round(2 * scale));
  const maxKeepQuotes =
    reason === 'memoryWarning' || reason === 'manual'
      ? Math.max(24, Math.round(60 * scale))
      : Math.max(30, Math.round(80 * scale));
  const maxRetainedCandleBars =
    reason === 'memoryWarning' || reason === 'manual'
      ? Math.max(200, Math.round(400 * scale))
      : conserving
        ? Math.max(300, Math.round(800 * scale))
        : getEffectiveMaxCandleSeriesLength();

  useTradingState.setState((state) => {
    const candleEntries = Object.entries(state.candles);
    const quoteEntries = Object.entries(state.quotes);
    const needEvictCandles = candleEntries.length > maxKeepCandles;
    const keptCandleEntries = needEvictCandles
      ? candleEntries.slice(-maxKeepCandles)
      : candleEntries;
    const needTrimCandleBars = keptCandleEntries.some(
      ([, series]) => Array.isArray(series) && series.length > maxRetainedCandleBars,
    );
    const trimCandles = needEvictCandles || needTrimCandleBars;
    const trimQuotes = quoteEntries.length > maxKeepQuotes;
    if (!trimCandles && !trimQuotes) {
      return state;
    }

    const nextPatch: Partial<TradingState> = {};
    if (trimCandles) {
      nextPatch.candles = Object.fromEntries(
        keptCandleEntries.map(([key, series]) => [
          key,
          Array.isArray(series) && series.length > maxRetainedCandleBars
            ? series.slice(-maxRetainedCandleBars)
            : series,
        ]),
      );
    }
    if (trimQuotes) {
      quoteEntries.sort(([, a], [, b]) => {
        const tsA = Number(a?.lastReceivedAt ?? a?.lastTickAt ?? 0);
        const tsB = Number(b?.lastReceivedAt ?? b?.lastTickAt ?? 0);
        return tsB - tsA;
      });
      nextPatch.quotes = Object.fromEntries(quoteEntries.slice(0, maxKeepQuotes));
    }
    return nextPatch;
  });
});

/** Returns read-only diagnostics about trading state memory usage. */
export const getTradingStateMemoryStats = (): {
  quoteCount: number;
  candleEntryCount: number;
  candleSeriesCount: number;
  totalCandleBars: number;
} => {
  const state = useTradingState.getState();
  const candleSeries = Object.values(state.candles);
  let totalCandleBars = 0;
  for (let i = 0; i < candleSeries.length; i += 1) {
    const arr = candleSeries[i];
    if (Array.isArray(arr)) {
      totalCandleBars += arr.length;
    }
  }
  return {
    quoteCount: Object.keys(state.quotes).length,
    candleEntryCount: candleSeries.length,
    candleSeriesCount: candleSeries.length,
    totalCandleBars,
  };
};
