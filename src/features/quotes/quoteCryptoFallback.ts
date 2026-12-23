// =============================================================================
// FILE: src/features/quotes/quoteCryptoFallback.ts
//
// What this file does:
// Pure policy helpers for the Quotes screen's default-main-symbol + 24x7-crypto
// fallback behavior:
// - By default, the Quotes screen keeps the user's main symbols (e.g. EURUSD,
//   GBPUSD, USDJPY, XAUUSD, BTCUSD).
// - When main (non-crypto) symbol market data is NOT coming from the backend
//   (for example on Saturday/Sunday when LP / SuperAdmin turns off Forex and
//   Metals like XAUUSD), while 24x7 crypto market data IS coming from the
//   backend, the Quotes screen non-destructively displays ONLY the active
//   crypto symbols (without deleting the user's saved main symbols).
// - The moment backend market data resumes for any main symbol (e.g. Monday
//   open or LP re-enable), the Quotes screen automatically restores the user's
//   main symbols.
//
// Zero React / React Native imports so every edge case is unit-testable in Node.
// =============================================================================

import {
  isCryptoSymbol,
  normalizeQuoteSymbolKey,
} from '../../domain/symbols';
import {
  getQuoteFreshnessAnchor,
  hasDisplayableLiveQuotePrice,
  type LiveQuoteSnapshot,
} from './liveQuoteSnapshot';

/**
 * Preferred ordering of 24x7 crypto symbols when supplementing from the broker
 * catalog during a main-market outage/weekend. Only symbols actually offered
 * by the broker catalog are ever selected.
 */
export const DEFAULT_CRYPTO_FALLBACK_ORDER = [
  'BTCUSD',
  'ETHUSD',
  'SOLUSD',
  'XRPUSD',
  'LTCUSD',
  'BNBUSD',
  'ADAUSD',
  'DOGEUSD',
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'LTCUSDT',
  'BNBUSDT',
  'ADAUSDT',
  'DOGEUSDT',
] as const;

/** Default cap when supplementing fallback crypto rows from the broker catalog. */
export const DEFAULT_CRYPTO_FALLBACK_MAX_COUNT = 5;

/**
 * Wait this long after live crypto ticks prove the feed is connected before
 * switching to crypto-only, so normal weekday cold starts where BTC ticks a
 * few hundred milliseconds before EURUSD never flash or drop main symbols.
 */
export const MAIN_SYMBOL_DATA_GRACE_MS = 2_500;

/**
 * When the user's watchlist contains zero crypto symbols and zero main ticks
 * have arrived while the feed is active, wait this long before subscribing to
 * candidate broker crypto symbols to check whether the 24x7 crypto feed is live.
 */
export const CRYPTO_PROBE_DELAY_MS = 3_000;

/**
 * Maximum receipt age for a live WebSocket tick to count as actively streaming
 * backend data (aligns with QUOTE_WS_SILENT_RECONNECT_MS = 60 s).
 */
export const MAIN_SYMBOL_LIVE_WINDOW_MS = 60_000;

/** Allowed small negative clock skew (phone clock slightly behind receipt). */
const QUOTE_CLOCK_SKEW_TOLERANCE_MS = 5_000;

const CLOSED_OR_OFFLINE_MARKET_STATES = new Set([
  'closed',
  'market_closed',
  'halted',
  'paused',
  'suspended',
  'unavailable',
  'offline',
  'disabled',
  'off',
]);

const FALLBACK_CRYPTO_SUFFIX_RE =
  /(?:PRO|ECN|STD|STP|RAW|ZERO|CENT|MICRO|MINI|NANO|FIX|VAR|SWAP|NDD|PRIME|CLASSIC|STANDARD|M|C|E|X|S|R|B|F|K)$/;

const FALLBACK_CRYPTO_QUOTES = ['USDT', 'USDC', 'USD', 'EUR', 'GBP', 'JPY', 'BTC', 'ETH'] as const;

const CRYPTO_FALLBACK_RANK_BY_PAIR = new Map<string, number>(
  DEFAULT_CRYPTO_FALLBACK_ORDER.map((pair, index) => [pair, index]),
);

