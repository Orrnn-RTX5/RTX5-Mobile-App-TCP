// =============================================================================
// FILE: quotesActionSheetPressState.test.ts
//
// What this test file protects:
// How tapping a symbol on the Quotes screen feels and works. A tap (or long press) on a row opens
// a menu sheet (New Order, Chart, Properties, Market Statistics, view mode, Hide). The sheet must
// open at once on a confirmed tap, must not open when the user was really scrolling, must pause
// live price work while it opens, and the menu choices must open their screens quickly. It also
// covers the Properties (symbol details) and Market Statistics screens: they first show a light
// "shell" and then the full screen, and show real point, leverage and swap values.
//
// Trading words: a symbol is an instrument such as EURUSD; leverage is how much bigger a trade can
// be than the money put in (shown as 1:100); swap is the overnight fee or credit; a point is the
// smallest price step.
//
// How it checks: it reads the source of the Quotes screen, the Quotes symbol sheet, the symbol
// details screen and the Market Statistics screen as text. It cuts out the relevant functions and
// checks for the expected code pieces in the expected order, and for the absence of older or
// forbidden ones.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Small helpers that read each screen's source file as text.
const readQuotesSource = () =>
  readFileSync(resolve(process.cwd(), 'src/features/quotes/QuotesScreen.tsx'), 'utf8');

const readQuotesSymbolActionSheetSource = () =>
  readFileSync(resolve(process.cwd(), 'src/features/quotes/QuotesSymbolActionSheet.tsx'), 'utf8');

const readSymbolDetailsSource = () =>
  readFileSync(resolve(process.cwd(), 'src/features/quotes/SymbolDetailsScreen/SymbolDetailsScreen.tsx'), 'utf8');

const readMarketStatisticsSource = () =>
  readFileSync(resolve(process.cwd(), 'src/features/quotes/MarketStatisticsScreen/MarketStatisticsScreen.tsx'), 'utf8');

