// =============================================================================
// FILE: quoteIntegritySource.test.ts
//
// Tests that the chart Buy and Sell buttons only trade on a fresh, correct price (quote) for the
// symbol on screen. A quote is the current bid (sell price) and ask (buy price). If the quote is
// old (stale), marked as degraded, or for another symbol, the buttons turn off.
//
// How it checks: it reads the trade buttons component, its trade handler, the availability helper
// and the web chart screen as plain text, and searches for the code that reads the live quote,
// decides if trading is allowed, and uses the current quote at the moment of the tap.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text. Paths start from the project folder.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Rule (phone app): the buttons follow the live quote of their symbol and turn off when trading is
// not allowed. At the moment of a tap the handler checks the newest quote again, and uses its ask
// for a buy and its bid for a sell. Users who are not logged in get the same off state.
test('native chart reactively disables Buy and Sell on the strict per-symbol quote policy', () => {
  // The three files of the trade buttons feature, read as text.
  const component = readSource(
    'src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx',
  );

  const handler = readSource(
    'src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts',
  );

  const availability = readSource(
    'src/features/chart/components/ChartTradeButtonsFeature/tradeAvailability.ts',
  );

  // The component listens to the live quote, decides if quote trading is allowed, passes that on,
  // and uses the display price helper for the button text.
  assert.match(
    component,
    /useExecutableQuote\(symbol, active, TRADE_BUTTON_QUOTE_COMMIT_INTERVAL_MS\)/,
  );

  assert.match(component, /getCurrentExecutableQuoteState/);
  assert.match(component, /resolveChartTradeQuoteAvailability\(\{/);
  assert.match(component, /quoteActionAllowed: quoteActionAvailability\.allowed/);
  assert.match(component, /getCurrentQuoteActionAvailability,/);
  assert.doesNotMatch(component, /quoteActionQuote:/);
  assert.match(component, /resolveChartTradeButtonDisplayQuote/);

  // A not-logged-in user is detected, but that alone no longer decides the off state: the buttons
  // are off when trading is blocked or the lot size is wrong.
  // Fresh public quotes may open the auth prompt; stale public quotes are no
  // longer exempted from the same disabled state as authenticated controls.
  assert.match(
    handler,
    /const isPublicDemoTradePrompt = useUserPreferences\([\s\S]*!state\.isLoggedIn/,
  );

  assert.match(component, /const tradeBlocked = chartTradeActionDisabled \|\| lotInvalid/);
  assert.match(
    component,
    /const tradeButtonDisabled = investorReadOnly \? !isCurrentChartSymbol : tradeBlocked && !\S*\(typeof effectiveMarketClosed[\s\S]*effectiveMarketClosed\)/,
  );
  assert.doesNotMatch(component, /tradeBlocked = isPublicDemoTradePrompt/);
  assert.doesNotMatch(handler, /chartTradeActionDisabled = isPublicDemoTradePrompt/);

  // Off when the symbol is not the chart's symbol or the quote is not allowed. A quote is not
  // allowed when it is marked stale, is too old, or is degraded. Off buttons get the disabled
  // look.
  assert.match(
    availability,
    /return !isCurrentChartSymbol \|\| !quoteActionAllowed \|\| isMarketClosed \|\| tradeOpen === false/,
  );
  assert.match(
    availability,
    /quote\.stale === true \|\| toReportedAgeMs\(quote\) > MARKET_QUOTE_STALE_AFTER_MS/,
  );

  assert.match(availability, /quote\.degraded === true/);
  assert.match(component, /tradeButtonVisuallyDisabled && baseStyles\.chartTradeActionButtonDisabled/);

  // At tap time the handler reads the newest quote check. There is no trade queue any more.
  // Every immediate dispatch is authorized from the current per-symbol cache.
  assert.match(handler, /currentQuoteActionAvailabilityRef\.current\(\)/);
  assert.doesNotMatch(handler, /tradeQueueRef|processNextQueuedTrade/);

  // If the newest check fails, the tap stops before reading the lot size. Otherwise buy uses the
  // ask and sell uses the bid from that same check.
  assert.match(
    handler,
    /const currentQuoteAvailability = resolveCurrentQuoteActionAvailability\(\);[\s\S]*if \(!currentQuoteAvailability\.allowed\)[\s\S]*const volume = Number\(lotSize\)/,
  );

  assert.match(
    handler,
    /entryPrice: action\.side === 'buy'[\s\S]*currentQuoteAvailability\.ask[\s\S]*currentQuoteAvailability\.bid/,
  );

  // A tap does not open the order ticket screen. The off state uses the symbol, one-click and
  // quote checks, and the busy look follows the side being sent.
  assert.doesNotMatch(handler, /showOrderTicketLaunch|scheduleOrderTicketLaunchNavigation/);
  assert.match(
    handler,
    /resolveChartTradeActionDisabled\(\{[\s\S]*isCurrentChartSymbol,[\s\S]*oneClickAccepted: true,[\s\S]*quoteActionAllowed,/,
  );

  assert.match(
    handler,
    /isChartTradeActionVisuallyLocked = \(side: TradeSide\) => isChartTradeActionBusy\(side\)/,
  );
});

// Rule (web version): the quick trade buttons use the same live quote check, are off when trading
// is not allowed, read the newest quote again after the login prompt, and never use chart candle
// prices.
test('web chart quick trades use the same strict current quote without candle fallback', () => {
  const source = readSource('src/features/chart/ChartScreen.web.tsx');

  // Cut out the trade buttons part of the web chart screen.
  const start = source.indexOf('const LiveTradeButtons');
  const end = source.indexOf('// Micro-component:', start + 1);
  const tradeButtons = source.slice(start, end === -1 ? undefined : end);

  assert.match(tradeButtons, /useExecutableQuote\(symbol, active, 16\)/);
  assert.match(tradeButtons, /getCurrentExecutableQuoteState/);
  assert.match(tradeButtons, /resolveChartTradeQuoteAvailability\(\{/);
  assert.match(
    tradeButtons,
    /const currentQuote = getCurrentExecutableQuoteState\(\)/,
  );

  assert.match(
    tradeButtons,
    /const isPublicDemoTradePrompt = useUserPreferences\([\s\S]*!state\.isLoggedIn/,
  );

  assert.match(
    tradeButtons,
    /const quoteActionAvailability = marketClosed\s*\? \{ \.\.\.rawQuoteActionAvailability, allowed: true \}/,
  );
  assert.match(
    tradeButtons,
    /disabled=\{!quoteActionAvailability\.allowed\}/,
  );
  assert.match(tradeButtons, /if \(marketClosed\) \{[\s\S]*Alert\.alert\('Market Closed', marketClosedMessage\)/);

  assert.match(
    tradeButtons,
    /requestOrrnnDemoTradeAuth\(\{[\s\S]*side,[\s\S]*\}\)[\s\S]*const currentQuote = getCurrentExecutableQuoteState\(\)/,
  );

  assert.doesNotMatch(tradeButtons, /latestTick|latestClose|\.close/);
});
