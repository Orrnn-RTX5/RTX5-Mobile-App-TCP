// =============================================================================
// FILE: src/features/quotes/quoteCryptoFallback.test.ts
//
// What this test file protects:
// - Keeping default main symbols (EURUSD, GBPUSD, USDJPY, XAUUSD, BTCUSD) on
//   the Quotes screen whenever main symbol market data is arriving from the
//   backend (and during initial connect / offline states).
// - Switching the Quotes screen non-destructively to ONLY active 24x7 crypto
//   symbols when main (non-crypto) symbol market data is not coming from the
//   backend (e.g. Saturday/Sunday when LP / SuperAdmin turns off Forex & Metals
//   such as XAUUSD).
// - Automatically restoring the user's saved main symbols the instant backend
//   market data resumes (e.g. Monday open / LP re-enable).
// - Probing broker catalog crypto symbols when a user's watchlist has zero
//   crypto symbols, handling broker-suffixed symbols & duplicate coins,
//   handling custom category-tagged crypto symbols, and preserving QuotesScreen
//   performance & zero-polling contracts.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import type { LiveQuoteSnapshot } from './liveQuoteSnapshot';
import {
  hasActiveLiveBackendQuote,
  isCryptoQuoteSymbol,
  MAIN_SYMBOL_LIVE_WINDOW_MS,
  mergeUniqueFeedSymbols,
  resolveCatalogFallbackCryptoSymbols,
  resolveQuoteDisplayFallbackDecision,
} from './quoteCryptoFallback';

const NOW = 1_760_000_000_000;

const liveWsTick = (
  symbol: string,
  bid: number,
  ask: number,
  overrides: Partial<LiveQuoteSnapshot> = {},
): LiveQuoteSnapshot => ({
  symbol,
  bid,
  ask,
  transport: 'websocket',
  lastReceivedAt: NOW - 500,
  lastTickAt: NOW - 500,
  feedTickAt: NOW - 500,
  updateSeq: 1,
  ...overrides,
});

const restSnapshot = (
  symbol: string,
  bid: number,
  ask: number,
  overrides: Partial<LiveQuoteSnapshot> = {},
): LiveQuoteSnapshot => ({
  symbol,
  bid,
  ask,
  transport: 'rest_snapshot',
  tradable: false,
  degraded: true,
  lastReceivedAt: NOW - 1_000,
  lastTickAt: NOW - 1_000,
  updateSeq: 1,
  ...overrides,
});

const DEFAULT_WATCHLIST = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'BTCUSD'];
const BROKER_CATALOG = [
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'XAUUSD',
  'XAGUSD',
  'US30',
  'BTCUSD',
  'ETHUSD',
  'SOLUSD',
  'XRPUSD',
  'LTCUSD',
  'DOGEUSD',
];

const mapReader = (entries: Record<string, LiveQuoteSnapshot | undefined>) =>
  (symbol: string) => entries[symbol];

test('weekday open: keeps default main symbols when main market data is arriving from backend', () => {
  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      EURUSD: liveWsTick('EURUSD', 1.0842, 1.0844),
      XAUUSD: liveWsTick('XAUUSD', 2651.2, 2651.6),
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
    }),
    now: NOW,
    graceElapsed: true,
  });

  assert.equal(decision.mode, 'main');
  assert.deepEqual(decision.displaySymbols, DEFAULT_WATCHLIST);
  assert.deepEqual(decision.extraDisplaySymbols, []);
  assert.deepEqual(decision.subscriptionExtraSymbols, []);
  assert.equal(decision.hasActiveMainData, true);
  assert.equal(decision.hasActiveCryptoData, true);
  assert.ok(decision.nextMainExpiryDelayMs !== null && decision.nextMainExpiryDelayMs > 0);
});

test('initial cold start before grace elapses: keeps main symbols even if BTCUSD ticks first', () => {
  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
    }),
    now: NOW,
    graceElapsed: false,
  });

  assert.equal(decision.mode, 'main');
  assert.deepEqual(decision.displaySymbols, DEFAULT_WATCHLIST);
  assert.equal(decision.hasActiveMainData, false);
  assert.equal(decision.hasActiveCryptoData, true);
});