/**
 * True when an instrument category/sector string reported by the broker
 * indicates a cryptocurrency instrument.
 */
export const isCryptoInstrumentCategory = (category: string | null | undefined): boolean =>
  typeof category === 'string' && /\bcrypto/i.test(category);

/**
 * True when a symbol is a 24x7 cryptocurrency instrument, checked by symbol
 * identity (`isCryptoSymbol`) or optional broker instrument category metadata.
 */
export const isCryptoQuoteSymbol = (
  symbol: string,
  category?: string | null,
): boolean => isCryptoSymbol(symbol) || isCryptoInstrumentCategory(category);

const normalizeMarketState = (marketState: string | undefined): string =>
  typeof marketState === 'string'
    ? marketState.trim().toLowerCase().replace(/[\s-]+/g, '_')
    : '';

const isClosedOrOfflineMarketState = (marketState: string | undefined): boolean => {
  const normalized = normalizeMarketState(marketState);
  return normalized.length > 0 && CLOSED_OR_OFFLINE_MARKET_STATES.has(normalized);
};

const isValidPositiveBidAsk = (snapshot: LiveQuoteSnapshot | undefined): snapshot is LiveQuoteSnapshot =>
  hasDisplayableLiveQuotePrice(snapshot) &&
  typeof snapshot?.bid === 'number' &&
  typeof snapshot?.ask === 'number' &&
  snapshot.bid > 0 &&
  snapshot.ask > 0 &&
  snapshot.ask >= snapshot.bid;

const isExplicitlyAgedUnmovedSnapshot = (
  snapshot: LiveQuoteSnapshot,
  maxAgeMs: number,
): boolean => {
  // Moving quotes (with a previous tick) are actively streaming even if a broker
  // adapter reports a lagging metadata age field.
  if (snapshot.prevBid !== undefined || snapshot.prevAsk !== undefined) {
    return false;
  }

  const reportedAgeMs =
    typeof snapshot.ageMs === 'number' && Number.isFinite(snapshot.ageMs)
      ? snapshot.ageMs
      : undefined;
  const reportedAgeSec =
    typeof snapshot.ageSec === 'number' && Number.isFinite(snapshot.ageSec)
      ? snapshot.ageSec
      : undefined;

  return (
    (reportedAgeMs !== undefined && reportedAgeMs > maxAgeMs) ||
    (reportedAgeSec !== undefined && reportedAgeSec * 1_000 > maxAgeMs)
  );
};

/**
 * True when a snapshot proves active live streaming market data from the
 * backend WebSocket feed within `maxAgeMs`.
 *
 * Rejects missing prices, REST-only snapshots (which may carry Friday's cached
 * close on Saturday), explicitly stale/degraded/non-tradable/closed quotes,
 * aged unmoved replays, and WebSocket quotes that have been silent longer than
 * `maxAgeMs`.
 */
export const hasActiveLiveBackendQuote = (
  snapshot: LiveQuoteSnapshot | undefined,
  now = Date.now(),
  maxAgeMs = MAIN_SYMBOL_LIVE_WINDOW_MS,
): boolean => {
  if (!isValidPositiveBidAsk(snapshot)) {
    return false;
  }

  if (
    snapshot.transport !== 'websocket' ||
    snapshot.stale === true ||
    snapshot.degraded === true ||
    snapshot.tradable === false ||
    isClosedOrOfflineMarketState(snapshot.marketState) ||
    isExplicitlyAgedUnmovedSnapshot(snapshot, maxAgeMs)
  ) {
    return false;
  }

  const freshnessAnchor = getQuoteFreshnessAnchor(snapshot);
  if (freshnessAnchor === undefined) {
    return false;
  }

  const ageMs = now - freshnessAnchor;
  return ageMs >= -QUOTE_CLOCK_SKEW_TOLERANCE_MS && ageMs <= maxAgeMs;
};

/**
 * True when a snapshot carries any non-stale, non-closed backend price (live WS
 * or REST snapshot). Used only as a tie-breaker when NO symbols have live WS
 * ticks yet (for example a REST-only public catalog on Saturday where crypto
 * has prices and forex/metals have `has_quote: false`).
 */
