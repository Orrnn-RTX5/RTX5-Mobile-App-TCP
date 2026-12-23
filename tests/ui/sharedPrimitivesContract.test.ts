// =============================================================================
// FILE: tests/ui/sharedPrimitivesContract.test.ts
//
// PURPOSE:
//   Comprehensive Android & iOS contract suite covering ALL 6 previously
//   zero-coverage `src/ui/` primitives plus critical root UI & navigation hosts:
//     1. `src/ui/components/AppText.tsx`
//     2. `src/ui/components/LiveClock.tsx`
//     3. `src/ui/components/MetricRow.tsx`
//     4. `src/ui/components/SafeAreaTopSpacer.tsx`
//     5. `src/ui/components/SectionHeader.tsx`
//     6. `src/ui/components/UiInteractionDiagnosticsOverlay.tsx`
//     7. `src/ui/components/Screen.tsx`
//     8. `src/ui/components/ChartConnectionBadge.tsx`
//     9. `src/ui/components/OtaUpdateModal.tsx` & `OtaSafeRecoveryScreen.tsx`
//        (+ runtime `OVERLAY_MODAL_PROPS` contract)
//    10. `src/ui/navigation/FastTabNavigator.tsx`
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import {
  MODAL_SUPPORTED_ORIENTATIONS,
  OVERLAY_MODAL_PROPS,
} from '../../src/ui/overlayModalProps';

const ROOT_DIR = process.cwd();

function readSource(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8').replace(/\r\n/g, '\n');
}