test('Saturday LP-off (no quotes for Forex/Metals): displays only active 24x7 crypto symbols', () => {
  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
      ETHUSD: liveWsTick('ETHUSD', 3120, 3122),
      SOLUSD: liveWsTick('SOLUSD', 185.1, 185.4),
      XRPUSD: liveWsTick('XRPUSD', 2.41, 2.42),
      LTCUSD: liveWsTick('LTCUSD', 102.5, 102.9),
    }),
    now: NOW,
    graceElapsed: true,
  });

  assert.equal(decision.mode, 'crypto_only');
  assert.deepEqual(decision.displaySymbols, ['BTCUSD', 'ETHUSD', 'SOLUSD', 'XRPUSD', 'LTCUSD']);
  assert.deepEqual(decision.extraDisplaySymbols, ['ETHUSD', 'SOLUSD', 'XRPUSD', 'LTCUSD']);
  assert.deepEqual(decision.subscriptionExtraSymbols, ['ETHUSD', 'SOLUSD', 'XRPUSD', 'LTCUSD']);
  assert.equal(decision.hasActiveMainData, false);
  assert.equal(decision.hasActiveCryptoData, true);
});

test('Saturday LP-off with Friday cached REST snapshots or closed/stale main symbols still shows only crypto', () => {
  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      EURUSD: restSnapshot('EURUSD', 1.0842, 1.0844),
      GBPUSD: liveWsTick('GBPUSD', 1.271, 1.2712, { marketState: 'closed' }),
      USDJPY: liveWsTick('USDJPY', 154.1, 154.12, { stale: true }),
      XAUUSD: liveWsTick('XAUUSD', 2651.2, 2651.6, { ageSec: 7_200 }),
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
      ETHUSD: liveWsTick('ETHUSD', 3120, 3122),
    }),
    now: NOW,
    graceElapsed: true,
  });

  assert.equal(decision.mode, 'crypto_only');
  // Only live supplemental crypto symbols appear — unquoted SOL/XRP/LTC are NOT rendered as dead rows.
  assert.deepEqual(decision.displaySymbols, ['BTCUSD', 'ETHUSD']);
  assert.deepEqual(decision.extraDisplaySymbols, ['ETHUSD']);
  assert.deepEqual(decision.subscriptionExtraSymbols, ['ETHUSD', 'SOLUSD', 'XRPUSD', 'LTCUSD']);
});

test('zero-crypto watchlist probes broker crypto candidates after delay and switches once crypto streams', () => {
  const forexOnlyWatchlist = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'];

  // Step 1: before probe delay, keep default watchlist and add no extra subscriptions.
  const initial = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: forexOnlyWatchlist,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({}),
    now: NOW,
    graceElapsed: false,
    probeGraceElapsed: false,
  });
  assert.equal(initial.mode, 'main');
  assert.deepEqual(initial.displaySymbols, forexOnlyWatchlist);
  assert.deepEqual(initial.subscriptionExtraSymbols, []);

  // Step 2: after probe delay, subscribe broker crypto candidates while keeping main rows rendered.
  const probing = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: forexOnlyWatchlist,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({}),
    now: NOW,
    graceElapsed: false,
    probeGraceElapsed: true,
  });
  assert.equal(probing.mode, 'probe_crypto');
  assert.deepEqual(probing.displaySymbols, forexOnlyWatchlist);
  assert.deepEqual(probing.subscriptionExtraSymbols, ['BTCUSD', 'ETHUSD', 'SOLUSD', 'XRPUSD', 'LTCUSD']);

  // Step 3: first crypto tick arrives while post-crypto grace is still running — must KEEP
  // probed crypto subscriptions alive (never unsubscribe mid-grace).
  const cryptoSeenBeforeGrace = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: forexOnlyWatchlist,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
      ETHUSD: liveWsTick('ETHUSD', 3120, 3122),
    }),
    now: NOW,
    graceElapsed: false,
    probeGraceElapsed: true,
  });
  assert.equal(cryptoSeenBeforeGrace.mode, 'probe_crypto');
  assert.equal(cryptoSeenBeforeGrace.hasActiveCryptoData, true);
  assert.deepEqual(
    cryptoSeenBeforeGrace.subscriptionExtraSymbols,
    ['BTCUSD', 'ETHUSD', 'SOLUSD', 'XRPUSD', 'LTCUSD'],
  );

  // Step 4: after post-crypto grace elapses with still zero main data -> switch to crypto-only.
  const settled = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: forexOnlyWatchlist,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
      ETHUSD: liveWsTick('ETHUSD', 3120, 3122),
    }),
    now: NOW,
    graceElapsed: true,
    probeGraceElapsed: true,
  });
  assert.equal(settled.mode, 'crypto_only');
  assert.deepEqual(settled.displaySymbols, ['BTCUSD', 'ETHUSD']);
  assert.deepEqual(settled.extraDisplaySymbols, ['BTCUSD', 'ETHUSD']);
});

