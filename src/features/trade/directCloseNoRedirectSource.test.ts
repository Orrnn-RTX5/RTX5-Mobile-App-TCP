// ============================================================================
// FILE: src/features/trade/directCloseNoRedirectSource.test.ts
// ============================================================================
//
// Verifies that closing a single trade (swipe drawer OR position menu) AND
// bulk closing (Close All, Close Profitable / in Profit, Close Losing / in
// Loss, Close Buy, Close Sell) execute directly in-place on the Trade screen
// with ZERO redirect to ClosePositionScreen or BulkOperationScreen, while
// enforcing every demo-auth, investor read-only, live-quote, and session guard.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('TradeScreen closes single and bulk positions directly in-place without redirecting screens', () => {
  const tradeScreen = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  const rowSource = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');

  // 1. Bulk options (`Close All`, `Close Profitable`, `Close Losing`, `Close Buy`, `Close Sell`)
  //    run `closeBulkPositionsImmediately` directly instead of pushing `/trade/bulk`.
  assert.match(tradeScreen, /import \{ closeBulkPositionsImmediately, closePositionImmediately \} from '\.\.\/closePositionFlow'/);
  assert.match(
    tradeScreen,
    /const navigateToBulkMode = useCallback\(\(mode: 'all' \| 'profitable' \| 'losing' \| 'buy' \| 'sell'\) => \{[\s\S]*hideTradeActionSheet\(\)[\s\S]*closeBulkPositionsImmediately\(mode,/,
  );
  assert.doesNotMatch(tradeScreen, /router\.push\(\{\s*pathname:\s*'\/trade\/bulk'/);

  // 2. Single-position sheet `Close position` closes directly via `closePositionImmediately`
  //    without opening `ClosePositionScreen`.
  assert.match(
    tradeScreen,
    /label: t\('Close position'\)[\s\S]*hideTradeActionSheet\(\)[\s\S]*closePositionImmediately\(item, \{[\s\S]*quote: getLatestLiveSymbolQuote\(item\.symbol\)/,
  );
  assert.doesNotMatch(tradeScreen, /showTradePositionAction\('close'/);

  // 3. Swipe drawer close action continues closing directly via memoized ref callback without screen redirect.
  const handleOverlayCloseStart = rowSource.indexOf('const handleOverlayClose = useCallback');
  const handleOverlayModifyStart = rowSource.indexOf('const handleOverlayModify = useCallback', handleOverlayCloseStart);
  assert.notEqual(handleOverlayCloseStart, -1);
  assert.notEqual(handleOverlayModifyStart, -1);
  const handleOverlayCloseSource = rowSource.slice(handleOverlayCloseStart, handleOverlayModifyStart);

  assert.match(
    rowSource,
    /const overlayActionCtxRef = useRef\(\{[\s\S]*runOverlayAction,[\s\S]*item,[\s\S]*liveQuote,[\s\S]*tradingLogin,/,
  );
  assert.match(
    handleOverlayCloseSource,
    /const ctx = overlayActionCtxRef\.current;[\s\S]*ctx\.runOverlayAction\(\(\) => closePositionImmediately\(ctx\.item, \{[\s\S]*quote: ctx\.liveQuote,[\s\S]*resolvedLogin: ctx\.tradingLogin,/,
  );
  assert.doesNotMatch(handleOverlayCloseSource, /router\.(?:navigate|push)|navigateToOrderTicket|showTradePositionAction/);
  assert.match(rowSource, /<OverlayActions[\s\S]*onClose=\{handleOverlayClose\}/);
  assert.doesNotMatch(rowSource, /showTradePositionAction\('close'/);
});

test('closeBulkPositionsImmediately enforces auth, investor, live-quote, and session fencing before closing', () => {
  const flowSource = readSource('src/features/trade/closePositionFlow.ts');
  const bulkStart = flowSource.indexOf('export function closeBulkPositionsImmediately');
  assert.notEqual(bulkStart, -1);
  const bulkBody = flowSource.slice(bulkStart);

  assert.match(
    flowSource,
    /const evaluateCloseQuoteAvailability =[\s\S]*resolveClosePositionQuoteAvailability\(quote, now\)[\s\S]*resolveSessionQuoteActionAvailability\(quote, now\)/,
    'bulk close quote validation helper must delegate to close quote availability checks',
  );

  const authIndex = bulkBody.indexOf('requestOrrnnDemoTradeAuth(');
  const investorIndex = bulkBody.indexOf('blockInvestorTradeAction(');
  const filterIndex = bulkBody.indexOf('filterPositionsForBulk(');
  const quoteIndex = bulkBody.indexOf('evaluateCloseQuoteAvailability(');
  const optimisticIndex = bulkBody.indexOf('beginOptimisticCloseBatch(');
  const runBulkIndex = bulkBody.indexOf('runBulkClose(');
  const closeApiIndex = bulkBody.indexOf('positionsApi.closePosition(');

  assert.ok(authIndex > -1, 'must check demo auth gate');
  assert.ok(investorIndex > authIndex, 'must block investor read-only accounts');
  assert.ok(filterIndex > investorIndex, 'must filter matching positions with live quotes');
  assert.ok(quoteIndex > filterIndex, 'must validate fresh executable quotes for every affected symbol');
  assert.ok(optimisticIndex > quoteIndex, 'must optimistically close only after all guards pass');
  assert.ok(runBulkIndex > optimisticIndex, 'must delegate to sequential non-retrying runBulkClose');
  assert.ok(closeApiIndex > runBulkIndex, 'must close each ticket via positionsApi.closePosition');

  assert.match(bulkBody, /StaleBrokerSessionError/);
  assert.match(bulkBody, /rollbackOptimisticClose/);
  assert.match(bulkBody, /finishOptimisticClose/);
  assert.match(bulkBody, /resolveBulkCloseFeedback/);
});