function assertCleanTsxSyntax(relativePath: string): string {
  const source = readSource(relativePath);
  const sf = ts.createSourceFile(
    relativePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const diagnostics =
    (sf as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  assert.equal(diagnostics.length, 0, `${relativePath} has TypeScript/JSX parse diagnostics`);
  return source;
}

function assertNoRawNumericFontSize(relativePath: string, source: string): void {
  assert.doesNotMatch(
    source,
    /\bfontSize\s*:\s*\d+(?:\.\d+)?\b/,
    `${relativePath} must use FONT_SIZE / TYPE tokens instead of raw numeric fontSize`,
  );
}

function assertNoRawRnTouchableOrPressable(relativePath: string, source: string): void {
  assert.doesNotMatch(
    source,
    /import\s*\{[^}]*\b(Pressable|TouchableOpacity|TouchableHighlight|TouchableWithoutFeedback)\b[^}]*\}\s*from\s*['"]react-native['"]/,
    `${relativePath} must use FastPressable instead of raw React Native Pressable/Touchable*`,
  );
}

// =============================================================================
// 1. AppText.tsx
// =============================================================================

test('AppText: enforces TYPE presets, maxFontSizeMultiplier cap by variant, tabular numerals, theme tones, and RTL/accessibility passthrough', () => {
  const src = assertCleanTsxSyntax('src/ui/components/AppText.tsx');
  assertNoRawNumericFontSize('src/ui/components/AppText.tsx', src);

  assert.match(src, /import\s*\{[\s\S]*MAX_FONT_SIZE_MULTIPLIER[\s\S]*TABULAR_NUMS[\s\S]*TYPE[\s\S]*\}\s*from\s*'\.\.\/theme\/typography'/);
  assert.match(src, /useTheme\(\)/);

  // All 7 semantic tones are supported.
  for (const tone of ['primary', 'sub', 'muted', 'dimmed', 'accent', 'profit', 'loss']) {
    assert.ok(src.includes(`'${tone}'`), `AppText must support tone "${tone}"`);
  }

  // Variant-scoped maxFontSizeMultiplier cap falling back to body cap.
  assert.match(src, /DEFAULT_MULTIPLIER_BY_VARIANT/);
  assert.match(
    src,
    /maxFontSizeMultiplier\s*\?\?\s*DEFAULT_MULTIPLIER_BY_VARIANT\[variant\]\s*\?\?\s*MAX_FONT_SIZE_MULTIPLIER\.body/,
  );
  assert.match(src, /maxFontSizeMultiplier=\{resolvedMultiplier\}/);

  // Applies TYPE[variant], optional TABULAR_NUMS, caller style override, and spreads ...rest (RTL/a11y).
  assert.match(src, /TYPE\[variant\]/);
  assert.match(src, /tabular\s*\?\s*\{\s*fontVariant:\s*TABULAR_NUMS\s*\}\s*:\s*null/);
  assert.match(src, /\{\.\.\.rest\}/);
});

// =============================================================================
// 2. LiveClock.tsx
// =============================================================================

test('LiveClock: gates 1s interval to foreground only, cleans up timer on unmount/background, and formats 24h broker time', () => {
  const src = assertCleanTsxSyntax('src/ui/components/LiveClock.tsx');
  assertNoRawNumericFontSize('src/ui/components/LiveClock.tsx', src);

  // Must gate timer to app foreground and clear interval cleanly on unmount / background transition.
  assert.match(src, /import\s*\{\s*useAppForeground\s*\}\s*from\s*'\.\.\/\.\.\/hooks\/useAppForeground'/);
  assert.match(src, /const appForeground = useAppForeground\(\);/);
  assert.match(src, /if\s*\(!appForeground\)\s*return;/);
  assert.match(src, /const timer = setInterval\(\(\) => \{[\s\S]*setTime\(getBrokerTimeDate\(\)\);[\s\S]*\}, 1000\);/);
  assert.match(src, /return\s*\(\)\s*=>\s*clearInterval\(timer\);/);

  // 24-hour synchronized broker time formatting with default tabular numerals and style passthrough.
  assert.match(src, /import\s*\{\s*TABULAR_NUMS\s*\}\s*from\s*'\.\.\/theme\/typography'/);
  assert.match(src, /fontVariant:\s*TABULAR_NUMS/);
  assert.match(src, /getBrokerTimeDate/);
  assert.match(src, /toLocaleTimeString\('en-US',\s*\{\s*hour12:\s*false\s*\}\)/);
  assert.match(src, /<Text style=\{\[styles\.tabular,\s*style\]\}>/);
  assert.match(src, /suffix\s*\?\s*` \$\{suffix\}`\s*:\s*''/);
});

// =============================================================================
// 3. MetricRow.tsx
// =============================================================================

test('MetricRow: uses design-system typography & theme tokens, tabular values, compact/divider variants, and zero raw numeric fontSize', () => {
  const src = assertCleanTsxSyntax('src/ui/components/MetricRow.tsx');
  assertNoRawNumericFontSize('src/ui/components/MetricRow.tsx', src);

  assert.match(src, /import\s*\{[^}]*\bFONT_SIZE\b[^}]*\bTYPE\b[^}]*\bspacing\b[^}]*\}\s*from\s*'\.\.\/theme\/index'/);
  assert.match(src, /useTheme\(\)/);
  assert.match(src, /useIsDarkTheme\(\)/);

  // Row typography uses semantic TYPE presets (including tabular-numeral rowValue / dataValueStrong).
  assert.match(src, /\.\.\.TYPE\.rowTitle/);
  assert.match(src, /\.\.\.TYPE\.rowValue/);
  assert.match(src, /\.\.\.TYPE\.dataValueStrong/);
  assert.match(src, /fontSize:\s*FONT_SIZE\.sm/);
  assert.match(src, /\.\.\.TEXT_METRICS/);

  // Flexible row layout without fixed clipping height, wrapping cleanly on narrow screens / high fontScale.
  assert.match(src, /flexDirection:\s*'row'/);
  assert.match(src, /justifyContent:\s*'space-between'/);
  assert.match(src, /label:\s*\{[\s\S]*?flexShrink:\s*1/);
  assert.match(src, /value:\s*\{[\s\S]*?flexShrink:\s*1/);
  assert.doesNotMatch(src, /\bheight\s*:\s*\d+/);

  // Optional divider & dark-mode white contrast override.
  assert.match(src, /withDivider && \{\s*borderBottomWidth:\s*1,\s*borderBottomColor:\s*T\.borderMedium\s*\}/);
  assert.match(src, /white && isDark \? '#FFFFFF' : T\.textMuted/);
  assert.match(src, /white && isDark \? '#FFFFFF' : T\.text/);
});