test('Monday recovery: immediately restores saved main symbols as soon as any main symbol ticks live', () => {
  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      XAUUSD: liveWsTick('XAUUSD', 2658.4, 2658.8),
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
      ETHUSD: liveWsTick('ETHUSD', 3120, 3122),
    }),
    now: NOW,
    graceElapsed: true,
    previouslyConfirmedCryptoFallback: true,
  });

  assert.equal(decision.mode, 'main');
  assert.deepEqual(decision.displaySymbols, DEFAULT_WATCHLIST);
  assert.deepEqual(decision.subscriptionExtraSymbols, []);
  assert.equal(decision.hasActiveMainData, true);
});

test('Friday market close while screen is open: silent main ticks past 60s window fall back to live crypto', () => {
  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      EURUSD: liveWsTick('EURUSD', 1.0842, 1.0844, {
        lastReceivedAt: NOW - MAIN_SYMBOL_LIVE_WINDOW_MS - 5_000,
        lastTickAt: NOW - MAIN_SYMBOL_LIVE_WINDOW_MS - 5_000,
      }),
      XAUUSD: liveWsTick('XAUUSD', 2651.2, 2651.6, {
        lastReceivedAt: NOW - MAIN_SYMBOL_LIVE_WINDOW_MS - 10_000,
        lastTickAt: NOW - MAIN_SYMBOL_LIVE_WINDOW_MS - 10_000,
      }),
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
    }),
    now: NOW,
    graceElapsed: true,
  });

  assert.equal(decision.mode, 'crypto_only');
  assert.deepEqual(decision.displaySymbols, ['BTCUSD']);
  assert.equal(decision.hasActiveMainData, false);
  assert.equal(decision.hasActiveCryptoData, true);
});

test('offline / full feed outage: keeps default main symbols instead of showing an empty screen', () => {
  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({}),
    now: NOW,
    graceElapsed: true,
    probeGraceElapsed: true,
  });

  // Never switches to crypto_only when crypto is also offline.
  assert.notEqual(decision.mode, 'crypto_only');
  assert.deepEqual(decision.displaySymbols, DEFAULT_WATCHLIST);
});

test('tab-switch continuity: previously confirmed session switches to crypto-only immediately without grace delay', () => {
  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
      ETHUSD: liveWsTick('ETHUSD', 3120, 3122),
    }),
    now: NOW,
    graceElapsed: false,
    previouslyConfirmedCryptoFallback: true,
  });

  assert.equal(decision.mode, 'crypto_only');
  assert.deepEqual(decision.displaySymbols, ['BTCUSD', 'ETHUSD']);
});

