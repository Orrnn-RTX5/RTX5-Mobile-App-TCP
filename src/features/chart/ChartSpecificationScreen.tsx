// =============================================================================
// FILE: ChartSpecificationScreen.tsx
//
// The "Specification" screen for one symbol. The user opens it from the chart's More menu. A
// symbol is a market name such as EURUSD or XAUUSD. What the user sees, from top to bottom:
// - A top bar with a back arrow and the title "Specification · SYMBOL".
// - The symbol's contract details (lot sizes, contract size, spread, swap...), drawn by the shared
//   SymbolSpecificationSurface component.
// - A "Trading hours" card that says if the market is open now and counts down to the next close
//   or open. Tapping it opens ChartTradingHoursModal with the hours for each day.
// Fast opening: when the user taps the menu item, a placeholder ("launch cover") is shown at once.
// When this screen has been laid out, it tells the launch controller, which then removes the
// cover. Main pieces, in order: imports, format helpers, default hours, status labels, countdown
// format, the screen component, and makeStyles.
// =============================================================================

// FastPressable is the app's quick-reacting touchable, used here under the usual name Pressable.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: ChartSpecificationScreen
 * 
 * Displays strict financial meta-data about the active symbol including 
 * lot sizing, pip value, margin requirements, and swap rates for long/short.
 */

// Imports: icons, navigation, React, data hooks for the symbol details and market status, theme,
// translation, and the shared specification view.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useMemo, useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { useInstrumentMeta } from '../../query/instruments';
import { useMarketStatus } from '../../query/marketStatus';
import { resolveMarketStatusClosedMessage } from '../../api/marketStatus';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTranslation } from '../../i18n/useTranslation';
import { useTheme, ThemeColors } from '../../ui/theme/useTheme';
import { safeRouterBack } from '../../utils/navigation';
import { resolveTradeVolumeBounds } from '../../utils/tradeVolume';
import { ChartTradingHoursModal } from './ChartTradingHoursModal';
import { scheduleChartActionLaunchCovered } from './chartActionLaunchController';
import { SymbolSpecificationSurface } from '../specification/SymbolSpecificationModal';
import { useSymbolSpecification } from '../specification/useSymbolSpecification';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Number with a fixed number of decimals, or a dash when the value is missing.
// Format helpers — show "—" when the broker hasn't returned a value yet so the
// UI never displays a misleading hardcoded number.
const fmtNum = (n: number | undefined, decimals = 2) =>
  n === undefined || n === null || Number.isNaN(n) ? '—' : n.toFixed(decimals);

// Text, or a dash when it is missing or empty.
const fmtStr = (s: string | undefined) =>
  s === undefined || s === null || s === '' ? '—' : s;

// ─── Default trading sessions (standard Forex hours in GMT) ───────────────────
// Used as fallback for the trading hours modal when the API
// doesn't return sessions for the symbol.

const DEFAULT_SESSIONS: Array<[string, string]> = [
  ['Sunday',    '23:05 - 24:00'],
  ['Monday',    '00:00 - 24:00'],
  ['Tuesday',   '00:00 - 24:00'],
  ['Wednesday', '00:00 - 24:00'],
  ['Thursday',  '00:00 - 24:00'],
  ['Friday',    '00:00 - 22:59'],
  ['Saturday',  '-'],
];

// ─── Market status helpers ────────────────────────────────────────────────────

// Text shown for each market status sent by the server.
const STATUS_LABELS: Record<string, string> = {
  open: 'Market is open',
  closed: 'Market is closed',
  pre_market: 'Pre-market',
  after_hours: 'After hours',
};

