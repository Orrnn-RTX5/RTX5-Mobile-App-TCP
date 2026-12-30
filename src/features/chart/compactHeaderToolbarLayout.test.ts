import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPACT_HEADER_PAGE_ONE_ACTIONS,
  COMPACT_HEADER_PAGE_TWO_ALL_ACTIONS,
  COMPACT_HEADER_SINGLE_ROW_MIN_VIEWPORT_WIDTH,
  getCompactHeaderPageTwoActions,
  resolveCompactHeaderFixedChromeWidth,
  resolveCompactHeaderOverflowActions,
  resolveCompactHeaderPageFromOffset,
  resolveCompactHeaderUsesTwoPages,
} from './compactHeaderToolbarLayout';

test('Chart compact header defines 4 Page 1 + 4 Page 2 feature icons (+ 1 pinned right 3-dot = 9 total)', () => {
  assert.deepEqual(COMPACT_HEADER_PAGE_ONE_ACTIONS, [
    'crosshair',
    'timeframe',
    'pending',
    'oneClick',
  ]);
  assert.deepEqual(COMPACT_HEADER_PAGE_TWO_ALL_ACTIONS, [
    'replay',
    'drawings',
    'settings',
    'indicators',
  ]);
  assert.deepEqual(getCompactHeaderPageTwoActions(true), [
    'replay',
    'drawings',
    'settings',
    'indicators',
  ]);
  assert.deepEqual(getCompactHeaderPageTwoActions(false), [
    'drawings',
    'settings',
    'indicators',
  ]);
});

test('3-dot overflow menu mirrors the exact off-screen 4 options equally across Page 1 and Page 2', () => {
  // Page 1 active (default, no scrolling): 3-dot menu mirrors Page 2's 4 features.
  const page1Overflow = resolveCompactHeaderOverflowActions({
    usesTwoPages: true,
    activePage: 0,
    isBarReplayAllowed: true,
  });
  assert.deepEqual(page1Overflow, ['replay', 'drawings', 'settings', 'indicators']);

  // Page 2 active (scrolled horizontally): 3-dot menu dynamically swaps to mirror Page 1's 4 features.
  const page2Overflow = resolveCompactHeaderOverflowActions({
    usesTwoPages: true,
    activePage: 1,
    isBarReplayAllowed: true,
  });
  assert.deepEqual(page2Overflow, ['crosshair', 'timeframe', 'pending', 'oneClick']);

  // Disjoint & complete 4 + 4 partition (zero overlap, all 8 features covered).
  const union = new Set([...page1Overflow, ...page2Overflow]);
  assert.equal(union.size, 8);
  assert.equal(page1Overflow.length, 4);
  assert.equal(page2Overflow.length, 4);

  // Logged-out users never see Bar Replay in Page 1's overflow mirror either.
  assert.deepEqual(
    resolveCompactHeaderOverflowActions({
      usesTwoPages: true,
      activePage: 0,
      isBarReplayAllowed: false,
    }),
    ['drawings', 'settings', 'indicators'],
  );

  // Wide single-row mode (iPad/tablet/landscape): all 8 icons are already visible on-screen.
  assert.deepEqual(
    resolveCompactHeaderOverflowActions({
      usesTwoPages: false,
      activePage: 0,
      isBarReplayAllowed: true,
    }),
    [],
  );
});

test('Every portrait phone (320pt..440pt iOS & 360dp..430dp Android) uses clean 2-page 4+4+⋮ layout while iPads/landscape use 1 row', () => {
  for (const phoneWidth of [320, 360, 375, 390, 393, 412, 430, 440]) {
    const fixed = resolveCompactHeaderFixedChromeWidth(phoneWidth);
    const viewport = phoneWidth - fixed;
    assert.ok(viewport >= 130, `phoneWidth=${phoneWidth} must leave >= 130dp for 4 balanced slots (got ${viewport})`);
    assert.equal(
      resolveCompactHeaderUsesTwoPages(viewport),
      true,
      `phoneWidth=${phoneWidth} (viewport=${viewport}) must use 2-page 4+pinned-⋮ layout`,
    );
  }

  // Landscape phones (> 550dp) and iPads (768pt+) fit all 8 icons in one row beside pinned ⋮.
  for (const wideWidth of [640, 768, 844, 1024]) {
    const viewport = wideWidth - resolveCompactHeaderFixedChromeWidth(wideWidth);
    assert.ok(viewport >= COMPACT_HEADER_SINGLE_ROW_MIN_VIEWPORT_WIDTH);
    assert.equal(resolveCompactHeaderUsesTwoPages(viewport), false);
  }
});

test('Horizontal scroll offset resolves active page cleanly around the 50% midpoint', () => {
  assert.equal(resolveCompactHeaderPageFromOffset(0, 200), 0);
  assert.equal(resolveCompactHeaderPageFromOffset(99, 200), 0);
  assert.equal(resolveCompactHeaderPageFromOffset(100, 200), 1);
  assert.equal(resolveCompactHeaderPageFromOffset(200, 200), 1);
  assert.equal(resolveCompactHeaderPageFromOffset(-10, 200), 0);
  assert.equal(resolveCompactHeaderPageFromOffset(100, 0), 0);
  assert.equal(resolveCompactHeaderPageFromOffset(Number.NaN, 200), 0);
});
