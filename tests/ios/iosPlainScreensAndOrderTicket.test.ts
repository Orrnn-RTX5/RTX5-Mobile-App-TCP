// =============================================================================
// FILE: tests/ios/iosPlainScreensAndOrderTicket.test.ts
//
// WHAT THIS FILE TESTS:
//   The iPhone-only looks added for the Trade, Quotes, History and New Order
//   screens, and that Android keeps its own layout in every one of them.
//   1. Trade: floating profit/loss in the top bar with a "+" button, plain rows,
//      and still only one live-account subscription.
//   2. Quotes: rows without a card surface.
//   3. History: no card surfaces, and the record types as one option row.
//   4. New Order: the iOS layout is fed by the same handlers as Android, and
//      its big price is cut the MT5 way.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('Trade screen: both iOS and Android show floating P/L and "+" in the top bar with plain summary and position rows', () => {
  const screen = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  const summary = readSource('src/features/trade/TradeScreen/SummaryHeader.tsx');
  const ios = readSource('src/features/trade/TradeScreen/TradeIosLayout.tsx');
  const row = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');

  // Shared mobile switch enabled on both iOS and Android (Web keeps card fallback).
  assert.match(screen, /const TRADE_IOS_PLAIN_LAYOUT = Platform\.OS === 'ios' \|\| Platform\.OS === 'android';/);

  // Mobile uses TradeIosTopBar (icon-only Modify Position directly before "+"); Web fallback stays intact in the other branch.
  assert.match(
    screen,
    /\{TRADE_IOS_PLAIN_LAYOUT \? \(\s*<TradeIosTopBar\s+active=\{isScreenFocused\}\s+onModifyPosition=\{handleIosModifyPositionPress\}\s+modifyDisabled=\{renderablePositions\.length === 0\}\s+onNewOrder=\{handleIosNewOrderPress\}\s*\/>\s*\) : \(\s*<AppHeader title=\{t\('Trade'\)\} noBorder \/>\s*\)\}/,
  );

  // Circular Modify Position, "+" and rounded "..." buttons clip Android press ripples inside their bounds,
  // and the top-right action slot mirrors both icons cleanly so floating P/L stays centered.
  // Like History's clock, they are clean borderless icon targets: no glass surface or text label.
  assert.match(ios, /const NEW_ORDER_BUTTON_SIZE = 44;/);
  assert.match(ios, /const MODIFY_POSITION_BUTTON_SIZE = 40;/);
  assert.match(ios, /export const TRADE_IOS_HEADER_ACTIONS_WIDTH =\s*MODIFY_POSITION_BUTTON_SIZE \+ NEW_ORDER_BUTTON_SIZE;/);
  assert.match(ios, /sideSlotWidth=\{TRADE_IOS_HEADER_ACTIONS_WIDTH\}/);
  assert.doesNotMatch(ios, /IosGlassSurface/);
  assert.match(ios, /testID="trade-ios-modify-position-button"[\s\S]*<Ionicons name="create-outline"[\s\S]*testID="trade-ios-new-order-button"/);
  assert.match(ios, /activateOnPressIn=\{Platform\.OS !== 'ios'\}[\s\S]*activateOnTouchStart=\{Platform\.OS !== 'ios'\}[\s\S]*testID="trade-ios-modify-position-button"/);
  assert.match(ios, /activateOnPressIn=\{Platform\.OS !== 'ios'\}[\s\S]*activateOnTouchStart=\{Platform\.OS !== 'ios'\}[\s\S]*testID="trade-ios-new-order-button"/);
  assert.match(ios, /modifyPositionButton:\s*\{[\s\S]*borderRadius:\s*MODIFY_POSITION_BUTTON_SIZE \/ 2,[\s\S]*overflow:\s*'hidden',/);
  assert.match(ios, /newOrderButton:\s*\{[\s\S]*borderRadius:\s*NEW_ORDER_BUTTON_SIZE \/ 2,[\s\S]*overflow:\s*'hidden',/);
  assert.match(ios, /bandMenuButton:\s*\{[\s\S]*borderRadius:\s*8,[\s\S]*overflow:\s*'hidden',/);

  // The plain look turns the pinned card off and reaches both halves of the summary and the rows.
  assert.match(screen, /const iosStickyHeroEnabled = isIosStickyHero && !TRADE_IOS_PLAIN_LAYOUT;/);
  assert.match(screen, /<TradeSummaryDetailsHeader[\s\S]*iosPlain=\{TRADE_IOS_PLAIN_LAYOUT\}/);
  assert.match(screen, /<TradeSummaryHeader[\s\S]*iosPlain=\{TRADE_IOS_PLAIN_LAYOUT\}/);
  assert.match(screen, /plain=\{TRADE_IOS_PLAIN_LAYOUT\}/);

  // The top bar reads a small store that the single live subscription writes to.
  assert.equal(summary.match(/useTradeLiveAccountSummary\(\{/g)?.length, 1);
  assert.match(summary, /if \(!iosPlain\) return;\s*publishTradeIosHeadline\(\{/);
  assert.match(summary, /if \(iosPlain\) \{\s*return \(\s*<TradeIosSummaryDetails/);
  assert.match(ios, /useSyncExternalStore\(subscribeTradeIosHeadline, getTradeIosHeadline, getTradeIosHeadline\)/);
  assert.doesNotMatch(ios, /useTradeLiveAccountSummary/);

  // With no open trade the title is the screen name, never a 0.00 readout.
  assert.match(ios, /headline\.hasOpenPositions\s*\? `\$\{fmt\.pnlPrecise\(floating\)\} \$\{headline\.currency \|\| 'USD'\}`\s*: t\('Trade'\)/);

  // "+" runs the same guards as the "Trade" action of a position before opening the ticket,
  // then pushes it as a new native screen inside one immediate action (like History's clock).
  const open = ios.slice(ios.indexOf('export function openTradeIosNewOrder'), ios.indexOf('// Top bar'));
  const pushCallIdx = open.indexOf('safeRouterPush(router,');
  assert.ok(pushCallIdx >= 0, 'openTradeIosNewOrder must use safeRouterPush');
  assert.ok(open.indexOf('requestOrrnnDemoTradeAuth') < pushCallIdx);
  assert.ok(open.indexOf('blockInvestorTradeAction') < pushCallIdx);
  assert.match(open, /runImmediateAction\('trade\.newOrder\.open'/);
  assert.match(open, /safeRouterPush\(router,/);
  assert.match(open, /pathname: '\/trade\/order-ticket', params: \{ symbol, origin: 'trade' \}/);

  // The row's plain look is opt-in and part of its memo check.
  assert.match(row, /plain && styles\.rowPlain/);
  assert.match(row, /prev\.plain === next\.plain &&/);
  assert.match(row, /formatLivePositionPnl\(displayPnl\)/);
});

test('Trade "+" to Order Ticket matches History clock to filter: same sheet options, preload, and atomic Frame-0 mount', () => {
  const rootLayout = readSource('app/_layout.tsx');
  const tradeIos = readSource('src/features/trade/TradeScreen/TradeIosLayout.tsx');
  const tradeScreen = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  const orderTicket = readSource('src/features/trade/OrderTicketScreen.tsx');
  const history = readSource('src/features/history/HistoryScreen.tsx');

  // Both flows push a new native screen (no replace/navigate hop) inside an immediate action.
  assert.match(history, /runImmediateAction\('history\.filter\.open', \(\) => \{[\s\S]*?(?:safeRouterPush\(router,\s*|router\.push\()'\/history\/filter'\)/);
  assert.match(tradeIos, /runImmediateAction\('trade\.newOrder\.open', \(\) => \{[\s\S]*?(?:safeRouterPush\(router,\s*|router\.push\()\{ pathname: '\/trade\/order-ticket', params: \{ symbol, origin: 'trade' \} \}\);/);

  // Both top bars widen their side slots by the 44px action width so the title stays centred.
  assert.match(history, /sideSlotWidth=\{HISTORY_IOS_HEADER_ACTIONS_WIDTH\}/);
  assert.match(tradeIos, /sideSlotWidth=\{TRADE_IOS_HEADER_ACTIONS_WIDTH\}/);
  assert.doesNotMatch(tradeIos, /IosGlassSurface/);
  assert.match(tradeIos, /<Ionicons name="add" size=\{26\} color=\{T\.text\} \/>/);

  // Order Ticket gets the same sheet options as History Filter on both platforms.
  assert.match(rootLayout, /<Stack\.Screen name='history\/filter' options=\{historyFilterSheetOptions\} \/>/);
  assert.match(rootLayout, /<Stack\.Screen name='trade\/order-ticket' options=\{orderTicketSheetOptions\} \/>/);
  const historyOpts = rootLayout.slice(
    rootLayout.indexOf('const historyFilterSheetOptions'),
    rootLayout.indexOf('const orderTicketSheetOptions'),
  );
  const orderOpts = rootLayout.slice(
    rootLayout.indexOf('const orderTicketSheetOptions'),
    rootLayout.indexOf('const brokersScreenOptions'),
  );
  for (const opts of [historyOpts, orderOpts]) {
    assert.match(opts, /presentation: 'formSheet' as const/);
    assert.match(opts, /sheetGrabberVisible: true/);
    assert.match(opts, /sheetAllowedDetents: \[0\.75, 1\.0\]/);
    assert.match(opts, /animation: 'default' as const/);
    assert.match(opts, /presentation: 'containedTransparentModal' as const/);
  }

  // Visiting Trade pre-warms the Order Ticket route module once Trade has painted,
  // so the first "+" tap never pays a cold dynamic-import stall mid-transition.
  assert.match(
    tradeScreen,
    /useEffect\(\(\) => \{\s*if \(!isLiveScreenFocused\) return;[\s\S]*?void preloadDeferredRouteModule\(\s*ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,\s*loadOrderTicketScreenRoute,\s*\)\.catch\(\(\) => undefined\);[\s\S]*?\}, \[isLiveScreenFocused\]\);/,
  );

  // The ticket mounts atomically on Frame 0: the shell is only a fallback for
  // `!contentReady`, never a timed first frame that is ripped out mid-transition.
  assert.doesNotMatch(orderTicket, /setIosInteractiveReady/);
  assert.match(orderTicket, /if \(!contentReady\) \{\s*return <OrderTicketInitialShell \/>;\s*\}\s*return <OrderTicketInteractiveContent \/>;/);
  assert.match(orderTicket, /const isNativeMobileOrderTicket = Platform\.OS === 'ios' \|\| Platform\.OS === 'android';/);
  assert.match(orderTicket, /if \(!isScreenFocused && !isNativeMobileOrderTicket\) \{\s*return null;\s*\}/);
});

test('Quotes screen: both iOS and Android use plain flat rows directly on the screen background', () => {
  const quotes = readSource('src/features/quotes/QuotesScreen.tsx');

  assert.match(quotes, /const QUOTES_IOS_PLAIN_ROWS = Platform\.OS === 'ios' \|\| Platform\.OS === 'android';/);
  assert.match(
    quotes,
    /const animatedCardBackground: AnimatedColorValue = QUOTES_IOS_PLAIN_ROWS\s*\? 'transparent'\s*: themedCardBackground;/,
  );

  // Every row variant (loading, no price yet, live, edit) drops the border, rounding, gap, and shadow/elevation.
  assert.equal(quotes.match(/QUOTES_IOS_PLAIN_ROWS && sc\.cardPlain/g)?.length, 4);
  assert.match(quotes, /cardPlain: \{[\s\S]*marginBottom: 0,[\s\S]*borderRadius: 0,[\s\S]*borderWidth: 0,[\s\S]*paddingLeft: 0,[\s\S]*paddingRight: 0,[\s\S]*shadowOpacity: 0,[\s\S]*elevation: 0,/);
  assert.match(quotes, /!QUOTES_IOS_PLAIN_ROWS && !isDark && sc\.cardShadowLight/);
  assert.match(quotes, /!QUOTES_IOS_PLAIN_ROWS && Platform\.OS !== 'ios' && !isDark && sc\.cardShadowLight/);
});

test('History screen: both iOS and Android use plain surfaces and the date filter icon in the top bar', () => {
  const history = readSource('src/features/history/HistoryScreen.tsx');
  const actions = readSource('src/features/history/HistoryIosHeaderActions.tsx');
  const header = readSource('src/ui/components/AppHeader.tsx');

  assert.match(history, /const HISTORY_IOS_PLAIN = Platform\.OS === 'ios' \|\| Platform\.OS === 'android';/);

  // Circular top-bar clock button and rounded "..." band button clip Android press ripples cleanly.
  assert.match(actions, /button:\s*\{[\s\S]*borderRadius:\s*BUTTON_SIZE \/ 2,[\s\S]*overflow:\s*'hidden',/);
  assert.match(history, /recordBandMenu:\s*\{[\s\S]*borderRadius:\s*8,[\s\S]*overflow:\s*'hidden',/);

  // Mobile (iOS & Android): the title bar carries the History filter. Web fallback: the plain title.
  assert.match(
    history,
    /\{HISTORY_IOS_PLAIN \? \(\s*<AppHeader\s*title=\{t\('History'\)\}\s*noBorder\s*sideSlotWidth=\{HISTORY_IOS_HEADER_ACTIONS_WIDTH\}\s*rightActions=\{\s*<HistoryIosHeaderActions[\s\S]*?\) : \(\s*<AppHeader title=\{t\('History'\)\} noBorder \/>\s*\)\}/,
  );
  const usage = history.slice(history.indexOf('<HistoryIosHeaderActions'), history.indexOf('{historyBodyContent}'));
  assert.match(usage, /onFilter=\{openHistoryFilter\}/);
  assert.doesNotMatch(usage, /onSort|sortLabel|onPickType|openHistoryIosTypeSheet/);

  // The date filter is the only title-bar icon. Sort By is the "..." on the list band.
  assert.equal(actions.indexOf('onPress={onSort}'), -1);
  assert.ok(actions.includes('onPress={onFilter}'), 'the date filter icon must stay');
  assert.equal(actions.match(/accessibilityRole="button"/g)?.length, 1);
  assert.match(actions, /export const HISTORY_IOS_HEADER_ACTIONS_WIDTH = BUTTON_SIZE;/);
  assert.doesNotMatch(actions, /swap-vertical|onPickType|list-outline|history\.recordType\.open/);

  // Orders, Positions and Deals are choices in the Sort By sheet. There is no Trade Records sheet.
  assert.match(history, /const HISTORY_IOS_TABS: Tab\[\] = \['Orders', 'Positions', 'Deals'\];/);
  const sortSheet = history.slice(
    history.indexOf('const historySortSheetConfig = useMemo'),
    history.indexOf('const openHistorySortSheet = useCallback'),
  );
  assert.match(sortSheet, /HISTORY_IOS_TABS\.map\(\(option\) => \(\{\s*label: t\(option\),\s*selected: option === tab,\s*onPress: \(\) => startTransition\(\(\) => setTab\(option\)\),/);
  assert.match(sortSheet, /SORT_OPTIONS\.map/);
  assert.doesNotMatch(history, /historyIosTypeSheetConfig|history\.recordTypeSheet\.open/);

  // The in-list controls row (sort, four tabs, filter) is Android only, and unchanged there.
  assert.match(history, /\{HISTORY_IOS_PLAIN \? null : \(\s*<View style=\{styles\.topControlsRow\}>/);
  assert.match(history, /<View style=\{styles\.segment\}>\s*\{TABS\.map\(\(item\) => \(/);
  assert.match(history, /const TABS: Tab\[\] = \['Orders', 'Positions', 'Deals', 'Deals & Orders'\];/);
  assert.match(history, /latencyLabel=\{`history\.tab\.\$\{item\}`\}/);
  assert.doesNotMatch(history, /IosOptionSelector/);

  // iPhone shows the Trade "Positions" band (the chosen record name and "..."). Android keeps
  // the Trade Records title.
  const listHeader = history.slice(
    history.indexOf('const HistoryListHeader = memo('),
    history.indexOf('const HistoryItemRow = memo('),
  );
  assert.match(listHeader, /\{HISTORY_IOS_PLAIN \? \(\s*<View style=\{\[historyIosStyles\.recordBand/);
  assert.match(listHeader, /ellipsis-horizontal/);
  assert.match(listHeader, /\{t\(tab\)\}/);
  assert.match(listHeader, /\) : \(\s*<View style=\{\[styles\.sectionHeader/);
  assert.match(listHeader, /t\('Trade Records'\)/);
  assert.doesNotMatch(listHeader, /HISTORY_IOS_PLAIN \? t\(tab\)/);

  // The "Account Summary" title is hidden on iOS through its style; its markup is untouched.
  assert.match(history, /accountSummaryHeading: \{ \.\.\.StyleSheet\.flatten\(styles\.accountSummaryHeading\), display: 'none' \},/);
  assert.match(history, /<View pointerEvents="none">\s*<Text style=\{styles\.accountSummaryHeading\}>\{t\('Account Summary'\)\}<\/Text>/);

  // The top bar only widens its side slots when a screen asks for it.
  assert.match(header, /const actionSlotWidth = sideSlotWidth \?\? \(rightActions && availableWidth < 360 \? 76 : HEADER_ACTION_SLOT_WIDTH\);/);

  // The card shells are made see-through with zero shadow/elevation for plain mobile, and the rows too.
  assert.match(history, /if \(!HISTORY_IOS_PLAIN\) return styles;/);
  assert.match(history, /const noSurface = \{[\s\S]*backgroundColor: 'transparent',[\s\S]*borderRadius: 0,[\s\S]*borderWidth: 0,[\s\S]*shadowOpacity: 0,[\s\S]*shadowRadius: 0,[\s\S]*elevation: 0,/);
  assert.match(history, /withHistoryIosPlainSurfaces\(makeStyles\(listT, listIsDark\)\)/);
  assert.match(history, /!HISTORY_IOS_PLAIN && !isDark && rStyles\.cardShadowLight/);
  assert.match(history, /!HISTORY_IOS_PLAIN && isDark && rStyles\.cardShadowDark/);
  assert.match(history, /!HISTORY_IOS_PLAIN && !isDark && cpStyles\.shadowLight/);
  assert.match(history, /!HISTORY_IOS_PLAIN && isDark && cpStyles\.shadowDark/);
  assert.match(history, /HISTORY_IOS_PLAIN && rStyles\.rowCardPlain/);
  assert.match(history, /HISTORY_IOS_PLAIN && cpStyles\.rowPlain/);

  // No line is drawn between the trades in the plain mobile look, and Android elevation/shadows are zeroed out.
  const generalRowPlain = history.slice(history.indexOf('rowCardPlain: {'), history.indexOf('cardShadowLight:'));
  const closedRowStart = history.indexOf('rowPlain: {');
  const closedRowPlain = history.slice(closedRowStart, history.indexOf('shadowLight:', closedRowStart));
  assert.ok(generalRowPlain.length > 0 && closedRowPlain.length > 0, 'plain row styles not found');
  assert.doesNotMatch(generalRowPlain + closedRowPlain, /borderBottomWidth|borderTopWidth|hairlineWidth/);
  assert.match(generalRowPlain, /shadowOpacity: 0,[\s\S]*shadowRadius: 0,[\s\S]*elevation: 0,/);
  assert.match(closedRowPlain, /shadowOpacity: 0,[\s\S]*shadowRadius: 0,[\s\S]*elevation: 0,/);
});

test('History screen: iPhone lists the account details vertically; Android keeps the grid', () => {
  const history = readSource('src/features/history/HistoryScreen.tsx');
  const details = readSource('src/features/history/HistoryIosDetails.tsx');

  // iOS draws the list, and only iOS; the grid is the other branch.
  assert.match(history, /\{HISTORY_IOS_PLAIN && historySummaryDetailsVisible \? \(\s*<HistoryIosDetailsList/);
  assert.match(
    history,
    /\{!HISTORY_IOS_PLAIN && historySummaryDetailsVisible \? \(\s*<View\s*style=\{\[\s*styles\.summaryDetailsCard,/,
  );

  // The list gets the same values as the grid.
  const usage = history.slice(history.indexOf('<HistoryIosDetailsList'), history.indexOf('{/* Summary details grid'));
  for (const prop of [
    'accountLogin={accountLoginStr}',
    'deposit={deposit}',
    'closedCommission={closedCommission}',
  ]) {
    assert.ok(usage.includes(prop), `missing ${prop}`);
  }
  assert.doesNotMatch(usage, /onOpenFilter|rangeLabel|closedPnl/);

  // Every detail has its own line. Range is only the summary line under this list; Closed P/L is omitted.
  for (const label of ['Account ID', 'Deposit', 'Commission']) {
    assert.ok(details.includes(`t('${label}')`), `${label} line missing`);
  }
  assert.doesNotMatch(details, /t\('Symbol'\)|t\('Swap'\)|t\('Range'\)|t\('Closed P\/L'\)/);
  assert.match(details, /value=\{fmt\.int\(deposit\)\}/);
  assert.doesNotMatch(details, /onPress|FastPressable|onOpenFilter/);

  // A plain list: no card and no dividing lines.
  assert.doesNotMatch(details, /borderWidth|borderBottomWidth|borderTopWidth|hairlineWidth|backgroundColor/);
});

test('History screen: iPhone rows drop the FILLED / CLOSED tag and the "Close #number" comment', () => {
  const history = readSource('src/features/history/HistoryScreen.tsx');

  // Both row kinds ask the helpers; nothing decides from the raw fields any more.
  assert.match(history, /\{shouldShowHistoryStatus\(item\.status\) \? \(/);
  assert.equal(history.match(/\{shouldShowHistoryNote\(item\.note\) \? \(/g)?.length, 2);
  assert.doesNotMatch(history, /\{item\.status \? \(|\{item\.note \? \(/);

  // Run the real helper text for each platform, without loading React Native.
  const start = history.indexOf('const HISTORY_IOS_HIDDEN_STATUSES');
  const end = history.indexOf('const SORT_OPTIONS');
  assert.ok(start >= 0 && end > start, 'History row helpers not found');
  const code = ts.transpileModule(history.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const load = (ios: boolean) => new Function(
    'HISTORY_IOS_PLAIN',
    `${code}; return { shouldShowHistoryStatus, shouldShowHistoryNote };`,
  )(ios) as {
    shouldShowHistoryStatus: (status?: string) => boolean;
    shouldShowHistoryNote: (note?: string) => boolean;
  };

  const iphone = load(true);

  // The normal outcomes lose their tag; a failed or unfinished order keeps it.
  for (const status of ['filled', 'FILLED', 'closed', ' Closed ']) {
    assert.equal(iphone.shouldShowHistoryStatus(status), false, `${status} tag must be hidden`);
  }
  for (const status of ['canceled', 'cancelled', 'rejected', 'expired', 'partial']) {
    assert.equal(iphone.shouldShowHistoryStatus(status), true, `${status} tag must stay`);
  }
  assert.equal(iphone.shouldShowHistoryStatus(undefined), false);
  assert.equal(iphone.shouldShowHistoryStatus(''), false);

  // Automatic "Close #number" and "bulk close" system comments are left out on iPhone.
  for (const note of ['Close #1234567', 'close #12', '[close #99]', 'Closed position #55', 'Close by #7', 'bulk close', 'Bulk Close', '[bulk close]', 'bulk_close', 'bulk close all']) {
    assert.equal(iphone.shouldShowHistoryNote(note), false, `"${note}" must be hidden`);
  }
  for (const note of ['EA close', 'scalper v2', 'close', 'Close at market', 'tp #3 reached']) {
    assert.equal(iphone.shouldShowHistoryNote(note), true, `"${note}" must stay`);
  }
  assert.equal(iphone.shouldShowHistoryNote(undefined), false);

  // Android hides auto-generated "bulk close" markers too, while keeping other tags/comments.
  const android = load(false);
  for (const status of ['filled', 'closed', 'canceled']) {
    assert.equal(android.shouldShowHistoryStatus(status), true);
  }
  for (const note of ['bulk close', 'Bulk Close', '[bulk close]', 'bulk-close', 'bulk close profitable']) {
    assert.equal(android.shouldShowHistoryNote(note), false, `Android must hide "${note}"`);
  }
  assert.equal(android.shouldShowHistoryNote('Close #1234567'), true);
  assert.equal(android.shouldShowHistoryNote('scalper v2'), true);
  assert.equal(android.shouldShowHistoryNote(undefined), false);
  assert.equal(android.shouldShowHistoryStatus(undefined), false);
});

test('New Order screen: the iPhone layout is fed by the same trading handlers as Android', () => {
  const ticket = readSource('src/features/trade/OrderTicketScreen.tsx');
  const layout = readSource('src/features/trade/OrderTicketIosLayout.tsx');
  const shell = readSource('src/features/trade/OrderTicketLaunchShell.tsx');

  assert.match(ticket, /const ORDER_TICKET_IOS_LAYOUT = Platform\.OS === 'ios';/);
  assert.match(ticket, /\{ORDER_TICKET_IOS_LAYOUT \? \(\s*<OrderTicketIosLayout/);

  // Same submit, same protection and same pending handlers as the Android layout below it.
  const iosProps = ticket.slice(ticket.indexOf('<OrderTicketIosLayout'), ticket.indexOf('{/* Compact header:'));
  assert.match(iosProps, /onPlaceMarket=\{\(side\) => \{ void handlePlaceOrder\(side\); \}\}/);
  assert.match(iosProps, /onPlacePending=\{\(\) => \{ void handlePlacePendingOrder\(\); \}\}/);
  assert.match(iosProps, /onStepProtection=\{handleStopLevelAdjustment\}/);
  assert.match(iosProps, /isSideDisabled=\{isSideActionDisabled\}/);
  assert.match(iosProps, /protectionLocked=\{protectionBackendLocked\}/);
  assert.match(iosProps, /pendingSubmitDisabled=\{pendingOrderPlacementBackendLocked \|\| tradeActionDisabled \|\| pendingEntryPrice <= 0\}/);
  assert.match(iosProps, /quoteUnavailableMessage=\{quoteIsUnavailable \? quoteUnavailableMessage : ''\}/);

  // The layout file only draws: it never sends an order itself.
  assert.doesNotMatch(layout, /ordersApi|placeMarketOrder|placePendingOrder/);
  assert.match(layout, /testID="order-ticket-sell-market-button"/);
  assert.match(layout, /testID="order-ticket-buy-market-button"/);
  assert.match(layout, /testID="order-ticket-pending-submit"/);

  // Locked order types cannot be chosen, and the market buttons keep the critical tap budget.
  assert.match(layout, /locked: isPendingOrderTypeBackendLocked\(type\)/);
  assert.equal(layout.match(/latencyBudgetMs=\{CRITICAL_TRADE_ACTION_MAX_LATENCY_MS\}/g)?.length, 2);

  // The loading preview matches the iOS layout so the screen does not jump on hand-over.
  assert.match(shell, /if \(ORDER_TICKET_SHELL_IOS_LOOK\) \{[\s\S]*<OrderTicketIosLaunchPreview/);
  assert.match(shell, /testID="order-ticket-launch-shell"/);
});

test('New Order screen: the big iPhone price is cut the MT5 way', () => {
  const layout = readSource('src/features/trade/OrderTicketIosLayout.tsx');
  const start = layout.indexOf('export function splitIosTicketPrice');
  const end = layout.indexOf('// Remembers which way a price last moved');
  assert.ok(start >= 0 && end > start, 'splitIosTicketPrice not found');

  // Run the real function text, without loading React Native.
  const code = ts.transpileModule(layout.slice(start, end).replace('export function', 'function'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const split = new Function(`${code}; return splitIosTicketPrice;`)() as (text: string) => {
    lead: string; big: string; raised: string;
  };

  // 5 and 3 decimals: two big digits and one small raised digit.
  assert.deepEqual(split('0.95049'), { lead: '0.95', big: '04', raised: '9' });
  assert.deepEqual(split('106.475'), { lead: '106.', big: '47', raised: '5' });

  // 2 and 4 decimals: the last two digits are big, nothing is raised.
  assert.deepEqual(split('3672.51'), { lead: '3672.', big: '51', raised: '' });
  assert.deepEqual(split('1.0854'), { lead: '1.08', big: '54', raised: '' });

  // One decimal, whole numbers and placeholders stay readable.
  assert.deepEqual(split('45210.5'), { lead: '45210.', big: '5', raised: '' });
  assert.deepEqual(split('45210'), { lead: '45210', big: '', raised: '' });
  assert.deepEqual(split('--'), { lead: '--', big: '', raised: '' });
});

test('Trade & History rows: iPhone uses unified premium SF Pro row typography without touching Android or above-list summaries', () => {
  const tradeRowStyles = readSource('src/ui/components/TradePositionRow/styles.ts');
  const tradeRow = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  const history = readSource('src/features/history/HistoryScreen.tsx');
  const pending = readSource('src/features/trade/PendingOrdersSection.tsx');

  const tradePlainBlock = tradeRowStyles.slice(tradeRowStyles.indexOf('rowPlain: {'));
  const historyPlainBlock = history.slice(
    history.indexOf('const hRow = StyleSheet.create({'),
    history.indexOf('const historyIosStyles = StyleSheet.create({'),
  );

  // Both Trade and History iOS plain trade rows share the exact refined institutional scale (no 24px hero or 700 bold wall).
  for (const [label, block] of [['TradePositionRow', tradePlainBlock], ['HistoryScreen', historyPlainBlock]] as const) {
    assert.match(block, /symbolPlain:\s*\{[\s\S]*fontSize:\s*FONT_SIZE\.lg,[\s\S]*fontWeight:\s*FONT_WEIGHT\.semibold,[\s\S]*letterSpacing:\s*LETTER_SPACING\.title,/, `${label} symbolPlain`);
    assert.match(block, /sideTextPlain:\s*\{[\s\S]*fontSize:\s*FONT_SIZE\.md,[\s\S]*fontWeight:\s*FONT_WEIGHT\.medium,/, `${label} sideTextPlain`);
    assert.match(block, /volumePlain:\s*\{[\s\S]*fontSize:\s*FONT_SIZE\.md,[\s\S]*fontWeight:\s*FONT_WEIGHT\.medium,[\s\S]*fontVariant:\s*TABULAR_NUMS,/, `${label} volumePlain`);
    assert.match(block, /pricePlain:\s*\{[\s\S]*fontSize:\s*FONT_SIZE\.md,[\s\S]*fontWeight:\s*FONT_WEIGHT\.regular,[\s\S]*fontVariant:\s*TABULAR_NUMS,/, `${label} pricePlain`);
    assert.match(block, /pnlPlain:\s*\{[\s\S]*fontSize:\s*FONT_SIZE\.xl,[\s\S]*fontWeight:\s*FONT_WEIGHT\.semibold,[\s\S]*letterSpacing:\s*LETTER_SPACING\.heading,[\s\S]*fontVariant:\s*TABULAR_NUMS,/, `${label} pnlPlain`);
    assert.doesNotMatch(block, /FONT_SIZE\.hero|FONT_WEIGHT\.bold/, `${label} iOS plain row must avoid hero/bold-wall weights`);
  }

  // Arrow icons on iOS plain rows are scaled down to 12px to match 13pt prices, while Android stays 14px.
  assert.match(tradeRow, /size=\{plain \? 12 : 14\}/);
  assert.match(history, /size=\{HISTORY_IOS_PLAIN \? 12 : 14\}/);

  // Pending order row typography refinements are enabled on both iOS and Android.
  assert.match(pending, /const PENDING_IOS_TYPOGRAPHY = Platform\.OS === 'ios' \|\| Platform\.OS === 'android';/);
  assert.match(pending, /PENDING_IOS_TYPOGRAPHY && styles\.symbolIos/);
  assert.match(pending, /PENDING_IOS_TYPOGRAPHY && styles\.orderPriceTextIos/);
});

test('History screen: Balance typography matches Trade screen on both iOS and Android', () => {
  const history = readSource('src/features/history/HistoryScreen.tsx');
  const details = readSource('src/features/history/HistoryIosDetails.tsx');

  // iOS-only surface helper matches TradeIosLayout's Balance row exactly (15pt Regular label + 15pt Regular tabular figure,
  // trailing colon, hidden separate currency suffix, 22px minHeight and 5px gap into Account ID directly beneath).
  const iosPlainFn = history.slice(history.indexOf('function withHistoryIosPlainSurfaces'));
  assert.match(iosPlainFn, /if \(!HISTORY_IOS_PLAIN\) return styles;/);
  assert.match(iosPlainFn, /summaryTop:\s*\{[\s\S]*minHeight:\s*22,[\s\S]*paddingVertical:\s*0,[\s\S]*paddingTop:\s*0,[\s\S]*paddingBottom:\s*5,/);
  assert.match(iosPlainFn, /summaryLabel:\s*\{[\s\S]*fontSize:\s*FONT_SIZE\.lg,[\s\S]*fontWeight:\s*FONT_WEIGHT\.regular,[\s\S]*textTransform:\s*'none',/);
  assert.match(iosPlainFn, /summaryBalanceValue:\s*\{[\s\S]*fontSize:\s*FONT_SIZE\.lg,[\s\S]*lineHeight:\s*LINE_HEIGHT\.lg,[\s\S]*fontWeight:\s*FONT_WEIGHT\.regular,[\s\S]*fontVariant:\s*TABULAR_NUMS,/);
  assert.match(iosPlainFn, /balanceQuickCurrency:\s*\{[\s\S]*display:\s*'none',/);
  assert.match(details, /list:\s*\{[\s\S]*paddingTop:\s*0,/);

  // Label uses primary text + trailing colon on iOS to match TradeIosLayout; Android retains muted card overline.
  assert.match(history, /style=\{\[styles\.summaryLabel, \{ color: HISTORY_IOS_PLAIN \? listT\.text : listT\.textMuted \}\]\}>\s*\{HISTORY_IOS_PLAIN \? `\$\{t\('Balance'\)\}:` : t\('Balance'\)\}\s*<\/Text>/);

  // Android base stylesheet matches TradeScreen's pinned hero card (`TYPE.overline` + `TYPE.kpi`).
  const baseStyles = history.slice(history.indexOf('function createHistoryStyles'), history.indexOf('const DARK_HISTORY_STYLES'));
  assert.match(baseStyles, /summaryTop:\s*\{ minHeight: 56,/);
  assert.match(baseStyles, /summaryLabel:\s*\{ \.\.\.TYPE\.overline,/);
  assert.match(baseStyles, /summaryBalanceValue:\s*\{ minWidth: 0, flexShrink: 1, \.\.\.TYPE\.kpi, textAlign: 'right' \}/);
});

test('2-Screen Quote Info Architecture: deduplicated Market Statistics and dedicated MT5 Properties screen (Quote Details removed)', () => {
  const statsScreen = readSource('src/features/quotes/MarketStatisticsScreen/MarketStatisticsScreen.tsx');
  const statsStyles = readSource('src/features/quotes/MarketStatisticsScreen/styles.ts');
  const propertiesScreen = readSource('src/features/quotes/SymbolPropertiesScreen/SymbolPropertiesScreen.tsx');
  const quotesScreen = readSource('src/features/quotes/QuotesScreen.tsx');
  const layout = readSource('app/_layout.tsx');

  // 1) Market Statistics (/quotes/market-statistics): pure real-time session analytics with zero duplicate overview grid, static Digits, or synthetic Market Sentiment.
  assert.match(statsScreen, /IosGlassSurface/);
  assert.match(statsScreen, /splitIosTicketPrice/);
  assert.match(statsScreen, /t\('Session Prices'\)/);
  assert.match(statsScreen, /t\('Day Range'\)/);
  assert.doesNotMatch(statsScreen, /Market Overview|label: 'Digits'|overviewTiles|Market Sentiment|Derived from session range/);
  assert.match(statsStyles, /perfStrip:/);
  assert.match(statsStyles, /analyticsCard:/);

  // 2) Properties (/quotes/properties): dedicated flat MT5-style Contract Specification & Trading Hours screen.
  assert.match(propertiesScreen, /export function SymbolPropertiesScreen/);
  assert.match(propertiesScreen, /<SymbolSpecificationSurface/);
  assert.match(propertiesScreen, /variant="mt5"/);
  assert.doesNotMatch(propertiesScreen, /handleTrade|OrderTicket|calculateMarketSentiment/);
  assert.match(layout, /name='quotes\/properties'/);
  assert.doesNotMatch(layout, /name='quotes\/details'/);

  // 3) Quotes action sheet exposes Market Statistics & Properties (Quote Details removed).
  assert.doesNotMatch(quotesScreen, /label: t\('Quote Details'\)/);
  assert.match(quotesScreen, /label: t\('Market Statistics'\)[\s\S]*onPress: \(\) => openMarketStatisticsForSymbol\(sym\)/);
  assert.match(quotesScreen, /label: t\('Properties'\)[\s\S]*onPress: \(\) => openPropertiesForSymbol\(sym\)/);
});

test('Modify Position screen: iPhone uses New Order layout fed by the same SL/TP coordinator handlers as Android', () => {
  const screen = readSource('src/features/trade/ModifyPositionScreen.tsx');
  const iosLayout = readSource('src/features/trade/ModifyPositionIosLayout.tsx');

  // Strictly gated to iOS so Android keeps its card layout and test contracts intact.
  assert.match(screen, /const MODIFY_POSITION_IOS_LAYOUT = Platform\.OS === 'ios';/);
  assert.match(screen, /\{MODIFY_POSITION_IOS_LAYOUT \? \(\s*iosOrderMode === 'modify' \? \(\s*<ModifyPositionIosLayout/);
  assert.match(screen, /<EmbeddedOrderTicketScreen[\s\S]*initialOrderType=\{iosOrderMode\}[\s\S]*onSelectModifyPosition=\{\(\) => setIosOrderMode\('modify'\)\}/);

  // iOS Modify Position includes the full order-type dropdown (Modify Position + Market + all 6 Pending types) and locked volume summary pill.
  assert.match(iosLayout, /<IosOptionSelector[\s\S]*testID="modify-position-ios-order-type"/);
  assert.match(iosLayout, /CHART_ORDER_TYPES\.map/);
  assert.match(iosLayout, /volumeLockedPill/);

  // iOS layout receives the exact same validation, stepper, input, picker, and coordinator submit handlers.
  const iosProps = screen.slice(
    screen.indexOf('<ModifyPositionIosLayout'),
    screen.indexOf('{/* Header */}'),
  );
  assert.match(iosProps, /onBack=\{handleBack\}/);
  assert.match(iosProps, /onOpenPositionPicker=\{handleOpenPositionPicker\}/);
  assert.match(iosProps, /onStepSlDown=\{\(\) => handleStepSl\(-pipSize \* 10\)\}/);
  assert.match(iosProps, /onStepSlUp=\{\(\) => handleStepSl\(pipSize \* 10\)\}/);
  assert.match(iosProps, /onStepTpDown=\{\(\) => handleStepTp\(-pipSize \* 10\)\}/);
  assert.match(iosProps, /onStepTpUp=\{\(\) => handleStepTp\(pipSize \* 10\)\}/);
  assert.match(iosProps, /onSlChange=\{handleSlChange\}/);
  assert.match(iosProps, /onTpChange=\{handleTpChange\}/);
  assert.match(iosProps, /onSlBlur=\{handleSlBlur\}/);
  assert.match(iosProps, /onTpBlur=\{handleTpBlur\}/);
  assert.match(iosProps, /onModify=\{handleModify\}/);
  assert.match(iosProps, /canModify=\{canModifyPosition\}/);

  // Pure presentational enterprise iOS layout (glass back, split live prices, rounded Modify Position CTA, graph removed).
  assert.doesNotMatch(iosLayout, /positionsApi|submitModifyPosition/);
  assert.doesNotMatch(iosLayout, /#12151C|#10B981/);
  assert.match(iosLayout, /IosGlassSurface/);
  assert.match(iosLayout, /splitIosTicketPrice/);
  assert.doesNotMatch(iosLayout, /<LiveOrderTickExecutionGraph/);
  assert.match(iosLayout, /testID="modify-position-submit"/);
  assert.match(iosLayout, /latencyBudgetMs=\{CRITICAL_TRADE_ACTION_MAX_LATENCY_MS\}/);

  // Broker tickSize is resolved from normalized InstrumentMetaDTO (`instrumentMeta?.tickSize`).
  assert.match(screen, /const candidates = \[instrumentMeta\?\.tickSize, rawTickSize, executableQuote\?\.tickSize\];/);

  // SL displays in red and TP displays in green on iOS Modify Position.
  assert.match(iosLayout, /sl: isDark \? '#EF4444' : '#DC2626'/);
  assert.match(iosLayout, /tp: isDark \? '#22C55E' : '#16A34A'/);
  assert.match(iosLayout, /kind="sl"[\s\S]*valueColor=\{colors\.sl\}/);
  assert.match(iosLayout, /kind="tp"[\s\S]*valueColor=\{colors\.tp\}/);
});

test('New Order pending orders: criteria-driven blue/red Place button and white Price / red SL / green TP colors', () => {
  const iosOrder = readSource('src/features/trade/OrderTicketIosLayout.tsx');
  const orderScreen = readSource('src/features/trade/OrderTicketScreen.tsx');
  const tickGraph = readSource('src/features/trade/OrderTickExecutionGraph/OrderTickExecutionGraph.tsx');

  // Pending order defaults only reset when switching order type (not when user clears Price to retype).
  assert.match(orderScreen, /const shouldResetPendingDefaults =\s*lastConfiguredPendingOrderTypeRef\.current !== orderType;/);
  assert.match(orderScreen, /if \(!Number\.isFinite\(nextPrice\) \|\| nextPrice <= 0\) \{\s*setPendingEntryPrice\(0\);\s*return;\s*\}/);

  // Live criteria validation drives Place button highlight: blue for Buy pending, red for Sell pending, muted otherwise.
  assert.match(iosOrder, /validatePendingOrder\(\{/);
  assert.match(iosOrder, /const isBuyPending = orderType\.startsWith\('Buy'\);/);
  assert.match(iosOrder, /const placeButtonColor = pendingCriteriaMatched\s*\? \(isBuyPending \? colors\.buy : colors\.sell\)\s*: colors\.placeButton;/);
  assert.match(iosOrder, /disabled=\{placeButtonDisabled\}/);

  // Value colors: Price = white, Stop Loss = red, Take Profit = green in both form rows and tick execution graph.
  assert.match(iosOrder, /priceValue: isDark \? '#FFFFFF' : T\.text/);
  assert.match(iosOrder, /sl: isDark \? '#EF4444' : '#DC2626'/);
  assert.match(iosOrder, /tp: isDark \? '#22C55E' : '#16A34A'/);
  assert.match(iosOrder, /label=\{t\('Price'\)\}[\s\S]*valueColor=\{colors\.priceValue\}/);
  assert.match(iosOrder, /label=\{t\('Stop Loss'\)\}[\s\S]*valueColor=\{colors\.sl\}/);
  assert.match(iosOrder, /label=\{t\('Take Profit'\)\}[\s\S]*valueColor=\{colors\.tp\}/);

  // Tick execution graph mirrors white Price, red SL, green TP (including off-scale pinned edge pills).
  assert.match(tickGraph, /id: 'tp'[\s\S]*lineColor: isDark \? '#22C55E' : '#16A34A'/);
  assert.match(tickGraph, /id: 'entry'[\s\S]*lineColor: isDark \? '#FFFFFF' : '#111827'/);
  assert.match(tickGraph, /id: 'sl'[\s\S]*lineColor: isDark \? '#EF4444' : '#DC2626'/);
  assert.match(tickGraph, /offScaleLevelTags\.map/);
});

test('Pending expiration offers all 4 types (GTC, Today, Specified, Specified day) and Quotes option is named Order', () => {
  const pendingFields = readSource('src/features/trade/PendingOrderFields.tsx');
  const iosOrder = readSource('src/features/trade/OrderTicketIosLayout.tsx');
  const modifyScreen = readSource('src/features/trade/ModifyPositionScreen.tsx');
  const quotesScreen = readSource('src/features/quotes/QuotesScreen.tsx');
  const tradeIos = readSource('src/features/trade/TradeScreen/TradeIosLayout.tsx');

  // All 4 expiration types are available in PendingExpirationPicker (used by Order, Modify Position pending modes, and Edit Pending Order).
  assert.match(pendingFields, /\{\s*key:\s*'GTC',\s*label:\s*'GTC'/);
  assert.match(pendingFields, /\{\s*key:\s*'DAY',\s*label:\s*'Today'/);
  assert.match(pendingFields, /\{\s*key:\s*'SPECIFIED',\s*label:\s*'Specified'/);
  assert.match(pendingFields, /\{\s*key:\s*'SPECIFIED_DAY',\s*label:\s*'Specified day'/);
  assert.match(pendingFields, /specifiedMode === 'datetime' \? \(/);

  // OrderTicketIosLayout uses PendingExpirationPicker and renders distinct labels for Specified day vs Specified;
  // ModifyPositionScreen embeds OrderTicketScreen so both screens share all 4 expiration types.
  assert.match(iosOrder, /<PendingExpirationPicker/);
  assert.match(iosOrder, /isEndOfLocalDayTimestamp\(expirySeconds\)/);
  assert.match(modifyScreen, /<EmbeddedOrderTicketScreen/);

  // Action option shows "Order" rather than "New Order".
  assert.match(quotesScreen, /label:\s*t\('Order'\),[\s\S]*onPress:\s*\(\)\s*=>\s*openOrderTicketForSymbol\(sym\)/);
  assert.doesNotMatch(quotesScreen, /t\('New Order'\)/);
  assert.match(tradeIos, /accessibilityLabel=\{t\('Order'\)\}/);
  assert.doesNotMatch(tradeIos, /t\('New Order'\)/);

  // Android parity & Fabric safety: PendingExpirationPicker gates adjustsFontSizeToFit to iOS only
  // (preventing Android Fabric TextLayoutManager 0px collapse), OrderTicketScreen validates pending
  // criteria for Blue/Red Place button on Android too, and ModifyPositionScreen supports order-type switching on Android.
  assert.match(pendingFields, /adjustsFontSizeToFit=\{Platform\.OS === 'ios'\}/);
  const orderScreen = readSource('src/features/trade/OrderTicketScreen.tsx');
  assert.match(orderScreen, /androidPendingCriteriaMatched/);
  assert.match(orderScreen, /embeddedHost\?\.modifyPositionLabel && embeddedHost\?\.onSelectModifyPosition/);
  assert.match(modifyScreen, /\) : iosOrderMode !== 'modify' \? \(\s*<EmbeddedOrderTicketScreen/);
});

test('Order screen market buttons show only Sell/Buy (one-click style) and pending button shows the selected pending order type', () => {
  const iosOrder = readSource('src/features/trade/OrderTicketIosLayout.tsx');
  const orderScreen = readSource('src/features/trade/OrderTicketScreen.tsx');
  const launchShell = readSource('src/features/trade/OrderTicketLaunchShell.tsx');

  // iOS Market Execution buttons: only Sell and Buy (no "Sell by Market" / "Buy by Market"), instant press-in.
  assert.doesNotMatch(iosOrder, /Sell by Market|Buy by Market/);
  assert.match(iosOrder, /testID="order-ticket-sell-market-button"[\s\S]*?<Text style=\{styles\.actionText\}>\{t\('Sell'\)\}<\/Text>/);
  assert.match(iosOrder, /testID="order-ticket-buy-market-button"[\s\S]*?<Text style=\{styles\.actionText\}>\{t\('Buy'\)\}<\/Text>/);
  assert.match(iosOrder, /onPress=\{\(\) => props\.onPlaceMarket\(TRADE_SIDE\.sell\)\}\s*activateOnPressIn/);
  assert.match(iosOrder, /onPress=\{\(\) => props\.onPlaceMarket\(TRADE_SIDE\.buy\)\}\s*activateOnPressIn/);

  // iOS Pending Order button shows the exact selected order type (e.g., Buy Limit, Sell Limit, Buy Stop, ...), not generic "Place".
  assert.match(iosOrder, /testID="order-ticket-pending-submit"[\s\S]*?<Text style=\{styles\.actionText\}>\{t\(orderType\)\}<\/Text>/);
  assert.doesNotMatch(iosOrder, /<Text style=\{styles\.actionText\}>\{t\('Place'\)\}<\/Text>/);

  // Android Market Execution buttons: only SELL and BUY (no Lots sublabel), instant press-in.
  assert.match(orderScreen, /onPress=\{\(\) => \{ void handlePlaceOrder\(action\.side\); \}\}\s*activateOnPressIn/);
  assert.doesNotMatch(orderScreen, /styles\.execLots/);
  assert.doesNotMatch(launchShell, /styles\.execLots/);

  // Android Pending Order button shows the exact selected order type (no "PLACE " prefix).
  assert.match(orderScreen, /testID="order-ticket-pending-submit"[\s\S]*?<Text style=\{styles\.execCta\}>\{t\(orderType\)\.toUpperCase\(\)\}<\/Text>/);
  assert.doesNotMatch(orderScreen, />PLACE \{orderType\.toUpperCase\(\)\}</);
});