export const hasUsableNonStaleBackendQuote = (
  snapshot: LiveQuoteSnapshot | undefined,
): boolean => {
  if (!isValidPositiveBidAsk(snapshot)) {
    return false;
  }

  return (
    snapshot.stale !== true &&
    !isClosedOrOfflineMarketState(snapshot.marketState)
  );
};

/** Splits watchlist symbols into main (non-crypto) and crypto buckets in order. */
export const partitionWatchlistSymbols = (
  watchlistSymbols: readonly string[],
  isCrypto: (symbol: string) => boolean = isCryptoSymbol,
): Readonly<{
  mainSymbols: string[];
  cryptoSymbols: string[];
}> => {
  const mainSymbols: string[] = [];
  const cryptoSymbols: string[] = [];

  for (const symbol of watchlistSymbols) {
    if (isCrypto(symbol)) {
      cryptoSymbols.push(symbol);
    } else {
      mainSymbols.push(symbol);
    }
  }

  return { mainSymbols, cryptoSymbols };
};

/**
 * Derives a family key like `BTCUSD` or `ETHUSD` from a broker-suffixed crypto
 * symbol like `BTCUSD.pro`, `BTCUSDm`, or `ETHUSDT_ECN` so fallback selection
 * ranks major coins first and avoids duplicating suffixed variants of the same
 * coin (e.g. both `BTCUSD` and `BTCUSDm`).
 */
const resolveCryptoPairFamily = (symbol: string): string => {
  const normalized = normalizeQuoteSymbolKey(symbol);
  if (!normalized) {
    return '';
  }

  const withoutTransport = normalized.replace(/[._-].*$/, '');
  const withoutBroker = withoutTransport.replace(FALLBACK_CRYPTO_SUFFIX_RE, '');

  for (const candidate of [withoutTransport, withoutBroker]) {
    for (const quote of FALLBACK_CRYPTO_QUOTES) {
      if (candidate.endsWith(quote) && candidate.length > quote.length) {
        const base = candidate.slice(0, -quote.length);
        if (isCryptoSymbol(`${base}${quote}`)) {
          return `${base}${quote}`;
        }
      }
    }
  }

  return withoutTransport;
};

const resolveCryptoCoinBase = (symbol: string): string => {
  const pairFamily = resolveCryptoPairFamily(symbol);
  for (const quote of FALLBACK_CRYPTO_QUOTES) {
    if (pairFamily.endsWith(quote) && pairFamily.length > quote.length) {
      return pairFamily.slice(0, -quote.length);
    }
  }

  return pairFamily;
};

const extractBrokerSuffix = (symbol: string): string => {
  const trimmed = symbol.trim();
  const dotMatch = trimmed.match(/([._-].*)$/);
  if (dotMatch) {
    return dotMatch[1].toLowerCase();
  }
  const normalized = normalizeQuoteSymbolKey(trimmed);
  const pairFamily = resolveCryptoPairFamily(trimmed);
  if (pairFamily && normalized.startsWith(pairFamily) && normalized.length > pairFamily.length) {
    return normalized.slice(pairFamily.length).toLowerCase();
  }
  return '';
};

const resolvePreferredWatchlistSuffixes = (watchlistSymbols: readonly string[]): ReadonlySet<string> => {
  const suffixes = new Set<string>();
  for (const symbol of watchlistSymbols) {
    const suffix = extractBrokerSuffix(symbol);
    if (suffix) {
      suffixes.add(suffix);
    }
  }
  return suffixes;
};

