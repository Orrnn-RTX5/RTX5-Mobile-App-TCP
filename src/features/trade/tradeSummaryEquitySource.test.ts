import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readTradeSummarySource = () => readFileSync(resolve(process.cwd(), 'src/features/trade/TradeScreen/SummaryHeader.tsx'), 'utf8');
const readTradeScreenSource = () => readFileSync(resolve(process.cwd(), 'src/features/trade/TradeScreen/TradeScreen.tsx'), 'utf8');
const readTradeStylesSource = () => readFileSync(resolve(process.cwd(), 'src/features/trade/TradeScreen/styles.ts'), 'utf8');

/** Splits SummaryHeader into its pinned hero half and its scrolling details half. */
function summaryHeaderHalves() {
  const summarySource = readTradeSummarySource();
  const heroStart = summarySource.indexOf('const LiveUnrealizedPnLHeader = React.memo(');
  const detailsStart = summarySource.indexOf('export const TradeSummaryDetailsHeader = React.memo(');

  assert.notEqual(heroStart, -1);
  assert.notEqual(detailsStart, -1);
  assert.ok(heroStart < detailsStart);

  return {
    summarySource,
    hero: summarySource.slice(heroStart, detailsStart),
    details: summarySource.slice(detailsStart),
  };
}

test('trade summary keeps equity in expanded details, not the floating pnl header', () => {
  const { hero, details } = summaryHeaderHalves();

  assert.match(hero, /\{t\('Floating Profit\/Loss'\)\}/);
  assert.match(hero, /\{fmt\.pnlPrecise\(safeFloating\)\} \{accountCurrency\}/);
  assert.doesNotMatch(hero, /\{t\('Equity'\)\}/);
  assert.doesNotMatch(hero, /\{fmt\.decimal\(safeEquity\)\}/);
  assert.match(details, /\{t\('Equity'\)\}[\s\S]*\{fmt\.decimal\(safeEquity\)\}/);
});

test('trade floating pnl hero hides completely when flat and remains visible when collapsed with open positions', () => {
  const { hero, summarySource } = summaryHeaderHalves();

  assert.match(hero, /if \(!hasOpenPositions\) \{\s*return null;\s*\}/);

  const gateStart = hero.indexOf('{hasOpenPositions ? (');
  const valueIndex = hero.indexOf('{fmt.pnlPrecise(safeFloating)} {accountCurrency}');
  const gateEnd = hero.indexOf(') : null}', valueIndex);

  assert.notEqual(gateStart, -1);
  assert.notEqual(valueIndex, -1);
  assert.notEqual(gateEnd, -1);
  assert.ok(
    gateStart < valueIndex && valueIndex < gateEnd,
    'the floating P/L shows live value only when positions are open and never renders 0.00 when flat',
  );
  assert.doesNotMatch(hero, /0\.00 \{accountCurrency\}/);

  assert.match(hero, /hasOpenPositions: boolean/);
  assert.match(summarySource, /hasOpenPositions=\{positions\.length > 0\}/);
  assert.doesNotMatch(hero, /detailsVisible\s*(?:\?|&& hasOpenPositions)/);
  assert.match(hero, /\{t\('Floating Profit\/Loss'\)\}/);
});

test('trade summary renders normalized margin fields and uses the REST summary as fallback', () => {
  const summarySource = readTradeSummarySource();

  assert.match(summarySource, /label=\{t\('Margin'\)\} value=\{fmt\.decimal\(safeMargin\)\}/);
  assert.match(summarySource, /label=\{t\('Free Margin'\)\} value=\{fmt\.decimal\(safeFreeMargin\)\}/);

  // Backend zero and unavailable margin levels render as an explicit zero.
  assert.match(summarySource, /label=\{t\('Margin Level'\)\} value=\{formatMarginLevel\(safeMarginLevel, fmt\.decimal\)\}/);
  assert.match(summarySource, /floating: restAccountSummary\.profit/);
  assert.match(summarySource, /restTradingAccount \?\? selectedTradingAccount/);
  assert.match(summarySource, /staleMetrics: restAccountSummary\.staleMetrics/);
  assert.match(summarySource, /metricFlags: state\.metricFlags/);
});

