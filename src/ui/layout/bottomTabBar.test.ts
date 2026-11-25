// ============================================================================
// FILE: src/ui/layout/bottomTabBar.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for responsive sizing of the bottom navigation tab bar across
//   phones, tablets, landscape rotation, and large accessibility fonts. Checks
//   safe-area bottom padding, touch target height, inline vs stacked labels,
//   and height parity with the Chart dock.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IOS_FLOATING_TAB_BAR_MAX_WIDTH,
  resolveBottomTabBarHeight,
  resolveBottomTabBarLayout,
  resolveIosFloatingTabBarMetrics,
} from './bottomTabBar';

// Checks that the tab bar respects bottom safe areas and keeps usable touch height across phone and tablet sizes
test('tab bar preserves the bottom safe area on small phones and tablets', () => {
  for (const [width, height, bottom] of [
    [320, 568, 0],
    [390, 844, 34],
    [768, 1024, 20],
    [1024, 768, 20],
  ]) {
    const layout = resolveBottomTabBarLayout({
      availableWidth: width,
      viewportHeight: height,
      safeAreaBottom: bottom,
      isLandscape: width > height,
    });

    assert.ok(layout.paddingBottom >= bottom);
    assert.ok(layout.height - bottom >= 44, 'bar must retain a full touch target');
    assert.ok(layout.height < height / 4, 'navigation must leave room for screen content');
  }
});

// Checks that short portrait screens switch to compact vertical padding while keeping stacked icon/label layout
test('short portrait windows use compact chrome without pretending to be landscape', () => {
  const layout = resolveBottomTabBarLayout({
    availableWidth: 320,
    viewportHeight: 480,
    safeAreaBottom: 0,
    isLandscape: false,
  });

  assert.equal(layout.height, 66);
  assert.equal(layout.paddingTop, 4);
  assert.equal(layout.useInlineLabels, false);
  assert.ok(layout.height < resolveBottomTabBarHeight({ safeAreaBottom: 0, viewportHeight: 800 }));
});

// Checks that large system font scaling expands bar height enough to prevent text clipping on short landscape screens
test('large text fits inside compact tab bars rather than clipping under system controls', () => {
  const layout = resolveBottomTabBarLayout({
    availableWidth: 568,
    viewportHeight: 320,
    safeAreaBottom: 21,
    isLandscape: true,
    fontScale: 2,
  });

  const renderedContentHeight = 28 + 16 * 1.6 + 4;
  assert.ok(layout.height - layout.paddingTop - layout.paddingBottom >= renderedContentHeight);
  assert.equal(layout.useInlineLabels, false);
});

// Checks that side-by-side inline tab labels only turn on when available width and font scale leave enough room
test('inline tab labels require actual item width and account for larger text', () => {
  const layout = (availableWidth: number, fontScale: number) => resolveBottomTabBarLayout({
    availableWidth,
    viewportHeight: 360,
    safeAreaBottom: 0,
    isLandscape: true,
    fontScale,
  });

  assert.equal(layout(480, 1).useInlineLabels, false);
  assert.equal(layout(568, 1).useInlineLabels, true);
  assert.equal(layout(568 - 88, 1).useInlineLabels, false);
  assert.equal(layout(568, 1.6).useInlineLabels, false);
  assert.equal(layout(1024, 1.6).useInlineLabels, true);
});

// Checks that Chart tab height matches the general tab bar layout after rotation and clamps negative insets
test('chart dock and navigation can reserve exactly the same height after rotation', () => {
  const input = {
    availableWidth: 756,
    viewportHeight: 390,
    safeAreaBottom: 21,
    isLandscape: true,
    fontScale: 1.4,
  };

  assert.equal(resolveBottomTabBarLayout(input).height, resolveBottomTabBarHeight({ ...input, isChartTab: true }));
  assert.equal(resolveBottomTabBarHeight({ safeAreaBottom: -5 }), 86);
});

