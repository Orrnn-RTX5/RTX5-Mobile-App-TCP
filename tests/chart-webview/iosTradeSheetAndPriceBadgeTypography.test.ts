// ============================================================================
// FILE: tests/chart-webview/iosTradeSheetAndPriceBadgeTypography.test.ts
// ============================================================================
//
// Guards:
//   1. iOS Chart SL/TP & Pending Order bottom sheet always appears ABOVE/ON the
//      screen and NEVER behind the floating Liquid Glass menubar across all
//      iPhones (SE through 17 Pro Max, portrait & landscape) and iPads:
//        - IosLiquidGlassTabBar stacks strictly below ChartTradeSheetPortalHost
//          (zIndex: 10 < zIndex: 37).
//        - app/(tabs)/_layout.tsx subscribes to useIsChartTradeSheetPortalVisible
//          and conceals the iOS floating Liquid Glass menubar while open (leaving
//          Android 100% untouched).
//        - resolveChartTradeSheetCollapsedHeight / PortalHostHeight compute
//          proper iOS Home Indicator clearance while preserving exact Android math.
//        - ChartScreen lifts the inline Sell/Lot/Buy row on iOS via GPU
//          translateY so it never overlaps the compact SL/TP sheet.
//   2. Android (and iOS/Web) live price highlight badge on the right price axis
//      uses the EXACT same font family, font size (12px), font weight ('500'),
//      and letter-spacing ('0px') as the right price-axis labels, and locks
//      Android WebView textZoom={100} + CSS text-size-adjust: 100% so system
//      font scaling never inflates or distorts the highlight badge.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  CHART_PRICE_SCALE_LABEL_FONT_SIZE,
  CHART_PRICE_SCALE_LABEL_FONT_WEIGHT,
} from '../../src/features/chart/chartPriceScaleTypography';
import {
  resolveChartTradeSheetCollapsedHeight,
  resolveChartTradeSheetPortalHostHeight,
  resolveIosChartTradeSheetCollapsedBottomInset,
} from '../../src/features/chart/chartTradeInteractionUtils/chartTradeSheet';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('iOS Chart SL/TP & Pending Order sheet stacks above and conceals the floating Liquid Glass menubar', () => {
  const glassBarSource = readSource('src/ui/navigation/IosLiquidGlassTabBar.tsx');
  const portalSource = readSource('src/ui/navigation/ChartTradeSheetPortal.tsx');
  const tabsLayoutSource = readSource('app/(tabs)/_layout.tsx');
  const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const tradeFeatureSource = readSource('src/features/chart/components/ChartTradeFeature.tsx');

  // Floating iOS menubar must have zIndex strictly below ChartTradeSheetPortalHost (37).
  const glassZMatch = glassBarSource.match(/floatingOverlayHost:\s*\{[\s\S]*?zIndex:\s*(\d+)/);
  const portalZMatch = portalSource.match(/host:\s*\{[\s\S]*?zIndex:\s*(\d+)/);
  assert.ok(glassZMatch && portalZMatch, 'zIndex declarations must exist');
  assert.ok(
    Number(glassZMatch[1]) < Number(portalZMatch[1]),
    `IosLiquidGlassTabBar zIndex (${glassZMatch[1]}) must be < ChartTradeSheetPortalHost zIndex (${portalZMatch[1]})`,
  );

  // Portal exposes boolean visibility selector and tabs layout conceals the iOS menubar while open.
  assert.match(portalSource, /export function useIsChartTradeSheetPortalVisible\(\): boolean/);
  assert.match(tabsLayoutSource, /const isChartTradeSheetVisible = useIsChartTradeSheetPortalVisible\(\);/);
  assert.match(
    tabsLayoutSource,
    /shouldConcealMenuForTradeAction\s*=\s*tradePositionActionSnapshot\.visible\s*\|\|\s*\(Platform\.OS === 'ios' && isChartTradeSheetVisible\)/,
  );

  // Collapsed iOS sheet clears the Home Indicator cleanly without breaking Android geometry.
  assert.equal(resolveIosChartTradeSheetCollapsedBottomInset(34), 16); // Face ID iPhone portrait
  assert.equal(resolveIosChartTradeSheetCollapsedBottomInset(21), 16); // Face ID iPhone landscape
  assert.equal(resolveIosChartTradeSheetCollapsedBottomInset(20), 16); // iPad
  assert.equal(resolveIosChartTradeSheetCollapsedBottomInset(0), 0);   // iPhone SE

  assert.equal(
    resolveChartTradeSheetCollapsedHeight({
      bottomTabBarHeight: 84,
      safeAreaBottom: 34,
      portalEnabled: true,
      nonPortalHeight: 186,
      platform: 'ios',
    }),
    104,
  );
  assert.equal(
    resolveChartTradeSheetCollapsedHeight({
      bottomTabBarHeight: 72,
      safeAreaBottom: 0,
      portalEnabled: true,
      nonPortalHeight: 186,
      platform: 'ios',
    }),
    88,
  );
  // Android keeps exact tabBarHeight - safeAreaBottom math untouched.
  assert.equal(
    resolveChartTradeSheetCollapsedHeight({
      bottomTabBarHeight: 110,
      safeAreaBottom: 24,
      portalEnabled: true,
      nonPortalHeight: 186,
      platform: 'android',
    }),
    86,
  );
  assert.equal(
    resolveChartTradeSheetPortalHostHeight({
      hostHeight: 500,
      bottomTabBarHeight: 84,
      safeAreaBottom: 34,
      portalEnabled: true,
      platform: 'ios',
    }),
    584,
  );

  // ChartScreen lifts inline Sell/Lot/Buy via GPU translateY and passes iOS bottom inset to ChartTradeFeature.
  assert.match(chartScreenSource, /iosTradeSheetFooterLiftShared/);
  assert.match(chartScreenSource, /chartTradeSheetIosCollapsedBottomInset/);
  assert.match(tradeFeatureSource, /Platform\.OS === 'ios' && compactForAppMenu && sheet\.chartTradeSheetIosCollapsedBottomInset > 0/);
});

test('Android & iOS live price highlight badges match right price-axis font family, size (12px), and weight (500)', () => {
  const webViewHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const previewCountdown = readSource('src/features/chart/preview/liveChartPreviewCountdownScript.ts');
  const previewNative = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');

  // Shared typography constants remain 12px / 500.
  assert.equal(CHART_PRICE_SCALE_LABEL_FONT_SIZE, 12);
  assert.equal(CHART_PRICE_SCALE_LABEL_FONT_WEIGHT, '500');

  // Base HTML documents set sans-serif font-family and lock text-size-adjust against Android font boosting.
  assert.match(webViewHtml, /html, body \{[^}]*font-family:[^}]*Roboto[^}]*-webkit-text-size-adjust:\s*100%;\s*text-size-adjust:\s*100%;/);
  assert.match(previewNative, /html, body \{[^}]*font-family:[^}]*Roboto[^}]*-webkit-text-size-adjust:\s*100%;\s*text-size-adjust:\s*100%;/);

  // Main chart renderMarketPriceScaleBadge matches right price scale fontFamily, fontSize, and fontWeight (no hardcoded 700).
  const badgeFnStart = webViewHtml.indexOf('function renderMarketPriceScaleBadge(');
  const badgeFnEnd = webViewHtml.indexOf('function renderMarketPriceScaleBadges(', badgeFnStart);
  assert.ok(badgeFnStart > 0 && badgeFnEnd > badgeFnStart);
  const badgeFnBody = webViewHtml.slice(badgeFnStart, badgeFnEnd);

  assert.match(badgeFnBody, /var badgeFontFamily = resolveRightPriceScaleFallbackFontFamily\(\);/);
  assert.match(badgeFnBody, /el\.style\.fontFamily = badgeFontFamily;/);
  assert.match(badgeFnBody, /el\.style\.fontSize = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE \+ 'px';/);
  assert.match(badgeFnBody, /el\.style\.fontWeight = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT;/);
  assert.match(badgeFnBody, /priceRow\.style\.fontFamily = badgeFontFamily;/);
  assert.match(badgeFnBody, /priceRow\.style\.fontSize = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE \+ 'px';/);
  assert.match(badgeFnBody, /priceRow\.style\.fontWeight = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT;/);
  assert.doesNotMatch(badgeFnBody, /fontWeight\s*=\s*'700'/);

  // Split-chart preview live price badge also uses shared CHART_PRICE_SCALE_LABEL typography and sans-serif fontFamily.
  assert.match(previewCountdown, /PREVIEW_PRICE_BADGE_FONT_SIZE = \$\{CHART_PRICE_SCALE_LABEL_FONT_SIZE\}/);
  assert.match(previewCountdown, /PREVIEW_PRICE_BADGE_FONT_WEIGHT = '\$\{CHART_PRICE_SCALE_LABEL_FONT_WEIGHT\}'/);
  assert.match(previewCountdown, /badge\.style\.fontFamily = PREVIEW_PRICE_BADGE_FONT_FAMILY;/);
  assert.match(previewCountdown, /priceRow\.style\.fontWeight = PREVIEW_PRICE_BADGE_FONT_WEIGHT;/);
  assert.doesNotMatch(previewCountdown, /fontWeight\s*=\s*'700'/);

  // Android WebViews pin textZoom={100} so OS font scale does not distort the live price highlight box.
  assert.match(chartScreenSource, /textZoom=\{Platform\.OS === 'android' \? 100 : undefined\}/);
  assert.match(previewNative, /textZoom=\{Platform\.OS === 'android' \? 100 : undefined\}/);
});