// =============================================================================
// 4. SafeAreaTopSpacer.tsx
// =============================================================================

test('SafeAreaTopSpacer: derives height dynamically from useSafeAreaInsets().top with zero hardcoded status-bar heights', () => {
  const src = assertCleanTsxSyntax('src/ui/components/SafeAreaTopSpacer.tsx');

  assert.match(src, /import\s*\{\s*useSafeAreaInsets\s*\}\s*from\s*'react-native-safe-area-context'/);
  assert.match(src, /const insets = useSafeAreaInsets\(\);/);
  assert.match(src, /minHeight\s*=\s*0/);
  assert.match(src, /height:\s*Math\.max\(insets\.top,\s*minHeight\)/);

  // Must never hardcode OS status-bar/notch heights or Platform.OS branching for top spacing.
  assert.doesNotMatch(src, /StatusBar\.currentHeight|Platform\.OS/);
  assert.doesNotMatch(src, /height:\s*(20|24|28|44|47|48|50|54|59)\b/);
});

// =============================================================================
// 5. SectionHeader.tsx
// =============================================================================

test('SectionHeader: uses theme surface/text tokens, TYPE.sectionTitle, flexible padding, and zero raw numeric fontSize or fixed height', () => {
  const src = assertCleanTsxSyntax('src/ui/components/SectionHeader.tsx');
  assertNoRawNumericFontSize('src/ui/components/SectionHeader.tsx', src);

  assert.match(src, /useTheme\(\)/);
  assert.match(src, /backgroundColor:\s*T\.glass1,\s*borderColor:\s*T\.border/);
  assert.match(src, /color:\s*T\.text/);
  assert.match(src, /color:\s*T\.textMuted/);
  assert.match(src, /\.\.\.TYPE\.sectionTitle/);
  assert.match(src, /fontSize:\s*FONT_SIZE\.md/);
  assert.match(src, /\.\.\.TEXT_METRICS/);
  assert.match(src, /accessibilityRole=\{accessibilityRole \?\? 'header'\}/);
  assert.match(src, /paddingVertical:\s*10/);
  assert.doesNotMatch(src, /\bheight\s*:\s*\d+/);
});

// =============================================================================
// 6. UiInteractionDiagnosticsOverlay.tsx
// =============================================================================

test('UiInteractionDiagnosticsOverlay: clamps panel width via useWindowDimensions + useSafeAreaInsets, stays dev-only, and never overflows narrow phones', () => {
  const src = assertCleanTsxSyntax('src/ui/components/UiInteractionDiagnosticsOverlay.tsx');
  assertNoRawNumericFontSize('src/ui/components/UiInteractionDiagnosticsOverlay.tsx', src);
  assertNoRawRnTouchableOrPressable('src/ui/components/UiInteractionDiagnosticsOverlay.tsx', src);

  // Strictly dev-only zero-cost return in production or when disabled.
  assert.match(src, /const DEV_ENABLED = typeof __DEV__ !== 'undefined' && __DEV__;/);
  assert.match(src, /if\s*\(!DEV_ENABLED \|\| !enabled\)\s*\{\s*return null;\s*\}/);

  // Responsive viewport + safe-area panel width computation (never hardcoded width: 300 in styles.panel).
  assert.match(src, /useWindowDimensions\(\)/);
  assert.match(src, /useSafeAreaInsets\(\)/);
  assert.match(
    src,
    /const panelWidth = Math\.min\(300,\s*Math\.max\(200,\s*windowWidth - insets\.left - insets\.right - 24\)\);/,
  );
  assert.match(src, /top:\s*Math\.max\(insets\.top,\s*12\)\s*\+\s*8/);
  assert.match(src, /right:\s*insets\.right\s*\+\s*12/);

  const panelStyleMatch = src.match(/panel:\s*\{([^}]*)\}/);
  assert.ok(panelStyleMatch, 'styles.panel must exist');
  assert.doesNotMatch(
    panelStyleMatch[1],
    /\bwidth\s*:\s*300\b/,
    'styles.panel must never hardcode width: 300',
  );

  // Verify the clamping formula mathematically across narrow phones, standard phones, landscape cutouts, and tablets.
  const computePanelWidth = (windowWidth: number, leftInset: number, rightInset: number) =>
    Math.min(300, Math.max(200, windowWidth - leftInset - rightInset - 24));

  assert.equal(computePanelWidth(320, 0, 0), 296, '320dp narrow phone must clamp below 300 so right+left margins never overflow');
  assert.equal(computePanelWidth(280, 0, 0), 256, '280dp ultra-narrow split-screen must clamp cleanly');
  assert.equal(computePanelWidth(390, 0, 0), 300, '390pt iPhone caps neatly at 300');
  assert.equal(computePanelWidth(360, 44, 44), 248, 'Landscape cutout insets reduce available width before clamping');
  assert.equal(computePanelWidth(1024, 0, 0), 300, 'Tablet caps neatly at 300');
});