const preferCanonicalBrokerSymbol = (
  existing: string,
  candidate: string,
  preferredSuffixes: ReadonlySet<string>,
): string => {
  const existingKey = normalizeQuoteSymbolKey(existing);
  const candidateKey = normalizeQuoteSymbolKey(candidate);
  const existingPair = resolveCryptoPairFamily(existing);
  const candidatePair = resolveCryptoPairFamily(candidate);

  // If the user's watchlist uses a specific broker account-group suffix (e.g. `.pro`),
  // prefer the matching broker group variant (`ETHUSD.pro` over `ETHUSDm`).
  if (preferredSuffixes.size > 0) {
    const existingMatchesSuffix = preferredSuffixes.has(extractBrokerSuffix(existing));
    const candidateMatchesSuffix = preferredSuffixes.has(extractBrokerSuffix(candidate));
    if (existingMatchesSuffix !== candidateMatchesSuffix) {
      return candidateMatchesSuffix ? candidate : existing;
    }
  }

  // Exact unsuffixed canonical pair (e.g. `BTCUSD`) beats suffixed or lowercase variants.
  const existingExactPair = existing === existingPair;
  const candidateExactPair = candidate === candidatePair;
  if (existingExactPair !== candidateExactPair) {
    return candidateExactPair ? candidate : existing;
  }

  const existingCanonicalCase = existing === existingKey;
  const candidateCanonicalCase = candidate === candidateKey;
  if (existingCanonicalCase !== candidateCanonicalCase) {
    return candidateCanonicalCase ? candidate : existing;
  }

  // Keep the first-seen broker catalog ordering when equally canonical.
  return existing;
};

export type ResolveCatalogFallbackCryptoOptions = Readonly<{
  watchlistSymbols: readonly string[];
  catalogSymbols: readonly string[];
  dismissedSymbols?: ReadonlySet<string>;
  maxCount?: number;
  isCrypto?: (symbol: string) => boolean;
}>;

/**
 * Builds the ordered list of 24x7 crypto symbols available for crypto-only
 * fallback:
 * 1. All non-dismissed crypto symbols already in the user's watchlist (in their
 *    saved order).
 * 2. Up to `maxCount` total symbols supplemented from `catalogSymbols`,
 *    deduplicated per crypto coin so brokers exposing `BTCUSD` + `BTCUSDm` +
 *    `BTCUSD.pro` yield distinct major coins (`BTCUSD`, `ETHUSD`, `SOLUSD`, ...).
 *
 * Never invents symbols that are absent from both `watchlistSymbols` and
 * `catalogSymbols`.
 */
export const resolveCatalogFallbackCryptoSymbols = ({
  watchlistSymbols,
  catalogSymbols,
  dismissedSymbols,
  maxCount = DEFAULT_CRYPTO_FALLBACK_MAX_COUNT,
  isCrypto = isCryptoSymbol,
}: ResolveCatalogFallbackCryptoOptions): string[] => {
  const isDismissed = (symbol: string): boolean => {
    if (!dismissedSymbols || dismissedSymbols.size === 0) return false;
    const key = normalizeQuoteSymbolKey(symbol);
    return dismissedSymbols.has(symbol) || (key.length > 0 && dismissedSymbols.has(key));
  };

  const result: string[] = [];
  const seenKeys = new Set<string>();
  const seenBases = new Set<string>();

  for (const symbol of watchlistSymbols) {
    if (!isCrypto(symbol) || isDismissed(symbol)) continue;
    const key = normalizeQuoteSymbolKey(symbol);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    const base = resolveCryptoCoinBase(symbol);
    if (base) seenBases.add(base);
    result.push(symbol);
  }

  const targetCount = Math.max(0, Math.floor(maxCount));
  if (result.length >= targetCount || catalogSymbols.length === 0) {
    return result;
  }

  // Deduplicate broker catalog crypto variants by coin base (preferring matching
  // watchlist account-group suffixes and exact canonical USD/USDT pairs in
  // DEFAULT_CRYPTO_FALLBACK_ORDER).
  const preferredSuffixes = resolvePreferredWatchlistSuffixes(watchlistSymbols);
  const bestByCoinBase = new Map<string, { symbol: string; rank: number; order: number }>();

  catalogSymbols.forEach((symbol, index) => {
    if (!isCrypto(symbol) || isDismissed(symbol)) return;
    const key = normalizeQuoteSymbolKey(symbol);
    if (!key || seenKeys.has(key)) return;

    const base = resolveCryptoCoinBase(symbol) || key;
    if (seenBases.has(base)) return;

    const pairFamily = resolveCryptoPairFamily(symbol);
    const rank = CRYPTO_FALLBACK_RANK_BY_PAIR.get(pairFamily) ?? Number.MAX_SAFE_INTEGER;
    const existing = bestByCoinBase.get(base);

    if (!existing) {
      bestByCoinBase.set(base, { symbol, rank, order: index });
      return;
    }

    if (rank < existing.rank) {
      bestByCoinBase.set(base, { symbol, rank, order: index });
      return;
    }

    if (rank === existing.rank) {
      const preferred = preferCanonicalBrokerSymbol(existing.symbol, symbol, preferredSuffixes);
      if (preferred !== existing.symbol) {
        bestByCoinBase.set(base, { symbol: preferred, rank, order: index });
      }
    }
  });

  const rankedExtras = Array.from(bestByCoinBase.values())
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.order - b.order))
    .map((entry) => entry.symbol);

  for (const symbol of rankedExtras) {
    if (result.length >= targetCount) break;
    const key = normalizeQuoteSymbolKey(symbol);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    result.push(symbol);
  }

  return result;
};

