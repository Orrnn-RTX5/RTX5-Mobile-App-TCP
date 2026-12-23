// =============================================================================
// FILE: tradeAvailability.test.ts
//
// Tests when the chart Buy and Sell buttons are turned off. They are off when the chart shows an
// old symbol, or when the quote (current bid/ask, the sell/buy price) cannot be used for a trade
// because it is old (stale) or degraded. A fresh quote keeps them on, also for guests, so a guest
// tap can open the login prompt.
//
// How it checks: it runs the real helpers with sample settings and sample quotes and compares the
// results.
// =============================================================================

// Test tools, the "quote is too old" time limit, and the two helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MARKET_QUOTE_STALE_AFTER_MS } from '../../../../market/quotePolicy';
import {
  formatChartMarketClosedReason,
  hasOpenSellPositionForSymbol,
  resolveChartTradeActionDisabled,
  resolveChartTradeMarketClosed,
  resolveChartTradeQuoteAvailability,
} from './tradeAvailability';

// A fixed "now" time, and a fresh quote from the live feed received 100 ms ago.
const NOW = 1_800_000_000_000;

const freshPublicQuote = {
  bid: 1.101,
  ask: 1.102,
  transport: 'websocket' as const,
  lastReceivedAt: NOW - 100,
  feedTickAt: NOW - 100,
};

// Rule: even with One Click Trading off (taps open the ticket), the buttons are off when the quote
// is not usable.
test('one-click off still disables Buy and Sell when symbol data is stale', () => {
  assert.equal(resolveChartTradeActionDisabled({
    isCurrentChartSymbol: true,
    oneClickAccepted: false,
    quoteActionAllowed: false,
  }), true);
});

// Rule: with One Click Trading on, the buttons are off without a usable quote.
test('one-click market disables Buy and Sell without an executable quote', () => {
  assert.equal(resolveChartTradeActionDisabled({
    isCurrentChartSymbol: true,
    oneClickAccepted: true,
    quoteActionAllowed: false,
  }), true);
});

// Rule: the right symbol with a usable quote keeps the buttons on.
test('current symbol with a fresh executable quote stays enabled', () => {
  assert.equal(resolveChartTradeActionDisabled({
    isCurrentChartSymbol: true,
    oneClickAccepted: true,
    quoteActionAllowed: true,
  }), false);
});

// Rule: when the drawn chart still shows an old symbol, the buttons are off, so a tap cannot trade
// the wrong symbol.
test('a stale rendered chart symbol cannot launch or execute a trade', () => {
  assert.equal(resolveChartTradeActionDisabled({
    isCurrentChartSymbol: false,
    oneClickAccepted: false,
    quoteActionAllowed: true,
  }), true);
});

// Rule: for a guest, a fresh quote is allowed and its bid and ask are returned, so the tap can
// open the login prompt.
test('fresh public chart quotes stay enabled so Buy/Sell can open the auth prompt', () => {
  assert.deepEqual(resolveChartTradeQuoteAvailability({
    quote: freshPublicQuote,
    isPublicDemoTradePrompt: true,
    now: NOW,
  }), { allowed: true, bid: 1.101, ask: 1.102 });
});

// Rule: a quote marked stale, marked degraded, or older than the limit (given in ms or in seconds)
// is not allowed.
test('public and split chart controls reject explicit stale or degraded symbol payloads', () => {
  for (const quote of [
    { ...freshPublicQuote, stale: true },
    { ...freshPublicQuote, degraded: true },
    { ...freshPublicQuote, ageMs: MARKET_QUOTE_STALE_AFTER_MS + 1 },
    { ...freshPublicQuote, ageSec: MARKET_QUOTE_STALE_AFTER_MS / 1_000 + 1 },
  ]) {
    assert.equal(resolveChartTradeQuoteAvailability({
      quote,
      isPublicDemoTradePrompt: true,
      now: NOW,
    }).allowed, false);
  }
});

// Rule: a confirmed closed market (or trade_open === false) disables Buy and
// Sell even with a fresh quote, so no doomed market-closed order can fire.
test('market-closed sessions disable quick trades even with a fresh quote', () => {
  assert.equal(resolveChartTradeActionDisabled({
    isCurrentChartSymbol: true,
    oneClickAccepted: true,
    quoteActionAllowed: true,
    isMarketClosed: true,
  }), true);
  assert.equal(resolveChartTradeActionDisabled({
    isCurrentChartSymbol: true,
    oneClickAccepted: true,
    quoteActionAllowed: true,
    tradeOpen: false,
  }), true);
  assert.equal(resolveChartTradeActionDisabled({
    isCurrentChartSymbol: true,
    oneClickAccepted: false,
    quoteActionAllowed: true,
    isMarketClosed: true,
  }), true);
  // Unknown evidence fails open.
  assert.equal(resolveChartTradeActionDisabled({
    isCurrentChartSymbol: true,
    oneClickAccepted: true,
    quoteActionAllowed: true,
    tradeOpen: null,
  }), false);
});

// Rule: closed detection follows only confirmed evidence.
test('resolveChartTradeMarketClosed follows confirmed closed evidence only', () => {
  assert.equal(resolveChartTradeMarketClosed({ isChartMarketClosed: true, tradeOpen: null }), true);
  assert.equal(resolveChartTradeMarketClosed({ isChartMarketClosed: false, tradeOpen: false }), true);
  assert.equal(resolveChartTradeMarketClosed({ isChartMarketClosed: false, tradeOpen: true }), false);
  assert.equal(resolveChartTradeMarketClosed({}), false);
});

// Rule: the market-closed reason names the symbol and, when known, the next
// opening time (backend timestamps are unix seconds; ms are also accepted).
test('formatChartMarketClosedReason includes the next opening when known', () => {
  assert.equal(formatChartMarketClosedReason('XAUUSD', null), 'Market is closed for XAUUSD');
  const fromSeconds = formatChartMarketClosedReason('XAUUSD', 1_800_000_000);
  assert.match(fromSeconds, /Market is closed for XAUUSD; next opening at /);
  assert.match(fromSeconds, new RegExp(String(new Date(1_800_000_000_000).getFullYear())));
  assert.equal(
    formatChartMarketClosedReason('XAUUSD', 1_800_000_000_000),
    fromSeconds,
  );
});

// Rule: an open SELL position on the chart symbol is detected (normalized
// symbol match); BUY positions and other symbols do not count.
test('hasOpenSellPositionForSymbol detects open SELL positions on the symbol', () => {
  assert.equal(hasOpenSellPositionForSymbol([{ symbol: 'XAUUSD', side: 'sell' }], 'XAUUSD'), true);
  assert.equal(hasOpenSellPositionForSymbol([{ symbol: 'xauusd', side: 'SELL' }], 'XAUUSD'), true);
  assert.equal(hasOpenSellPositionForSymbol([{ symbol: 'XAUUSD', side: 'buy' }], 'XAUUSD'), false);
  assert.equal(hasOpenSellPositionForSymbol([{ symbol: 'EURUSD', side: 'sell' }], 'XAUUSD'), false);
  assert.equal(hasOpenSellPositionForSymbol([], 'XAUUSD'), false);
  assert.equal(hasOpenSellPositionForSymbol(null, 'XAUUSD'), false);
  assert.equal(hasOpenSellPositionForSymbol(undefined, 'XAUUSD'), false);
});