// The Quotes symbol sheet uses its own private sheet (not the app's shared one), opens in the same
// moment as a confirmed tap, and handles press, move, cancel and close correctly.
test('quote symbol action sheets stay Quotes-private and open synchronously on confirmed taps', () => {
  const source = readQuotesSource();
  const dedicatedSheetSource = readQuotesSymbolActionSheetSource();

  // The code of one quote row, from its start up to the edit-row component.
  const quoteCardSource = source.slice(
    source.indexOf('const QuoteCard = React.memo'),
    source.indexOf('function EditQuoteRow'),
  );

  // Quotes uses the timed fast action helper and the private sheet's show/hide functions.
  assert.match(source, /import \{ runImmediateAction \} from '\.\.\/\.\.\/utils\/actionLatency'/);
  assert.match(
    source,
    /import \{[\s\S]*hideQuotesSymbolActionSheet,[\s\S]*presentQuotesSymbolActionSheet,[\s\S]*type QuotesSymbolActionSheetConfig,[\s\S]*\} from '\.\/QuotesSymbolActionSheet'/,
  );

  // The private sheet exports its own config type, show and hide functions and its host, and
  // follows a small store.
  assert.match(dedicatedSheetSource, /export type QuotesSymbolActionSheetConfig/);
  assert.match(dedicatedSheetSource, /export (?:const|function) presentQuotesSymbolActionSheet/);
  assert.match(dedicatedSheetSource, /export (?:const|function) hideQuotesSymbolActionSheet/);
  assert.match(dedicatedSheetSource, /export const QuotesSymbolActionSheetHost = memo/);
  assert.match(dedicatedSheetSource, /useSyncExternalStore\(subscribe, getSnapshot, getSnapshot\)/);

  // When the sheet is closed, a fully transparent cover blocks any leftover sheet pixels; showing
  // publishes the rows at once; and it does not use the shared sheet or the shared UI store.
  assert.match(
    dedicatedSheetSource,
    /<View[\s\S]*style=\{\[localStyles\.host, current\.visible \? null : localStyles\.hiddenHost\]\}[\s\S]*<Reanimated\.View[\s\S]*style=\{\[localStyles\.animatedHost, hostStyle\]\}/,
    'a React-owned parent must block stale UI-thread sheet/backdrop pixels after logical close',
  );

  assert.match(
    dedicatedSheetSource,
    /hiddenHost:\s*\{[\s\S]*opacity: 0/,
    'the closed host barrier must be fully transparent',
  );

  assert.match(
    dedicatedSheetSource,
    /function presentQuotesSymbolActionSheet[\s\S]*publishSnapshot\(\{[\s\S]*config,[\s\S]*revision: snapshot\.revision \+ 1,[\s\S]*visible: true/,
    'the presenter must publish the requested rows synchronously',
  );

  assert.doesNotMatch(
    dedicatedSheetSource,
    /from ['"][^'"]*ui\/components\/ActionSheet(?:\/index)?['"]|from ['"][^'"]*state\/uiState['"]|<ActionSheet\b/,
    'the Quotes symbol sheet must not render through the shared ActionSheet or UI store',
  );

  // Rows can turn off their pressed look, and rows do not fire on touch-down (a tap is only
  // confirmed on release, so scrolling does not open the sheet).
  assert.match(source, /suppressPressFeedback = false/);
  assert.match(source, /suppressPressFeedback\?: boolean;/);
  assert.match(source, /pressed && !suppressPressFeedback && sc\.cardPressed/);
  assert.doesNotMatch(quoteCardSource, /activateOnPressIn/);
  assert.doesNotMatch(quoteCardSource, /activateOnTouchStart/);

  // Each row passes press-in, press-out, move, tap and long-press on to the screen, together with
  // its symbol.
  assert.match(
    source,
    /<QuoteCard[\s\S]*onPressIn=\{handleSymbolPressIn\}[\s\S]*onPressOut=\{handleSymbolPressOut\}[\s\S]*onTouchMove=\{handleSymbolPressMove\}[\s\S]*onPress=\{handleSymbolTap\}[\s\S]*suppressPressFeedback[\s\S]*onLongPress=\{handleSymbolLongPress\}/,
  );

  assert.match(quoteCardSource, /const handlePress = useCallback\(\(event: GestureResponderEvent\) => onPress\?\.\(symbol, event\)/);
  assert.match(quoteCardSource, /const handlePressIn = useCallback\(\(event: GestureResponderEvent\) => onPressIn\?\.\(symbol, event\)/);
  assert.match(quoteCardSource, /const handlePressOut = useCallback\(\(\) => onPressOut\?\.\(symbol\)/);
  assert.doesNotMatch(source, /onPressIn=\{\(\) => handleSymbolTap\(sym\)\}/);

  // Find the prepared tap menus, the prepared long-press menus and the tap handler in the source.
  const tapConfigsStart = source.indexOf('const quoteTapActionSheetConfigs = useMemo');
  const longPressConfigsStart = source.indexOf('const quoteLongPressActionSheetConfigs = useMemo');
  const tapHandlerStart = source.indexOf('const handleSymbolTap = useCallback');
  assert.notEqual(tapConfigsStart, -1);
  assert.notEqual(longPressConfigsStart, -1);
  assert.notEqual(tapHandlerStart, -1);

  const tapConfigSource = source.slice(tapConfigsStart, longPressConfigsStart);
  const longPressConfigSource = source.slice(longPressConfigsStart, tapHandlerStart);

  // One menu per symbol is built in advance, with the symbol's description, and closing it calls
  // the shared close handler. The private sheet decides its own look and motion.
  assert.match(tapConfigSource, /new Map<string, QuotesSymbolActionSheetConfig>\(\)/);
  assert.match(tapConfigSource, /quoteSymbols\.forEach\(\(sym\) => \{/);
  assert.match(tapConfigSource, /describeMarketSymbol\(sym\)/);
  assert.match(tapConfigSource, /onClose: handleQuotesSymbolSheetClosed/);
  assert.doesNotMatch(
    tapConfigSource,
    /presentation:|detent:|instantOpen:|entryMotion:|runActionAfterClose:/,
    'the dedicated sheet owns its presentation and motion contract',
  );

  assert.match(longPressConfigSource, /new Map<string, QuotesSymbolActionSheetConfig>\(\)/);
  assert.match(longPressConfigSource, /quoteSymbols\.forEach\(\(sym\) => \{/);
  assert.match(longPressConfigSource, /title: fmt\.symbol\(sym\)/);
  assert.match(longPressConfigSource, /onClose: handleQuotesSymbolSheetClosed/);

  // Quotes never uses the shared retained sheet functions.
  assert.doesNotMatch(
    source,
    /showQuotesActionSheet|preloadQuotesActionSheet|hideQuotesActionSheet|showScopedActionSheet|preloadScopedActionSheet|\bActionSheetConfig\b|ensureQuoteSheetConfigMounted|scheduleQuoteSheetConfigPaint|parkRetainedActionSheetHostForConfigSwap/,
    'Quotes must not publish symbol sheets through the shared retained host',
  );

  // Live price updates are paused while the sheet opens (15 seconds at most), and screen
  // preparation waits 300 ms.
  assert.match(source, /type QuoteSheetOptionOptions = \{[\s\S]*routeChange\?: boolean;[\s\S]*\}/);
  assert.doesNotMatch(source, /quoteSheetRouteActionPending|setQuoteSheetRouteActionPending/);
  assert.match(source, /pauseLiveQuoteSnapshotNotifications/);
  assert.match(source, /const quoteSheetFeedPauseReleaseRef = useRef<\(\(\) => void\) \| null>\(null\)/);
  assert.match(source, /const QUOTE_SHEET_OPEN_FEED_PAUSE_MS = 15_000/);
  assert.match(source, /const QUOTE_SHEET_DESTINATION_PREP_DELAY_MS = 300/);
  assert.doesNotMatch(source, /quotesSheetVisible/);

  // Which parts of the live price feed are on, and that rows get live updates only when visible.
  assert.match(source, /const quoteCatalogActive = quoteRouteActive/);
  assert.match(source, /const quoteWatchlistActive = quoteCatalogActive && isLoggedIn/);
  assert.match(source, /const quoteRestFallbackActive = quoteCatalogActive/);
  assert.match(source, /useWatchlistLiveQuotes\(quoteFeedSymbols, quoteStickyFeedActive, \{[\s\S]*restFallbackActive: quoteRestFallbackActive,[\s\S]*\}\)/);
  assert.match(source, /liveUpdatesActive=\{isQuoteRowLive\(quoteStickyFeedActive, sym, index, visibleQuoteSymbols\)\}/);
  assert.match(source, /<QuotesPingControl[\s\S]*active=\{isScreenFocused\}/);

  // Pausing the feed also delays any reconnect of the price connection.
  assert.match(source, /const pauseQuoteSheetFeed = useCallback\(\(durationMs = QUOTE_SHEET_OPEN_FEED_PAUSE_MS\) => \{/);
  assert.match(source, /quotesWsService\.deferReconnectForInteraction\?\.\(durationMs\)/);

  // A finger moving more than 10 points cancels the tap, and a release is checked 160 ms later.
  // The distance is measured as a straight line.
  assert.match(source, /QUOTE_SHEET_PRESS_CANCEL_MOVE_PX = 10/);
  assert.match(source, /QUOTE_SHEET_PRESS_OUT_CANCEL_DELAY_MS = 160/);
  assert.match(source, /const hasQuoteSheetPressMovedBeyondThreshold = [\s\S]*dx \* dx \+ dy \* dy[\s\S]*QUOTE_SHEET_PRESS_CANCEL_MOVE_PX \* QUOTE_SHEET_PRESS_CANCEL_MOVE_PX/);

  // Quotes does not depend on the chart screen's preview helpers.
  assert.doesNotMatch(
    source,
    /requestRetainedActionSheetPreview|commitRetainedActionSheetPreview|cancelRetainedActionSheetPreview|scheduleAfterFirstFrame|parkRetainedActionSheetHostForConfigSwap/,
    'Quotes must not depend on Chart/retained-preview reveal ownership',
  );

  // Press-in only records where the finger went down and pauses the feed; it must never show the
  // sheet.
  const pressInStart = source.indexOf('const handleSymbolPressIn = useCallback');
  const pressMoveStart = source.indexOf('const handleSymbolPressMove = useCallback');
  const pressInSource = source.slice(pressInStart, pressMoveStart);
  assert.notEqual(pressInStart, -1);
  assert.notEqual(pressMoveStart, -1);
  assert.match(
    pressInSource,
    /start: getQuoteSheetPressPoint\(event\)[\s\S]*accepted: false[\s\S]*cancelled: false[\s\S]*pauseQuoteSheetFeed\(\)/,
    'press-in records only gesture state and pauses feed work',
  );

  assert.doesNotMatch(
    pressInSource,
    /presentQuotesSymbolActionSheet|openQuotesSymbolSheet|showActionSheet|preloadActionSheet/,
    'press-in must not publish sheet state before React confirms onPress',
  );

  // Moving too far, or releasing without a tap, cancels the press after the short delay.
  assert.match(source, /const handleSymbolPressMove = useCallback[\s\S]*hasQuoteSheetPressMovedBeyondThreshold[\s\S]*cancelSymbolSheetPreview\(gesture\.sequence\)/);
  assert.match(source, /const handleSymbolPressOut = useCallback[\s\S]*setTimeout\(\(\) => \{[\s\S]*cancelSymbolSheetPreview\(sequence\);[\s\S]*\}, QUOTE_SHEET_PRESS_OUT_CANCEL_DELAY_MS\)/);
  assert.doesNotMatch(source, /const armQuoteSheetRetainedPreview|retainedPreviewRevision/);

  // Cancelling clears the press and resumes the feed; starting to scroll the list also cancels.
  assert.match(
    source,
    /const cancelSymbolSheetPreview = useCallback[\s\S]*gesture\.cancelled = true;[\s\S]*gesture\.start = null;[\s\S]*releaseQuoteSheetFeedPause\(\)/,
    'drag and cancelled presses must release the temporary feed pause',
  );

  assert.match(source, /onScrollBeginDrag=\{\(\) => cancelSymbolSheetPreview\(\)\}/);
  assert.match(source, /onMomentumScrollBegin=\{\(\) => cancelSymbolSheetPreview\(\)\}/);

  // Resuming the feed lets the price connection reconnect again, also when the screen comes back
  // into focus.
  assert.match(source, /const releaseQuoteSheetFeedPause = useCallback\(\(\) => \{/);
  assert.match(source, /quotesWsService\.resumeReconnectAfterInteraction\?\.\(\)/);
  assert.match(source, /if \(isScreenFocused\) \{[\s\S]*releaseQuoteSheetFeedPause\(\);/);

  // Old state flags and old double-frame delays must not come back.
  assert.doesNotMatch(source, /quotesActionSheetOpen|quoteSheetTouchPending|quoteSheetInteractionBusy|quoteVisibleFeedActive/);
  assert.doesNotMatch(source, /scheduleQuoteSheetOptionAction/);
  assert.doesNotMatch(source, /requestAnimationFrame\([\s\S]*requestAnimationFrame\([\s\S]*setTimeout\(action, 0\)/);

  // Running a menu choice pauses the feed (longer when it changes screen), runs the choice, and
  // then resets the "close was expected" flag.
  assert.match(
    source,
    /const runQuoteSheetOption = useCallback\(\(action: \(\) => void, options\?: QuoteSheetOptionOptions\) => \{[\s\S]*options\?\.routeChange === true[\s\S]*pauseQuoteSheetFeed\(routeChange \? QUOTE_SHEET_ROUTE_FEED_PAUSE_MS : QUOTE_SHEET_OPTION_FEED_PAUSE_MS\);[\s\S]*quoteSheetOptionCloseExpectedRef\.current = true;[\s\S]*try \{[\s\S]*action\(\);[\s\S]*finally \{[\s\S]*setTimeout\(\(\) => \{[\s\S]*quoteSheetOptionCloseExpectedRef\.current = false;/,
  );

  // The menu choices react on press-in. The old "Depth of Market" choice is gone. All 3 quote info
  // screens (Quote Details, Market Statistics, Properties) and both view modes are listed.
  assert.match(tapConfigSource, /label: t\('New Order'\),[\s\S]*activateOnPressIn: true/);
  assert.match(tapConfigSource, /label: t\('Chart'\),[\s\S]*activateOnPressIn: true/);
  assert.match(tapConfigSource, /label: t\('Quote Details'\),[\s\S]*activateOnPressIn: true/);
  assert.match(tapConfigSource, /label: t\('Market Statistics'\),[\s\S]*activateOnPressIn: true/);
  assert.match(tapConfigSource, /label: t\('Properties'\),[\s\S]*activateOnPressIn: true/);

  // Depth of Market was a disabled, dead option backed by hardcoded data — removed.
  assert.doesNotMatch(tapConfigSource, /Depth Of Market/);

  // Both view modes are listed; the active one is marked `selected` so the
  // dedicated Quotes sheet renders it disabled. viewMode === 'table' is the simple view.
  assert.match(tapConfigSource, /label: t\('Simple view mode'\),[\s\S]*selected: quoteViewMode === 'table'[\s\S]*label: t\('Advanced view mode'\),[\s\S]*selected: quoteViewMode === 'list'/);

  // The long-press menu has Properties (dedicated contract specification) and a red "Hide" choice;
  // the tap menu choices open the right screens for the symbol.
  assert.match(longPressConfigSource, /label: t\('Properties'\), activateOnPressIn: true, onPress: \(\) => openPropertiesForSymbol\(sym\)/);
  assert.match(longPressConfigSource, /label: t\('Hide'\),[\s\S]*danger: true/);
  assert.match(tapConfigSource, /label: t\('New Order'\),[\s\S]*onPress: \(\) => openOrderTicketForSymbol\(sym\)/);

  // The Chart option still uses the retained fast-tab path, but it must commit
  // the target symbol before revealing that retained scene.
  assert.match(tapConfigSource, /label: t\('Chart'\),[\s\S]*onPress: \(\) => openChartTabForSymbol\(sym\)/);
  assert.match(tapConfigSource, /label: t\('Quote Details'\),[\s\S]*onPress: \(\) => goDetail\(sym\)/);
  assert.match(tapConfigSource, /label: t\('Market Statistics'\),[\s\S]*onPress: \(\) => openMarketStatisticsForSymbol\(sym\)/);
  assert.match(tapConfigSource, /label: t\('Properties'\),[\s\S]*onPress: \(\) => openPropertiesForSymbol\(sym\)/);

  // Quote Details, Properties, and Market Statistics: prepare the shell, show it, then move to the
  // real page after a frame (and hide the shell if moving fails).
  assert.match(
    source,
    /const openQuoteInfoForSymbol = useCallback\([\s\S]*prepareQuoteInfoLaunch\(sym\);[\s\S]*showQuoteInfoLaunch\(destination, sym\);[\s\S]*scheduleQuoteInfoLaunchNavigation\(launchRevision, \(\) => \{[\s\S]*pathname: '\/quotes\/details'[\s\S]*pathname: '\/quotes\/properties'[\s\S]*pathname: '\/quotes\/market-statistics'[\s\S]*hideQuoteInfoLaunch\(launchRevision\)[\s\S]*\}, \{ routeChange: true \}\);/,
  );

  // New Order: show the order ticket shell first, then open the order ticket page for the symbol.
  assert.match(
    source,
    /const openOrderTicketForSymbol = useCallback\(\(sym: string\) => \{[\s\S]*runQuoteSheetOption\(\(\) => \{[\s\S]*prepareOrderTicketLaunch\(sym, 'quotes'\);[\s\S]*const launchRevision = showOrderTicketLaunch\(sym, 'quotes'\);[\s\S]*scheduleOrderTicketLaunchNavigation\(launchRevision, \(\) => \{[\s\S]*router\.push\(\{ pathname: '\/trade\/order-ticket', params: \{ symbol: sym, origin: 'quotes' \} \}\);[\s\S]*\}, \{ routeChange: true \}\);/,
  );

  // Chart: switch the chart to the symbol and start loading its history first, then show the chart
  // tab, so the old symbol's chart is never seen.
  assert.match(
    source,
    /const openChartTabForSymbol = useCallback\(\(sym: string\) => \{[\s\S]*const chartTimeframe = prepareChartSymbol\((?:sym|targetSymbol)\);[\s\S]*prefetchChartSelectionHistory\((?:sym|targetSymbol), chartTimeframe\);[\s\S]*const revealRequestedChart = \(\) => \{[\s\S]*const visualRevision = showFastTabVisual\('chart'\);[\s\S]*navigateMountedSidebarTab\('\/chart'\)[\s\S]*router\.push\('\/\(tabs\)\/chart'\)[\s\S]*scheduleQuoteSheetVisualBoundary\(revealRequestedChart\);[\s\S]*\}, \{ routeChange: true \}\);/,
    'the previous-symbol Chart surface must stay hidden until the target symbol reaches the retained tree',
  );

  // The tap handler looks up the ready menu, ignores taps that moved too far, accepts the tap and
  // opens the menu.
  assert.match(
    source,
    /const handleSymbolTap = useCallback[\s\S]*quoteTapActionSheetConfigs\.get\(sym\)[\s\S]*hasQuoteSheetPressMovedBeyondThreshold[\s\S]*gesture\.accepted = true[\s\S]*openQuotesSymbolSheet\(\s*config,\s*'quotes\.symbolSheet\.tap\.open',\s*sym,/,
  );

  // The function that opens the sheet: it must check that this is still the same accepted, not
  // cancelled press for the same symbol, show the sheet at once, and leave all slower work
  // (timers, frames, loading data, page changes) for later.
  const openerStart = source.indexOf('const openQuotesSymbolSheet = useCallback');
  const openerEnd = source.indexOf('const clearQuoteSheetPressOutTimer', openerStart);
  const openerSource = source.slice(openerStart, openerEnd);
  assert.notEqual(openerStart, -1);
  assert.notEqual(openerEnd, -1);
  assert.match(
    openerSource,
    /currentGestureIsAccepted[\s\S]*runImmediateAction\(actionName, \(\) => \{[\s\S]*presentQuotesSymbolActionSheet\(config\);[\s\S]*prepareSymbolDestinationShellsAfterSheetSettle\(\s*sym,\s*actionName === 'quotes\.symbolSheet\.tap\.open',\s*\)/,
    'the accepted config must publish synchronously through the dedicated Quotes presenter',
  );

  assert.doesNotMatch(
    openerSource,
    /requestAnimationFrame|setTimeout|scheduleQuoteSheetVisualBoundary|prefetchChartSelectionHistory|preload|ensure|parkRetained/,
    'the sheet-open callback must not wait for a frame, timer, preload, or query/cache work',
  );

  assert.match(
    openerSource,
    /currentGesture\.sequence === gestureSequence[\s\S]*currentGesture\.symbol === sym[\s\S]*currentGesture\.accepted[\s\S]*!currentGesture\.cancelled/,
    'a delayed stale gesture must never open over a newer row interaction',
  );

  // The later preparation of the next screens waits one frame plus 300 ms, can be cancelled, and
  // only then loads chart history and prepares the order ticket and info shells.
  const preparationStart = source.indexOf('const prepareSymbolDestinationShellsAfterSheetSettle');
  const preparationEnd = source.indexOf('const openQuotesSymbolSheet', preparationStart);
  const preparationSource = source.slice(preparationStart, preparationEnd);
  assert.match(
    preparationSource,
    /prefetchChartHistory: boolean[\s\S]*cancelPendingQuoteSheetDestinationPreparation\(\)[\s\S]*const startSettleDelay[\s\S]*setTimeout\(\s*prepareDestinationShells,\s*QUOTE_SHEET_DESTINATION_PREP_DELAY_MS[\s\S]*requestAnimationFrame\(startSettleDelay\)/,
    'destination preparation must wait until one paint plus the local settle delay',
  );

  assert.match(
    preparationSource,
    /if \(prefetchChartHistory\) \{[\s\S]*prefetchChartSelectionHistory\((?:sym|targetSymbol), chartTimeframe\)[\s\S]*prepareOrderTicketLaunch\(sym, 'quotes'\);[\s\S]*prepareQuoteInfoLaunch\(sym\)/,
    'chart-history and destination work must remain outside the synchronous open callback',
  );

  assert.doesNotMatch(
    openerSource,
    /\bprefetch[A-Z]\w*\(|router\.(?:prefetch|push)|prepareChartSymbol\(|liveCandlesEngine\.prefetchHistory\(|preloadDeferredRouteModule\(|getCandleHistory\(/,
    'query/cache and route work must not run in the sheet-open turn',
  );

  // Closing the sheet (backdrop or Back) cancels that preparation and resumes live prices.
  assert.match(
    source,
    /const handleQuotesSymbolSheetClosed = useCallback[\s\S]*cancelPendingQuoteSheetDestinationPreparation\(\)[\s\S]*quoteSheetOptionCloseExpectedRef\.current[\s\S]*releaseQuoteSheetFeedPause\(\)/,
    'backdrop and Back dismissal must cancel delayed preparation and resume live Quotes',
  );

  // Switching the chart symbol only writes the setting when it really changes.
  assert.match(
    source,
    /const prepareChartSymbol = \(symbol: string\) => \{[\s\S]*useUserPreferences\.getState\(\)[\s\S]*preferences\.chartSymbol !== symbol[\s\S]*preferences\.setChartSymbol\(symbol\)[\s\S]*return preferences\.chartTimeframe/,
  );

  // Long press uses the same opener as a tap, with its own menu.
  assert.match(
    source,
    /const handleSymbolLongPress = useCallback[\s\S]*quoteLongPressActionSheetConfigs\.get\(sym\)[\s\S]*gesture\.accepted = true[\s\S]*openQuotesSymbolSheet\(\s*config,\s*'quotes\.symbolSheet\.longPress\.open',\s*sym,/,
    'long-press configs must use the same dedicated Quotes opener',
  );

  assert.match(source, /onLongPress=\{handleSymbolLongPress\}/);
  assert.match(quoteCardSource, /const handleLongPress = useCallback\(\(\) => onLongPress\(symbol\)/);

  // Quotes has its own opener and does not import code from the chart screen.
  assert.doesNotMatch(
    source,
    /openChartActionSheetSmoothly|handleOpenMoreMenu|from ['"]\.\.\/chart\/ChartScreen/,
    'Quotes must own its opener and config instead of importing Chart feature behavior',
  );
});

// The Quotes-only symbol sheet renders a single floating frosted-glass translucent card for both
// light and dark themes (top handle pill, leading icons, sharp unblurred full-screen backdrop that
// dismisses on tap outside, no Cancel button below, native blur inside the card only) without
// changing the shared ActionSheet used by other screens.
test('quotes symbol action sheet renders a Quotes-only translucent frosted-glass UI for light and dark themes', () => {
  const quotesSource = readQuotesSource();
  const sheetSource = readQuotesSymbolActionSheetSource();
  const tabsLayoutSource = readFileSync(
    resolve(process.cwd(), 'app/(tabs)/_layout.tsx'),
    'utf8',
  );
  const sharedActionSheetStyles = readFileSync(
    resolve(process.cwd(), 'src/ui/components/ActionSheet/styles.ts'),
    'utf8',
  );

  // Uses expo-blur + expo-linear-gradient locally and never pulls in the shared ActionSheet styles.
  assert.match(sheetSource, /import \{ BlurView, type BlurTint \} from 'expo-blur'/);
  assert.match(sheetSource, /import \{ LinearGradient \} from 'expo-linear-gradient'/);
  assert.doesNotMatch(
    sheetSource,
    /ui\/components\/ActionSheet\/styles|makeActionSheetStyles/,
    'the Quotes translucent sheet owns its glass styling independently of the shared ActionSheet',
  );

  // Tabs layout supplies the Android BlurTargetView ref exclusively for the Quotes action sheet.
  assert.match(sheetSource, /export const quotesSymbolActionSheetBlurTargetRef = createRef/);
  assert.match(tabsLayoutSource, /import \{ BlurTargetView \} from 'expo-blur'/);
  assert.match(tabsLayoutSource, /<BlurTargetView ref=\{quotesSymbolActionSheetBlurTargetRef\} style=\{styles\.root\}>/);

  // Light and dark Liquid Glass definitions (true frosted glass material, Fresnel rim, zero white top haze), top drag pill, leading icons, tap-outside transparent backdrop dismiss, and NO Cancel button below.
  assert.match(sheetSource, /systemThinMaterialDark/);
  assert.match(sheetSource, /systemThinMaterialLight/);
  assert.match(sheetSource, /systemUltraThinMaterialDark/);
  assert.match(sheetSource, /dimezisBlurView/);
  assert.match(sheetSource, /testID="quotes-symbol-action-sheet-liquid-rim"/);
  assert.doesNotMatch(sheetSource, /topSpecularBand|bottomCausticBand/);
  assert.match(sheetSource, /testID="quotes-symbol-action-sheet-handle"/);
  assert.match(sheetSource, /testID="quotes-symbol-action-sheet-card"/);
  assert.doesNotMatch(sheetSource, /quotes-symbol-action-sheet-cancel/);
  assert.match(sheetSource, /backdropColor: 'transparent'/);
  assert.match(sheetSource, /latencyLabel="quotes\.symbolSheet\.backdrop\.close"/);
  assert.match(sheetSource, /onPress=\{finishAnimatedClose\}/);
  assert.match(sheetSource, /action\.icon \? \(/);

  // Quotes configs supply outline action icons.
  assert.match(quotesSource, /icon: 'add-circle-outline'/);
  assert.match(quotesSource, /icon: 'stats-chart-outline'/);
  assert.match(quotesSource, /icon: 'document-text-outline'/);
  assert.match(quotesSource, /icon: 'eye-off-outline'/);

  // iOS-only pure Liquid Glass (iOS 26+ native UIGlassEffect via safe OTA runtime loader,
  // `regular` glass effect style — NEVER bare `.clear` transparency, floating circular glass
  // close orb, strict opacity: 1 invariant so UIKit never drops UIGlassEffect, interactive
  // drag-to-dismiss + rubber-band stretch, full-intensity iOS 16–18 BlurView frosted fallback,
  // and Reduce Transparency accessibility support).
  assert.match(sheetSource, /loadNativeIosGlassRuntime/);
  assert.match(sheetSource, /glassEffectStyle="regular"/);
  assert.doesNotMatch(sheetSource, /glassEffectStyle="clear"/);
  assert.match(sheetSource, /blurIntensity: isIOS \? 94 : 46/);
  assert.match(sheetSource, /blurIntensity: isIOS \? 96 : 44/);
  assert.match(sheetSource, /colorScheme=\{glassColorScheme\}/);
  assert.match(sheetSource, /testID="quotes-symbol-action-sheet-native-glass"/);
  assert.match(sheetSource, /testID="quotes-symbol-action-sheet-close-orb"/);
  assert.match(sheetSource, /Gesture\.Pan\(\)/);
  assert.match(sheetSource, /QUOTES_IOS_RUBBER_BAND_MAX_PX/);
  assert.match(sheetSource, /opacity: isIOS \? 1 : hostOpacity\.value/);
  assert.match(sheetSource, /isReduceTransparencyEnabled/);

  // Shared ActionSheet styles remain untouched (no BlurView glass bleed into other screens).
  assert.doesNotMatch(sharedActionSheetStyles, /BlurView|dimezisBlurView/);
});

// The Properties screen first shows its light shell and builds the full content only when ready;
// Back reacts on press-in, shows a cover, and goes back after a frame. Full Chart loads the
// history and switches symbol before showing the chart, and never opens a second copy of the tabs.
test('quote details paints an exact shell before mounting its focused heavy body', () => {
  const source = readSymbolDetailsSource();

  // Cut out the back button's code (it must start with the button directly followed by its press
  // handler).
  const backControlStart = source.indexOf('<Pressable\n            onPress={onBack}');
  const backControlEnd = source.indexOf('</Pressable>', backControlStart);
  const backControlSource = source.slice(backControlStart, backControlEnd);

  assert.match(source, /export function SymbolDetailsScreen\(\) \{[\s\S]*launchCovers[\s\S]*useDeferredRouteContentReady\(0, isScreenFocused\)[\s\S]*bodyMountedRef[\s\S]*if \(!contentReady\) \{[\s\S]*<QuoteInfoLaunchShell[\s\S]*destination="details"[\s\S]*return <SymbolDetailsInteractiveContent onBack=\{handleBack\} \/>/);
  assert.match(source, /markQuoteInfoLaunchCovered\('details'\)/);
  assert.match(source, /completeQuoteInfoLaunch\('details'\)/);
  assert.match(source, /backNavigationStartedRef\.current = true;[\s\S]*beginQuoteInfoBackCover\('details', symbol\);[\s\S]*scheduleBackNavigationAfterVisualFrame\(\(\) => \{[\s\S]*safeRouterBack\(router, '\/\(tabs\)\/quotes'\);[\s\S]*scheduleQuoteInfoBackCoverRemoval\(coverRevision\)/);
  assert.notEqual(backControlStart, -1);
  assert.notEqual(backControlEnd, -1);
  assert.match(backControlSource, /onPress=\{onBack\}[\s\S]*activateOnPressIn[\s\S]*latencyLabel="quoteInfo\.properties\.back"[\s\S]*latencyBudgetMs=\{50\}/);
  assert.doesNotMatch(backControlSource, /activateOnTouchStart/);
  assert.doesNotMatch(source, /SYMBOL_DETAILS_FULL_CONTENT_DELAY_MS/);
  assert.match(
    source,
    /const handleOpenFullChart = useCallback\(\(\) => \{[\s\S]*prefetchChartSelectionHistory\(symbol, chartTimeframe\);[\s\S]*setChartSymbol\(symbol\);[\s\S]*scheduleAfterVisualFrame\(\(\) => \{[\s\S]*showFastTabVisual\('chart'\);[\s\S]*router\.dismissTo\('\/\(tabs\)\/chart'\);[\s\S]*onPress=\{handleOpenFullChart\}/,
    'Full Chart must dispatch exact-symbol history before revealing the retained Chart route',
  );

  assert.doesNotMatch(
    source,
    /router\.(?:push|navigate)\('\/\(tabs\)\/chart'\)/,
    'Quote Details is above the tabs: pushing a tab href from it mounts a second, cold tab navigator',
  );
});

// Once built, the Properties content stays built when another screen opens on top of it (for
// example Price Alerts), and the alert bell reacts on press-in.
test('quote details keeps its body mounted under a stacked route and opens Price Alerts on touch-down', () => {
  const source = readSymbolDetailsSource();
  const wrapperStart = source.indexOf('export function SymbolDetailsScreen() {');
  const wrapperSource = source.slice(wrapperStart, source.indexOf('export type SymbolDetailsInteractiveContentProps'));
  const bellStart = source.indexOf("accessibilityLabel={t('Price Alerts')}");
  const bellSource = source.slice(source.lastIndexOf('<Pressable', bellStart), source.indexOf('</Pressable>', bellStart));

  assert.notEqual(wrapperStart, -1);
  assert.notEqual(bellStart, -1);

  // Price Alerts and the order ticket stack on top of this route. Resetting the
  // latch on blur unmounted the whole body inside the commit that opens the
  // incoming screen and rebuilt it inside the commit that returns here.
  assert.match(
    wrapperSource,
    /if \(isScreenFocused && \(deferredReady \|\| launchCovers\)\) \{\s*bodyMountedRef\.current = true;\s*\}\s*const contentReady = bodyMountedRef\.current;/,
  );

  assert.doesNotMatch(
    wrapperSource,
    /bodyMountedRef\.current = false/,
    'a blur caused by a stacked route must not tear the interactive body down',
  );

  assert.match(
    bellSource,
    /activateOnPressIn[\s\S]*disabled=\{!active\}[\s\S]*latencyLabel="quoteInfo\.properties\.priceAlerts"[\s\S]*onPress=\{handleOpenPriceAlerts\}/,
  );

  assert.doesNotMatch(bellSource, /activateOnTouchStart/);
});

// "Trade Now" shows the order ticket shell first and only then opens the order ticket page; the
// Properties route itself draws that shell.
test('quote details Trade Now paints the ticket shell before mounting the heavy ticket route', () => {
  const source = readSymbolDetailsSource();
  const detailsRouteSource = readFileSync(resolve(process.cwd(), 'app/quotes/details.tsx'), 'utf8');
  const coverSource = readFileSync(
    resolve(process.cwd(), 'src/features/trade/OrderTicketStackLaunchCover.tsx'),
    'utf8',
  );

  const tradeNowStart = source.indexOf('const handleTradeNow = useCallback');
  const tradeNowSource = source.slice(tradeNowStart, source.indexOf('\n\n  return (', tradeNowStart));

  assert.notEqual(tradeNowStart, -1);
  assert.match(
    tradeNowSource,
    /requestOrrnnDemoTradeAuth\([\s\S]*prepareOrderTicketLaunch\(symbol, 'quotes'\);[\s\S]*const launchRevision = showOrderTicketLaunch\(symbol, 'quotes'\);[\s\S]*scheduleOrderTicketLaunchNavigation\(launchRevision, \(\) => \{[\s\S]*router\.navigate\(\{ pathname: '\/trade\/order-ticket', params: \{ symbol, origin: 'quotes' \} \}\);[\s\S]*hideOrderTicketLaunch\(launchRevision\)/,
    'the route push must wait behind the painted shell and release it if navigation throws',
  );

  // The tabs-level OrderTicketLaunchHost is covered by this root-stack route,
  // so the route itself must render the shell the controller reveals.
  assert.match(detailsRouteSource, /<DeferredRouteModule[\s\S]*\/>\s*\{\/\*[\s\S]*\*\/\}\s*<OrderTicketStackLaunchCover \/>/);
  assert.match(coverSource, /orderTicketLaunchController\.subscribe,/);
  assert.match(coverSource, /if \(!snapshot\.visible\) \{\s*ownsLaunchRef\.current = false;\s*\} else if \(isFocused\) \{\s*ownsLaunchRef\.current = true;/);
  assert.match(coverSource, /if \(!ownsLaunchRef\.current\) \{\s*return null;\s*\}[\s\S]*<OrderTicketLaunchShell[\s\S]*symbol=\{snapshot\.symbol\}/);
});

// The specification shows the symbol's point and the account's real leverage ("--" when unknown),
// with no picker.
test('quote details specification shows point and account leverage', () => {
  const source = readSymbolDetailsSource();
  const contractSpecStart = source.indexOf("<Section title={t('Contract Specification')}");
  const pricingFeesStart = source.indexOf("<Section title={t('Pricing & Fees')}");
  const instrumentProfileStart = source.indexOf("<Section title={t('Instrument Profile')}");
  assert.notEqual(contractSpecStart, -1, 'contract specification section must exist');
  assert.notEqual(pricingFeesStart, -1, 'pricing and fees section must exist');
  assert.notEqual(instrumentProfileStart, -1, 'instrument profile section must exist');

  const contractSpec = source.slice(contractSpecStart, pricingFeesStart);
  const pricingFees = source.slice(pricingFeesStart, instrumentProfileStart);
  assert.match(source, /import \{ useAccountSummary \} from '..\/..\/..\/query\/account'/);
  assert.match(source, /resolveTradingLoginString, useResolvedTradingLogin/);
  const publicDemoTradeSelector = /const isPublicDemoTradePrompt = useUserPreferences\(\s*\(state\) => !state\.isLoggedIn,\s*\);/;
  assert.match(source, publicDemoTradeSelector);
  assert.doesNotMatch(
    source.replace(publicDemoTradeSelector, ''),
    /useSavedAccounts|activeSavedAccountLeverage|\bbrokerId\b/,
  );

  assert.match(source, /useAccountSummary\(accountLoginString, \{[\s\S]*enabled: active && !!accountLoginString/);
  assert.match(source, /base\.point = remoteMeta\.point \?\? base\.point/);
  assert.match(source, /const point = remoteMeta\?\.point \?\? q\.point \?\? q\.tickSize \?\? pip/);
  assert.match(source, /const resolvedLeverage = accountSummary\?\.leverage && accountSummary\.leverage > 0[\s\S]*\? accountSummary\.leverage[\s\S]*: undefined/);
  assert.match(source, /const leverageText = resolvedLeverage && resolvedLeverage > 0[\s\S]*\? `1:\$\{formatDetailNumber\(resolvedLeverage\)\}`[\s\S]*: '--'/);
  assert.match(contractSpec, /<Row label=\{t\('Point'\)\} value=\{formatDetailNumber\(point\)\} \/>/);
  assert.match(pricingFees, /<Row label=\{t\('Leverage'\)\} value=\{leverageText\} last=\{!hasSwapRates\} \/>/);
  assert.doesNotMatch(pricingFees, /onPress|ActionSheet|Select/);
});

// Swap values come only from the server; when the server sends none, the swap rows are hidden
// instead of showing a made-up 0.
test('quote details keeps real swap values visible and hides absent swaps (contract v3)', () => {
  const source = readSymbolDetailsSource();
  const pricingFeesStart = source.indexOf("<Section title={t('Pricing & Fees')}");
  const instrumentProfileStart = source.indexOf("<Section title={t('Instrument Profile')}");
  assert.notEqual(pricingFeesStart, -1, 'pricing and fees section must exist');
  assert.notEqual(instrumentProfileStart, -1, 'instrument profile section must exist');

  const pricingFees = source.slice(pricingFeesStart, instrumentProfileStart);
  assert.match(source, /const resolveDetailNumber = \(\.\.\.values: Array<number \| null \| undefined>\) =>/);
  assert.match(source, /const formatSwapValue = \(value: number \| null \| undefined\) => \{/);
  assert.match(source, /base\.swapLong = resolveDetailNumber\(remoteMeta\?\.swapLong, base\.swapLong\) \?\? Number\.NaN/);
  assert.match(source, /base\.swapShort = resolveDetailNumber\(remoteMeta\?\.swapShort, base\.swapShort\) \?\? Number\.NaN/);
  assert.doesNotMatch(source, /mock\.swapLong|mock\.swapShort/);
  assert.match(source, /const swapLong = resolveDetailNumber\(remoteMeta\?\.swapLong, q\.swapLong\)/);
  assert.match(source, /const swapShort = resolveDetailNumber\(remoteMeta\?\.swapShort, q\.swapShort\)/);
  assert.match(pricingFees, /<Row label=\{t\('Swap Long'\)\} value=\{formatSwapValue\(swapLong\)\}/);
  assert.match(pricingFees, /<Row label=\{t\('Swap Short'\)\} value=\{formatSwapValue\(swapShort\)\}/);

  // v3 instruments carry no swap_* keys: swap rows render only when a value exists.
  assert.match(source, /const hasSwapRates = \(swapLong !== undefined && Number\.isFinite\(swapLong\)\)/);
  assert.match(pricingFees, /\{hasSwapRates \? \([\s\S]*Swap Long[\s\S]*Swap Short[\s\S]*\) : null\}/);
  assert.doesNotMatch(pricingFees, /\(q\.swapLong \?\? 0\)\.toFixed\(2\)/);
  assert.doesNotMatch(pricingFees, /\(q\.swapShort \?\? 0\)\.toFixed\(2\)/);
});

// Market Statistics follows the same shell-first open and fast Back rules as the Properties
// screen.
test('market statistics paints an exact shell before mounting its focused heavy body', () => {
  const source = readMarketStatisticsSource();
  const backControlStart = source.indexOf('<Pressable\n            onPress={onBack}');
  const backControlEnd = source.indexOf('</Pressable>', backControlStart);
  const backControlSource = source.slice(backControlStart, backControlEnd);

  assert.match(source, /export function MarketStatisticsScreen\(\) \{[\s\S]*launchCovers[\s\S]*useDeferredRouteContentReady\(0, isScreenFocused\)[\s\S]*bodyMountedRef[\s\S]*if \(!contentReady\) \{[\s\S]*<QuoteInfoLaunchShell[\s\S]*destination="market-statistics"[\s\S]*return <MarketStatisticsInteractiveContent onBack=\{handleBack\} \/>/);
  assert.match(source, /markQuoteInfoLaunchCovered\('market-statistics'\)/);
  assert.match(source, /completeQuoteInfoLaunch\('market-statistics'\)/);
  assert.match(source, /backNavigationStartedRef\.current = true;[\s\S]*beginQuoteInfoBackCover\('market-statistics', symbol\);[\s\S]*scheduleBackNavigationAfterVisualFrame\(\(\) => \{[\s\S]*safeRouterBack\(router, '\/\(tabs\)\/quotes'\);[\s\S]*scheduleQuoteInfoBackCoverRemoval\(coverRevision\)/);
  assert.notEqual(backControlStart, -1);
  assert.notEqual(backControlEnd, -1);
  assert.match(backControlSource, /onPress=\{onBack\}[\s\S]*activateOnPressIn[\s\S]*latencyLabel="quoteInfo\.marketStatistics\.back"[\s\S]*latencyBudgetMs=\{50\}/);
  assert.doesNotMatch(backControlSource, /activateOnTouchStart/);
  assert.doesNotMatch(source, /MARKET_STATISTICS_FULL_CONTENT_DELAY_MS/);
});