export type QuoteDisplayFallbackMode = 'main' | 'probe_crypto' | 'crypto_only';

export type QuoteDisplayFallbackDecision = Readonly<{
  mode: QuoteDisplayFallbackMode;
  displaySymbols: readonly string[];
  extraDisplaySymbols: readonly string[];
  subscriptionExtraSymbols: readonly string[];
  hasActiveMainData: boolean;
  hasActiveCryptoData: boolean;
  latestMainReceivedAt: number;
  nextMainExpiryDelayMs: number | null;
}>;

export type PrecomputedQuoteFallbackContext = Readonly<{
  mainSymbols: readonly string[];
  watchlistCryptoSymbols: readonly string[];
  watchlistKeySet: ReadonlySet<string>;
  fallbackCryptoPool: readonly string[];
  fallbackCryptoPoolKeys: readonly string[];
  extraCryptoCandidates: readonly string[];
  extraCryptoCandidateKeys: readonly string[];
  nonDismissedWatchlistCrypto: readonly string[];
  hasMainSymbols: boolean;
  protectedMainSymbols: readonly string[];
  protectedKeySet: ReadonlySet<string>;
}>;

/**
 * Precomputes watchlist partitioning, normalized key sets, and fallback crypto
 * candidate buckets once per watchlist/catalog/dismissal change so tick-driven
 * fallback evaluations avoid repeating O(N) Set/filter/normalization work.
 */
export const buildQuoteFallbackContext = ({
  watchlistSymbols,
  catalogSymbols,
  dismissedSymbols,
  maxFallbackCryptoCount = DEFAULT_CRYPTO_FALLBACK_MAX_COUNT,
  isCrypto = isCryptoSymbol,
  protectedSymbols,
}: Readonly<{
  watchlistSymbols: readonly string[];
  catalogSymbols: readonly string[];
  dismissedSymbols?: ReadonlySet<string>;
  maxFallbackCryptoCount?: number;
  isCrypto?: (symbol: string) => boolean;
  /**
   * Symbols the user explicitly added this session. Protected main symbols
   * stay visible even while crypto-only fallback is active.
   */
  protectedSymbols?: readonly string[];
}>): PrecomputedQuoteFallbackContext => {
  const { mainSymbols, cryptoSymbols: watchlistCryptoSymbols } = partitionWatchlistSymbols(
    watchlistSymbols,
    isCrypto,
  );
  const watchlistKeySet = new Set<string>();
  for (let i = 0; i < watchlistSymbols.length; i += 1) {
    const key = normalizeQuoteSymbolKey(watchlistSymbols[i]);
    if (key) watchlistKeySet.add(key);
  }
  const fallbackCryptoPool = resolveCatalogFallbackCryptoSymbols({
    watchlistSymbols,
    catalogSymbols,
    dismissedSymbols,
    maxCount: maxFallbackCryptoCount,
    isCrypto,
  });
  const fallbackCryptoPoolKeys: string[] = [];
  const extraCryptoCandidates: string[] = [];
  const extraCryptoCandidateKeys: string[] = [];
  const nonDismissedWatchlistCrypto: string[] = [];

  for (let i = 0; i < fallbackCryptoPool.length; i += 1) {
    const symbol = fallbackCryptoPool[i];
    const key = normalizeQuoteSymbolKey(symbol);
    fallbackCryptoPoolKeys.push(key);
    if (watchlistKeySet.has(key)) {
      nonDismissedWatchlistCrypto.push(symbol);
    } else {
      extraCryptoCandidates.push(symbol);
      extraCryptoCandidateKeys.push(key);
    }
  }

  const protectedKeySet = new Set<string>();
  for (const symbol of protectedSymbols ?? []) {
    const key = normalizeQuoteSymbolKey(symbol);
    if (key) {
      protectedKeySet.add(key);
    }
  }
  const protectedMainSymbols = mainSymbols.filter((symbol) =>
    protectedKeySet.has(normalizeQuoteSymbolKey(symbol)),
  );

  return {
    mainSymbols,
    watchlistCryptoSymbols,
    watchlistKeySet,
    fallbackCryptoPool,
    fallbackCryptoPoolKeys,
    extraCryptoCandidates,
    extraCryptoCandidateKeys,
    nonDismissedWatchlistCrypto,
    hasMainSymbols: mainSymbols.length > 0,
    protectedMainSymbols,
    protectedKeySet,
  };
};