// Checks iOS-only floating centered Liquid Glass capsule metrics across iPhone SE, Face ID iPhone, iPhone landscape, iPad, and Dynamic Type without altering Android.
test('iOS floating centered Liquid Glass tab bar uses centered capsule geometry without altering Android', () => {
  // Face ID iPhone portrait (e.g. iPhone 15/16 Pro): 62pt pill + 22pt Home Indicator clearance = 84pt.
  const iphoneFaceId = resolveBottomTabBarLayout({
    availableWidth: 393,
    viewportHeight: 852,
    safeAreaBottom: 34,
    isLandscape: false,
    platform: 'ios',
  });
  assert.equal(iphoneFaceId.height, 84);
  assert.equal(iphoneFaceId.iosFloating?.pillHeight, 62);
  assert.equal(iphoneFaceId.iosFloating?.bottomOffset, 22);
  assert.equal(iphoneFaceId.iosFloating?.pillWidth, 393 - 32);
  assert.equal(iphoneFaceId.iosFloating?.pillRadius, 31);

  // Non-notched iPhone SE portrait: 62pt pill + 10pt bottom float = 72pt.
  const iphoneSe = resolveBottomTabBarLayout({
    availableWidth: 375,
    viewportHeight: 667,
    safeAreaBottom: 0,
    isLandscape: false,
    platform: 'ios',
  });
  assert.equal(iphoneSe.height, 72);
  assert.equal(iphoneSe.iosFloating?.pillHeight, 62);
  assert.equal(iphoneSe.iosFloating?.bottomOffset, 10);

  // iPhone landscape: 52pt compact pill + 10pt clearance = 62pt, capped centered width <= 420pt.
  const iphoneLandscape = resolveBottomTabBarLayout({
    availableWidth: 734,
    viewportHeight: 393,
    safeAreaBottom: 21,
    isLandscape: true,
    platform: 'ios',
  });
  assert.equal(iphoneLandscape.height, 62);
  assert.equal(iphoneLandscape.iosFloating?.pillHeight, 52);
  assert.equal(iphoneLandscape.iosFloating?.bottomOffset, 10);
  assert.equal(iphoneLandscape.iosFloating?.pillWidth, IOS_FLOATING_TAB_BAR_MAX_WIDTH);

  // iPad portrait (20pt bottom safe area): 62pt pill + 14pt clearance = 76pt, centered at 420pt max width.
  const ipad = resolveBottomTabBarLayout({
    availableWidth: 768,
    viewportHeight: 1024,
    safeAreaBottom: 20,
    isLandscape: false,
    platform: 'ios',
  });
  assert.equal(ipad.height, 76);
  assert.equal(ipad.iosFloating?.pillWidth, IOS_FLOATING_TAB_BAR_MAX_WIDTH);

  // Large iOS Dynamic Type expands capsule height cleanly to avoid label clipping.
  const iphoneLargeFont = resolveIosFloatingTabBarMetrics({
    availableWidth: 393,
    viewportHeight: 852,
    safeAreaBottom: 34,
    isLandscape: false,
    fontScale: 1.6,
  });
  assert.ok(iphoneLargeFont.pillHeight > 62);
  assert.ok(iphoneLargeFont.height > iphoneFaceId.height);

  // Chart dock height matches layout height on iOS too.
  assert.equal(
    resolveBottomTabBarHeight({ safeAreaBottom: 34, viewportHeight: 852, platform: 'ios', isChartTab: true }),
    iphoneFaceId.height,
  );

  // Native iOS 26 UITabBarController child SafeAreaProvider already bakes tab bar height (~83pt)
  // into safeAreaBottom — never double-add pillHeight on top of it.
  assert.equal(
    resolveBottomTabBarHeight({ safeAreaBottom: 83, viewportHeight: 852, platform: 'ios', isChartTab: true }),
    83,
  );
  assert.equal(
    resolveBottomTabBarHeight({ safeAreaBottom: 90, viewportHeight: 932, platform: 'ios' }),
    90,
  );

  // Android portrait height stays 100% unchanged (84 + 24 + 2 = 110).
  assert.equal(
    resolveBottomTabBarHeight({ safeAreaBottom: 24, viewportHeight: 852, platform: 'android' }),
    110,
  );
});
