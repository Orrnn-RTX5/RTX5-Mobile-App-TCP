// =============================================================================
// FILE: ChartActionLaunchShell.tsx
//
// What this file does:
// The light "first frame" copy of four heavy chart pages: Objects, Calculator, Analytics and
// Specification. These pages open from the chart's "More" menu. On the tap, this copy is shown at
// once (by ChartActionLaunchHost) while the real page is still being built underneath. When the
// real page is drawn, the copy is hidden again.
//
// The copy looks like the top of the real page (same header, same first cards and fields) but has
// no data: values show a dash, and nothing loads, counts or ticks. Objects is special: its copy is
// a full display-only version of the real Objects page, built ahead of time after the chart has
// been on screen, so the switch to the real page cannot be seen.
//
// Main pieces, in order:
// 1. ChartActionLaunchShell: the header with the back button and title, plus the body for the
//    chosen page.
// 2. ObjectsLaunchBody: builds the Objects page copy in a quiet moment before any tap.
// 3. CalculatorLaunchBody, AnalyticsLaunchBody, SpecificationLaunchBody: still pictures of the
//    first part of each real page.
// 4. SectionLabel and FieldLabel: small text helpers.
// 5. Styles, made once for dark and once for light mode.
//
// Trading words: a lot is the trade size unit, margin is the money the broker holds while a trade
// is open, spread is the gap between the buy and sell price, and leverage is how much bigger a
// trade can be than the money used for it.
// =============================================================================

// Icons, React hooks, React Native views, safe-area insets (space for the phone's status bar), the
// symbol cleaner, translations, theme helpers, a fast-reacting button, glass theme colours, an
// idle-time scheduler, the Objects scope store and the Objects page copy.
import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { normalizeSymbol } from '../../domain/symbols';
import { useTranslation } from '../../i18n/useTranslation';
import { useActiveOrDeferredThemeMode } from '../../state/themeMode';
import { FastPressable } from '../../ui/components/FastPressable';
import { GDark, GLight } from '../../ui/theme/glass';
import { type ThemeColors } from '../../ui/theme/useTheme';
import { shouldConserveDeviceMemory } from '../../utils/devicePerformanceTier';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import { scheduleIdleWork } from '../../utils/startupScheduler';
import type { ChartActionLaunchDestination } from './chartActionLaunchController';
import {
  getChartObjectsLaunchScope,
  subscribeChartObjectsLaunchScope,
} from './chartObjectsLaunchScope';
import { ObjectsLaunchPage } from './ObjectsScreen/ObjectsLaunchPage';
import { IndicatorsLaunchPage } from './IndicatorsScreen';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Props: whether this shell is the one on screen, which page it copies, the back action and the
// chart symbol.
type ChartActionLaunchShellProps = Readonly<{
  /** Keep the prepared header mounted, but only build the destination body while shown. */
  active?: boolean;
  destination: ChartActionLaunchDestination;
  onBack: () => void;
  symbol: string;
}>;

/**
 * Always-mounted, deliberately lightweight first frame for heavy Chart More
 * destinations. It mirrors each destination's real header and opening cards
 * without starting queries, candle calculations, timers, or editor trees.
 */