test('trade pins its hero when space permits and scrolls account details and positions header', () => {
  const { summarySource, hero, details } = summaryHeaderHalves();
  const tradeScreenSource = readTradeScreenSource();

  // The scroll-direction collapse animation is gone — the details scroll for real,
  // exactly like the History screen's summary details.
  assert.doesNotMatch(summarySource, /visibilityProgress|useAnimatedStyle|summaryMetricsReveal|react-native-reanimated/);
  assert.doesNotMatch(tradeScreenSource, /tradeSummaryVisibility|animateTradeSummaryVisibility|handleTradePositionsScroll|TRADE_SUMMARY_/);
  assert.doesNotMatch(tradeScreenSource, /onScrollBeginDrag=|onScrollEndDrag=|onMomentumScrollEnd=/);

  // The pinned hero is a tap target that toggles the persisted details visibility.
  assert.match(hero, /latencyLabel="trade\.summary\.toggle"/);
  assert.match(hero, /accessibilityState=\{\{ expanded: detailsVisible \}\}/);
  assert.match(hero, /detailsVisible && s\.summaryBlockFused/);
  assert.match(summarySource, /state\.tradeSummaryDetailsVisible/);
  assert.match(summarySource, /state\.setTradeSummaryDetailsVisible/);

  // History parity: the toggle is the row itself, with no extra affordance chrome.
  assert.doesNotMatch(summarySource, /summaryDetailsActionLabel|summaryDetailsActionIcon/);
  assert.doesNotMatch(summarySource, /t\('Hide'\)|t\('Details'\)|expand-outline|chevron-up/);

  // The scrolling half holds the details card and the Positions/Bulk header.
  assert.match(details, /showSummaryDetails \? \(/);
  assert.match(details, /s\.summaryDetailsCard[\s\S]*s\.positionsHeader/);
  assert.match(details, /latencyLabel="trade\.bulk\.open"[\s\S]*activateOnTouchStart/);

  // It renders from the FlatList header (memoized), and the list is still threaded through
  // TradeSummaryHeader so the pinned hero stays its earlier sibling in the tree.
  assert.match(tradeScreenSource, /const tradeListHeaderComponent = useMemo\(\s*\(\) => \(\s*<TradeSummaryDetailsHeader/);
  assert.match(tradeScreenSource, /ListHeaderComponent=\{tradeListHeaderComponent\}/);
  assert.match(tradeScreenSource, /<TradeSummaryHeader[\s\S]*active=\{tradeLiveActive\}/);
  assert.match(tradeScreenSource, /const scrollSummary = shouldScrollTradingSummary\(useResponsiveLayout\(\)\);/);
  assert.match(tradeScreenSource, /const isIosStickyHero = Platform\.OS === 'ios' && !scrollSummary;/);
  assert.match(tradeScreenSource, /<TradeSummaryHeader[\s\S]*scrollSummary=\{scrollSummary\}/);
  assert.match(tradeScreenSource, /<TradeSummaryDetailsHeader[\s\S]*scrollSummary=\{scrollSummary\}/);
  assert.match(tradeScreenSource, /Animated\.event\(\s*\[\{ nativeEvent: \{ contentOffset: \{ y: iosScrollY \} \} \}\],\s*\{ useNativeDriver: true \}/);
  assert.match(tradeScreenSource, /iosScrollY\.interpolate\(\{\s*inputRange: \[-1000, 0, 1\],\s*outputRange: \[1000, 0, 0\],\s*extrapolateLeft: 'extend',\s*extrapolateRight: 'clamp'/);
  assert.match(tradeScreenSource, /<Animated\.FlatList[\s\S]*bounces[\s\S]*alwaysBounceVertical[\s\S]*automaticallyAdjustContentInsets=\{false\}[\s\S]*contentInsetAdjustmentBehavior="never"[\s\S]*scrollEventThrottle=\{16\}[\s\S]*onScroll=\{iosHeroScrollEvent\}/);
  assert.match(summarySource, /const iosStickyHeroAnimatedStyle = useMemo\(/);
  assert.match(summarySource, /if \(iosStickyHero && !scrollSummary\)/);
  assert.match(summarySource, /s\.iosStickyHeroOverlay/);
  assert.match(summarySource, /\{!scrollSummary \? <TradeFloatingSummaryHeader/);
  assert.match(details, /\{scrollSummary \? <TradeFloatingSummaryHeader/);
  assert.match(details, /scrollSummary && s\.summaryDetailsCardScrolling/);
  assert.match(details, /useIosStickySpacer && s\.summaryDetailsCardIosSticky/);
  assert.ok(
    tradeScreenSource.indexOf('<TradeSummaryHeader') < tradeScreenSource.indexOf('<FlatList'),
    'the pinned hero must still precede the positions FlatList',
  );
});

test('trade summary shares one live account subscription between both halves', () => {
  const { summarySource } = summaryHeaderHalves();

  // useLiveSymbolQuotes attaches a per-symbol tick listener and commits a snapshot
  // every frame, so the two halves must not each call the hook.
  assert.equal(summarySource.match(/useTradeLiveAccountSummary\(\{/g)?.length, 1);
  assert.match(summarySource, /React\.createContext<TradeAccountSummary>/);
  assert.match(summarySource, /<TradeAccountSummaryContext\.Provider value=\{account\}>/);
  assert.match(summarySource, /const account = React\.useContext\(TradeAccountSummaryContext\)/);
  assert.match(summarySource, /\{children\}/);
});

test('active and inactive Trade tab labels share one live P/L subscription owner', () => {
  const badgeSource = readFileSync(resolve(process.cwd(), 'src/features/trade/TradeTabFloatingPnl.tsx'), 'utf8');
  const tabsSource = readFileSync(resolve(process.cwd(), 'app/(tabs)/_layout.tsx'), 'utf8');
  const providerStart = badgeSource.indexOf('export const TradeTabFloatingPnlProvider');
  const labelStart = badgeSource.indexOf('export const TradeTabFloatingPnl =');
  assert.ok(providerStart >= 0 && labelStart > providerStart);
  assert.equal(badgeSource.match(/useTradeLiveAccountSummary\(\{/g)?.length, 1);
  assert.match(badgeSource.slice(providerStart, labelStart), /<TradeTabFloatingPnlContext\.Provider value=\{floating\}>\s*\{children\}/);

  // Both native label layers still render instantly, but neither owns quote
  // listeners or a second copy of the position/account derivation.
  assert.match(badgeSource.slice(labelStart), /useContext\(TradeTabFloatingPnlContext\)/);
  assert.doesNotMatch(badgeSource.slice(labelStart), /usePositionsState\(|useTradeLiveAccountSummary\(|useResolvedTradingLogin\(/);
  assert.match(tabsSource, /renderPresentation\(inactiveColor\)/);
  assert.match(tabsSource, /renderPresentation\(activeColor\)/);
  assert.equal(tabsSource.match(/<TradeTabFloatingPnlProvider>/g)?.length, 1);
  assert.match(tabsSource, /return routeName === 'trade'\s*\? <TradeTabFloatingPnlProvider>\{presentation\}<\/TradeTabFloatingPnlProvider>\s*: presentation/);
});

test('trade summary details bleed past the clip boundary so a fast fling cannot open a seam', () => {
  const stylesSource = readTradeStylesSource();

  const bleed = Number(/const TRADE_SUMMARY_OVERSCROLL_BLEED = (\d+);/.exec(stylesSource)?.[1]);
  assert.ok(Number.isFinite(bleed), 'TRADE_SUMMARY_OVERSCROLL_BLEED must be a numeric constant');
  assert.ok(bleed >= 48, `bleed of ${bleed}px is too small to cover a fast-fling overscroll`);

  const detailsStart = stylesSource.indexOf('summaryDetailsCard: {');
  const detailsEnd = stylesSource.indexOf('summaryBlock: {', detailsStart);
  assert.notEqual(detailsStart, -1);
  assert.notEqual(detailsEnd, -1);
  const detailsStyle = stylesSource.slice(detailsStart, detailsEnd);

  // Pulled up by the bleed and padded back down by the same amount: the rows keep
  // their position and the content height is unchanged, but card background and
  // side borders cover the boundary instead of screen background.
  assert.match(detailsStyle, /marginTop: -TRADE_SUMMARY_OVERSCROLL_BLEED/);
  assert.match(detailsStyle, /paddingTop: TRADE_SUMMARY_OVERSCROLL_BLEED/);
  assert.match(detailsStyle, /summaryDetailsCardScrolling: \{ marginTop: 0, paddingTop: 0 \}/);

  // Fused with the pinned hero: no top edge, square top corners, shared shell.
  assert.match(detailsStyle, /borderTopWidth: 0/);
  assert.match(detailsStyle, /borderTopLeftRadius: 0/);
  assert.match(detailsStyle, /borderTopRightRadius: 0/);
  assert.match(detailsStyle, /borderRadius: 16/);
  assert.match(detailsStyle, /borderWidth: 1/);
  assert.match(detailsStyle, /borderColor: T\.border/);
});

test('trade hero card squares its bottom edge only while the details are expanded', () => {
  const stylesSource = readTradeStylesSource();
  const fusedStart = stylesSource.indexOf('summaryBlockFused: {');
  const fusedEnd = stylesSource.indexOf('summaryDetailsCard: {', fusedStart);

  assert.notEqual(fusedStart, -1);
  assert.notEqual(fusedEnd, -1);
  const fusedStyle = stylesSource.slice(fusedStart, fusedEnd);

  assert.match(fusedStyle, /borderBottomWidth: 0/);
  assert.match(fusedStyle, /borderBottomLeftRadius: 0/);
  assert.match(fusedStyle, /borderBottomRightRadius: 0/);
});