export type ResolveQuoteDisplayFallbackOptions = Readonly<{
  watchlistSymbols: readonly string[];
  catalogSymbols: readonly string[];
  getSnapshot: (symbol: string) => LiveQuoteSnapshot | undefined;
  now?: number;
  graceElapsed: boolean;
  /**
   * Separate grace flag for probing broker crypto symbols when the watchlist
   * has zero crypto symbols yet. Defaults to `graceElapsed`.
   */
  probeGraceElapsed?: boolean;
  previouslyConfirmedCryptoFallback?: boolean;
  dismissedSymbols?: ReadonlySet<string>;
  maxFallbackCryptoCount?: number;
  liveWindowMs?: number;
  isCrypto?: (symbol: string) => boolean;
  /** Optional precomputed partition/pool/keyset from `buildQuoteFallbackContext`. */
  precomputedContext?: PrecomputedQuoteFallbackContext;
  /**
   * Symbols the user explicitly added this session. They stay visible in
   * crypto-only mode instead of being silently hidden.
   */
  protectedSymbols?: readonly string[];
}>;

/**
 * Decides what the Quotes screen should display and whether supplemental 24x7
 * crypto symbols should be subscribed alongside the watchlist:
 *
 * - Default (`'main'`): Keeps the user's main watchlist symbols whenever any
 *   main (non-crypto) symbol has live backend market data, while waiting for
 *   the short grace window on initial connect, or when offline (neither main
 *   nor crypto has data).
 * - Probe (`'probe_crypto'`): When the watchlist has main symbols, zero crypto
 *   symbols, and zero main-symbol data after the grace window, subscribes to
 *   candidate broker crypto symbols while still keeping the watchlist rendered
 *   until live crypto ticks confirm 24x7 crypto availability.
 * - Crypto-only (`'crypto_only'`): When main (non-crypto) symbols have no live
 *   backend data after the grace window (or already confirmed in this session)
 *   AND crypto market data IS arriving from the backend, displays ONLY the
 *   active crypto symbols (watchlist crypto + active broker catalog crypto up
 *   to `maxFallbackCryptoCount`), while keeping main symbols subscribed in the
 *   background so they return immediately when the LP re-opens.
 */
