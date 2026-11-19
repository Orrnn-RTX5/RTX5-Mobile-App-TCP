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
const DETAILS_LABELS = ['Account ID', 'Symbol', 'Deposit', 'Closed P/L', 'Swap', 'Commission', 'Range'];

// Finds the screen's main parts in the source text: the balance header block, the fixed area above
// the list, and the list header.
/**
 * Splits the History screen render into the pinned region (siblings of the
 * FlatList, which never move) and the scrolling list header, so we can assert
 * exactly which parts of the account summary participate in the scroll.
 */
function historyScreenRegions() {
  const source = readSource('src/features/history/HistoryScreen.tsx');
  const screenStart = source.indexOf('<Screen noBottomInset');
  const flatListStart = source.indexOf('<FlatList', screenStart);
  const headerStart = source.indexOf('ListHeaderComponent={', flatListStart);
  const headerEnd = source.indexOf('renderItem={', headerStart);

  assert.notEqual(screenStart, -1);
  assert.notEqual(flatListStart, -1);
  assert.notEqual(headerStart, -1);
  assert.notEqual(headerEnd, -1);

  return {
    source,
    summaryHeader: source.slice(source.indexOf('const historySummaryHeader = ('), screenStart),
    pinned: source.slice(screenStart, flatListStart),
    listHeader: source.slice(headerStart, headerEnd),
  };
}

// The balance and its open/close toggle sit outside the list on normal screens (inside it on small
// ones), and every part of the details grid lives in the scrolling list header.
test('history pins the balance when space permits and scrolls its details grid', () => {
  const { pinned, listHeader, summaryHeader, source } = historyScreenRegions();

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
  assert.match(listHeader, /\{scrollSummary \? historySummaryHeader : null\}/);
  assert.match(listHeader, /scrollSummary && styles\.summaryDetailsCardScrolling/);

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
});

// In the list header, the details grid comes first, then the controls card with the tabs, then the
// "Trade Records" title.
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
  // closed elsewhere — the tab-focus refetch is what covers that now.
  assert.match(source, /refetchPositionHistory\(\);\s*refetchDeals\(\);\s*refetchOrders\(\);/);
});