export const ChartActionLaunchShell = memo(function ChartActionLaunchShell({
  active = false,
  destination,
  onBack,
  symbol,
}: ChartActionLaunchShellProps) {
  // Clean the symbol name, and remove any slash for the title (EUR/USD becomes EURUSD).
  const normalizedSymbol = normalizeSymbol(symbol || 'EURUSD');
  const displaySymbol = normalizedSymbol.replace(/\//g, '');

  // Space taken by the phone's status bar, so the header starts below it.
  const insets = useSafeAreaInsets();

  // Dark or light mode. A hidden shell follows a theme change only after a short delay, so the
  // four hidden shells do not slow down the theme switch itself.
  const shellThemeMode = useActiveOrDeferredThemeMode(active, 240);
  const isDark = shellThemeMode === 'dark';

  // The colour set for the mode, the translate function, and the matching styles.
  const T = isDark ? GDark : GLight;
  const { t } = useTranslation();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // The header title for the page this shell copies (translated).
  const title = destination === 'objects'
    ? t('Objects')
    : destination === 'indicators'
      ? t('Indicators')
      : destination === 'calculator'
      ? t('Calculator')
      : destination === 'analytics'
        ? t('Analytics')
        : t('Specification');

  // The header bar: back arrow on the left, title in the middle, an empty box on the right so the
  // title stays centred.
  const bodySafeAreaStyle = Platform.OS === 'ios'
    ? {
        paddingLeft: 16 + insets.left,
        paddingRight: 16 + insets.right,
        paddingBottom: insets.bottom,
      }
    : undefined;

  const header = (
    <View
      style={[
        styles.header,
        { paddingTop: Math.max(insets.top, 0) + 8 },
        Platform.OS === 'ios' && {
          paddingLeft: 16 + insets.left,
          paddingRight: 16 + insets.right,
        },
      ]}
    >
      {/* Back button. It reacts on the first touch (not on finger lift) with no delay, and has a
          large touch area, so going back feels instant. */}
      <FastPressable
        onPress={onBack}
        activateOnPressIn
        activateOnTouchStart
        unstable_pressDelay={0}
        latencyLabel={`chart.launch.${destination}.back`}
        hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
        style={styles.backButton}
        accessibilityRole="button"
        accessibilityLabel={t('Back')}
      >
        {/* Back arrow icon. */}
        <Ionicons name="arrow-back" size={24} color={T.text} />
      </FastPressable>

      {/* Title. Objects shows only its name; the other pages add the symbol, like "Calculator ·
          EURUSD". */}
      <Text style={styles.headerTitle} numberOfLines={1} adjustsFontSizeToFit>
        {title}{destination === 'objects' || destination === 'indicators' ? '' : ` · ${displaySymbol}`}
      </Text>

      {/* Empty box as wide as the back button, to keep the title centred. */}
      <View style={styles.backButton} />
    </View>
  );

  // The whole shell. The test ID lets tests find the shell of each page.
  return (
    <View style={styles.root} testID={`chart-action-launch-shell-${destination}`}>
      {/* Objects brings its own page copy (which has its own header); the other pages use the
          header built above. */}
      {destination === 'objects' ? (
        <ObjectsLaunchBody active={active} header={header} isDark={isDark} onBack={onBack} />
      ) : destination === 'indicators' ? (
        <IndicatorsLaunchBody active={active} header={header} onBack={onBack} />
      ) : header}

      {/* The body is built only while this shell is on screen. A hidden shell keeps just its
          header, so it costs almost nothing. */}
      {active ? (
        // Pick the body for the page being copied. Objects has no body here (its copy is above).
        destination === 'calculator' ? (
          <CalculatorLaunchBody styles={styles} T={T} t={t} safeAreaStyle={bodySafeAreaStyle} />
        ) : destination === 'analytics' ? (
          <AnalyticsLaunchBody styles={styles} T={T} t={t} safeAreaStyle={bodySafeAreaStyle} />
        ) : destination === 'specification' ? (
          <SpecificationLaunchBody styles={styles} T={T} t={t} safeAreaStyle={bodySafeAreaStyle} />
        ) : null
      ) : null}
    </View>
  );
});

// Helper types: the style set, and the translate function.
type LaunchStyles = ReturnType<typeof makeStyles>;

type Translate = (key: string) => string;

// Wait 120 ms after the chart is ready, then build the Objects copy in the next quiet moment (at
// most 800 ms later).
// The page is built in an idle slot shortly after Chart reports its Objects
// scope, so Chart's own first frames never compete with it.
const OBJECTS_LAUNCH_PAGE_BUILD_DELAY_MS = 120;
const OBJECTS_LAUNCH_PAGE_IDLE_TIMEOUT_MS = 800;

// True once the chart screen has said which chart the next Objects launch is for.
const isChartObjectsLaunchPrepared = () => getChartObjectsLaunchScope() !== null;

/**
 * Objects is revealed as a display-only copy of its real page, not a
 * placeholder: the tap shows the finished page in its first frame and the
 * real screen takes over underneath without a visible change. Unlike the
 * other destinations' bodies, the copy is built before the tap, once Chart
 * has been on screen, and then stays mounted.
 */
function ObjectsLaunchBody({
  active,
  header,
  isDark,
  onBack,
}: {
  active: boolean;

  /** Shown only if a launch starts before the page could be built. */
  header: ReactNode;
  isDark: boolean;
  onBack: () => void;
}) {
  // useSyncExternalStore = reads a value kept outside React and redraws when it changes. Here:
  // whether the chart has prepared the Objects launch yet.
  const prepared = useSyncExternalStore(
    subscribeChartObjectsLaunchScope,
    isChartObjectsLaunchPrepared,
    isChartObjectsLaunchPrepared,
  );

  // useState = a value the screen remembers; changing it redraws the screen. Here: whether the
  // Objects page copy has been built. Released on memory pressure / background when inactive.
  const [built, setBuilt] = useState(false);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => registerMemoryPressureListener((reason) => {
    if (
      !activeRef.current &&
      (reason === 'background' || reason === 'memoryWarning' || reason === 'manual')
    ) {
      setBuilt(false);
    }
  }), []);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Here it decides when to build the Objects page copy.
  useEffect(() => {
    // Already built: nothing to do.
    if (built) {
      return undefined;
    }

    // The user tapped Objects before the copy was built: build it now.
    if (active) {
      setBuilt(true);
      return undefined;
    }

    // The chart has not been on screen yet: wait.
    if (!prepared) {
      return undefined;
    }

    // On constrained-RAM devices or after an OS memoryWarning, skip speculative background
    // pre-building; the copy still builds immediately on tap (`if (active)` above).
    if (shouldConserveDeviceMemory()) {
      return undefined;
    }

    // Build the copy in a quiet moment shortly after, so the chart's own first frames are not
    // slowed. The returned function cancels this if the shell goes away first.
    return scheduleIdleWork(() => setBuilt(true), {
      delayMs: OBJECTS_LAUNCH_PAGE_BUILD_DELAY_MS,
      timeoutMs: OBJECTS_LAUNCH_PAGE_IDLE_TIMEOUT_MS,
    });
  }, [active, built, prepared]);

  // Show the page copy once built (or when shown), otherwise only the header.
  return built || active
    ? <ObjectsLaunchPage isDark={isDark} onBack={onBack} />
    : header;
}

