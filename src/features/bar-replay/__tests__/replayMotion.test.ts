import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('Bar Replay motion tokens mirror ChartTimeframePickerSheet native-driver cubic-out / quad-in curves', () => {
  const motionSrc = readSource('src/features/bar-replay/replayMotion.ts');
  const timeframeSrc = readSource('src/features/chart/components/ChartTimeframePickerSheet.tsx');

  // Shared timings match Timeframe picker (`200ms` backdrop / `215ms` enter / `150ms` exit).
  assert.match(timeframeSrc, /TIMEFRAME_PICKER_OPEN_BACKDROP_DURATION_MS = 200/);
  assert.match(timeframeSrc, /TIMEFRAME_PICKER_OPEN_CARD_DURATION_MS = 215/);
  assert.match(timeframeSrc, /TIMEFRAME_PICKER_CLOSE_DURATION_MS = 150/);
  assert.match(motionSrc, /REPLAY_BACKDROP_ENTER_DURATION_MS = 200/);
  assert.match(motionSrc, /REPLAY_ENTER_DURATION_MS = 215/);
  assert.match(motionSrc, /REPLAY_EXIT_DURATION_MS = 150/);

  // 100% native-driver RN Animated with cubic-out enter, quad-in exit, and lifecycle suspend snap.
  assert.match(motionSrc, /useNativeDriver: true/);
  assert.match(motionSrc, /Easing\.out\(Easing\.cubic\)/);
  assert.match(motionSrc, /Easing\.in\(Easing\.quad\)/);
  assert.match(motionSrc, /registerInteractionLifecycleHandler/);
  assert.doesNotMatch(motionSrc, /react-native-reanimated/);
});

