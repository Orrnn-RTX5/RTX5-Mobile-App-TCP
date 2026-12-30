// =============================================================================
// FILE: src/features/settings/ChartPropertiesScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays the "Chart Schema & Colors" settings screen where traders customize
// how price charts look. It shows a live interactive chart preview (with real-
// time Bid/Ask, Spread, OHLC values, timeframe selector, and price-source
// switcher), a 2x2 grid of color scheme presets, and individual color pickers
// for canvas and candle colors.
//
// HOW IT WORKS:
// - Can run either as a normal Expo Router route OR inside a retained host
//   layer (`hosted={true}`) above Chart Preferences; in hosted mode, live ticks
//   and theme updates pause while hidden.
// - Delays mounting the heavy WebView chart preview by 120ms so the header and
//   cards paint immediately on the first frame.
// - Uses `reanimated-color-picker` in a bottom sheet so dragging the color
//   sliders stays smooth on the UI thread, only persisting to Zustand
//   (`useUserPreferences`) when the user releases or taps Done.
//
// WORDS USED:
// - Bid / Ask / Spread: Bid is the current sell price, Ask is the current buy
//   price, and Spread is the gap between them in points.
// - OHLC: Open, High, Low, Close — the four key prices of a single candlestick
//   (hidden for Renko charts, which group price moves by box size, not time).
// - Retained host / hosted mode: A screen kept mounted behind another screen
//   so opening and closing it is instant.
// - Zustand (`useUserPreferences`): The app's global state store saving user
//   preferences such as chart colors, symbol, and timeframe.
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { useDeferredRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { useTranslation } from '../../i18n/useTranslation';
import { isAndroidWorkletsTeardownSafe } from '../../utils/workletsTeardownSafety';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../utils/navigation';
import { CANDLE_HISTORY_TIMEFRAMES } from '../../domain/candles/core/timeframeUtils';
import { useLiveCandles } from '../../domain/candles/hooks/useLiveCandles';
import { useLiveSymbolQuote } from '../../query/websocket';
import { calculateQuoteSpreadPoints } from '../../utils/quoteSpread';
import { formatBackendPrice } from '../../utils/backendPrice';
import {
  CHART_COLOR_SCHEME_PRESETS,
  ChartColorScheme,
  ChartColorsConfig,
  resolveChartColorSchemeLabel,
  resolveChartColorsForTheme,
  resolveContrastCandleStrokeColor,
  useUserPreferences,
} from '../../state/userPreferences';
import { ThemeColors } from '../../ui/theme/glass';
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import { ChartTimeframePickerOverlay } from '../chart/components/ChartTimeframePickerSheet';
import {
  createChartTimeframePickerController,
  type ChartTimeframePickerController,
} from '../chart/chartTimeframePickerController';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

/** Keep the chrome instant; only mount the WebView preview after this settle. */
const SCHEMA_COLORS_PREVIEW_DELAY_MS = 120;
// Keep below-the-fold color groups & heavy WebView instantiation strictly off the ~215ms
// open-slide animation so Android and 120Hz iOS ProMotion glide with zero mid-transition hitch.
const CHART_PROPERTIES_BELOW_FOLD_DEFER_MS = 235;
const LIVE_PREVIEW_WEBVIEW_SETTLE_MS = 115;
const LIVE_PREVIEW_FADE_IN_MS = 180;
const QUICK_MODAL_ENTER_DURATION_MS = 200;
const COLOR_SHEET_BACKDROP_ENTER_DURATION_MS = 200;
const COLOR_SHEET_ENTER_DURATION_MS = 215;
const COLOR_SHEET_CLOSE_DURATION_MS = 150;
const COLOR_SHEET_SLIDE_OFFSET_Y = 36;
const COLOR_PICKER_LAYOUT_FAILSAFE_MS = 64;

// Lazily load `LiveChartPreview` only when the preview actually mounts (after the 120 ms settle)
// so opening or referencing `ChartPropertiesScreen` never evaluates ~1.65 MB of LightweightCharts +
// DrawingTools WebView JS strings upfront.
type LiveChartPreviewModule = typeof import('../chart/preview');
type LiveChartPreviewComponent = LiveChartPreviewModule['LiveChartPreview'];
let cachedLiveChartPreview: LiveChartPreviewComponent | null = null;
function getLiveChartPreview(): LiveChartPreviewComponent {
  if (!cachedLiveChartPreview) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedLiveChartPreview = (require('../chart/preview') as LiveChartPreviewModule).LiveChartPreview;
  }
  return cachedLiveChartPreview;
}

function LiveChartPreview(props: React.ComponentProps<LiveChartPreviewComponent>) {
  // Defer heavy WebView instantiation past the remaining ~115ms of the 215ms screen open glide
  // (120ms + 115ms = 235ms) while `useLiveCandles` warms candles in parallel, then crossfade in.
  const [webviewMountReady, setWebviewMountReady] = useState(Platform.OS === 'web');
  const fadeAnim = useRef(new Animated.Value(Platform.OS === 'web' ? 1 : 0)).current;

  useEffect(() => {
    if (webviewMountReady || !props.active) return undefined;
    const timer = setTimeout(() => {
      setWebviewMountReady(true);
    }, LIVE_PREVIEW_WEBVIEW_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [props.active, webviewMountReady]);

  useEffect(() => {
    if (!webviewMountReady || Platform.OS === 'web') return undefined;
    let cancelled = false;
    const anim = Animated.timing(fadeAnim, {
      toValue: 1,
      duration: LIVE_PREVIEW_FADE_IN_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => {
      if (!cancelled && !finished) {
        fadeAnim.setValue(1);
      }
    });
    return () => {
      cancelled = true;
      anim.stop();
    };
  }, [fadeAnim, webviewMountReady]);

  if (!webviewMountReady) {
    return null;
  }

  const PreviewComponent = getLiveChartPreview();
  return (
    <Animated.View
      collapsable={false}
      needsOffscreenAlphaCompositing={false}
      style={[StyleSheet.absoluteFillObject, { opacity: fadeAnim }]}
    >
      <PreviewComponent {...props} />
    </Animated.View>
  );
}

/**
 * Native-driver smooth entrance card for quick Scheme/Source selector popups (matches Timeframe picker).
 */
const SmoothQuickModalCard = React.memo(function SmoothQuickModalCard({
  style,
  children,
}: {
  style: object;
  children: React.ReactNode;
}) {
  const enterAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let cancelled = false;
    const anim = Animated.timing(enterAnim, {
      toValue: 1,
      duration: QUICK_MODAL_ENTER_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => {
      if (!cancelled && !finished) {
        enterAnim.setValue(1);
      }
    });
    return () => {
      cancelled = true;
      anim.stop();
    };
  }, [enterAnim]);

  const animatedStyle = useMemo(
    () => ({
      opacity: Platform.OS === 'ios' ? enterAnim : 1,
      transform: [
        {
          scale: enterAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [0.96, 1],
          }),
        },
        {
          translateY: enterAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [6, 0],
          }),
        },
      ],
    }),
    [enterAnim],
  );

  return (
    <Animated.View
      collapsable={false}
      needsOffscreenAlphaCompositing={false}
      style={[style, animatedStyle]}
    >
      {children}
    </Animated.View>
  );
});

// Lazily load `reanimated-color-picker` (~587 KB) only when the user actually
// opens the custom color editor modal, avoiding eager evaluation in the hosted
// Chart Preferences / Schema & Colors shell.
type ReanimatedColorPickerModule = typeof import('reanimated-color-picker');
let cachedReanimatedColorPicker: ReanimatedColorPickerModule | null = null;
function getReanimatedColorPicker(): ReanimatedColorPickerModule {
  if (!cachedReanimatedColorPicker) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedReanimatedColorPicker = require('reanimated-color-picker') as ReanimatedColorPickerModule;
  }
  return cachedReanimatedColorPicker;
}

// Curated zero-worklet color palette used on legacy Android (< 103) where
// `reanimated-color-picker` must not load unpatched `worklets@0.13.0` (`RTX5-MOBILE-4E`).
const LEGACY_ANDROID_COLOR_SWATCHES = [
  '#000000', '#121212', '#1E1E1E', '#334155', '#94A3B8', '#FFFFFF',
  '#22C55E', '#16A34A', '#10B981', '#06B6D4', '#3B82F6', '#2563EB',
  '#EF4444', '#DC2626', '#F97316', '#F59E0B', '#EAB308', '#A855F7',
] as const;

// Match the app dark palette for the chart preferences shell and cards.
const SETTINGS_DARK_BACKGROUND = '#121212';
const SETTINGS_DARK_CARD_BACKGROUND = '#1E1E1E';

type ColorGroup = {
  title: string;
  fields: Array<{ key: keyof ChartColorsConfig; label: string; hint?: string }>;
};

/**
 * Configuration layout for the individual chart color settings.
 * Groups colors into logical sections (e.g., Canvas, Candles, Volumes) for the user interface.
 */
const COLOR_GROUPS: ColorGroup[] = [
  {
    title: 'CANVAS',
    fields: [
      { key: 'background', label: 'Background',     hint: 'Chart canvas backdrop' },
      { key: 'foreground', label: 'Axis & labels',  hint: 'Price/time axis text' },
      { key: 'grid',       label: 'Grid lines',     hint: 'Horizontal & vertical guides' },
    ],
  },
  {
    title: 'CANDLES',
    fields: [
      { key: 'candlesUptrend',   label: 'Bull candle',   hint: 'Body when close ≥ open' },
      { key: 'candlesDowntrend', label: 'Bear candle',   hint: 'Body when close < open' },
      { key: 'hollowBody',       label: 'Hollow body',   hint: 'Fill for hollow candles' },
      { key: 'lineBody',      label: 'Line chart', hint: 'Close-only line color' },
    ],
  },
];