/**
 * Indicators works like Objects: a display-only copy of the real page, built in a quiet moment
 * once the chart has been on screen (the radial menu that opens Indicators is on the chart), and
 * released under memory pressure / backgrounding when inactive. The tap shows the finished page
 * in its first frame; the real screen mounts underneath and removes this copy once it is laid out.
 */
function IndicatorsLaunchBody({
  active,
  header,
  onBack,
}: {
  active: boolean;

  /** Shown only if a launch starts before the page could be built. */
  header: ReactNode;
  onBack: () => void;
}) {
  const prepared = useSyncExternalStore(
    subscribeChartObjectsLaunchScope,
    isChartObjectsLaunchPrepared,
    isChartObjectsLaunchPrepared,
  );

  const [built, setBuilt] = useState(false);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => registerMemoryPressureListener((reason) => {
    if (
      !activeRef.current &&
      (reason === 'background' || reason === 'memoryWarning' || reason === 'manual')
    ) {
      setBuilt(false);
    }
  }), []);

  useEffect(() => {
    if (built) {
      return undefined;
    }

    if (active) {
      setBuilt(true);
      return undefined;
    }

    if (!prepared) {
      return undefined;
    }

    if (shouldConserveDeviceMemory()) {
      return undefined;
    }

    return scheduleIdleWork(() => setBuilt(true), {
      delayMs: OBJECTS_LAUNCH_PAGE_BUILD_DELAY_MS,
      timeoutMs: OBJECTS_LAUNCH_PAGE_IDLE_TIMEOUT_MS,
    });
  }, [active, built, prepared]);

  return built || active ? <IndicatorsLaunchPage onBack={onBack} /> : header;
}

