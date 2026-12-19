// =============================================================================
// FILE: historySummaryScrollStructureSource.test.ts
//
// What this test file protects:
// The layout of the top of the History screen: the balance card stays fixed above the list when
// there is room, while the summary details grid scrolls with the list, and the two still look like
// one card.
//
// How it checks: it reads the History screen source as text, splits it into the fixed part and the
// list header part, and checks which pieces are in which part and in what order. It also checks
// the style values that join the two cards and the "pull-up" trick that hides a gap during fast
// scrolling.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// The labels of the summary details grid.
const DETAILS_LABELS = ['Account ID', 'Deposit', 'Closed P/L', 'Commission', 'Range'];

// Finds the screen's main parts in the source text: the balance header block, the fixed area above
// the list, and the list header.
/**
 * Splits the History screen render into the pinned region (siblings of the
 * FlatList, which never move) and the scrolling list header, so we can assert
 * exactly which parts of the account summary participate in the scroll.
 */
function historyScreenRegions() {
  const source = readSource('src/features/history/HistoryScreen.tsx');
  const bodyStart = source.indexOf('const historyBodyContent = useMemo(() => {');
  const summaryHeaderStart = source.indexOf('const historySummaryHeader = (', bodyStart);
  const listHeaderCallStart = source.indexOf('const listHeader = (', summaryHeaderStart);
  const iosStickyBranchStart = source.indexOf('if (isIosStickyHero) {', listHeaderCallStart);
  const flatListStart = source.indexOf('<FlatList', iosStickyBranchStart);
  const screenStart = source.indexOf('<Screen noBottomInset', flatListStart);
  const listHeaderComponentStart = source.indexOf('const HistoryListHeader = memo(', screenStart);
  const listHeaderComponentEnd = source.indexOf('const HistoryItemRow = memo(', listHeaderComponentStart);

  assert.notEqual(bodyStart, -1);
  assert.notEqual(summaryHeaderStart, -1);
  assert.notEqual(listHeaderCallStart, -1);
  assert.notEqual(iosStickyBranchStart, -1);
  assert.notEqual(flatListStart, -1);
  assert.notEqual(screenStart, -1);
  assert.notEqual(listHeaderComponentStart, -1);
  assert.notEqual(listHeaderComponentEnd, -1);

  return {
    source,
    summaryHeader: source.slice(summaryHeaderStart, listHeaderCallStart),
    iosStickyBranch: source.slice(iosStickyBranchStart, flatListStart),
    pinned: source.slice(iosStickyBranchStart, flatListStart),
    listHeader: source.slice(listHeaderComponentStart, listHeaderComponentEnd),
  };
}