test('REST-only public catalog fallback: switches to crypto when main symbols have no quote at all and crypto has usable prices', () => {
  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      BTCUSD: restSnapshot('BTCUSD', 89200, 89220),
      ETHUSD: restSnapshot('ETHUSD', 3120, 3122),
    }),
    now: NOW,
    graceElapsed: true,
  });

  assert.equal(decision.mode, 'crypto_only');
  assert.deepEqual(decision.displaySymbols, ['BTCUSD', 'ETHUSD']);
});

test('broker-suffixed catalogs deduplicate duplicate coin variants and preserve exact broker wire names', () => {
  const suffixedCatalog = [
    'EURUSD.pro',
    'XAUUSD.pro',
    'btcusd.pro',
    'BTCUSD.pro',
    'BTCUSDm',
    'BTCUSD.raw',
    'ETHUSD.pro',
    'ETHUSDm',
    'DOGEUSD.pro',
    'SOLUSD.pro',
    'XRPUSD.pro',
    'LTCUSD.pro',
  ];

  const fallback = resolveCatalogFallbackCryptoSymbols({
    watchlistSymbols: ['EURUSD.pro', 'XAUUSD.pro', 'BTCUSD.pro'],
    catalogSymbols: suffixedCatalog,
    maxCount: 5,
  });

  // Picks 5 distinct coins using exact broker spellings, never 3 variants of Bitcoin.
  assert.deepEqual(fallback, ['BTCUSD.pro', 'ETHUSD.pro', 'SOLUSD.pro', 'XRPUSD.pro', 'LTCUSD.pro']);
});

test('supports broker-provided crypto category metadata, dismissed symbols, and already-crypto-only watchlists', () => {
  assert.equal(isCryptoQuoteSymbol('CUSTOMCOIN', 'Cryptocurrencies MTT'), true);
  assert.equal(isCryptoQuoteSymbol('XAUUSD', 'Metals'), false);

  // Dismissed symbols are excluded from fallback selection.
  const afterHide = resolveCatalogFallbackCryptoSymbols({
    watchlistSymbols: DEFAULT_WATCHLIST,
    catalogSymbols: BROKER_CATALOG,
    dismissedSymbols: new Set(['ETHUSD']),
    maxCount: 5,
  });
  assert.deepEqual(afterHide, ['BTCUSD', 'SOLUSD', 'XRPUSD', 'LTCUSD', 'DOGEUSD']);

  // A user whose watchlist contains only crypto symbols is never augmented with extra catalog coins.
  const cryptoOnlyUser = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: ['BTCUSD'],
    catalogSymbols: BROKER_CATALOG,
    getSnapshot: mapReader({
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
      ETHUSD: liveWsTick('ETHUSD', 3120, 3122),
    }),
    now: NOW,
    graceElapsed: true,
  });
  assert.equal(cryptoOnlyUser.mode, 'main');
  assert.deepEqual(cryptoOnlyUser.displaySymbols, ['BTCUSD']);
  assert.deepEqual(cryptoOnlyUser.subscriptionExtraSymbols, []);
});

test('hasActiveLiveBackendQuote accepts moving broker ticks with lagging reported age and rejects invalid/closed ticks', () => {
  assert.equal(
    hasActiveLiveBackendQuote(
      liveWsTick('EURUSD', 1.0842, 1.0844, { prevBid: 1.0841, ageSec: 120 }),
      NOW,
    ),
    true,
  );
  assert.equal(
    hasActiveLiveBackendQuote(
      liveWsTick('EURUSD', 1.0842, 1.0844, { ageSec: 120 }),
      NOW,
    ),
    false,
  );
  assert.equal(
    hasActiveLiveBackendQuote(liveWsTick('EURUSD', 0, 1.0844), NOW),
    false,
  );
  assert.equal(
    hasActiveLiveBackendQuote(liveWsTick('EURUSD', 1.0845, 1.0844), NOW),
    false,
  );
});

test('mergeUniqueFeedSymbols merges primary watchlist and extra crypto feed symbols without duplicates', () => {
  assert.deepEqual(
    mergeUniqueFeedSymbols(
      ['EURUSD', 'XAUUSD', 'BTCUSD'],
      ['btcusd', 'ETHUSD', 'SOLUSD'],
    ),
    ['EURUSD', 'XAUUSD', 'BTCUSD', 'ETHUSD', 'SOLUSD'],
  );
});