// =============================================================================
// 7. Screen.tsx
// =============================================================================

test('Screen: propagates safe-area side & bottom insets cleanly on Android & iOS without double-padding or Android KAV contention', () => {
  const src = assertCleanTsxSyntax('src/ui/components/Screen.tsx');

  assert.match(src, /export const SCREEN_H_PAD = 16;/);
  assert.match(src, /export const useScreenSideInsetsHandled = \(\) => useContext\(ScreenSideInsetsContext\);/);
  assert.match(src, /useSafeAreaInsets\(\)/);
  assert.match(src, /const handleSides = !noSideInset && !parentHandlesSides;/);
  assert.match(src, /const bottomPad = noBottomInset \? 0 : Math\.max\(insets\.bottom, 8\);/);

  // Scroll variant uses KeyboardAvoidingView on iOS and plain View on Android (leaving IME glide to AndroidKeyboardInsetHost).
  assert.match(src, /Platform\.OS === 'ios'\s*\?\s*\(\s*<KeyboardAvoidingView[\s\S]*?behavior="padding"/);
  assert.match(src, /keyboardShouldPersistTaps="always"/);
  assert.match(src, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);

  // Both scroll & non-scroll roots forward collapsable and onLayout and preserve minWidth/minHeight: 0.
  assert.match(src, /collapsable=\{collapsable\}/);
  assert.match(src, /onLayout=\{onLayout\}/);
  assert.match(src, /safe:\s*\{\s*flex:\s*1,\s*minWidth:\s*0,\s*minHeight:\s*0\s*\}/);
});

// =============================================================================
// 8. ChartConnectionBadge.tsx
// =============================================================================

test('ChartConnectionBadge: uses OVERLAY_MODAL_PROPS, 4-edge cross-platform insets, foreground-gated timers, and zero dormant Modal', () => {
  const src = assertCleanTsxSyntax('src/ui/components/ChartConnectionBadge.tsx');
  assertNoRawNumericFontSize('src/ui/components/ChartConnectionBadge.tsx', src);
  assertNoRawRnTouchableOrPressable('src/ui/components/ChartConnectionBadge.tsx', src);

  assert.match(src, /import\s*\{\s*OVERLAY_MODAL_PROPS\s*\}\s*from\s*'\.\.\/overlayModalProps'/);
  assert.match(src, /\{sheetOpen\s*\?\s*\(\s*<Modal\s*\{\.\.\.OVERLAY_MODAL_PROPS\}/);
  assert.match(src, /animationType=\{Platform\.OS === 'ios' \? 'none' : 'fade'\}/);

  // Cross-platform 4-edge safe-area insets inside details modal.
  assert.match(src, /maxHeight:\s*Math\.max\(220,\s*windowHeight - insets\.top - 24\)/);
  assert.match(src, /paddingBottom:\s*Math\.max\(insets\.bottom,\s*16\)\s*\+\s*8/);
  assert.match(src, /paddingLeft:\s*16\s*\+\s*insets\.left/);
  assert.match(src, /paddingRight:\s*16\s*\+\s*insets\.right/);
  assert.match(src, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);

  // Battery & off-screen safety: pauses polling/timers when unfocused or backgrounded.
  assert.match(src, /const isLiveActive = active && appForeground;/);
  assert.match(src, /useTcpStatusPoller\(\{\s*enabled:\s*isLiveActive\s*\}\)/);
  assert.match(src, /fontVariant:\s*\['tabular-nums'\]/);
});

// =============================================================================
// 9. OtaUpdateModal.tsx & OtaSafeRecoveryScreen.tsx (Anti-Brick Safety)
// =============================================================================

test('OVERLAY_MODAL_PROPS runtime contract guarantees edge-to-edge GPU-accelerated cross-platform modals across all orientations', () => {
  assert.strictEqual(OVERLAY_MODAL_PROPS.hardwareAccelerated, true);
  assert.strictEqual(OVERLAY_MODAL_PROPS.navigationBarTranslucent, true);
  assert.strictEqual(OVERLAY_MODAL_PROPS.statusBarTranslucent, true);
  assert.strictEqual(OVERLAY_MODAL_PROPS.presentationStyle, 'overFullScreen');
  assert.deepEqual(OVERLAY_MODAL_PROPS.supportedOrientations, MODAL_SUPPORTED_ORIENTATIONS);
  assert.deepEqual(MODAL_SUPPORTED_ORIENTATIONS, [
    'portrait',
    'portrait-upside-down',
    'landscape',
    'landscape-left',
    'landscape-right',
  ]);
});

test('OtaUpdateModal & OtaSafeRecoveryScreen preserve anti-brick isolation, non-throwing safe-area insets, zero-delay CTAs, and OVERLAY_MODAL_PROPS', () => {
  // 1) OtaUpdateModal.tsx
  const otaModal = assertCleanTsxSyntax('src/ui/components/OtaUpdateModal.tsx');
  assertNoRawNumericFontSize('src/ui/components/OtaUpdateModal.tsx', otaModal);

  assert.match(otaModal, /if\s*\(!props\.visible\)\s*\{\s*return null;\s*\}/);
  assert.match(otaModal, /import\s*\{\s*OVERLAY_MODAL_PROPS\s*\}\s*from\s*'\.\.\/overlayModalProps'/);
  assert.match(otaModal, /\{\.\.\.OVERLAY_MODAL_PROPS\}/);
  assert.match(otaModal, /<SafeAreaProvider\s+initialMetrics=\{initialWindowMetrics\}>/);
  assert.match(otaModal, /paddingTop:\s*Math\.max\(16,\s*insets\.top\s*\+\s*16\)/);
  assert.match(otaModal, /paddingBottom:\s*Math\.max\(16,\s*insets\.bottom\s*\+\s*16\)/);
  assert.match(otaModal, /paddingLeft:\s*Math\.max\(16,\s*insets\.left\s*\+\s*16\)/);
  assert.match(otaModal, /paddingRight:\s*Math\.max\(16,\s*insets\.right\s*\+\s*16\)/);
  assert.match(otaModal, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);
  assert.match(otaModal, /OTA_MODAL_SHOW_WATCHDOG_MS/);
  assert.match(otaModal, /unstable_pressDelay=\{0\}/);
  assert.match(otaModal, /pressRetentionOffset=\{OTA_PRESS_RETENTION_OFFSET\}/);
  // Anti-brick: deliberately uses RN Pressable (never FastPressable).
  assert.doesNotMatch(otaModal, /import\s+.*FastPressable/);

  // 2) OtaSafeRecoveryScreen.tsx
  const otaRecovery = assertCleanTsxSyntax('src/ui/components/OtaSafeRecoveryScreen.tsx');
  assertNoRawNumericFontSize('src/ui/components/OtaSafeRecoveryScreen.tsx', otaRecovery);

  // Crash-bunker dependency isolation: must NOT import Zustand, React Query, Expo Router, FastPressable, Reanimated, i18n, or Ionicons.
  const recoveryImports = otaRecovery
    .split('\n')
    .filter((line) => /^\s*import\s/.test(line))
    .join('\n');
  for (const forbidden of [
    'zustand',
    '@tanstack/react-query',
    'expo-router',
    'FastPressable',
    'react-native-reanimated',
    '@expo/vector-icons',
    'useTranslation',
    'useTheme',
  ]) {
    assert.ok(
      !recoveryImports.includes(forbidden),
      `OtaSafeRecoveryScreen must never statically import ${forbidden} (anti-brick isolation)`,
    );
  }

  // Non-throwing SafeAreaInsetsContext + initialWindowMetrics fallback outside SafeAreaProvider.
  assert.match(otaRecovery, /OPTIONAL_SAFE_AREA_MODULE\?\.SafeAreaInsetsContext\s*\?\?\s*FALLBACK_RECOVERY_INSETS_CONTEXT/);
  assert.match(otaRecovery, /OPTIONAL_SAFE_AREA_MODULE\?\.initialWindowMetrics\?\.insets/);
  assert.match(otaRecovery, /function useRecoverySafeAreaInsets\(\)/);
  assert.match(otaRecovery, /paddingTop:\s*insets\.top/);
  assert.match(otaRecovery, /paddingBottom:\s*insets\.bottom/);
  assert.match(otaRecovery, /paddingLeft:\s*insets\.left/);
  assert.match(otaRecovery, /paddingRight:\s*insets\.right/);
  assert.match(otaRecovery, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);
  assert.match(otaRecovery, /unstable_pressDelay=\{0\}/);
  assert.match(otaRecovery, /pressRetentionOffset=\{RECOVERY_PRESS_RETENTION_OFFSET\}/);
});

// =============================================================================
// 10. FastTabNavigator.tsx
// =============================================================================

test('FastTabNavigator: uses FastPressable (zero raw RN Pressable) in fallback tab links and preserves Android/iOS tab chrome contracts', () => {
  const src = assertCleanTsxSyntax('src/ui/navigation/FastTabNavigator.tsx');
  assertNoRawRnTouchableOrPressable('src/ui/navigation/FastTabNavigator.tsx', src);

  assert.match(src, /import\s*\{\s*FastPressable\s*\}\s*from\s*'\.\.\/components\/FastPressable'/);
  assert.match(src, /<FastPressable hitSlop=\{0\}>\{props\.children\}<\/FastPressable>/);

  // Android zero-keyboard-churn custom tab bar vs iOS Liquid Glass capsule.
  assert.match(src, /if\s*\(!canRenderCustomFastBar \|\| !tabBarHideOnKeyboard\)/);
  assert.match(src, /if\s*\(Platform\.OS === 'ios'\)\s*\{\s*return\s*\(\s*<IosLiquidGlassTabBar/);
  assert.match(src, /<AndroidAnimatedTabBarLift>\{tabBarElement\}<\/AndroidAnimatedTabBarLift>/);

  // Reveal-before-hide imperative visual flip prevents 1-frame empty background flash on Android.
  const revealIdx = src.indexOf('styles.sceneLayerOptimistic');
  const hidePrevIdx = src.indexOf('layerRefs.current[previousRouteName]?.setNativeProps');
  assert.ok(
    revealIdx > 0 && hidePrevIdx > revealIdx,
    'FastTabView must reveal incoming scene before concealing outgoing scene',
  );

  // Exports preloadFastTabRoute & FastTabs with Screen/Protected attached.
  assert.match(src, /export function preloadFastTabRoute\(/);
  assert.match(src, /export const FastTabs = Object\.assign\(FastTabsComponent/);
});
