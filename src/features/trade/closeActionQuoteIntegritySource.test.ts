// ============================================================================
// FILE: src/features/trade/closeActionQuoteIntegritySource.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Source-contract tests protecting live quote and session safety across all
//   position-closing paths (single close, bulk close, quick swipe-close, and
//   disabled Close By). Ensures positions can only close with a fresh, live
//   executable quote and never submit a ticket belonging to an old account.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (path: string): string =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify single-position close checks live executable quote availability both in UI state and on tap
test('single-position close disables and rechecks against an exact executable quote', () => {
  const closePosition = readSource('src/features/trade/ClosePositionScreen.tsx');

  assert.match(closePosition, /useExecutableQuote\(/);
  assert.match(closePosition, /resolveClosePositionQuoteAvailability\(executableQuote/);
  assert.match(closePosition, /const currentQuoteAvailability = getCurrentCloseAvailability\(\)/);
  assert.match(closePosition, /quoteActionBlockMessage\(currentQuoteAvailability\)/);
  assert.match(closePosition, /!quoteAvailability\.allowed/);
  assert.match(closePosition, /quoteActionBlockMessage\(quoteAvailability\)/);
});

// Verify live Close By checks executable quote availability, calls positionsApi.closeBy/closeByMultiple, and opens only from Trade sheet
test('live Close By checks live executable quote availability and delegates through Trade action sheet', () => {
  const closeBy = readSource('src/features/trade/CloseByScreen.tsx');
  const tradeScreen = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');

  assert.match(closeBy, /useExecutableQuote\(/);
  assert.match(closeBy, /resolveClosePositionQuoteAvailability\(executableQuote/);
  assert.match(closeBy, /const currentQuoteAvailability = getCurrentCloseByAvailability\(\)/);
  assert.match(closeBy, /quoteActionBlockMessage\(currentQuoteAvailability\)/);
  assert.match(closeBy, /positionsApi\.closeBy\(/);
  assert.match(closeBy, /positionsApi\.closeByMultiple\(/);
  assert.match(tradeScreen, /showTradePositionAction\('close-by', item\.id\)/);
});

// Verify Bulk Close subscribes to live quotes for every affected symbol and blocks if any quote is stale
test('bulk close subscribes every affected symbol and blocks if any live quote is not executable', () => {
  const source = readSource('src/features/trade/BulkOperationScreen.tsx');

  assert.match(source, /const affectedSymbols = useMemo\(/);
  assert.match(
    source,
    /useLiveSymbolQuotes\(\s*affectedSymbols,\s*isScreenFocused &&(?:\s*appForeground\s*&&)?\s*affectedSymbols\.length > 0,\s*0,\s*\)/,
  );

  assert.match(source, /for \(const position of affectedPositions\)/);
  assert.match(source, /resolveClosePositionQuoteAvailability\(quotes\[position\.symbol\], now\)/);
  assert.match(source, /const currentQuoteBlock = resolveBulkQuoteBlock\(\)/);
  assert.match(source, /quoteActionBlockMessage\(bulkQuoteBlock\)/);
  assert.match(source, /Boolean\(bulkQuoteBlock\)/);
});

// Verify one-tap row quick-close forwards its live quote and revalidates it before sending the close request
test('row quick-close passes its current quote and validates it again inside the flow', () => {
  const flow = readSource('src/features/trade/closePositionFlow.ts');
  const row = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');

  assert.match(flow, /quote: ExecutableQuoteInput \| null \| undefined/);
  assert.match(flow, /resolveClosePositionQuoteAvailability\(quote, now\)/);
  assert.match(flow, /evaluateCloseQuoteAvailability\(effectiveQuote, Date\.now\(\)\)/);
  assert.match(flow, /quoteActionBlockMessage\(quoteAvailability\)/);
  assert.match(
    row,
    /const overlayActionCtxRef\s*=\s*useRef\(\{[^}]*\bitem,[^}]*\bliveQuote,[^}]*\btradingLogin,[^}]*\}\)/,
  );
  assert.match(
    row,
    /overlayActionCtxRef\.current\s*=\s*\{[^}]*\bitem,[^}]*\bliveQuote,[^}]*\btradingLogin,[^}]*\}/,
  );
  assert.match(
    row,
    /const handleOverlayClose\s*=\s*useCallback\(\(\)\s*=>\s*\{\s*const ctx\s*=\s*overlayActionCtxRef\.current;[^}]*closePositionImmediately\(ctx\.item,\s*\{[^}]*quote:\s*ctx\.liveQuote,[^}]*resolvedLogin:\s*ctx\.tradingLogin,?[^}]*\}\)/,
  );
});

// Verify a mounted ClosePositionScreen verifies session namespace and login match before calling the close API
test('retained single-position close cannot submit an old ticket through a new session', () => {
  const source = readSource('src/features/trade/ClosePositionScreen.tsx');
  const handler = source.slice(
    source.indexOf('const handleClosePosition'),
    source.indexOf('// Hosted inactive layers'),
  );

  assert.match(source, /type ScopedStablePosition/);
  assert.match(source, /useSyncExternalStore\(/);
  assert.match(source, /subscribeActiveBrokerSession/);
  assert.match(source, /current\.cacheNamespace !== activeCacheNamespace/);
  assert.match(handler, /positionCacheNamespace !== actionProvenance\.cacheNamespace/);
  assert.match(handler, /resolvedLogin !== actionProvenance\.identity\.accountLogin/);
  assert.ok(
    handler.indexOf('positionCacheNamespace !== actionProvenance.cacheNamespace')
      < handler.indexOf('positionsApi.closePosition(ticketId)'),
  );
});