/**
 * Maps main candle colors to secondary elements like bar charts or volume bars,
 * ensuring the chart looks consistent when the user changes the primary bull/bear color.
 */
const LINKED_CANDLE_COLOR_KEYS: Partial<Record<keyof ChartColorsConfig, keyof ChartColorsConfig>> = {
  candlesUptrend: 'barsUptrend',
  candlesDowntrend: 'barsDowntrend',
};

/**
 * Pre-defined chart color schemes (7 institutional candle pairs + Custom).
 * Tapping Custom immediately activates Custom mode; editing any individual color
 * also switches into Custom mode while preserving the customized palette.
 */
const SCHEME_OPTIONS: Array<{ key: ChartColorScheme; label: string }> = [
  { key: 'green_on_black', label: CHART_COLOR_SCHEME_PRESETS.green_on_black.label },
  { key: 'green_and_black', label: CHART_COLOR_SCHEME_PRESETS.green_and_black.label },
  { key: 'green_and_blue', label: CHART_COLOR_SCHEME_PRESETS.green_and_blue.label },
  { key: 'blue_and_black', label: CHART_COLOR_SCHEME_PRESETS.blue_and_black.label },
  { key: 'black_on_white', label: CHART_COLOR_SCHEME_PRESETS.black_on_white.label },
  { key: 'white_and_black', label: CHART_COLOR_SCHEME_PRESETS.white_and_black.label },
  { key: 'yellow_on_black', label: CHART_COLOR_SCHEME_PRESETS.yellow_on_black.label },
  { key: 'custom', label: 'Custom' },
];

// Ensures a hex string starts with "#" and is uppercase (defaults to #000000 if empty).
const normalizeHex = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return '#000000';
  return trimmed.startsWith('#') ? trimmed.toUpperCase() : `#${trimmed}`.toUpperCase();
};

// Validates and normalizes user-typed color input (hex, rgb/rgba, or "transparent"),
// returning null when the input is incomplete or invalid.
const normalizeChartColorInput = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'transparent') return 'transparent';
  if (/^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(trimmed)) return normalizeHex(trimmed);
  if (/^rgba?\(/i.test(trimmed)) return trimmed;

  return null;
};

// Checks if a chart color value is explicitly set to the CSS keyword "transparent".
const isTransparent = (color?: string) => typeof color === 'string' && color.toLowerCase() === 'transparent';

// Formats a live Bid/Ask or OHLC quote price using the backend symbol decimal precision.
const formatQuote = (value?: number) => formatBackendPrice(value);

// Imperative handle and props for the isolated timeframe picker host.
type ChartPropertiesTimeframePickerHostHandle = Readonly<{
  open: () => void;
}>;

type ChartPropertiesTimeframePickerHostProps = Readonly<{
  active: boolean;
  activeTimeframe: string;
  accentColor: string;
  isDark: boolean;
  textColor: string;
  mutedColor: string;
  onSelect: (timeframe: string) => void;
}>;

/**
 * Prewarmed route-local picker. Its visibility state is isolated from the live
 * preview so opening the dropdown never reconciles quotes, candles, or WebView.
 */
const ChartPropertiesTimeframePickerHost = React.memo(React.forwardRef<
  ChartPropertiesTimeframePickerHostHandle,
  ChartPropertiesTimeframePickerHostProps
>(function ChartPropertiesTimeframePickerHost({
  active,
  activeTimeframe,
  accentColor,
  isDark,
  textColor,
  mutedColor,
  onSelect,
}, ref) {
  // Dedicated external controller so opening/closing the picker does not re-render ChartPropertiesScreen.
  const [controller] = useState<ChartTimeframePickerController>(
    createChartTimeframePickerController,
  );

  // Opens the timeframe overlay only while the parent Chart Properties screen is active.
  const open = useCallback(() => {
    if (!active) return;
    controller.show();
  }, [active, controller]);

  React.useImperativeHandle(ref, () => ({ open }), [open]);

  // Automatically dismiss the timeframe picker if the host screen blurs or hides.
  useEffect(() => {
    if (!active) {
      controller.hide();
    }
  }, [active, controller]);

  // Closes the picker and propagates the newly chosen timeframe back to user preferences.
  const handleSelect = useCallback((timeframe: string) => {
    controller.hide();
    onSelect(timeframe);
  }, [controller, onSelect]);

  return (
    <ChartTimeframePickerOverlay
      controller={controller}
      activeTimeframe={activeTimeframe}
      supportedTimeframes={CANDLE_HISTORY_TIMEFRAMES}
      accentColor={accentColor}
      isDark={isDark}
      textColor={textColor}
      mutedColor={mutedColor}
      onSelect={handleSelect}
    />
  );
}));

/**
 * Screen for configuring global chart visual properties and display preferences.
 */
export type ChartPropertiesScreenProps = Readonly<{
  /** When true, shown from ChartConfigDestinationHost over Chart Preferences. */
  hosted?: boolean;
  hostedActive?: boolean;
  onHostedBack?: () => void;
}>;

/**
 * Isolated memoized live-quote header owning `useLiveSymbolQuote` so live price
 * ticks update only the Bid/Ask/Spread tiles and OHLC bar instead of reconciling
 * the entire ~150-view ChartProperties ScrollView.
 */