export const resolveQuoteDisplayFallbackDecision = ({
  watchlistSymbols,
  catalogSymbols,
  getSnapshot,
  now = Date.now(),
  graceElapsed,
  probeGraceElapsed = graceElapsed,
  previouslyConfirmedCryptoFallback = false,
  dismissedSymbols,
  maxFallbackCryptoCount = DEFAULT_CRYPTO_FALLBACK_MAX_COUNT,
  liveWindowMs = MAIN_SYMBOL_LIVE_WINDOW_MS,
  isCrypto = isCryptoSymbol,
  precomputedContext,
  protectedSymbols,
}: ResolveQuoteDisplayFallbackOptions): QuoteDisplayFallbackDecision => {
  const ctx =
    precomputedContext ??
    buildQuoteFallbackContext({
      watchlistSymbols,
      catalogSymbols,
      dismissedSymbols,
      maxFallbackCryptoCount,
      isCrypto,
      protectedSymbols,
    });
  const {
    mainSymbols,
    watchlistCryptoSymbols,
    watchlistKeySet,
    fallbackCryptoPool,
    fallbackCryptoPoolKeys,
    extraCryptoCandidates,
    extraCryptoCandidateKeys,
    nonDismissedWatchlistCrypto,
  } = ctx;

  // Symbols explicitly added this session must never be silently hidden by
  // crypto-only fallback. Prefer the explicit option when given; otherwise
  // fall back to the precomputed context (older contexts may omit the field).
  const protectedMainSymbols: readonly string[] = protectedSymbols
    ? mainSymbols.filter((symbol) => {
        const key = normalizeQuoteSymbolKey(symbol);
        return protectedSymbols.some(
          (candidate) => normalizeQuoteSymbolKey(candidate) === key,
        );
      })
    : ctx.protectedMainSymbols ?? [];

  // Empty watchlist or already 100% crypto: keep the user's list untouched.
  if (mainSymbols.length === 0) {
    return {
      mode: 'main',
      displaySymbols: watchlistSymbols,
      extraDisplaySymbols: [],
      subscriptionExtraSymbols: [],
      hasActiveMainData: false,
      hasActiveCryptoData: watchlistCryptoSymbols.some((sym) =>
        hasActiveLiveBackendQuote(getSnapshot(sym), now, liveWindowMs),
      ),
      latestMainReceivedAt: 0,
      nextMainExpiryDelayMs: null,
    };
  }

  let hasLiveWsMain = false;
  let hasAnyUsableMain = false;
  let latestMainReceivedAt = 0;

  for (let i = 0; i < mainSymbols.length; i += 1) {
    const snapshot = getSnapshot(mainSymbols[i]);
    if (hasActiveLiveBackendQuote(snapshot, now, liveWindowMs)) {
      hasLiveWsMain = true;
      const anchor = getQuoteFreshnessAnchor(snapshot);
      if (anchor !== undefined && anchor > latestMainReceivedAt) {
        latestMainReceivedAt = anchor;
      }
    }
    if (hasUsableNonStaleBackendQuote(snapshot)) {
      hasAnyUsableMain = true;
    }
  }

  const liveWsCryptoKeySet = new Set<string>();
  const usableCryptoKeySet = new Set<string>();

  for (let i = 0; i < fallbackCryptoPool.length; i += 1) {
    const key = fallbackCryptoPoolKeys[i];
    if (!key) continue;
    const snapshot = getSnapshot(fallbackCryptoPool[i]);
    if (hasActiveLiveBackendQuote(snapshot, now, liveWindowMs)) {
      liveWsCryptoKeySet.add(key);
      usableCryptoKeySet.add(key);
    } else if (hasUsableNonStaleBackendQuote(snapshot)) {
      usableCryptoKeySet.add(key);
    }
  }

  const hasLiveWsCrypto = liveWsCryptoKeySet.size > 0;
  const hasAnyUsableCrypto = usableCryptoKeySet.size > 0;

  // Main market data IS arriving from the backend -> keep default main symbols.
  if (hasLiveWsMain) {
    const nextMainExpiryDelayMs =
      latestMainReceivedAt > 0
        ? Math.max(1_000, liveWindowMs - Math.max(0, now - latestMainReceivedAt) + 50)
        : liveWindowMs;

    return {
      mode: 'main',
      displaySymbols: watchlistSymbols,
      extraDisplaySymbols: [],
      subscriptionExtraSymbols: [],
      hasActiveMainData: true,
      hasActiveCryptoData: hasLiveWsCrypto,
      latestMainReceivedAt,
      nextMainExpiryDelayMs,
    };
  }

  // Crypto is confirmed live while main symbols have no live backend data
  // (or REST-only fallback where crypto has usable quotes and main symbols have none).
  const cryptoStreamBeatsMissingMain =
    hasLiveWsCrypto || (!hasAnyUsableMain && hasAnyUsableCrypto);

  const fallbackPermitted = graceElapsed || previouslyConfirmedCryptoFallback;

  if (cryptoStreamBeatsMissingMain && fallbackPermitted) {
    const activeExtraKeySet = hasLiveWsCrypto ? liveWsCryptoKeySet : usableCryptoKeySet;

    const displaySymbols: string[] = [];
    const extraDisplaySymbols: string[] = [];
    const displayKeySet = new Set<string>();

    for (let i = 0; i < nonDismissedWatchlistCrypto.length; i += 1) {
      const symbol = nonDismissedWatchlistCrypto[i];
      const key = normalizeQuoteSymbolKey(symbol);
      if (!key || displayKeySet.has(key)) continue;
      displayKeySet.add(key);
      displaySymbols.push(symbol);
    }

    for (let i = 0; i < extraCryptoCandidates.length; i += 1) {
      if (displaySymbols.length >= maxFallbackCryptoCount) break;
      const key = extraCryptoCandidateKeys[i];
      if (!key || !activeExtraKeySet.has(key) || displayKeySet.has(key)) continue;
      const symbol = extraCryptoCandidates[i];
      displayKeySet.add(key);
      displaySymbols.push(symbol);
      if (!watchlistKeySet.has(key)) {
        extraDisplaySymbols.push(symbol);
      }
    }

    // Keep symbols the user explicitly added this session visible even in
    // crypto-only mode, in watchlist order, without counting them against
    // the supplemental crypto cap.
    for (let i = 0; i < protectedMainSymbols.length; i += 1) {
      const symbol = protectedMainSymbols[i];
      const key = normalizeQuoteSymbolKey(symbol);
      if (!key || displayKeySet.has(key)) continue;
      displayKeySet.add(key);
      displaySymbols.push(symbol);
    }

    if (displaySymbols.length > 0) {
      return {
        mode: 'crypto_only',
        displaySymbols,
        extraDisplaySymbols,
        subscriptionExtraSymbols: extraCryptoCandidates,
        hasActiveMainData: false,
        hasActiveCryptoData: true,
        latestMainReceivedAt: 0,
        nextMainExpiryDelayMs: null,
      };
    }
  }

  // User watchlist has main symbols with no backend data after the probe delay:
  // keep broker crypto candidates subscribed while probing and while the
  // post-crypto-tick grace timer settles, so we never unsubscribe a freshly
  // probed crypto symbol before switching to crypto-only mode.
  const probePermitted = probeGraceElapsed || previouslyConfirmedCryptoFallback;
  if (probePermitted && extraCryptoCandidates.length > 0) {
    return {
      mode: 'probe_crypto',
      displaySymbols: watchlistSymbols,
      extraDisplaySymbols: [],
      subscriptionExtraSymbols: extraCryptoCandidates,
      hasActiveMainData: false,
      hasActiveCryptoData: cryptoStreamBeatsMissingMain,
      latestMainReceivedAt: 0,
      nextMainExpiryDelayMs: null,
    };
  }

  // Still inside initial grace period, or offline (neither main nor crypto live):
  // keep default main symbols so cold boot and offline states never go blank.
  return {
    mode: 'main',
    displaySymbols: watchlistSymbols,
    extraDisplaySymbols: [],
    subscriptionExtraSymbols: [],
    hasActiveMainData: false,
    hasActiveCryptoData: cryptoStreamBeatsMissingMain,
    latestMainReceivedAt: 0,
    nextMainExpiryDelayMs: null,
  };
};

/**
 * Merges base watchlist feed symbols with optional supplemental fallback crypto
 * feed symbols without duplicates while preserving order.
 */
export const mergeUniqueFeedSymbols = (
  primaryFeedSymbols: readonly string[],
  extraFeedSymbols: readonly string[],
): string[] => {
  if (extraFeedSymbols.length === 0) {
    return [...primaryFeedSymbols];
  }

  const merged = [...primaryFeedSymbols];
  const seen = new Set(
    primaryFeedSymbols.map((symbol) => normalizeQuoteSymbolKey(symbol)).filter(Boolean),
  );

  for (const symbol of extraFeedSymbols) {
    const key = normalizeQuoteSymbolKey(symbol);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(symbol);
  }

  return merged;
};