// Formats seconds as "HH:MM:SS". Zero, negative or broken values show "--:--:--".
function fmtCountdown(totalSecs: number): string {
  if (totalSecs <= 0 || !Number.isFinite(totalSecs)) return '--:--:--';
  const h = Math.floor(totalSecs / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  const s = Math.floor(totalSecs % 60);

  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * The Specification screen. The symbol comes from the page address (route parameters).
 */
export function ChartSpecificationScreen() {
  // Read the symbol and the launch number from the route.
  const { launchRevision, symbol } = useLocalSearchParams<{
    launchRevision?: string;
    symbol: string;
  }>();

  // Translation, theme, safe area sizes (space for notch and home bar), styles, and whether this
  // screen is the one in front (useIsFocused).
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const isScreenFocused = useIsFocused();

  // The launch number that the chart passed when it opened this screen. It is missing when the
  // screen was opened another way; then no launch cover has to be removed.
  const parsedLaunchRevision = Number(launchRevision);
  const resolvedLaunchRevision = Number.isFinite(parsedLaunchRevision)
    ? parsedLaunchRevision
    : undefined;

  // useRef = a box that keeps a value between redraws without causing a redraw. One box says "the
  // screen body has been laid out", the other remembers which launch we already reported, so we
  // report it only once.
  const launchBodyLaidOutRef = useRef(false);
  const scheduledCoverageRevisionRef = useRef<number | null>(null);

  // Tells the launch controller "the real screen now covers the placeholder", but only when:
  // the screen is in front, it has a launch number, its body is laid out, and this launch was not
  // reported yet. useCallback = keeps the same function between redraws so children do not redraw
  // for nothing.
  const scheduleLaunchCoverageIfReady = useCallback(() => {
    if (
      !isScreenFocused
      || resolvedLaunchRevision === undefined
      || !launchBodyLaidOutRef.current
      || scheduledCoverageRevisionRef.current === resolvedLaunchRevision
    ) {
      return;
    }

    // Remember this launch, then ask the controller to remove the placeholder after the next
    // frames.
    scheduledCoverageRevisionRef.current = resolvedLaunchRevision;
    scheduleChartActionLaunchCovered('specification', resolvedLaunchRevision);
  }, [isScreenFocused, resolvedLaunchRevision]);

  // Called when the screen body gets its size on screen for the first time.
  const handleLaunchBodyLayout = useCallback(() => {
    launchBodyLaidOutRef.current = true;
    scheduleLaunchCoverageIfReady();
  }, [scheduleLaunchCoverageIfReady]);

  // useEffect = runs after the screen is drawn and again when the listed values change. Also try
  // when focus or the launch number changes.
  useEffect(() => {
    scheduleLaunchCoverageIfReady();
  }, [scheduleLaunchCoverageIfReady]);

  // useState = a value the screen remembers; changing it redraws the screen. Here: whether the
  // trading hours sheet is open.
  const [showTradingHoursModal, setShowTradingHoursModal] = useState(false);

  // The symbol to show, without slashes (EUR/USD becomes EURUSD). Gold is the fallback.
  const currentSymbol = (symbol || 'XAUUSD').replace(/\//g, '');

  // Load the symbol details, the market open / closed status and the full specification. They only
  // load while the screen is in front.
  const { data: meta, isLoading: isMetaLoading } = useInstrumentMeta(currentSymbol, isScreenFocused);
  const { data: mktStatus } = useMarketStatus(currentSymbol, isScreenFocused);
  const spec = useSymbolSpecification(currentSymbol, isScreenFocused, meta);

  // Trading hours from the server, or the normal forex hours if it sent none.
  const activeSessions = meta?.sessions ?? DEFAULT_SESSIONS;

  // The market counts as open during normal hours and also before and after the main session.
  // Live countdown derived from API session_open / session_close timestamps
  const isOpen = mktStatus?.status === 'open' || mktStatus?.status === 'pre_market' || mktStatus?.status === 'after_hours';

  // Status text; "Loading..." until the server answers.
  const statusLabel = mktStatus ? (STATUS_LABELS[mktStatus.status] ?? 'Market is closed') : 'Loading...';

  // Contract v3: show the server's reason (e.g. "schedule unavailable") when closed.
  const closedMessage = resolveMarketStatusClosedMessage(mktStatus);

  // Target timestamp: if open → session_close, if closed → session_open (next open)
  const targetTs = isOpen ? mktStatus?.session_close : mktStatus?.session_open;

  // The countdown text shown under the status.
  const [countdown, setCountdown] = useState('--:--:--');

  // Runs the countdown clock once per second. It pauses while the app is in the background and
  // while the screen is not in front, so no timer runs for nothing.
  useEffect(() => {
    // No target time from the server: show dashes.
    if (!targetTs || !Number.isFinite(targetTs)) { setCountdown('--:--:--'); return; }

    // Screen is not in front: do not run the clock.
    if (!isScreenFocused) return;

    // Is the app on screen now? Plus flags and the timer handle.
    let foreground = AppState.currentState === 'active';
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Stops the waiting timer, if there is one.
    const clearTimer = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };

    // One clock tick: work out the seconds left and show them.
    const tick = () => {
      clearTimer();

      // Stopped, or the app is in the background: do nothing.
      if (disposed || !foreground) return;
      const now = Date.now();
      const remaining = targetTs - Math.floor(now / 1000);
      setCountdown(fmtCountdown(remaining));

      // No timer survives the deadline. Align updates to the wall-clock second
      // so resume publishes the correct value immediately without timer drift.
      if (remaining > 0) timer = setTimeout(tick, 1000 - (now % 1000));
    };

    // When the app goes to the background, stop the timer. When it comes back, tick at once so the
    // right time shows immediately.
    const subscription = AppState.addEventListener('change', state => {
      foreground = state === 'active';
      clearTimer();
      if (foreground) tick();
    });

    // First tick right away.
    tick();

    // Clean up when the screen goes away or the target changes.
    return () => {
      disposed = true;
      subscription.remove();
      clearTimer();
    };
  }, [isScreenFocused, targetTs]);

  // Allowed trade sizes (minimum, maximum, step) and how many decimals to show for them. useMemo =
  // remembers a calculated value and only recalculates when the listed inputs change.
  const volumeBounds = useMemo(
    () => resolveTradeVolumeBounds({
      minVolume: meta?.minVolume,
      maxVolume: meta?.maxVolume,
      stepVolume: meta?.stepVolume,
    }),
    [meta?.maxVolume, meta?.minVolume, meta?.stepVolume],
  );

  // A list of label / value rows for the symbol details (lot = the trade size unit; spread = gap
  // between buy and sell price; swap = the fee or credit for keeping a trade open overnight).
  const infoRows = [
    { label: 'Minimum volume, lots', value: fmtNum(meta?.minVolume ?? volumeBounds.minVolume, volumeBounds.decimals) },
    { label: 'Maximum volume, lots', value: fmtNum(meta?.maxVolume ?? volumeBounds.maxVolume, volumeBounds.decimals) },
    { label: 'Step',                 value: fmtNum(meta?.stepVolume ?? volumeBounds.stepVolume, volumeBounds.decimals) },
    { label: 'Contract size',        value: fmtNum(meta?.contractSize, 0) },
    { label: 'Spread',               value: fmtNum(meta?.spread, 1) },
    { label: 'Stop level, pips',     value: fmtStr(meta?.stopsLevel ?? '0') },

    // Contract v3 instruments carry no swap_* fields: hide the rows instead of
    // showing a fabricated 0.
    ...(typeof meta?.swapLong === 'number' && Number.isFinite(meta.swapLong)
      ? [{ label: 'Swap long, pips', value: fmtNum(meta.swapLong, 1) }]
      : []),
    ...(typeof meta?.swapShort === 'number' && Number.isFinite(meta.swapShort)
      ? [{ label: 'Swap short, pips', value: fmtNum(meta.swapShort, 1) }]
      : []),
  ];

  return (
    // The whole screen. collapsable false and onLayout let us know when the body has a size, for
    // the launch cover.
    <Screen
      collapsable={false}
      onLayout={handleLaunchBodyLayout}
      style={styles.screen}
    >
      {/* Top bar, pushed below the phone's status bar. */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
        <View style={styles.headerRow}>
          {/* Back arrow: returns to Quotes (or previous screen on Stack). Reacts on touch-down. */}
          <Pressable
            onPress={() => safeRouterBack(router, '/(tabs)/quotes')}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            <Ionicons name="arrow-back" size={24} color={isDark ? '#F8FAFC' : '#0F172A'} />
          </Pressable>

          {/* Title in the middle: "Specification · SYMBOL". */}
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle} numberOfLines={1} adjustsFontSizeToFit>
              {t('Specification')} · {currentSymbol}
            </Text>
          </View>

          {/* Empty box the same size as the back arrow, so the title stays centred. */}
          <View style={styles.headerBackBtn} />
        </View>
      </View>

      {/* Scrollable body. */}
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>

        {/* Contract details of the symbol, drawn by the shared specification component. */}
        <View style={{ marginHorizontal: 14, marginBottom: 18 }}>
          <SymbolSpecificationSurface
            symbol={currentSymbol}
            instrument={spec.instrument}
            fallbackInstrument={spec.fallbackInstrument}
            requestStatus={spec.requestStatus}
            scrollable={false}
          />
        </View>

        {/* Trading Hours Section */}
        <Text style={styles.sectionHeader}>{t('TRADING HOURS')}</Text>

        {/* Trading hours card. Tapping it opens the trading hours sheet. */}
        <Pressable
          style={({ pressed }) => [styles.tradingHoursCard, pressed && styles.cardPressed]}
          onPress={() => setShowTradingHoursModal(true)}
        >
          {/* Clock icon: green-ish when the market is open, red-ish when closed. */}
          <View style={[styles.timeIconWrap, !isOpen && styles.timeIconWrapClosed]}>
            <Ionicons name="time-outline" size={20} color={isOpen ? T.trading.buy.primary : T.trading.sell.primary} />
          </View>

          {/* Status line with a coloured dot, and the server's reason when the market is closed. */}
          <View style={styles.tradingHoursTextCol}>
            <View style={styles.tradingHoursTitleRow}>
              <View style={[styles.marketStatusDot, !isOpen && styles.marketStatusDotClosed]} />
              <Text style={styles.tradingHoursTitle}>
                {t(statusLabel)}{closedMessage ? ` · ${closedMessage}` : ''}
              </Text>
            </View>

            {/* "Closes in" or "Opens in" followed by the countdown. */}
            <Text style={styles.tradingHoursSub}>
              {isOpen ? `${t('Closes in')} ` : `${t('Opens in')} `}{countdown}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={isDark ? '#64748B' : '#94A3B8'} />
        </Pressable>

      </ScrollView>

      {/* The trading hours sheet (hidden until the card is tapped). */}
      <ChartTradingHoursModal
        visible={showTradingHoursModal}
        onClose={() => setShowTradingHoursModal(false)}
        sessions={activeSessions}
        isLoading={isMetaLoading}
      />
    </Screen>
  );
}

// Styles for the screen. Colors depend on the theme and dark mode.
function makeStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    // Screen background and the top bar with its thin bottom line.
    screen: {
      backgroundColor: T.bg,
    },

    header: {
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3E8F0',
      backgroundColor: T.bg,
    },

    // Top bar row: back arrow, title, and spacer.
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    // Square tap area for the back arrow (also used for the empty spacer).
    headerBackBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Title area in the middle, and the title text.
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
      letterSpacing: 0,
    },

    // Space inside the scroll area.
    scrollContent: {
      paddingTop: 18,
      paddingBottom: 40,
    },

    // Small grey upper-case section title, like "TRADING HOURS".
    sectionHeader: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? '#94A3B8' : '#64748B',
      letterSpacing: 0.4,
      textTransform: 'uppercase',
      paddingHorizontal: 20,
      marginBottom: 10,
    },

    /* Trading Hours card */
    tradingHoursCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginHorizontal: 14,
      paddingVertical: 14,
      paddingHorizontal: 14,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: isDark ? T.border : '#EEF2F7',
    },

    // Card fades a little while pressed.
    cardPressed: {
      opacity: 0.85,
    },

    // Square box behind the clock icon (blue tint; red tint when closed).
    timeIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(59,130,246,0.10)' : 'rgba(59,130,246,0.08)',
    },

    // Text column, and the title row with the status dot.
    tradingHoursTextCol: {
      flex: 1,
    },

    tradingHoursTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 2,
    },

    // Small round status dot: green when open.
    marketStatusDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: T.trading.profit,
    },

    // Red dot and red-tinted icon box when the market is closed.
    marketStatusDotClosed: {
      backgroundColor: '#EF4444',
    },

    timeIconWrapClosed: {
      backgroundColor: isDark ? 'rgba(239,68,68,0.10)' : 'rgba(239,68,68,0.08)',
    },

    // Status text and countdown text. The countdown uses equal-width digits so it does not jump.
    tradingHoursTitle: {
      fontSize: FONT_SIZE.lg,
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    tradingHoursSub: {
      fontSize: FONT_SIZE.sm,
      color: isDark ? '#94A3B8' : '#64748B',
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    // Styles for a details card with rows and separators.
    /* Info card */
    infoCard: {
      marginHorizontal: 14,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: isDark ? T.border : '#EEF2F7',
      overflow: 'hidden',
    },

    // One details row: label on the left, value on the right.
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 14,
      paddingHorizontal: 14,
    },

    // Thin line between rows.
    infoSeparator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#EEF2F7',
      marginLeft: 14,
    },

    // Label text and value text.
    infoLabel: {
      fontSize: FONT_SIZE.base,
      color: isDark ? '#CBD5E1' : '#334155',
      fontWeight: FONT_WEIGHT.medium,
    },

    infoValue: {
      fontSize: FONT_SIZE.base,
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },
  });
}