// Still picture of the top of the trading calculator: Buy/Sell switch, volume, leverage, open and
// close prices, and a summary card with dashes instead of numbers.
function CalculatorLaunchBody({
  styles,
  T,
  t,
  safeAreaStyle,
}: {
  styles: LaunchStyles;
  T: ThemeColors;
  t: Translate;
  safeAreaStyle?: { paddingLeft: number; paddingRight: number; paddingBottom: number };
}) {
  return (
    <View style={[styles.body, safeAreaStyle]}>
      {/* Buy / Sell switch, with Buy selected. */}
      <View style={styles.segmented}>
        <View style={[styles.segment, styles.segmentActive]}><Text style={styles.segmentTextActive}>{t('Buy')}</Text></View>
        <View style={styles.segment}><Text style={styles.segmentText}>{t('Sell')}</Text></View>
      </View>

      {/* Volume field with minus and plus icons and the smallest volume. */}
      <FieldLabel styles={styles}>{t('Volume, lots')}</FieldLabel>
      <View style={styles.stepperField}>
        <Ionicons name="remove" size={18} color={T.textMuted} />
        <Text style={styles.fieldValue}>0.01</Text>
        <Ionicons name="add" size={18} color={T.textMuted} />
      </View>

      {/* Leverage picker showing a fixed sample value. */}
      <FieldLabel styles={styles}>{t('Leverage')}</FieldLabel>
      <View style={styles.selectField}>
        <Text style={styles.fieldValue}>1:2000 ({t('Account leverage')})</Text>
        <Ionicons name="chevron-down" size={17} color={T.textMuted} />
      </View>

      {/* "Open at" price field, showing "Market price" as a hint. */}
      <FieldLabel styles={styles}>{t('Open at')}</FieldLabel>
      <View style={styles.stepperField}>
        <Ionicons name="remove" size={18} color={T.textMuted} />
        <Text style={styles.fieldPlaceholder}>{t('Market price')}</Text>
        <Ionicons name="add" size={18} color={T.textMuted} />
      </View>

      {/* "Close at" price field, still empty. */}
      <FieldLabel styles={styles}>{t('Close at')}</FieldLabel>
      <View style={styles.stepperField}>
        <Ionicons name="remove" size={18} color={T.textMuted} />
        <Text style={styles.fieldPlaceholder}>0.000</Text>
        <Ionicons name="add" size={18} color={T.textMuted} />
      </View>

      {/* Summary card: margin, free margin, max lots, commission and spread, each with a dash and
          an info icon. The last row has no bottom line. */}
      <View style={[styles.card, styles.summaryCard]}>
        {[t('Required Margin'), t('Free Margin'), t('Max Lots'), t('Commission'), t('Spread')].map((label, index, rows) => (
          // One summary row: the label, then a dash and an info icon.
          <View key={label} style={[styles.summaryRow, index === rows.length - 1 && styles.rowLast]}>
            <Text style={styles.rowLabel}>{label}</Text>
            <View style={styles.summaryValueWrap}>
              <Text style={styles.rowValue}>—</Text>
              <Ionicons name="information-circle-outline" size={17} color={T.textMuted} />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

// Still picture of the top of the Analytics page: performance per period, the daily range card and
// the start of the high-margin card.
function AnalyticsLaunchBody({
  styles,
  T,
  t,
  safeAreaStyle,
}: {
  styles: LaunchStyles;
  T: ThemeColors;
  t: Translate;
  safeAreaStyle?: { paddingLeft: number; paddingRight: number; paddingBottom: number };
}) {
  return (
    <View style={[styles.body, safeAreaStyle]}>
      {/* Performance card: five periods (hour to year), each with an up arrow and 0.00% in the buy
          colour. */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t('Performance Snapshot')}</Text>
        <View style={styles.performanceRow}>
          {[t('Hour'), t('Today'), t('Week'), t('Month'), t('Year')].map((label) => (
            // One period: its name, then an up arrow and 0.00% in the buy colour.
            <View key={label} style={styles.performanceItem}>
              <Text style={styles.performanceLabel}>{label}</Text>
              <View style={styles.performanceValueRow}>
                <Ionicons name="arrow-up" size={10} color={T.trading.buy.primary} />
                <Text style={[styles.performanceValue, { color: T.trading.buy.primary }]}>0.00%</Text>
              </View>
            </View>
          ))}
        </View>
      </View>

      {/* Daily range card: title with a "Live" dot in the up colour, a dash for the price, a
          half-filled bar, and Low / High labels. */}
      <View style={[styles.card, styles.analyticsCard]}>
        <View style={styles.cardTitleRow}>
          <Text style={styles.cardTitle}>{t('Daily Range')}</Text>

          {/* Small dot in the up colour with the word "Live". */}
          <View style={styles.livePill}><View style={[styles.liveDot, { backgroundColor: T.up }]} /><Text style={[styles.liveText, { color: T.up }]}>{t('Live')}</Text></View>
        </View>

        {/* Big price placeholder, then a bar filled about half way. */}
        <Text style={styles.heroPrice}>—</Text>
        <View style={styles.rangeTrack}><View style={[styles.rangeFill, { backgroundColor: T.trading.buy.primary }]} /></View>
        <View style={styles.rangeLabels}>
          <Text style={styles.fieldPlaceholder}>{t('Low')}</Text>
          <Text style={styles.fieldPlaceholder}>{t('High')}</Text>
        </View>
      </View>

      {/* High margin card: only its title and subtitle. */}
      <View style={[styles.card, styles.analyticsCard]}>
        <Text style={styles.cardTitle}>{t('High Margin Requirements')}</Text>
        <Text style={styles.cardSubtitle}>{t('Upcoming periods for this instrument')}</Text>
      </View>
    </View>
  );
}

// Still picture of the top of the Specification page: trading hours and the info rows.
function SpecificationLaunchBody({
  styles,
  T,
  t,
  safeAreaStyle,
}: {
  styles: LaunchStyles;
  T: ThemeColors;
  t: Translate;
  safeAreaStyle?: { paddingLeft: number; paddingRight: number; paddingBottom: number };
}) {
  // The names of the info rows (volume limits, step, contract size, spread, stop level).
  const rows = [
    t('Minimum volume, lots'),
    t('Maximum volume, lots'),
    t('Step'),
    t('Contract size'),
    t('Spread'),
    t('Stop level, pips'),
  ];

  return (
    <View style={[styles.body, safeAreaStyle]}>
      {/* Trading hours card with a clock icon and "Loading..." text. */}
      <SectionLabel styles={styles}>{t('TRADING HOURS')}</SectionLabel>
      <View style={[styles.card, styles.tradingHoursCard]}>
        {/* Clock icon, then the text, then an arrow on the right. */}
        <View style={styles.timeIcon}><Ionicons name="time-outline" size={20} color={T.textMuted} /></View>
        <View style={styles.tradingHoursCopy}>
          <Text style={styles.actionLabel}>{t('Loading...')}</Text>
          <Text style={styles.actionSubtitle}>--:--:--</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={T.textMuted} />
      </View>

      {/* Info card: one row per name with a dash as the value. */}
      <SectionLabel styles={styles}>{t('INFO')}</SectionLabel>
      <View style={styles.card}>
        {rows.map((label, index) => (
          // One info row: the name on the left, a dash on the right.
          <View key={label} style={[styles.summaryRow, index === rows.length - 1 && styles.rowLast]}>
            <Text style={styles.rowLabel}>{label}</Text>
            <Text style={styles.rowValue}>—</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

// Small grey upper-case title above a card.
function SectionLabel({ children, styles }: { children: ReactNode; styles: LaunchStyles }) {
  return <Text style={styles.sectionLabel}>{children}</Text>;
}

// Small grey label above an input field.
function FieldLabel({ children, styles }: { children: ReactNode; styles: LaunchStyles }) {
  return <Text style={styles.fieldLabel}>{children}</Text>;
}

// Builds all styles of the shell for one colour set. Cards are white in light mode and glass in
// dark mode.
function createChartActionShellStyles(T: ThemeColors, isDark: boolean) {
  const surface = isDark ? T.glass2 : '#FFFFFF';

  return StyleSheet.create({
    // The full page, the header bar, the back button box and the centred title.
    root: { flex: 1, backgroundColor: T.bg },
    header: {
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: T.borderSubtle,
      backgroundColor: T.bg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    backButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { flex: 1, textAlign: 'center', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, color: T.text },

    // Page body, section labels, cards and card text.
    body: { flex: 1, paddingHorizontal: 16, paddingTop: 16 },
    sectionLabel: { color: T.textMuted, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.8, marginTop: 14, marginBottom: 10 },
    card: { backgroundColor: surface, borderWidth: StyleSheet.hairlineWidth, borderColor: T.border, borderRadius: 14, overflow: 'hidden' },
    rowLast: { borderBottomWidth: 0 },
    actionLabel: { color: T.text, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium },
    actionSubtitle: { color: T.textMuted, fontSize: FONT_SIZE.md, marginTop: 4 },

    // Calculator: Buy/Sell switch, field labels, input fields and their text.
    segmented: { height: 40, flexDirection: 'row', padding: 3, borderRadius: 8, backgroundColor: surface, marginBottom: 14 },
    segment: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
    segmentActive: { backgroundColor: isDark ? T.glass3 : '#EAF0F4' },
    segmentText: { color: T.textMuted, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium },
    segmentTextActive: { color: T.text, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.uiSemibold },
    fieldLabel: { color: T.textMuted, fontSize: FONT_SIZE.sm, marginTop: 9, marginBottom: 6 },
    stepperField: { height: 46, paddingHorizontal: 14, borderRadius: 8, backgroundColor: surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    selectField: { height: 46, paddingHorizontal: 14, borderRadius: 8, backgroundColor: surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    fieldValue: { color: T.text, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular },
    fieldPlaceholder: { color: T.textMuted, fontSize: FONT_SIZE.sm },

    // Rows inside cards: label on the left, value on the right, a thin line between rows.
    summaryCard: { marginTop: 18 },
    summaryRow: { minHeight: 43, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.borderSubtle },
    summaryValueWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    rowLabel: { color: T.text, fontSize: FONT_SIZE.md },
    rowValue: { color: T.textMuted, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular },

    // Analytics: card titles, performance row, live dot, big price and the daily range bar.
    cardTitle: { color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, paddingHorizontal: 14, paddingTop: 14 },
    cardSubtitle: { color: T.textMuted, fontSize: FONT_SIZE.md, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 16 },
    performanceRow: { flexDirection: 'row', paddingVertical: 18, paddingHorizontal: 8 },
    performanceItem: { flex: 1, alignItems: 'center' },
    performanceLabel: { color: T.textMuted, fontSize: FONT_SIZE.micro, marginBottom: 7 },
    performanceValueRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    performanceValue: { fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium },
    analyticsCard: { marginTop: 16, paddingBottom: 16 },
    cardTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 14 },

    // The "Live" dot and text, the big price, the range bar and its Low/High labels.
    livePill: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 14 },
    liveDot: { width: 6, height: 6, borderRadius: 3 },
    liveText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium },
    heroPrice: { color: T.text, fontSize: FONT_SIZE.displaySm, fontWeight: FONT_WEIGHT.bold, paddingHorizontal: 14, paddingTop: 18 },
    rangeTrack: { height: 6, marginHorizontal: 14, marginTop: 24, borderRadius: 3, backgroundColor: T.borderSubtle, overflow: 'hidden' },
    rangeFill: { width: '52%', height: '100%' },
    rangeLabels: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingTop: 8 },

    // Specification: the trading hours card and its clock icon box.
    tradingHoursCard: { minHeight: 76, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center' },
    timeIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: isDark ? T.glass3 : '#EEF2F7', alignItems: 'center', justifyContent: 'center', marginRight: 12 },
    tradingHoursCopy: { flex: 1 },
  });
}

// Build the dark and light style sets once when the app loads, so a shell never builds styles
// during a tap.
const DARK_CHART_ACTION_SHELL_STYLES = createChartActionShellStyles(GDark, true);
const LIGHT_CHART_ACTION_SHELL_STYLES = createChartActionShellStyles(GLight, false);

// Returns the ready-made style set for the normal dark or light colours. Any other colour set gets
// new styles.
function makeStyles(T: ThemeColors, isDark: boolean) {
  if (T === GDark && isDark) return DARK_CHART_ACTION_SHELL_STYLES;
  if (T === GLight && !isDark) return LIGHT_CHART_ACTION_SHELL_STYLES;
  return createChartActionShellStyles(T, isDark);
}