const LiveChartPropertiesHeader = React.memo(function LiveChartPropertiesHeader({
  chartSymbol,
  chartTimeframe,
  chartVisualType,
  priceSource,
  quoteActive,
  showTicker,
  showOHLC,
  previewLastCandle,
  candlesUptrend,
  candlesDowntrend,
  isDark,
  handleOpenTimeframePicker,
  styles,
  t,
}: {
  chartSymbol: string;
  chartTimeframe: string;
  chartVisualType: string;
  priceSource: 'bid' | 'ask';
  quoteActive: boolean;
  showTicker: boolean;
  showOHLC: boolean;
  previewLastCandle: { open: number; high: number; low: number; close: number } | null;
  candlesUptrend: string;
  candlesDowntrend: string;
  isDark: boolean;
  handleOpenTimeframePicker: () => void;
  styles: ReturnType<typeof makeStyles>;
  t: (key: string) => string;
}) {
  // Direct per-symbol ticks keep the Bid and Spread preview cards live without waiting on the delayed chart preview.
  const liveQuote = useLiveSymbolQuote(chartSymbol, quoteActive, 0);

  const snapshot = useMemo(() => {
    const liveSpreadPoints = calculateQuoteSpreadPoints(liveQuote?.bid, liveQuote?.ask, liveQuote?.digits);
    return [
      {
        label: priceSource === 'bid' ? t('Bid') : t('Ask'),
        value: formatQuote(priceSource === 'bid' ? liveQuote?.bid : liveQuote?.ask),
      },
      {
        label: t('Spread'),
        value: Number.isFinite(liveSpreadPoints)
          ? Number(liveSpreadPoints).toFixed(1)
          : Number.isFinite(liveQuote?.spread)
            ? Number(liveQuote?.spread).toFixed(1)
            : '--',
      },
    ];
  }, [liveQuote?.ask, liveQuote?.bid, liveQuote?.digits, liveQuote?.spread, priceSource, t]);

  const livePreviewPrice = useMemo(() => {
    const primaryPrice = priceSource === 'ask' ? liveQuote?.ask : liveQuote?.bid;
    const fallbackPrice = priceSource === 'ask' ? liveQuote?.bid : liveQuote?.ask;
    if (typeof primaryPrice === 'number' && Number.isFinite(primaryPrice) && primaryPrice > 0) {
      return primaryPrice;
    }
    if (typeof fallbackPrice === 'number' && Number.isFinite(fallbackPrice) && fallbackPrice > 0) {
      return fallbackPrice;
    }
    return undefined;
  }, [liveQuote?.ask, liveQuote?.bid, priceSource]);

  // Blend the immediate live quote into the current preview candle so OHLC stays in sync with ticks.
  const previewLiveCandle = useMemo(() => {
    if (!previewLastCandle) {
      if (livePreviewPrice === undefined) {
        return previewLastCandle;
      }
      return {
        open: livePreviewPrice,
        high: livePreviewPrice,
        low: livePreviewPrice,
        close: livePreviewPrice,
      };
    }
    if (livePreviewPrice === undefined) return previewLastCandle;
    return {
      ...previewLastCandle,
      high: Math.max(previewLastCandle.high, livePreviewPrice),
      low: Math.min(previewLastCandle.low, livePreviewPrice),
      close: livePreviewPrice,
    };
  }, [livePreviewPrice, previewLastCandle]);

  const previewIsUp = previewLiveCandle ? previewLiveCandle.close >= previewLiveCandle.open : true;
  const previewOhlcItems = useMemo(() => {
    const previewOhlcItems = previewLiveCandle
      ? [
          { label: 'O', value: formatQuote(previewLiveCandle.open) },
          { label: 'H', value: formatQuote(previewLiveCandle.high) },
          { label: 'L', value: formatQuote(previewLiveCandle.low) },
          { label: 'C', value: formatQuote(previewLiveCandle.close) },
        ]
      : [];
    return previewOhlcItems;
  }, [previewLiveCandle]);

  const ohlcValueColor = previewIsUp ? candlesUptrend : candlesDowntrend;
  const showOhlcRow = showOHLC && chartVisualType !== 'renko' && Boolean(previewLastCandle);

  return (
    <>
      <View style={styles.snapshotRow}>
        {snapshot.map((item) => (
          <View key={item.label} style={styles.snapshotCard}>
            <Text style={styles.snapshotLabel}>{item.label}</Text>
            <Text style={styles.snapshotValue}>{item.value}</Text>
          </View>
        ))}
      </View>

      {/* Renko boxes are price-driven and may combine several source
          candles, so a standard one-candle OHLC summary would be false. */}
      {(showTicker || showOhlcRow) && (
        <View style={styles.previewMetaRow}>
          {showTicker && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Select Timeframe')}
              accessibilityHint={t('Opens timeframe options')}
              accessibilityValue={{ text: chartTimeframe }}
              onPress={handleOpenTimeframePicker}
              activateOnPressIn
              unstable_pressDelay={0}
              latencyLabel="chartProperties.timeframePicker.open"
              hitSlop={{ top: 6, right: 4, bottom: 6, left: 4 }}
              style={({ pressed }) => [
                styles.previewMetaTickerButton,
                pressed && styles.previewMetaTickerButtonPressed,
              ]}
            >
              <Text style={styles.previewMetaTicker}>
                {chartSymbol.replace(/\//g, '')},{chartTimeframe}
              </Text>
              <Ionicons
                name="chevron-down"
                size={12}
                color={isDark ? '#94A3B8' : '#64748B'}
              />
            </Pressable>
          )}

          {/* Repeat the Renko guard at the value row so ticker-only mode
              can remain visible without accidentally restoring OHLC. */}
          {showOhlcRow && (
            <View style={styles.previewMetaOhlc}>
              {previewOhlcItems.map((item) => (
                <View key={item.label} style={styles.previewMetaPair}>
                  <Text numberOfLines={1} style={styles.previewMetaLabel}>{item.label}</Text>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                    style={[styles.previewMetaValue, { color: ohlcValueColor }]}
                  >
                    {item.value}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}
    </>
  );
});

// Main Chart Schema & Colors screen allowing live previewing and editing of chart themes and colors.
export function ChartPropertiesScreen({
  hosted = false,
  hostedActive = false,
  onHostedBack,
}: ChartPropertiesScreenProps) {
  // Hosted opens are active when the retained layer is visible; routed opens
  // still use navigation focus. Inactive host layers freeze theme so a theme
  // tap only repaints the visible Settings shell.
  const navigationFocused = useIsFocused();

  // Host instances mount outside any navigator screen, where useIsFocused()
  // is always true — hostedActive is the only truthful signal there. OR-ing
  // them kept the hidden host's live chart preview subscribed to every tick.
  const isScreenFocused = hosted ? hostedActive : navigationFocused;
  const themeActive = !hosted || hostedActive;
  const T = useTheme({ active: themeActive });
  const isDark = useIsDarkTheme({ active: themeActive });
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const styles = useMemo(() => getCachedChartPropertiesStyles(T, isDark), [T, isDark]);

  // Mount below-the-fold CANVAS & CANDLES color rows strictly after the ~215ms entrance glide
  // settles (Header + 240px Live Preview + 2x2 Scheme Grid fill 100% of phone screens on Frame 0).
  const [colorGroupsReady, setColorGroupsReady] = useState(
    Platform.OS === 'web' || windowHeight >= 1080,
  );
  useEffect(() => {
    if (colorGroupsReady || !isScreenFocused) return undefined;
    const timer = setTimeout(() => {
      setColorGroupsReady(true);
    }, CHART_PROPERTIES_BELOW_FOLD_DEFER_MS);
    return () => clearTimeout(timer);
  }, [colorGroupsReady, isScreenFocused]);

  // Delay the live WebView preview so Schema & Colors chrome paints on the
  // first frame. Candles and WebView work start only after that settle; the
  // lightweight Bid quote is primed separately before the hosted reveal.
  const previewContentReady = useDeferredRouteContentReady(
    SCHEMA_COLORS_PREVIEW_DELAY_MS,
    isScreenFocused,
  );

  const { t } = useTranslation();



  // Subscribe to the user's chart symbol, timeframe, chart type, price source, and saved color palette.
  const chartSymbol = useUserPreferences((s) => s.chartSymbol);
  const chartTimeframe = useUserPreferences((s) => s.chartTimeframe);
  const chartVisualType = useUserPreferences((s) => s.chartVisualType);
  const priceSource = useUserPreferences((s) => s.priceSource);
  const chartDisplay = useUserPreferences((s) => s.chartDisplay);
  const chartViewportShowVolumePane = useUserPreferences((s) => s.chartViewportShowVolumePane);
  const chartColors = useUserPreferences((s) => s.chartColors);
  const chartColorScheme = useUserPreferences((s) => s.chartColorScheme);
  const setChartColorScheme = useUserPreferences((s) => s.setChartColorScheme);
  const setChartColor = useUserPreferences((s) => s.setChartColor);
  const setPriceSource = useUserPreferences((s) => s.setPriceSource);

  // Resolve the active palette against Light or Dark mode so the preview matches the real chart screen.
  const resolvedChartColors = useMemo(
    () => resolveChartColorsForTheme(chartColors, chartColorScheme, isDark),
    [chartColors, chartColorScheme, isDark],
  );

  // Built-in schemes as the chart really renders them under the current app
  // theme: their own candle colors on the theme canvas — white in light mode,
  // dark in dark mode. Shared by the scheme tiles and active-scheme matching.
  const themedPresetColors = useMemo(() => {
    const resolvePreset = (presetKey: Exclude<ChartColorScheme, 'custom'>) =>
      resolveChartColorsForTheme(CHART_COLOR_SCHEME_PRESETS[presetKey].colors, presetKey, isDark);

    return {
      green_on_black: resolvePreset('green_on_black'),
      green_and_black: resolvePreset('green_and_black'),
      green_and_blue: resolvePreset('green_and_blue'),
      blue_and_black: resolvePreset('blue_and_black'),
      black_on_white: resolvePreset('black_on_white'),
      white_and_black: resolvePreset('white_and_black'),
      yellow_on_black: resolvePreset('yellow_on_black'),
    };
  }, [isDark]);

  // Honor the active scheme verbatim — selecting "Custom" must stay visibly selected
  // immediately instead of snapping back to a matching preset before the first edit.
  const effectiveColorScheme: ChartColorScheme = chartColorScheme;

  const handleSelectScheme = useCallback((scheme: ChartColorScheme) => {
    if (scheme === 'custom') {
      setChartColorScheme('custom', resolvedChartColors);
      return;
    }
    setChartColorScheme(scheme);
  }, [resolvedChartColors, setChartColorScheme]);

  // Local state for picker popups, active color editor draft, preview candle count, and viewport resets.
  const [schemeModalOpen, setSchemeModalOpen] = useState(false);
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [visibleCandleCount, setVisibleCandleCount] = useState<number | null>(null);
  const [previewViewportCommand, setPreviewViewportCommand] = useState<
    Readonly<{ revision: number; type: 'resetViewport' }> | undefined
  >(undefined);

  const [activeColorKey, setActiveColorKey] = useState<keyof ChartColorsConfig | null>(null);
  const [colorEditorClosing, setColorEditorClosing] = useState(false);
  const [draftColor, setDraftColor] = useState('');
  const initialEditorColorRef = useRef<string>('');
  const colorEditorClosingRef = useRef(false);
  const colorSheetBackdropAnim = useRef(new Animated.Value(0)).current;
  const colorSheetAnim = useRef(new Animated.Value(0)).current;
  const colorSheetActiveAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const colorSheetRevealStartedRef = useRef(false);
  const colorSheetRevealFrame1Ref = useRef<number | null>(null);
  const colorSheetRevealFrame2Ref = useRef<number | null>(null);
  const colorSheetRevealFailsafeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const colorSheetSessionTokenRef = useRef(0);
  const livePickerFrameRef = useRef<number | null>(null);
  const pendingPickerDraftRef = useRef<string | null>(null);
  const backNavigationStartedRef = useRef(false);
  const scrollViewRef = useRef<ScrollView | null>(null);
  const scrollLockWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timeframePickerHostRef = useRef<ChartPropertiesTimeframePickerHostHandle>(null);

  const cancelColorSheetTransitions = useCallback(() => {
    if (colorSheetRevealFrame1Ref.current !== null) {
      try {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(colorSheetRevealFrame1Ref.current);
        }
      } catch {
        // Ignore already fired animation frame.
      }
      colorSheetRevealFrame1Ref.current = null;
    }
    if (colorSheetRevealFrame2Ref.current !== null) {
      try {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(colorSheetRevealFrame2Ref.current);
        }
      } catch {
        // Ignore already fired animation frame.
      }
      colorSheetRevealFrame2Ref.current = null;
    }
    if (colorSheetRevealFailsafeRef.current !== null) {
      clearTimeout(colorSheetRevealFailsafeRef.current);
      colorSheetRevealFailsafeRef.current = null;
    }
    colorSheetActiveAnimRef.current?.stop();
    colorSheetActiveAnimRef.current = null;
  }, []);

  const startColorSheetReveal = useCallback((token: number) => {
    if (colorSheetRevealStartedRef.current || colorSheetSessionTokenRef.current !== token || colorEditorClosingRef.current) {
      return;
    }
    colorSheetRevealStartedRef.current = true;
    if (colorSheetRevealFailsafeRef.current !== null) {
      clearTimeout(colorSheetRevealFailsafeRef.current);
      colorSheetRevealFailsafeRef.current = null;
    }
    const enterAnim = Animated.parallel([
      Animated.timing(colorSheetBackdropAnim, {
        toValue: 1,
        duration: COLOR_SHEET_BACKDROP_ENTER_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(colorSheetAnim, {
        toValue: 1,
        duration: COLOR_SHEET_ENTER_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    colorSheetActiveAnimRef.current = enterAnim;
    enterAnim.start(({ finished }) => {
      if (colorSheetSessionTokenRef.current !== token) return;
      colorSheetActiveAnimRef.current = null;
      if (!finished && !colorEditorClosingRef.current) {
        colorSheetBackdropAnim.setValue(1);
        colorSheetAnim.setValue(1);
      }
    });
  }, [colorSheetAnim, colorSheetBackdropAnim]);

  const handleColorPickerRowLayout = useCallback(() => {
    const token = colorSheetSessionTokenRef.current;
    if (colorSheetRevealStartedRef.current || colorEditorClosingRef.current) {
      return;
    }
    // Wait two RAF ticks after Panel1/HueSlider layout so Reanimated's UI-thread
    // worklet paints the black saturation/brightness gradient and final thumb positions
    // invisibly at opacity 0 before gliding the bottom sheet smoothly onto screen.
    if (typeof requestAnimationFrame === 'function') {
      if (colorSheetRevealFrame1Ref.current !== null) return;
      colorSheetRevealFrame1Ref.current = requestAnimationFrame(() => {
        colorSheetRevealFrame1Ref.current = null;
        colorSheetRevealFrame2Ref.current = requestAnimationFrame(() => {
          colorSheetRevealFrame2Ref.current = null;
          startColorSheetReveal(token);
        });
      });
    } else {
      startColorSheetReveal(token);
    }
  }, [startColorSheetReveal]);

  const colorSheetAnimatedStyle = useMemo(
    () => ({
      opacity: colorSheetAnim,
      transform: [
        {
          translateY: colorSheetAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [COLOR_SHEET_SLIDE_OFFSET_Y, 0],
          }),
        },
      ],
    }),
    [colorSheetAnim],
  );

  // Explicit pixel width lets `HueSlider` initialize its Reanimated `width` SharedValue on
  // Frame 0 instead of 0px, eliminating the left-edge thumb jump on open.
  const colorPickerSliderWidth = useMemo(() => {
    const sheetWidth = Math.min(Math.max(windowWidth || 360, 280), 440);
    return Math.max(160, Math.round(sheetWidth - 36 - insets.left - insets.right));
  }, [insets.left, insets.right, windowWidth]);

  const clearScrollLockWatchdog = useCallback(() => {
    if (scrollLockWatchdogRef.current !== null) {
      clearTimeout(scrollLockWatchdogRef.current);
      scrollLockWatchdogRef.current = null;
    }
  }, []);

  // Re-enables page scrolling when the user lifts their finger from the chart preview.
  const unlockOuterScroll = useCallback(() => {
    clearScrollLockWatchdog();
    scrollViewRef.current?.setNativeProps({ scrollEnabled: true });
  }, [clearScrollLockWatchdog]);

  // Temporarily disables page scrolling while the user pans or zooms inside the embedded chart preview,
  // paired with a bounded failsafe timer so a missed iOS WKWebView touch-end can never lock scrolling.
  const lockOuterScroll = useCallback(() => {
    scrollViewRef.current?.setNativeProps({ scrollEnabled: false });
    clearScrollLockWatchdog();
    scrollLockWatchdogRef.current = setTimeout(() => {
      scrollLockWatchdogRef.current = null;
      scrollViewRef.current?.setNativeProps({ scrollEnabled: true });
    }, 3000);
  }, [clearScrollLockWatchdog]);

  const colorEditorOpen = activeColorKey !== null;

  // Gate live quote subscriptions strictly on active screen visibility
  // (`hosted ? hostedActive : navigationFocused`) so blurred hosted previews
  // never leak active quote subscriptions, and keep quotes paused while the
  // color editor is handling gestures.
  const quoteActive = isScreenFocused && !colorEditorOpen;
  const previewActive = previewContentReady && isScreenFocused && !colorEditorOpen;

  // Reset the back-navigation lock whenever this screen becomes focused again, and
  // guarantee outer scrolling is unlocked on blur or unmount.
  useEffect(() => {
    if (isScreenFocused) {
      backNavigationStartedRef.current = false;
    } else {
      unlockOuterScroll();
    }
  }, [isScreenFocused, unlockOuterScroll]);

  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    unlockOuterScroll();
    if (phase === 'suspend' && colorEditorClosingRef.current) {
      cancelColorSheetTransitions();
      colorEditorClosingRef.current = false;
      setColorEditorClosing(false);
      setActiveColorKey(null);
    }
  }), [cancelColorSheetTransitions, unlockOuterScroll]);

  useEffect(() => () => {
    cancelColorSheetTransitions();
    colorSheetSessionTokenRef.current += 1;
  }, [cancelColorSheetTransitions]);

  useEffect(() => clearScrollLockWatchdog, [clearScrollLockWatchdog]);

  // Closes the hosted overlay immediately or navigates back to Chart Preferences on the next frame.
  const handleReturnFromSchema = useCallback(() => {
    if (backNavigationStartedRef.current) {
      return;
    }

    // Hosted path: hide the retained layer instantly (sidebar-style).
    if (hosted && onHostedBack) {
      onHostedBack();
      return;
    }

    backNavigationStartedRef.current = true;

    // On iOS and Android native stack, pop immediately so the OS built-in transition starts on Frame 0.
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      safeRouterBack(router, '/chart/settings');
      return;
    }

    // Prefer Chart Preferences when that is the previous stack entry; fall
    // back to the chart tab when Schema was opened from elsewhere.
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/chart/settings');
    });
  }, [hosted, onHostedBack]);

  // Opens the isolated timeframe selector overlay without triggering a full screen re-render.
  const handleOpenTimeframePicker = useCallback(() => {
    timeframePickerHostRef.current?.open();
  }, []);

  // Saves a newly selected chart timeframe into global user preferences.
  const handleTimeframeSelect = useCallback((nextTimeframe: string) => {
    const preferences = useUserPreferences.getState();
    if (nextTimeframe !== preferences.chartTimeframe) {
      preferences.setChartTimeframe(nextTimeframe);
    }
  }, []);

  const { candles } = useLiveCandles(chartSymbol, chartTimeframe, previewActive);

  // Clear the reported visible candle count whenever the symbol, timeframe, or chart style changes.
  useEffect(() => {
    setVisibleCandleCount(null);
  }, [chartSymbol, chartTimeframe, chartVisualType]);

  // Sends an incremental reset command to recentre the interactive preview chart viewport.
  const handleResetPreviewViewport = useCallback(() => {
    setPreviewViewportCommand((current) => ({
      revision: (current?.revision ?? 0) + 1,
      type: 'resetViewport',
    }));
  }, []);

  // Cancel any pending animation frame callback for the color picker when unmounting.
  useEffect(() => {
    return () => {
      if (livePickerFrameRef.current !== null) {
        cancelAnimationFrame(livePickerFrameRef.current);
      }
    };
  }, []);

  // Checks if the user's draft color string is parseable by colorKit before computing RGB/HSV/HSL readouts.
  const isValidDraftColor = useMemo(() => {
    if (!draftColor || draftColor.length < 4) return false;
    if (draftColor.toLowerCase() === 'transparent') return false;

    // Accept hex colors like #FFF, #FFFFFF, #FFFFFFFF
    if (/^#[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i.test(draftColor)) return true;

    // Accept rgba/rgb format
    if (/^rgba?\(/i.test(draftColor)) return true;

    return false;
  }, [draftColor]);

  // Convert the current draft color into RGB, HSV, and HSL numeric breakdowns for the color editor cards.
  const colorRgb = useMemo(() => {
    if (!colorEditorOpen || !isValidDraftColor) return { r: 0, g: 0, b: 0, a: 1 };
    try {
      return getReanimatedColorPicker().colorKit.RGB(draftColor).object();
    } catch {
      return { r: 0, g: 0, b: 0, a: 1 };
    }
  }, [colorEditorOpen, draftColor, isValidDraftColor]);

  const colorHsv = useMemo(() => {
    if (!colorEditorOpen || !isValidDraftColor) return { h: 0, s: 0, v: 0, a: 1 };
    try {
      return getReanimatedColorPicker().colorKit.HSV(draftColor).object();
    } catch {
      return { h: 0, s: 0, v: 0, a: 1 };
    }
  }, [colorEditorOpen, draftColor, isValidDraftColor]);

  const colorHsl = useMemo(() => {
    if (!colorEditorOpen || !isValidDraftColor) return { h: 0, s: 0, l: 0, a: 1 };
    try {
      return getReanimatedColorPicker().colorKit.HSL(draftColor).object();
    } catch {
      return { h: 0, s: 0, l: 0, a: 1 };
    }
  }, [colorEditorOpen, draftColor, isValidDraftColor]);

  // Picks a safe hex value to feed into the native ColorPicker while the user is mid-typing a hex code.
  const pickerColorValue = useMemo(() => {
    const normalizedDraft = normalizeChartColorInput(draftColor);
    if (normalizedDraft && normalizedDraft !== 'transparent') return normalizedDraft;
    if (activeColorKey) {
      const storedColor = resolvedChartColors[activeColorKey];
      const normalizedStoredColor = storedColor ? normalizeChartColorInput(storedColor) : null;
      if (normalizedStoredColor && normalizedStoredColor !== 'transparent') return normalizedStoredColor;
    }

    // ColorPicker cannot accept incomplete HEX drafts, so keep rendering a safe color while the user types.
    return '#000000';
  }, [activeColorKey, draftColor, resolvedChartColors]);

  // Select the latest candle for the isolated live OHLC preview header.
  const previewLastCandle = candles.length > 0 ? candles[candles.length - 1] : null;

  const resolvedVisibleCandleCount =
    visibleCandleCount !== null && visibleCandleCount > 0
      ? visibleCandleCount
      : candles.length;

  const previewFooterItems = useMemo(
    () => [
      {
        key: 'scheme',
        label: `${t('Scheme')}: ${t(resolveChartColorSchemeLabel(effectiveColorScheme, isDark))}`,
        showChevron: true,
        onPress: () => setSchemeModalOpen(true),
      },
      {
        key: 'source',
        label: `${t('Source')}: ${priceSource === 'bid' ? t('Bid price') : t('Ask price')}`,
        showChevron: true,
        onPress: () => setSourceModalOpen(true),
      },
      {
        key: 'candles',
        label: `${t('Candles')}: ${resolvedVisibleCandleCount}`,
        showChevron: false,
        onPress: handleResetPreviewViewport,
      },
    ],
    [effectiveColorScheme, handleResetPreviewViewport, isDark, priceSource, resolvedVisibleCandleCount, t],
  );

  // Combine global chart display flags with the preview's volume-pane preference.
  const previewDisplay = useMemo(
    () => ({
      ...chartDisplay,
      showTickVolumes: Boolean(chartDisplay.showTickVolumes || (chartViewportShowVolumePane && !chartDisplay.showRealVolumes)),
      showRealVolumes: Boolean(chartDisplay.showRealVolumes),
    }),
    [chartDisplay, chartViewportShowVolumePane],
  );

  // Converts an "rgb(...)" / "rgba(...)" CSS string into a 6-digit uppercase hex string for the color picker.
  const rgbaToHex = (rgba: string): string => {
    const match = rgba.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (!match) return '#000000';
    const [, r, g, b] = match;

    return '#' + [r, g, b].map(c => Number(c).toString(16).padStart(2, '0')).join('').toUpperCase();
  };

  // Opens the color editor sheet pre-loaded with the tapped element's resolved hex color,
  // staging opacity at 0 until Panel1/HueSlider finish first layout so there is zero Frame-1 flash.
  const openColorEditor = (key: keyof ChartColorsConfig) => {
    cancelColorSheetTransitions();
    colorSheetSessionTokenRef.current += 1;
    const token = colorSheetSessionTokenRef.current;
    colorSheetRevealStartedRef.current = false;
    colorEditorClosingRef.current = false;
    setColorEditorClosing(false);
    colorSheetBackdropAnim.setValue(0);
    colorSheetAnim.setValue(0);

    let color = resolvedChartColors[key] || '#000000';

    // Convert rgba() to hex so colorKit can parse it
    if (/^rgba?\(/i.test(color)) {
      color = rgbaToHex(color);
    }

    const normalizedInitial = normalizeChartColorInput(color) ?? color;
    initialEditorColorRef.current = normalizedInitial;
    setDraftColor(normalizedInitial);
    setActiveColorKey(key);

    colorSheetRevealFailsafeRef.current = setTimeout(() => {
      colorSheetRevealFailsafeRef.current = null;
      startColorSheetReveal(token);
    }, COLOR_PICKER_LAYOUT_FAILSAFE_MS);
  };

  // Smoothly glides the color editor sheet closed over 150ms (0ms immediate touch release).
  const closeColorEditorSmoothly = useCallback(() => {
    if (colorEditorClosingRef.current) return;
    cancelColorSheetTransitions();
    colorEditorClosingRef.current = true;
    setColorEditorClosing(true);
    colorSheetSessionTokenRef.current += 1;
    const token = colorSheetSessionTokenRef.current;

    const exitAnim = Animated.parallel([
      Animated.timing(colorSheetBackdropAnim, {
        toValue: 0,
        duration: COLOR_SHEET_CLOSE_DURATION_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(colorSheetAnim, {
        toValue: 0,
        duration: COLOR_SHEET_CLOSE_DURATION_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]);
    colorSheetActiveAnimRef.current = exitAnim;
    exitAnim.start(() => {
      if (colorSheetSessionTokenRef.current !== token) return;
      colorSheetActiveAnimRef.current = null;
      colorEditorClosingRef.current = false;
      setColorEditorClosing(false);
      setActiveColorKey(null);
    });
  }, [cancelColorSheetTransitions, colorSheetAnim, colorSheetBackdropAnim]);

  // Persists an edited chart color to Zustand, freezing preset colors first when transitioning into Custom mode.
  const commitChartColor = (key: keyof ChartColorsConfig, color: string) => {
    // Entering Custom from a preset scheme: freeze the palette the user is
    // actually seeing (theme-resolved) before the first commit. Otherwise the
    // scheme flips to 'custom' and every OTHER structural color reverts to its
    // raw stored preset value — e.g. white axis text and white grid from a
    // dark preset rendered on the light theme's white canvas.
    if (chartColorScheme !== 'custom') {
      (Object.keys(resolvedChartColors) as Array<keyof ChartColorsConfig>).forEach((paletteKey) => {
        const paletteValue = resolvedChartColors[paletteKey];
        if (paletteKey !== key && typeof paletteValue === 'string') {
          setChartColor(paletteKey, paletteValue);
        }
      });
    }

    // Bar colors are hidden here, so keep OHLC bars aligned with the visible candle controls.
    setChartColor(key, color);
    const linkedBarKey = LINKED_CANDLE_COLOR_KEYS[key];
    if (linkedBarKey) {
      setChartColor(linkedBarKey, color);
    }
  };

  // Commits the final valid draft color ONLY if it actually changed, then smoothly closes the sheet.
  const applyDraftColor = (value: string) => {
    if (!activeColorKey || colorEditorClosingRef.current) return;
    const normalized = normalizeChartColorInput(value);
    const initialNormalized = normalizeChartColorInput(initialEditorColorRef.current) ?? initialEditorColorRef.current;
    if (
      normalized
      && normalized.toLowerCase() !== initialNormalized.toLowerCase()
    ) {
      setDraftColor(normalized);
      commitChartColor(activeColorKey, normalized);
      initialEditorColorRef.current = normalized;
    }

    closeColorEditorSmoothly();
  };

  // Updates the HEX input draft and commits immediately whenever the user types a complete valid color.
  const handleDraftColorChange = (value: string) => {
    setDraftColor(value);
    if (!activeColorKey) return;
    const normalized = normalizeChartColorInput(value);
    const initialNormalized = normalizeChartColorInput(initialEditorColorRef.current) ?? initialEditorColorRef.current;
    if (normalized && normalized.toLowerCase() !== initialNormalized.toLowerCase()) {
      commitChartColor(activeColorKey, normalized);
      initialEditorColorRef.current = normalized;
    }
  };

  // Throttles live picker drag updates to one animation frame so RGB/HSV/HSL readouts stay smooth.
  const handlePickerColorChange = (value: string) => {
    pendingPickerDraftRef.current = value;
    if (livePickerFrameRef.current !== null) return;

    // Update only the local HEX/RGB/HSV/HSL readouts during drag; chart persistence waits for release.
    livePickerFrameRef.current = requestAnimationFrame(() => {
      livePickerFrameRef.current = null;
      const nextDraft = pendingPickerDraftRef.current;
      if (nextDraft) {
        setDraftColor(nextDraft);
      }
    });
  };

  // Finalizes a color-picker drag release by committing the chosen color to user preferences.
  const handlePickerColorComplete = (value: string) => {
    pendingPickerDraftRef.current = null;
    if (livePickerFrameRef.current !== null) {
      cancelAnimationFrame(livePickerFrameRef.current);
      livePickerFrameRef.current = null;
    }

    setDraftColor(value);
    if (!activeColorKey) return;
    const normalized = normalizeChartColorInput(value);
    const initialNormalized = normalizeChartColorInput(initialEditorColorRef.current) ?? initialEditorColorRef.current;
    if (normalized && normalized.toLowerCase() !== initialNormalized.toLowerCase()) {
      commitChartColor(activeColorKey, normalized);
      initialEditorColorRef.current = normalized;
    }
  };

  const useLegacyAndroidZeroWorkletColorPicker =
    Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe();
  const colorPickerModule =
    activeColorKey !== null && !useLegacyAndroidZeroWorkletColorPicker
      ? getReanimatedColorPicker()
      : null;
  const ColorPicker = colorPickerModule?.default;
  const HueSlider = colorPickerModule?.HueSlider;
  const Panel1 = colorPickerModule?.Panel1;
  const Preview = colorPickerModule?.Preview;

  return (
    <Screen style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Top navigation header with Back arrow and "Chart Schema & Colors" title */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
        <View style={styles.headerRow}>
          <Pressable
            onPress={handleReturnFromSchema}
            activateOnPressIn
            activateOnTouchStart
            unstable_pressDelay={0}
            latencyLabel="chartProperties.back"
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            <Ionicons name="arrow-back" size={24} color={isDark ? '#F8FAFC' : '#0F172A'} />
          </Pressable>
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle} numberOfLines={1}>{t('Chart Schema & Colors')}</Text>
          </View>
          <View style={styles.headerBackBtn} />
        </View>
      </View>

      {/* Main scrollable settings body: live chart preview card + scheme grid + color rows */}
      <ScrollView
        ref={scrollViewRef}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >

        {/* Live chart preview card with Bid/Ask & Spread tiles, OHLC bar, chart canvas, and quick badges */}
        <View style={styles.previewCard}>
          <View style={styles.previewHeader}>
            <View>
              <Text style={styles.previewTitle}>{t('Live chart preview')}</Text>
              <Text style={styles.previewSub}>{t('Chart colors with live updates.')}</Text>
            </View>
          </View>

          <LiveChartPropertiesHeader
            chartSymbol={chartSymbol}
            chartTimeframe={chartTimeframe}
            chartVisualType={chartVisualType}
            priceSource={priceSource}
            quoteActive={quoteActive}
            showTicker={Boolean(chartDisplay.showTicker)}
            showOHLC={Boolean(chartDisplay.showOHLC)}
            previewLastCandle={previewLastCandle}
            candlesUptrend={resolvedChartColors.candlesUptrend}
            candlesDowntrend={resolvedChartColors.candlesDowntrend}
            isDark={isDark}
            handleOpenTimeframePicker={handleOpenTimeframePicker}
            styles={styles}
            t={t}
          />

          <View style={[styles.previewChart, { backgroundColor: resolvedChartColors.background }]} onTouchStart={lockOuterScroll} onTouchEnd={unlockOuterScroll} onTouchCancel={unlockOuterScroll}>
            {/* Android: keep the preview mounted across transient blur (paused via
                `active={previewActive}`) instead of destroying its WebView; it still
                unmounts naturally when leaving Settings. */}
            {previewContentReady && (Platform.OS === 'android' || isScreenFocused) ? (
              <LiveChartPreview
                symbol={chartSymbol} timeframe={chartTimeframe} chartType={chartVisualType}
                priceSource={priceSource} colors={resolvedChartColors} display={previewDisplay}
                isDark={isDark} active={previewActive}
                maxCandles={100}
                commitIntervalMs={1000}
                viewportCommand={previewViewportCommand}
                onVisibleCandleCountChange={setVisibleCandleCount}
              />
            ) : (
              <View testID="chart-live-preview-placeholder" pointerEvents="none" style={StyleSheet.absoluteFillObject} />
            )}
          </View>

          <View style={styles.previewFooter}>
            {previewFooterItems.map((item) => (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                onPress={item.onPress}
                style={[
                  styles.previewFooterBadge,
                  item.key === 'candles'
                    ? styles.previewFooterBadgeFixed
                    : styles.previewFooterBadgeFlexible,
                ]}
              >
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={styles.previewFooterText}
                >
                  {item.label}
                </Text>
                {item.showChevron ? (
                  <Ionicons
                    name="chevron-down"
                    size={11}
                    color={isDark ? '#94A3B8' : '#64748B'}
                    style={styles.previewFooterChevron}
                  />
                ) : null}
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.panel}>
          <View style={styles.panelBody}>
              {/* ── Scheme presets — 2×4 visual grid ─────────────────────── */}
              <Text style={styles.colorGroupTitle}>{t('SCHEME')}</Text>
              <View style={styles.schemeGrid}>
                {SCHEME_OPTIONS.map((option) => {
                  const isActive = option.key === effectiveColorScheme;

                  // Preset tiles preview the scheme on the app-theme canvas the
                  // chart uses: white in light mode, dark in dark mode.
                  const presetColors = option.key === 'custom'
                    ? null
                    : themedPresetColors[option.key];

                  const schemePreviewBackground = presetColors
                    ? presetColors.background
                    : (isDark ? SETTINGS_DARK_CARD_BACKGROUND : '#F1F5F9');

                  const miniUpStroke = presetColors
                    ? resolveContrastCandleStrokeColor(presetColors.candlesUptrend, schemePreviewBackground)
                    : '#26A69A';
                  const miniDownStroke = presetColors
                    ? resolveContrastCandleStrokeColor(presetColors.candlesDowntrend, schemePreviewBackground)
                    : '#EF5350';
                  const miniUpNeedsBorder = presetColors
                    ? miniUpStroke.toLowerCase() !== presetColors.candlesUptrend.toLowerCase()
                    : false;
                  const miniDownNeedsBorder = presetColors
                    ? miniDownStroke.toLowerCase() !== presetColors.candlesDowntrend.toLowerCase()
                    : false;

                  return (
                    <Pressable
                      key={option.key}
                      onPress={() => handleSelectScheme(option.key)}
                      style={[styles.schemeTile, isActive && styles.schemeTileActive]}
                    >
                      {/* Mini chart preview surface */}
                      <View style={[
                        styles.schemePreview,
                        { backgroundColor: schemePreviewBackground },
                        isActive && styles.schemePreviewActive,
                      ]}>
                        {presetColors ? (
                          <View style={styles.schemeCandleRow}>
                            <View style={[styles.schemeMiniWick, { backgroundColor: miniUpStroke, height: 26 }]} />
                            <View
                              style={[
                                styles.schemeMiniBody,
                                {
                                  backgroundColor: presetColors.candlesUptrend,
                                  height: 14,
                                  borderWidth: miniUpNeedsBorder ? 1 : 0,
                                  borderColor: miniUpStroke,
                                },
                              ]}
                            />
                            <View style={[styles.schemeMiniGap]} />
                            <View style={[styles.schemeMiniWick, { backgroundColor: miniDownStroke, height: 22 }]} />
                            <View
                              style={[
                                styles.schemeMiniBody,
                                {
                                  backgroundColor: presetColors.candlesDowntrend,
                                  height: 11,
                                  borderWidth: miniDownNeedsBorder ? 1 : 0,
                                  borderColor: miniDownStroke,
                                },
                              ]}
                            />
                            <View style={[styles.schemeMiniGap]} />
                            <View style={[styles.schemeMiniWick, { backgroundColor: miniUpStroke, height: 18 }]} />
                            <View
                              style={[
                                styles.schemeMiniBody,
                                {
                                  backgroundColor: presetColors.candlesUptrend,
                                  height: 9,
                                  borderWidth: miniUpNeedsBorder ? 1 : 0,
                                  borderColor: miniUpStroke,
                                },
                              ]}
                            />
                          </View>
                        ) : (
                          <View style={styles.schemeCustomIconWrap}>
                            <Ionicons
                              name="color-palette"
                              size={22}
                              color={isActive ? '#3B82F6' : (isDark ? '#94A3B8' : '#64748B')}
                            />
                          </View>
                        )}
                        {isActive && (
                          <View style={styles.schemeCheckBadge}>
                            <Ionicons name="checkmark" size={11} color="#FFFFFF" />
                          </View>
                        )}
                      </View>

                      {/* Label below the preview */}
                      <View style={styles.schemeTileFoot}>
                        <Text style={[styles.schemeTileLabel, isActive && styles.schemeTileLabelActive]} numberOfLines={1}>
                          {t(resolveChartColorSchemeLabel(option.key, isDark))}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>

              {/* ── Grouped color fields ─────────────────────────────────── */}
              {colorGroupsReady ? COLOR_GROUPS.map((group) => (
                <View key={group.title} style={styles.colorGroup}>
                  <Text style={styles.colorGroupTitle}>{t(group.title)}</Text>
                  <View style={styles.colorGroupCard}>
                    {group.fields.map((item, index) => (
                      <View key={item.key}>
                        <Pressable
                          style={({ pressed }) => [styles.colorRowPro, pressed && styles.colorRowProPressed]}
                          onPress={() => openColorEditor(item.key)}
                        >
                          <View
                            style={[
                              styles.colorChipPro,
                              {
                                backgroundColor: isTransparent(resolvedChartColors[item.key]) ? 'transparent' : resolvedChartColors[item.key],
                                borderColor: isTransparent(resolvedChartColors[item.key])
                                  ? (isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)')
                                  : (isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)'),
                              },
                            ]}
                          >
                            {isTransparent(resolvedChartColors[item.key]) && <View style={styles.transparentSlash} />}
                          </View>
                          <View style={styles.colorRowProText}>
                            <Text style={styles.colorRowProLabel}>{t(item.label)}</Text>
                            {item.hint ? <Text style={styles.colorRowProHint}>{t(item.hint)}</Text> : null}
                          </View>
                          <Text style={styles.colorRowProHex}>{resolvedChartColors[item.key]}</Text>
                          <Ionicons name="chevron-forward" size={14} color={isDark ? '#64748B' : '#94A3B8'} />
                        </Pressable>
                        {index < group.fields.length - 1 && <View style={styles.colorRowSeparator} />}
                      </View>
                    ))}
                  </View>
                </View>
              )) : null}
          </View>
        </View>
      </ScrollView>

      <ChartPropertiesTimeframePickerHost
        ref={timeframePickerHostRef}
        active={isScreenFocused}
        activeTimeframe={chartTimeframe}
        accentColor={T.trading.buy.primary}
        isDark={isDark}
        textColor={T.text}
        mutedColor={T.textMuted}
        onSelect={handleTimeframeSelect}
      />

      {/* Quick Scheme selector popup opened from the preview footer badge */}
      {/* Android Modal owns a separate native window. Do not allocate closed
          windows while the hosted destination is completing its first paint. */}
      {schemeModalOpen ? (
        <Modal
          transparent
          visible
          animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
          {...OVERLAY_MODAL_PROPS}
          onRequestClose={() => setSchemeModalOpen(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setSchemeModalOpen(false)}>
            <SmoothQuickModalCard style={styles.modalCard}>
              <ScrollView
                style={styles.modalScroll}
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
                contentInsetAdjustmentBehavior="never"
                automaticallyAdjustContentInsets={false}
                showsVerticalScrollIndicator={false}
              >
                {SCHEME_OPTIONS.map((option) => (
                  <Pressable
                    key={option.key}
                    style={styles.modalRow}
                    onPress={() => {
                      handleSelectScheme(option.key);
                      setSchemeModalOpen(false);
                    }}
                  >
                    <Text style={[styles.modalRowText, option.key === effectiveColorScheme && styles.modalRowTextActive]}>{t(resolveChartColorSchemeLabel(option.key, isDark))}</Text>
                    {option.key === effectiveColorScheme && <Ionicons name="checkmark" size={16} color={T.trading.buy.primary} />}
                  </Pressable>
                ))}
              </ScrollView>
            </SmoothQuickModalCard>
          </Pressable>
        </Modal>
      ) : null}

      {/* Quick Price Source selector popup (Bid vs. Ask price) opened from the preview footer */}
      {sourceModalOpen ? (
        <Modal
          transparent
          visible
          animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
          {...OVERLAY_MODAL_PROPS}
          onRequestClose={() => setSourceModalOpen(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setSourceModalOpen(false)}>
            <SmoothQuickModalCard style={styles.modalCard}>
              {([
                { key: 'bid', label: 'Bid price' },
                { key: 'ask', label: 'Ask price' },
              ] as const).map((option) => (
                <Pressable
                  key={option.key}
                  style={styles.modalRow}
                  onPress={() => {
                    setPriceSource(option.key);
                    setSourceModalOpen(false);
                  }}
                >
                  <Text style={[styles.modalRowText, option.key === priceSource && styles.modalRowTextActive]}>
                    {t(option.label)}
                  </Text>
                  {option.key === priceSource && <Ionicons name="checkmark" size={16} color={T.trading.buy.primary} />}
                </Pressable>
              ))}
            </SmoothQuickModalCard>
          </Pressable>
        </Modal>
      ) : null}

      {/* Interactive Color Picker bottom sheet with hue/saturation panel, HEX input, and RGB/HSV/HSL readouts */}
      {activeColorKey !== null ? (
        <Modal
          transparent
          visible
          animationType="none"
          {...OVERLAY_MODAL_PROPS}
          onRequestClose={() => applyDraftColor(draftColor)}
        >
          <KeyboardAvoidingView behavior="padding" style={styles.modalBackdropBottom}>
            <Animated.View
              pointerEvents="none"
              collapsable={false}
              needsOffscreenAlphaCompositing={false}
              style={[
                StyleSheet.absoluteFillObject,
                styles.modalBackdropScrim,
                { opacity: colorSheetBackdropAnim },
              ]}
            />
            {/* Keep the backdrop outside the sheet so color-picker drags cannot bubble out and dismiss the modal. */}
            <Pressable style={StyleSheet.absoluteFillObject} onPress={() => applyDraftColor(draftColor)} />
            <Animated.View
              collapsable={false}
              needsOffscreenAlphaCompositing={false}
              pointerEvents={colorEditorClosing ? 'none' : 'auto'}
              style={[
                styles.bottomSheet,
                {
                  paddingBottom: 18 + insets.bottom,
                  paddingLeft: 18 + insets.left,
                  paddingRight: 18 + insets.right,
                },
                colorSheetAnimatedStyle,
              ]}
            >
              <ScrollView
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
                contentInsetAdjustmentBehavior="never"
                automaticallyAdjustContentInsets={false}
                showsVerticalScrollIndicator={false}
              >
                <Text style={styles.sheetTitle}>{t(COLOR_GROUPS.flatMap((g) => g.fields).find((item) => item.key === activeColorKey)?.label ?? 'Color')}</Text>

                {/* Keep drag gestures on Reanimated's UI thread on iOS & Android >= 103; on legacy Android < 103
                    render a zero-worklet swatch palette + live preview so `reanimated-color-picker` never loads (`RTX5-MOBILE-4E`). */}
                {ColorPicker && HueSlider && Panel1 && Preview ? (
                  <ColorPicker
                    style={{ width: '100%' }}
                    value={pickerColorValue}
                    onChangeJS={(color) => handlePickerColorChange(color.hex.toUpperCase())}
                    onCompleteJS={(color) => handlePickerColorComplete(color.hex.toUpperCase())}
                  >
                    <View style={styles.colorPickerRow} onLayout={handleColorPickerRowLayout}>
                      <Preview hideText hideInitialColor disableOpacityTexture style={styles.previewPanel} />
                      <Panel1 
                        boundedThumb
                        style={styles.panel1} 
                        thumbShape="circle" 
                        thumbSize={24}
                        thumbColor="transparent"
                        thumbInnerStyle={{ borderWidth: 2, borderColor: '#FFFFFF', backgroundColor: 'transparent' }} 
                      />
                    </View>
                    <HueSlider 
                      sliderThickness={12} 
                      boundedThumb 
                      style={[styles.slider, { width: colorPickerSliderWidth }]} 
                      thumbShape="circle" 
                      thumbSize={24} 
                      thumbInnerStyle={{ borderWidth: 2, borderColor: '#FFFFFF', shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 1, elevation: 1 }} 
                    />
                  </ColorPicker>
                ) : useLegacyAndroidZeroWorkletColorPicker ? (
                  <View onLayout={handleColorPickerRowLayout} style={{ width: '100%', marginBottom: 14 }}>
                    <View
                      style={{
                        height: 44,
                        borderRadius: 10,
                        backgroundColor: pickerColorValue,
                        borderWidth: 1,
                        borderColor: T.border,
                        marginBottom: 12,
                      }}
                    />
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                      {LEGACY_ANDROID_COLOR_SWATCHES.map((swatch) => {
                        const selected = swatch.toLowerCase() === pickerColorValue.toLowerCase();
                        return (
                          <Pressable
                            key={swatch}
                            accessibilityRole="button"
                            accessibilityLabel={swatch}
                            onPress={() => handlePickerColorComplete(swatch)}
                            style={{
                              width: 40,
                              height: 36,
                              borderRadius: 8,
                              backgroundColor: swatch,
                              borderWidth: selected ? 2.5 : 1,
                              borderColor: selected ? T.accent : T.border,
                            }}
                          />
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                <View style={styles.infoCard}>
                  <Text style={styles.infoLabel}>HEX</Text>
                  <TextInput style={styles.hexInput} value={draftColor} onChangeText={handleDraftColorChange} autoCapitalize="characters" />
                </View>

                <View style={styles.infoGrid}>
                  <View style={styles.infoCardThird}>
                    <Text style={styles.infoLabelThird}>RGB</Text>
                    <Text style={styles.infoValueThird}>{colorRgb.r}, {colorRgb.g}, {colorRgb.b}</Text>
                  </View>
                  <View style={styles.infoCardThird}>
                    <Text style={styles.infoLabelThird}>HSV</Text>
                    <Text style={styles.infoValueThird}>{Math.round(colorHsv.h)}°, {Math.round(colorHsv.s)}%, {Math.round(colorHsv.v)}%</Text>
                  </View>
                  <View style={styles.infoCardThird}>
                    <Text style={styles.infoLabelThird}>HSL</Text>
                    <Text style={styles.infoValueThird}>{Math.round(colorHsl.h)}°, {Math.round(colorHsl.s)}%, {Math.round(colorHsl.l)}%</Text>
                  </View>
                </View>

                  <Pressable style={styles.doneButton} onPress={() => applyDraftColor(draftColor)}>
                    <Text style={styles.doneButtonText}>{t('Done')}</Text>
                  </Pressable>
              </ScrollView>
            </Animated.View>
          </KeyboardAvoidingView>
        </Modal>
      ) : null}
    </Screen>
  );
}



// Builds light/dark theme-aware styles for the live chart preview, scheme grid, and color picker modal.
function makeStyles(T: ThemeColors, isDark: boolean) {
  const preferencesBackground = isDark ? SETTINGS_DARK_BACKGROUND : T.bg;
  const preferencesCardBackground = isDark ? SETTINGS_DARK_CARD_BACKGROUND : '#FFFFFF';
  const preferencesSoftCardBackground = isDark ? SETTINGS_DARK_CARD_BACKGROUND : '#F8FAFC';

  return StyleSheet.create({
    // ── Outer screen, top header bar, and scrollable body container ──────────
    screen: {
      backgroundColor: preferencesBackground,
    },

    header: {
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3E8F0',
      backgroundColor: preferencesBackground,
    },

    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    headerBackBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 8,
    },

    headerTitle: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.3,
    },

    scroll: {
      flex: 1,
    },

    content: {
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 26,
    },

    title: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 26,
      marginBottom: 12,
    },

    // ── Live chart preview card, Bid/Ask & Spread tiles, and OHLC ticker bar ─
    previewCard: {
      backgroundColor: preferencesCardBackground,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#DDE3EA',
      padding: 16,
      marginBottom: 14,
    },

    previewHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: 12,
    },

    previewTitle: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    previewSub: {
      marginTop: 4,
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.md,
    },

    liveBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
      marginRight: 16,
      backgroundColor: isDark ? 'rgba(37,99,235,0.12)' : 'rgba(37,99,235,0.08)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(96,165,250,0.2)' : 'rgba(37,99,235,0.12)',
    },

    liveDot: {
      width: 7,
      height: 7,
      borderRadius: 999,
      backgroundColor: T.trading.profit,
    },

    liveBadgeText: {
      color: isDark ? '#DBEAFE' : '#1D4ED8',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    snapshotRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 14,
      marginBottom: 14,
      flexWrap: 'wrap',
    },

    snapshotCard: {
      flex: 1,
      minWidth: 88,
      borderRadius: 14,
      paddingVertical: 10,
      paddingHorizontal: 12,
      backgroundColor: isDark ? preferencesCardBackground : 'rgba(248,250,252,0.94)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(148,163,184,0.16)' : 'rgba(148,163,184,0.12)',
    },

    snapshotLabel: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 1,
      textTransform: 'uppercase',
      marginBottom: 6,
    },

    snapshotValue: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
    },

    previewChart: {
      height: 240,
      borderRadius: 18,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.06)' : '#DDE3EA',
    },

    previewMetaRow: {
      marginBottom: 10,
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'nowrap',
      gap: 6,
    },

    previewMetaTicker: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0.4,
    },

    previewMetaTickerButton: {
      minHeight: 32,
      flexShrink: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      borderRadius: 8,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.16)',
      backgroundColor: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(148,163,184,0.10)',
    },

    previewMetaTickerButtonPressed: {
      opacity: 0.72,
    },

    previewMetaOhlc: {
      flexShrink: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'nowrap',
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 6,
      backgroundColor: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(148,163,184,0.10)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.16)',
    },

    previewMetaPair: {
      flexShrink: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
    },

    previewMetaLabel: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      marginRight: 2,
    },

    previewMetaValue: {
      flexShrink: 1,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    previewFooter: {
      marginTop: 12,
      flexDirection: 'row',
      flexWrap: 'nowrap',
      gap: 5,
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    previewFooterBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
      borderRadius: 999,
      paddingHorizontal: 7,
      paddingVertical: 5,
      backgroundColor: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(148,163,184,0.10)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.16)',
    },

    previewFooterBadgeFlexible: {
      flexShrink: 1,
      minWidth: 0,
    },

    previewFooterBadgeFixed: {
      flexShrink: 0,
    },

    previewFooterChevron: {
      flexShrink: 0,
    },

    previewFooterText: {
      flexShrink: 1,
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.xs,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    // ── Settings panel shell and shared navigation row styles ────────────────
    panel: {
      backgroundColor: preferencesCardBackground,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#DDE3EA',
      overflow: 'hidden',
    },

    panelBody: {
      paddingVertical: 4,
    },

    navRow: {
      minHeight: 56,
      paddingHorizontal: 16,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },

    navLabel: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.medium,
    },

    rowRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      maxWidth: '58%',
      minWidth: 0,
    },

    rowValue: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      flexShrink: 1,
      minWidth: 0,
      textAlign: 'right',
    },

    transparentSlash: {
      width: 28,
      height: 2,
      backgroundColor: '#EF4444',
      transform: [{ rotate: '45deg' }],
    },

    separator: {
      height: 1,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#EEF2F7',
      marginLeft: 16,
    },

    /* ── Colors tab — premium redesign ────────────────────────────── */
    schemeGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      paddingHorizontal: 6,
      paddingTop: 2,
      paddingBottom: 10,
    },

    schemeTile: {
      width: '50%',
      paddingHorizontal: 3,
      paddingVertical: 3,
    },

    schemeTileActive: {
      // Active state handled inside schemePreview/schemeTileLabel
    },

    schemePreview: {
      width: '100%',
      aspectRatio: 2.4,
      borderRadius: 10,
      borderWidth: 1.5,

      // Light tiles are white on the white panel, so they need the same
      // visible outline as the live preview chart to still read as tiles.
      borderColor: isDark ? 'rgba(255,255,255,0.06)' : '#DDE3EA',
      overflow: 'hidden',
      position: 'relative',
      alignItems: 'center',
      justifyContent: 'center',
    },

    schemePreviewActive: {
      borderColor: '#3B82F6',
      shadowColor: '#3B82F6',
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.4,
      shadowRadius: 8,
      elevation: 4,
    },

    schemeCandleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      width: '100%',
      height: '100%',
      paddingHorizontal: 2,
    },

    schemeMiniWick: {
      width: 1,
      borderRadius: 0.5,
    },

    schemeMiniBody: {
      width: 7,
      borderRadius: 1,
      marginLeft: -4,
    },

    schemeMiniGap: {
      width: 8,
    },

    schemeCustomIconWrap: {
      alignItems: 'center',
      justifyContent: 'center',
    },

    schemeCheckBadge: {
      position: 'absolute',
      top: 6,
      right: 6,
      width: 16,
      height: 16,
      borderRadius: 8,
      backgroundColor: '#3B82F6',
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.3,
      shadowRadius: 2,
      elevation: 2,
    },

    schemeTileFoot: {
      paddingTop: 4,
      alignItems: 'center',
    },

    schemeTileLabel: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? '#94A3B8' : '#64748B',
      letterSpacing: 0.2,
    },

    schemeTileLabelActive: {
      color: isDark ? '#F8FAFC' : '#0F172A',
    },

    // ── Individual canvas/candle color picker rows ───────────────────────────
    colorGroup: {
      marginBottom: 16,
    },

    colorGroupTitle: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? '#94A3B8' : '#64748B',
      letterSpacing: 1.1,
      textTransform: 'uppercase',
      paddingHorizontal: 20,
      marginBottom: 8,
    },

    colorGroupCard: {
      marginHorizontal: 14,
      backgroundColor: preferencesCardBackground,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.06)' : '#EEF2F7',
      overflow: 'hidden',
    },

    colorRowPro: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 12,
    },

    colorRowProPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)',
    },

    colorChipPro: {
      width: 32,
      height: 32,
      borderRadius: 8,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },

    colorRowProText: {
      flex: 1,
    },

    colorRowProLabel: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },

    colorRowProHint: {
      color: isDark ? '#64748B' : '#94A3B8',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 1,
    },

    colorRowProHex: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0.2,
    },

    colorRowSeparator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#EEF2F7',
      marginLeft: 58,
    },

    // ── Quick selector popups & interactive Color Picker bottom sheet ────────
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.55)',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },

    modalBackdropBottom: {
      flex: 1,
      backgroundColor: 'transparent',
      justifyContent: 'flex-end',
    },

    modalBackdropScrim: {
      backgroundColor: 'rgba(0,0,0,0.55)',
    },

    modalCard: {
      alignSelf: 'center',
      width: '100%',
      maxWidth: 360,
      maxHeight: '72%',
      backgroundColor: preferencesCardBackground,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#DDE3EA',
      overflow: 'hidden',
    },

    modalScroll: {
      width: '100%',
    },

    modalRow: {
      minHeight: 52,
      paddingHorizontal: 16,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    modalRowText: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    modalRowTextActive: {
      color: T.trading.buy.primary,
    },

    bottomSheet: {
      alignSelf: 'center',
      zIndex: 1,
      width: '100%',
      maxWidth: 440,
      backgroundColor: preferencesCardBackground,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#DDE3EA',
      padding: 18,
      maxHeight: '88%',
    },

    sheetTitle: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 16,
      textAlign: 'center',
    },

    colorPickerRow: {
      flexDirection: 'row',
      height: 176,
      marginBottom: 12,
      borderRadius: 14,
      overflow: 'hidden',
    },

    previewPanel: {
      width: '30%',
      height: '100%',
      borderRadius: 0,
      borderWidth: 0,
      margin: 0,
    },

    panel1: {
      width: '70%',
      height: '100%',
      borderRadius: 0,
      borderWidth: 0,
      margin: 0,
    },

    slider: {
      borderRadius: 6,
      marginBottom: 16,
    },

    infoGrid: {
      flexDirection: 'row',
      flexWrap: 'nowrap',
      gap: 8,
      marginTop: 10,
    },

    infoCard: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#DDE3EA',
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: preferencesSoftCardBackground,
      alignItems: 'center',
    },

    infoCardThird: {
      flex: 1,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#DDE3EA',
      paddingHorizontal: 4,
      paddingVertical: 8,
      backgroundColor: preferencesSoftCardBackground,
      alignItems: 'center',
    },

    infoLabel: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 1,
      textTransform: 'uppercase',
      marginBottom: 8,
    },

    infoLabelThird: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      marginBottom: 4,
    },

    infoValueThird: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 16,
      textAlign: 'center',
    },

    hexInput: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      paddingVertical: 0,
      textAlign: 'center',
    },

    doneButton: {
      marginTop: 18,
      minHeight: 50,
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: T.trading.buy.primary,
    },

    doneButtonText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
  });
}

type ChartPropertiesStyles = ReturnType<typeof makeStyles>;
const chartPropertiesStylesCache = new WeakMap<
  ThemeColors,
  { dark?: ChartPropertiesStyles; light?: ChartPropertiesStyles }
>();

/**
 * Memoizes StyleSheet instances per theme so repeated Chart Schema & Colors opens allocate
 * zero new style objects on Frame 0.
 */
function getCachedChartPropertiesStyles(T: ThemeColors, isDark: boolean): ChartPropertiesStyles {
  let bucket = chartPropertiesStylesCache.get(T);
  if (!bucket) {
    bucket = {};
    chartPropertiesStylesCache.set(T, bucket);
  }
  const cached = isDark ? bucket.dark : bucket.light;
  if (cached) return cached;
  const created = makeStyles(T, isDark);
  if (isDark) bucket.dark = created;
  else bucket.light = created;
  return created;
}