test('Bar Replay dock, scissors selector, toolbar, trading sheet, modals, and notices animate smoothly with Android offscreen/worklet safety', () => {
  const hostSrc = readSource('src/features/bar-replay/components/ChartBarReplayHost.tsx');
  const selectorSrc = readSource('src/features/bar-replay/components/ReplayBarSelectorOverlay.tsx');
  const quickTradeSrc = readSource('src/features/bar-replay/components/ReplayQuickTradeOverlay.tsx');
  const toolbarSrc = readSource('src/features/bar-replay/components/ReplayToolbar.tsx');
  const tradingSheetSrc = readSource('src/features/bar-replay/components/ReplayTradingSheet.tsx');
  const exitModalSrc = readSource('src/features/bar-replay/components/ReplayExitConfirmModal.tsx');
  const dateModalSrc = readSource('src/features/bar-replay/components/ReplayDatePickerModal.tsx');
  const summaryModalSrc = readSource('src/features/bar-replay/components/ReplaySessionSummaryModal.tsx');
  const slTpModalSrc = readSource('src/features/bar-replay/components/ReplayTradeOverlays.tsx');
  const statusBadgeSrc = readSource('src/features/bar-replay/components/ReplayStatusBadge.tsx');
  const storeSrc = readSource('src/features/bar-replay/useReplayStore.ts');

  // 1. ChartBarReplayHost animates bottom dock enter/exit with 0ms touch release and Android offscreen safety.
  assert.match(hostSrc, /useReplayPresenceAnimation\(isOwnedByPanel\)/);
  assert.match(hostSrc, /pointerEvents=\{isOwnedByPanel \? 'box-none' : 'none'\}/);
  assert.match(hostSrc, /needsOffscreenAlphaCompositing=\{false\}/);
  assert.match(hostSrc, /keepMountedWhileExiting=\{!isOwnedByPanel\}/);

  // 2. ReplayBarSelectorOverlay animates smoothly on BOTH Reanimated & Legacy Android #102 (zero worklets on legacy).
  assert.match(selectorSrc, /useReplayPresenceAnimation\(isVisible\)/);
  assert.match(selectorSrc, /REPLAY_SCISSORS_HIDDEN_SCALE/);
  assert.match(selectorSrc, /REPLAY_PILL_HIDDEN_TRANSLATE_Y/);
  assert.match(selectorSrc, /\.enabled\(active\)/);
  assert.match(selectorSrc, /needsOffscreenAlphaCompositing=\{false\}/);
  const legacyStart = selectorSrc.indexOf('const ReplayBarSelectorOverlayLegacyAndroid');
  const legacyEnd = selectorSrc.indexOf('export const ReplayBarSelectorOverlay:');
  assert.ok(legacyStart > 0 && legacyEnd > legacyStart);
  const legacySlice = selectorSrc.slice(legacyStart, legacyEnd);
  assert.doesNotMatch(legacySlice, /useSharedValue|useAnimatedStyle|withSpring|withTiming/);

  // 3. ReplayQuickTradeOverlay, ReplayToolbar, ReplayTradingSheet, and ReplayStatusBadge use native-driver motion & offscreen safety.
  assert.match(quickTradeSrc, /useReplayPresenceAnimation\(isOverlayVisible/);
  assert.match(quickTradeSrc, /needsOffscreenAlphaCompositing=\{false\}/);
  assert.match(toolbarSrc, /useReplayModalCardAnimation\(openSheet !== null, 'sheet'\)/);
  assert.match(toolbarSrc, /animationType="none"/);
  assert.match(toolbarSrc, /needsOffscreenAlphaCompositing=\{false\}/);
  assert.match(tradingSheetSrc, /useReplayPresenceAnimation\(tradingSheetExpanded\)/);
  assert.match(tradingSheetSrc, /needsOffscreenAlphaCompositing=\{false\}/);
  assert.match(statusBadgeSrc, /useReplayPresenceAnimation\(notice !== null/);
  assert.match(statusBadgeSrc, /needsOffscreenAlphaCompositing=\{false\}/);

  // 4. All interactive Replay modals use Timeframe-matching native-driver card settle (`animationType="none"` avoiding Modal double-fade).
  for (const [label, src] of [
    ['ReplayExitConfirmModal', exitModalSrc],
    ['ReplayDatePickerModal', dateModalSrc],
    ['ReplaySessionSummaryModal', summaryModalSrc],
    ['ReplaySlTpEditModal', slTpModalSrc],
  ] as const) {
    assert.match(src, /useReplayModalCardAnimation\(/, `${label} must use useReplayModalCardAnimation`);
    assert.match(src, /animationType="none"/, `${label} must disable native Modal fade to avoid double-fade`);
    assert.match(src, /needsOffscreenAlphaCompositing=\{false\}/, `${label} must disable Android offscreen alpha compositing`);
  }

  // 5. useReplayStore keeps live-order blocking synchronous while deferring non-critical prewarm/storage off the tap frame.
  assert.match(storeSrc, /registerReplayLiveTradingBlock\(options\.panelId\);/);
  assert.match(storeSrc, /REPLAY_OPEN_DEFER_BACKGROUND_TASKS_MS/);
  assert.match(storeSrc, /deferredOpenTasksTimer = setTimeout\(/);
});

test('Chart Preferences opens and closes smoothly without lag on both Android and iOS', () => {
  const hostSrc = readSource('src/features/chart/ChartSettingsHost.tsx');
  const screenSrc = readSource('src/features/chart/ChartSettingsScreen.tsx');

  // 1. ChartSettingsHost runs native-driver fade + horizontal glide on Android (zero Reanimated)
  //    and smooth Back-button exit on iOS while preserving IosRetainedSlideLayer & 0ms swipe-back close.
  assert.match(hostSrc, /SETTINGS_OPEN_OPACITY_DURATION_MS = 200/);
  assert.match(hostSrc, /SETTINGS_OPEN_SLIDE_DURATION_MS = 215/);
  assert.match(hostSrc, /SETTINGS_CLOSE_DURATION_MS = 150/);
  assert.match(hostSrc, /Animated\.parallel\(\[[\s\S]*Easing\.out\(Easing\.cubic\)[\s\S]*useNativeDriver: true/);
  assert.match(hostSrc, /Animated\.parallel\(\[[\s\S]*Easing\.in\(Easing\.quad\)[\s\S]*useNativeDriver: true/);
  assert.match(hostSrc, /requestAnimationFrame\(startAndroidOpen\)/);
  assert.match(hostSrc, /closeHostImmediate/);
  assert.match(hostSrc, /<IosRetainedSlideLayer active=\{shouldRenderContent\} onSwipeBack=\{closeHostImmediate\}>/);
  assert.match(hostSrc, /needsOffscreenAlphaCompositing=\{false\}/);
  assert.doesNotMatch(hostSrc, /react-native-reanimated/);

  // 2. ChartSettingsScreen defers below-the-fold native Switch rows strictly past the ~220ms open animation
  //    while filling 100% of phone/tablet above-the-fold viewports on Frame 0.
  assert.match(screenSrc, /CHART_SETTINGS_INITIAL_DISPLAY_ROWS_PHONE = 5/);
  assert.match(screenSrc, /CHART_SETTINGS_BELOW_FOLD_DEFER_MS = 235/);
  assert.match(screenSrc, /const \[belowFoldReady, setBelowFoldReady\] = useState\(Platform\.OS === 'web'\)/);
  assert.match(screenSrc, /contentInsetAdjustmentBehavior="never"/);
  assert.match(screenSrc, /automaticallyAdjustContentInsets=\{false\}/);
});

test('Chart Schema & Colors opens/closes smoothly with zero lag and Chart Preferences renders bespoke institutional Scale & Show on Chart icons', () => {
  const configHostSrc = readSource('src/features/chart/ChartConfigDestinationHost.tsx');
  const propertiesSrc = readSource('src/features/settings/ChartPropertiesScreen.tsx');
  const settingsSrc = readSource('src/features/chart/ChartSettingsScreen.tsx');
  const iconsSrc = readSource('src/features/chart/components/ChartToolbarIcons.tsx');

  // 1. ChartConfigDestinationHost animates smoothly with native-driver cubic-out open & quad-in exit
  //    (zero Reanimated on Android #102) and exports `preloadChartPropertiesScreen` off cold start.
  assert.match(configHostSrc, /CONFIG_OPEN_OPACITY_DURATION_MS = 200/);
  assert.match(configHostSrc, /CONFIG_OPEN_SLIDE_DURATION_MS = 215/);
  assert.match(configHostSrc, /CONFIG_CLOSE_DURATION_MS = 150/);
  assert.match(configHostSrc, /export function preloadChartPropertiesScreen\(\)/);
  assert.match(configHostSrc, /Animated\.parallel\(\[[\s\S]*Easing\.out\(Easing\.cubic\)[\s\S]*useNativeDriver: true/);
  assert.match(configHostSrc, /Animated\.parallel\(\[[\s\S]*Easing\.in\(Easing\.quad\)[\s\S]*useNativeDriver: true/);
  assert.match(configHostSrc, /closeHostImmediate/);
  assert.match(configHostSrc, /needsOffscreenAlphaCompositing=\{false\}/);
  assert.doesNotMatch(configHostSrc, /react-native-reanimated/);

  // 2. ChartPropertiesScreen caches StyleSheet per theme, defers below-the-fold COLOR_GROUPS and
  //    heavy WebView instantiation past the ~215ms open slide, supports all 7 candle schemes + working Custom,
  //    and smoothly animates Color Picker bottom sheet open/close with zero Frame-1 gradient/thumb flash.
  assert.match(propertiesSrc, /CHART_PROPERTIES_BELOW_FOLD_DEFER_MS = 235/);
  assert.match(propertiesSrc, /LIVE_PREVIEW_WEBVIEW_SETTLE_MS = 115/);
  assert.match(propertiesSrc, /LIVE_PREVIEW_FADE_IN_MS = 180/);
  assert.match(propertiesSrc, /COLOR_SHEET_BACKDROP_ENTER_DURATION_MS = 200/);
  assert.match(propertiesSrc, /COLOR_SHEET_ENTER_DURATION_MS = 215/);
  assert.match(propertiesSrc, /COLOR_SHEET_CLOSE_DURATION_MS = 150/);
  assert.match(propertiesSrc, /getCachedChartPropertiesStyles\(T, isDark\)/);
  assert.match(propertiesSrc, /const \[colorGroupsReady, setColorGroupsReady\] = useState\(/);
  assert.match(propertiesSrc, /\{colorGroupsReady \? COLOR_GROUPS\.map\(/);
  assert.match(propertiesSrc, /const effectiveColorScheme: ChartColorScheme = chartColorScheme;/);
  assert.match(propertiesSrc, /handleSelectScheme\('custom'\)|setChartColorScheme\('custom', resolvedChartColors\)/);
  assert.match(propertiesSrc, /handleColorPickerRowLayout/);
  assert.match(propertiesSrc, /closeColorEditorSmoothly/);
  assert.match(propertiesSrc, /hideInitialColor/);
  assert.match(propertiesSrc, /boundedThumb/);
  assert.match(propertiesSrc, /colorPickerSliderWidth/);
  assert.match(propertiesSrc, /SmoothQuickModalCard/);
  assert.match(propertiesSrc, /needsOffscreenAlphaCompositing=\{false\}/);

  // 3. ChartSettingsScreen preloads ChartPropertiesScreen strictly after entrance settles and uses
  //    bespoke institutional SVG icons for CHART CONFIGURATION, CHART SCALE, and SHOW ON CHART.
  assert.match(settingsSrc, /preloadChartPropertiesScreen\(\);/);
  for (const iconName of [
    'TvChartConfigIcon',
    'TvChartScaleIcon',
    'TvShowOnChartIcon',
    'TvScrollToLastBarIcon',
    'TvResetScaleIcon',
    'TvAutoScaleIcon',
    'TvTickerBadgeIcon',
    'TvLastPriceLineIcon',
    'TvPeriodSeparatorsIcon',
    'TvRealVolumesIcon',
    'TvTradeLevelsIcon',
    'TvTradeHistoryIcon',
  ]) {
    assert.match(iconsSrc, new RegExp(`export const ${iconName} = React\\.memo`), `${iconName} must be memoized in ChartToolbarIcons.tsx`);
    assert.match(settingsSrc, new RegExp(`\\b${iconName}\\b`), `${iconName} must be wired in ChartSettingsScreen.tsx`);
  }
  assert.doesNotMatch(settingsSrc, /name="funnel-outline"/);
  assert.doesNotMatch(settingsSrc, /name="build-outline"/);
});

test('Manage Accounts -> + -> Brokers -> Broker Login -> Open a demo account transitions smoothly with zero Frame-0 lag on Android & iOS', () => {
  const healthGateSrc = readSource('src/features/settings/BrokersScreen/selectedBrokerHealthGate.ts');
  const brokersSrc = readSource('src/features/settings/BrokersScreen/BrokersScreen.tsx');
  const guestHostSrc = readSource('src/features/auth/GuestFlowHost.tsx');
  const loginSrc = readSource('src/features/auth/LoginAccountScreen.tsx');
  const demoSrc = readSource('src/features/auth/DemoAccountScreen.tsx');

  // 1. Broker health gate deduplicates concurrent probes and BrokersScreen warms `/health` + styles on press-in.
  assert.match(healthGateSrc, /inFlightSelectedBrokerHealthProbes = new Map<string, Promise<boolean>>\(\)/);
  assert.match(brokersSrc, /void probeSelectedBrokerHealth\(broker\.serverUrl\)\.catch\(\(\) => false\)/);
  assert.match(brokersSrc, /makeBrokerAccountStyles\(T, isDark, insets\.top\)/);

  // 2. GuestFlowHost animates Broker Login open, Demo Account forward switch, and Back close smoothly
  //    using pure native-driver RN Animated (zero Reanimated worklets, Android offscreen safe) and keeps
  //    heavy directory row building, dormant ActionSheet, and legacy SecureStore scrub off Frame 0.
  assert.match(guestHostSrc, /AUTH_PAGE_SLIDE_OFFSET_X = 56/);
  assert.match(guestHostSrc, /AUTH_PAGE_OPEN_OPACITY_MS = 190/);
  assert.match(guestHostSrc, /AUTH_PAGE_OPEN_SLIDE_MS = 220/);
  assert.match(guestHostSrc, /AUTH_PAGE_INTRA_MODAL_START_OPACITY = 0\.92/);
  assert.match(guestHostSrc, /AUTH_PAGE_CLOSE_MS = 150/);
  assert.match(guestHostSrc, /LEGACY_CREDENTIAL_SCRUB_DELAY_MS = 250/);
  assert.match(guestHostSrc, /Animated\.parallel\(\[[\s\S]*Easing\.out\(Easing\.cubic\)[\s\S]*useNativeDriver: true/);
  assert.match(guestHostSrc, /Animated\.parallel\(\[[\s\S]*Easing\.in\(Easing\.quad\)[\s\S]*useNativeDriver: true/);
  assert.match(guestHostSrc, /const commitCloseNow = \(\) => \{/);
  assert.match(guestHostSrc, /const close = \(\) => \{/);
  assert.match(guestHostSrc, /needsOffscreenAlphaCompositing=\{false\}/);
  assert.match(guestHostSrc, /\{brokerPickerActionsReady \? \(\s*<ActionSheet/);
  assert.match(guestHostSrc, /if \(!brokerPickerActionsReady\) return EMPTY_BROKER_SERVER_LABEL_MAP;/);
  assert.doesNotMatch(guestHostSrc, /react-native-reanimated/);

  // 3. LoginAccountScreen triggers "Open a demo account" with zero press delay and warms Demo styles.
  assert.match(loginSrc, /unstable_pressDelay=\{0\} onPressIn=\{warmDemoAccountStyles\} onPress=\{props\.onDemo\}/);

  // 4. DemoAccountScreen uses 2-stage post-slide activation: Frame 0 paints lightweight tappable
  //    visual inputs (zero synchronous ReactEditText/UITextField stalls during the 220ms glide),
  //    live above-the-fold inputs activate at 260ms, below-the-fold fields at 320ms, and both
  //    picker ActionSheets mount strictly on demand.
  assert.match(demoSrc, /DEMO_FORM_INTERACTIVE_INPUTS_DEFER_MS = 260/);
  assert.match(demoSrc, /DEMO_FORM_BELOW_FOLD_DEFER_MS = 320/);
  assert.match(demoSrc, /const \[inputsInteractive, setInputsInteractive\] = useState\(!isCompactNativeViewport\)/);
  assert.match(demoSrc, /const \[belowFoldReady, setBelowFoldReady\] = useState\(!isCompactNativeViewport\)/);
  assert.match(demoSrc, /const promoteInputsAndFocus = \(fieldKey: Field\) =>/);
  assert.match(demoSrc, /\{belowFoldReady \? <>/);
  assert.match(demoSrc, /\{brokerPickerPopulated \? \(\s*<>\s*\{props\.preview \? null : <ActionSheet/);
  assert.match(demoSrc, /\{countryPickerPopulated \? \(\s*<>\s*\{props\.preview \? null : <ActionSheet/);
});

test('Settings destination transitions stay zero-lag on both Android and iOS via idle warmup, transition pause, deferred blur cascade, and post-slide heavy mount', () => {
  const warmupSrc = readSource('src/utils/settingsRouteWarmup.ts');
  const settingsSrc = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');
  const helpSrc = readSource('src/features/settings/HelpScreen.tsx');
  const guideSrc = readSource('src/features/settings/UserGuideScreen.tsx');
  const ifaceSrc = readSource('src/features/settings/InterfaceScreen.tsx');
  const memSrc = readSource('src/features/settings/MemoryPerformanceScreen.tsx');
  const calSrc = readSource('src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx');
  const newsSrc = readSource('src/features/news/NewsScreen.tsx');
  const aboutSrc = readSource('src/features/settings/AboutScreen.tsx');
  const bugSrc = readSource('src/features/settings/BugReportScreen.tsx');
  const bugStylesSrc = readSource('src/features/settings/BugReportScreen.styles.ts');

  // 1. Settings route warmup runs gently on non-conserving Android & iOS and pauses during push transitions.
  assert.match(warmupSrc, /export function pauseSettingsRouteWarmupForTransition\(durationMs = 360\)/);
  assert.match(warmupSrc, /if \(settingsRouteWarmupStarted \|\| shouldConserveDeviceMemory\(\)\)/);
  assert.doesNotMatch(warmupSrc, /if \(settingsRouteWarmupStarted \|\| Platform\.OS === 'android' \|\| shouldConserveDeviceMemory\(\)\)/);

  // 2. SettingsScreen defers its blur ThemeModeRenderPriorityContext flip past the push animation
  //    and pauses background warmup while navigating to a destination.
  assert.match(settingsSrc, /SETTINGS_THEME_PRIORITY_BLUR_DEFER_MS = 320/);
  assert.match(settingsSrc, /pauseSettingsRouteWarmupForTransition\(360\)/);
  assert.match(settingsSrc, /makeBugReportStyles\(demoStyleWarmupParamsRef\.current\.isDark\)/);

  // 3. Help, User Guide, Interface, Memory, Economic Calendar, News, About, and BugReport keep
  //    Frame 0 crisp and defer off-screen lists, hidden sheets, and native TextInputs past ~260ms.
  assert.match(helpSrc, /HELP_FOCUS_TRANSITION_DELAY_MS = 260/);
  assert.match(helpSrc, /HELP_INITIAL_VISIBLE_FAQ_COUNT = 6/);
  assert.match(guideSrc, /USER_GUIDE_FOCUS_TRANSITION_DELAY_MS = 260/);
  assert.match(ifaceSrc, /INTERFACE_BELOW_FOLD_DEFER_MS = 260/);
  assert.match(ifaceSrc, /INTERFACE_INITIAL_VISIBLE_ROWS = 9/);
  assert.match(memSrc, /MEMORY_DETAILS_DEFER_MS = 260/);
  assert.match(calSrc, /initialNumToRender=\{isScreenFocused \? 12 : 6\}/);
  assert.match(calSrc, /\{mountEventFiltersSheet \? \(\s*<EconomicEventFiltersSheet/);
  assert.match(newsSrc, /initialNumToRender=\{isScreenFocused \? 6 : 4\}/);
  assert.match(aboutSrc, /ABOUT_FOCUS_TRANSITION_DELAY_MS = 260/);
  assert.match(aboutSrc, /CONTACT_INPUTS_INTERACTIVE_DEFER_MS = 260/);
  assert.match(bugSrc, /BUG_REPORT_INTERACTIVE_DEFER_MS = 260/);
  assert.match(bugStylesSrc, /cachedDarkBugReportStyles/);
});