// BR-2026-12-01MA8Q6G7HFGNPKQRQ4X382VH1: symbols the user explicitly added
// this session must stay visible during crypto-only fallback instead of
// being silently hidden behind the weekend crypto list.
test('crypto-only fallback keeps explicitly added non-crypto symbols visible', () => {
  const watchlist = [
    'EURUSD',
    'GBPUSD',
    'XAUUSD',
    'BTCUSD',
    'NATGAS-F',
    'XAUEUR',
    'XPDUSD',
    'SILVER-PERP',
    'XAGAUD',
  ];
  const catalog = [...watchlist, 'ETHUSD', 'SOLUSD'];

  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: watchlist,
    catalogSymbols: catalog,
    getSnapshot: mapReader({
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
      ETHUSD: liveWsTick('ETHUSD', 3120, 3122),
    }),
    now: NOW,
    graceElapsed: true,
    protectedSymbols: ['NATGAS-F', 'XAUEUR', 'XPDUSD', 'SILVER-PERP', 'XAGAUD'],
  });

  assert.equal(decision.mode, 'crypto_only');
  // Active crypto first, then the protected session adds in watchlist order.
  assert.deepEqual(decision.displaySymbols, [
    'BTCUSD',
    'ETHUSD',
    'NATGAS-F',
    'XAUEUR',
    'XPDUSD',
    'SILVER-PERP',
    'XAGAUD',
  ]);
  // Protected symbols are part of the watchlist, not supplemental extras.
  assert.deepEqual(decision.extraDisplaySymbols, ['ETHUSD']);
});

test('without protected symbols, crypto-only fallback behaviour is unchanged', () => {
  const watchlist = ['EURUSD', 'BTCUSD', 'NATGAS-F'];

  const decision = resolveQuoteDisplayFallbackDecision({
    watchlistSymbols: watchlist,
    catalogSymbols: [...watchlist, 'ETHUSD'],
    getSnapshot: mapReader({
      BTCUSD: liveWsTick('BTCUSD', 89200, 89220),
    }),
    now: NOW,
    graceElapsed: true,
  });

  assert.equal(decision.mode, 'crypto_only');
  assert.deepEqual(decision.displaySymbols, ['BTCUSD']);
});

test('QuotesScreen and useQuoteCryptoFallback preserve non-destructive watchlist and zero-polling contracts', () => {
  const quotesSource = readFileSync(
    resolve(process.cwd(), 'src/features/quotes/QuotesScreen.tsx'),
    'utf8',
  );
  const hookSource = readFileSync(
    resolve(process.cwd(), 'src/features/quotes/useQuoteCryptoFallback.ts'),
    'utf8',
  );
  const guestHostSource = readFileSync(
    resolve(process.cwd(), 'src/features/auth/GuestFlowHost.tsx'),
    'utf8',
  );

  assert.match(quotesSource, /useQuoteCryptoFallback\(\{/);
  assert.match(quotesSource, /mergeUniqueFeedSymbols\(watchlistFeedSymbols, cryptoFallbackState\.subscriptionExtraFeedSymbols\)/);
  assert.match(quotesSource, /const activeQuoteDisplaySymbols = isEditing\s*\?\s*quoteSymbols\s*:\s*cryptoFallbackState\.displaySymbols/);
  assert.match(quotesSource, /cryptoFallbackState\.extraDisplaySymbols\.forEach\(\(sym\) => \{/);

  // Zero setInterval polling in the fallback hook.
  assert.doesNotMatch(hookSource, /setInterval\s*\(/);

  // GuestFlowHost preserves default main symbols from catalog.symbols rather than wiping them on weekends.
  assert.match(guestHostSource, /const saved = preferences\.quoteSymbols\.filter\(symbol => catalog\.symbols\.includes\(symbol\)\)/);
});