// The balance and its open/close toggle sit outside the list on normal screens (inside it on small
// ones), and every part of the details grid lives in the scrolling list header.
test('history pins the balance when space permits and scrolls its details grid', () => {
  const { pinned, listHeader, summaryHeader, iosStickyBranch, source } = historyScreenRegions();

  // The balance header (and its expand/collapse toggle) stays outside the list.
  assert.match(summaryHeader, /styles\.summaryTop/);
  assert.match(summaryHeader, /styles\.summaryBlock/);
  assert.match(summaryHeader, /Number\.isFinite\(balance\) \? fmt\.decimal\(balance\) : '--'/);
  assert.match(summaryHeader, /styles\.summaryBalanceInline[\s\S]*styles\.balanceQuickCurrency/);
  assert.match(summaryHeader, /t\('Balance'\)/);
  assert.doesNotMatch(summaryHeader, /historySummaryDetailsVisible\s*\?/);
  assert.match(summaryHeader, /toggleHistorySummaryDetails/);
  assert.match(source, /shouldScrollTradingSummary\(useResponsiveLayout\(\)\)/);
  assert.match(pinned, /\{!scrollSummary \? historySummaryHeader : null\}/);
  assert.match(listHeader, /\{scrollSummary \? summaryHeader : null\}/);
  assert.match(listHeader, /scrollSummary && styles\.summaryDetailsCardScrolling/);
  assert.match(listHeader, /useIosStickySpacer && styles\.summaryDetailsCardIosSticky/);

  // Strictly iOS-only sticky Account Summary + Balance overlay keeps pull-down bounce glued as one
  // rigid card across all iOS devices (iPhone SE through Pro Max & iPads) without touching Android.
  assert.match(source, /const isIosStickyHero = Platform\.OS === 'ios' && !scrollSummary;/);
  assert.match(source, /Animated\.event\(\s*\[\{ nativeEvent: \{ contentOffset: \{ y: iosScrollY \} \} \}\],\s*\{ useNativeDriver: true \}/);
  assert.match(source, /iosScrollY\.interpolate\(\{\s*inputRange: \[-1000, 0, 1\],\s*outputRange: \[1000, 0, 0\],\s*extrapolateLeft: 'extend',\s*extrapolateRight: 'clamp'/);
  assert.match(iosStickyBranch, /styles\.iosStickySummaryHost/);
  assert.match(iosStickyBranch, /<Animated\.FlatList[\s\S]*bounces[\s\S]*alwaysBounceVertical[\s\S]*automaticallyAdjustContentInsets=\{false\}[\s\S]*contentInsetAdjustmentBehavior="never"[\s\S]*scrollEventThrottle=\{1\}[\s\S]*onScroll=\{iosHeroScrollEvent\}/);
  assert.match(source, /const iosStickyHeroAnimatedStyle = useMemo\(\s*\(\) => \[styles\.iosStickyHeroOverlay, \{ transform: \[\{ translateY: iosHeroTranslateY \}\] \}\]/);
  assert.match(iosStickyBranch, /onLayout=\{handleIosHeroOverlayLayout\}[\s\S]*style=\{iosStickyHeroAnimatedStyle\}/);
  assert.match(source, /handleIosHeroLayout\(measuredHeight\)/);
  assert.match(summaryHeader, /<View pointerEvents="none">\s*<Text style=\{styles\.accountSummaryHeading\}>/);
  assert.match(listHeader, /\{useIosStickySpacer \? <View pointerEvents="none" style=\{\{ height: iosStickyHeroSpacerHeight \}\} \/> : null\}/);
  assert.match(source, /summaryDetailsCardIosSticky: \{ marginTop: -1, paddingTop: 1 \}/);

  // Nothing from the details grid may remain pinned.
  assert.doesNotMatch(pinned, /summaryDetailsCard/);
  assert.doesNotMatch(pinned, /styles\.gridRow/);
  for (const label of DETAILS_LABELS) {
    assert.doesNotMatch(pinned, new RegExp(`t\\('${label}'\\)`), `${label} must not be pinned`);
  }

  // The whole grid now lives in the scrolling list header, still collapsible.
  assert.match(listHeader, /historySummaryDetailsVisible \? \(/);
  assert.match(listHeader, /styles\.summaryDetailsCard/);
  for (const label of DETAILS_LABELS) {
    assert.match(listHeader, new RegExp(`t\\('${label}'\\)`), `${label} must scroll with the list`);
  }
  assert.doesNotMatch(listHeader, /t\('Symbol'\)|t\('Swap'\)/);
});

// In the list header, the details grid comes first, then the controls card with the tabs, then the
// Android "Trade Records" title. iPhone skips that title.
test('history list header orders details grid, then tabs, then trade records', () => {
  const { listHeader } = historyScreenRegions();
  const detailsIndex = listHeader.indexOf('styles.summaryDetailsCard');
  const controlsIndex = listHeader.indexOf('styles.topBlock');
  const recordsIndex = listHeader.indexOf('styles.sectionHeader');

  assert.notEqual(detailsIndex, -1);
  assert.notEqual(controlsIndex, -1);
  assert.notEqual(recordsIndex, -1);
  assert.ok(
    detailsIndex < controlsIndex,
    'summary details must scroll away before the Orders/Positions/Deals controls',
  );

  assert.ok(controlsIndex < recordsIndex, 'controls card must precede the Trade Records header');
  assert.match(listHeader, /\{HISTORY_IOS_PLAIN \? null : \(/);
  assert.match(listHeader, /t\('Trade Records'\)/);
});

// The Range cell in the scrolling grid still opens the date filter.
test('history summary details stay reachable from the scrolling grid', () => {
  const { listHeader } = historyScreenRegions();
  const detailsStart = listHeader.indexOf('styles.summaryDetailsCard');
  const detailsEnd = listHeader.indexOf('styles.topBlock', detailsStart);
  const detailsGrid = listHeader.slice(detailsStart, detailsEnd);

  // The Range cell keeps opening the filter host after the move.
  assert.match(detailsGrid, /onPress=\{openHistoryFilter\}/);
  assert.match(detailsGrid, /latencyLabel="history\.filter\.open"/);
});

// While the grid is open, the balance card squares its bottom corners and the grid has no top edge
// and square top corners, so they join into one card.
test('history balance header and scrolling details still render as one card', () => {
  const source = readSource('src/features/history/HistoryScreen.tsx');
  const { summaryHeader } = historyScreenRegions();

  // The pinned card squares its bottom edge only while the grid is expanded.
  assert.match(
    summaryHeader,
    /\[styles\.summaryBlock, historySummaryDetailsVisible && styles\.summaryBlockFused\]/,
  );

  const fusedStart = source.indexOf('summaryBlockFused: {');
  const detailsStart = source.indexOf('summaryDetailsCard: {');
  const detailsEnd = source.indexOf('gridRow:', detailsStart);
  assert.notEqual(fusedStart, -1);
  assert.notEqual(detailsStart, -1);
  assert.notEqual(detailsEnd, -1);
  assert.ok(fusedStart < detailsStart, 'summaryBlockFused must stay outside the details card shell slice');

  const fusedStyle = source.slice(fusedStart, detailsStart);
  assert.match(fusedStyle, /borderBottomLeftRadius: 0/);
  assert.match(fusedStyle, /borderBottomRightRadius: 0/);

  const detailsStyle = source.slice(detailsStart, detailsEnd);

  // Flush against the balance card: no top edge, square top corners, while the
  // outer shell keeps the shared 16px radius on the bottom.
  assert.match(detailsStyle, /borderTopWidth: 0/);
  assert.match(detailsStyle, /borderTopLeftRadius: 0/);
  assert.match(detailsStyle, /borderTopRightRadius: 0/);
  assert.match(detailsStyle, /borderRadius: 16/);
});

// The grid is pulled up by a fixed amount (at least 48) and padded back down by the same amount,
// so a fast scroll shows card color instead of a thin gap. When the balance scrolls too, the trick
// is turned off.
test('history summary details bleed past the clip boundary so a fast fling cannot open a seam', () => {
  const source = readSource('src/features/history/HistoryScreen.tsx');

  const bleed = Number(/const SUMMARY_DETAILS_OVERSCROLL_BLEED = (\d+);/.exec(source)?.[1]);
  assert.ok(Number.isFinite(bleed), 'SUMMARY_DETAILS_OVERSCROLL_BLEED must be a numeric constant');
  assert.ok(bleed >= 48, `bleed of ${bleed}px is too small to cover a fast-fling overscroll`);

  const detailsStart = source.indexOf('summaryDetailsCard: {');
  const detailsEnd = source.indexOf('gridRow:', detailsStart);
  const detailsStyle = source.slice(detailsStart, detailsEnd);

  // Pulled up by the bleed and padded back down by the same amount: the grid keeps
  // its position and the content height is unchanged, but card background + side
  // borders now cover the boundary instead of screen background.
  assert.match(detailsStyle, /marginTop: -SUMMARY_DETAILS_OVERSCROLL_BLEED/);
  assert.match(detailsStyle, /paddingTop: SUMMARY_DETAILS_OVERSCROLL_BLEED/);
  assert.match(detailsStyle, /summaryDetailsCardScrolling: \{ marginTop: 0, paddingTop: 0 \}/);
});

// There is no pull-down-to-refresh on the list; instead all three lists reload together when the
// tab is opened.
test('history list carries no pull-to-refresh surface but still refetches on focus', () => {
  const source = readSource('src/features/history/HistoryScreen.tsx');

  assert.doesNotMatch(source, /RefreshControl/);
  assert.doesNotMatch(source, /refreshControl=/);

  // Removing the spinner must not leave the screen with no way to pick up trades
  // closed elsewhere — the tab-focus refetch is what covers that now (while keeping
  // heavy /orders scans gated to Orders-displaying tabs).
  assert.match(source, /refetchPositionHistory\(\);\s*refetchDeals\(\);[\s\S]*refetchOrders\(\);/);
});
