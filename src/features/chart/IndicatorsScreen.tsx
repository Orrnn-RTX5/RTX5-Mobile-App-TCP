// =============================================================================
// FILE: IndicatorsScreen.tsx
//
// The "Indicators" screen: a list of all technical indicators the user can add to the chart. An
// indicator is a calculated line or panel on the chart (for example Moving Average or RSI). The
// list is split into the same groups as MT5 (MetaTrader 5): Trend, Oscillators, Volumes and Bill
// Williams. Tapping a name opens the settings screen for that indicator. What the user sees: a top
// bar with a back arrow and the title "Indicators", then each group with an upper-case title, a
// thin line and one tappable row per indicator. Main pieces, in order: the group list, the screen
// component, and the styles. The names are matched to indicator ids through indicatorRegistry.ts.
// =============================================================================

// A faster button than React Native's Pressable, used here under the same name.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: IndicatorsScreen
 *
 * Categorized list of technical indicators (Trend, Oscillators, Volumes, Bill Williams).
 * Opened from the radial menu's "indicators" icon. Slides in from the left.
 */

// Icons, navigation, React, React Native parts, safe area insets (space for the notch and system
// bars), theme, translation and the name-to-id map of indicators.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTranslation } from '../../i18n/useTranslation';
import { useTheme } from '../../ui/theme/useTheme';
import { ThemeColors } from '../../ui/theme/glass';
import { useUserPreferences } from '../../state/userPreferences';
import { safeRouterBack } from '../../utils/navigation';
import { INDICATOR_ID_BY_NAME } from './indicatorRegistry';
import {
  getVisibleChartActionLaunchRevision,
  scheduleChartActionLaunchCovered,
} from './chartActionLaunchController';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT } from '../../ui/theme/typography';
import {
  INDICATORS_AVAILABLE,
  INDICATORS_LOCKED_MESSAGE,
  INDICATORS_LOCKED_TITLE,
} from '../../config/indicatorAvailability';

// One group on the screen: its title and the indicator names in it.
type IndicatorSection = {
  title: string;
  items: string[];
};

// All groups and indicator names, in the order shown. The names are English text that is also used
// as translation keys and to look up each indicator's id.
const INDICATOR_SECTIONS: IndicatorSection[] = [
  // Trend indicators: they show the direction of the price.
  {
    title: 'Trend',
    items: [
      'Average Directional Movement Index',
      'Bollinger Bands',
      'Envelopes',
      'Ichimoku Kinko Hyo',
      'Moving Average',
      'Parabolic SAR',
      'Standard Deviation',
      'ZigZag',
    ],
  },

  // Oscillators: they move up and down in a range and show when price may turn.
  {
    title: 'Oscillators',
    items: [
      'Average True Range',
      'Bears Power',
      'Bulls Power',
      'Commodity Channel Index',
      'DeMarker',
      'Force Index',
      'MACD',
      'Momentum',
      'Moving Average of Oscillator',
      'Relative Strength Index',
      'Relative Vigor Index',
      'Stochastic Oscillator',
      "Williams' Percent Range",
    ],
  },

  // Volume indicators: they use how much was traded.
  {
    title: 'Volumes',
    items: [
      'Accumulation/Distribution',
      'Market Profile',
      'Money Flow Index',
      'On Balance Volume',
      'Volumes',
    ],
  },

  // Bill Williams indicators: a set made by the trader Bill Williams.
  {
    title: 'Bill Williams',
    items: [
      'Accelerator Oscillator',
      'Alligator',
      'Awesome Oscillator',
      'Fractals',
      'Gator Oscillator',
      'Market Facilitation Index',
    ],
  },
];

/**
 * Screen listing all indicators by group. Tapping one opens its settings screen.
 */
export function IndicatorsScreen() {
  // The radial menu's Indicators tap shows a display-only copy of this page at once (see
  // IndicatorsLaunchPage below) and then opens this route underneath it. The route is pushed
  // while that copy is still on screen, so its launch revision is read once, here, at mount.
  const isScreenFocused = useIsFocused();
  const [launchRevision] = useState(() => getVisibleChartActionLaunchRevision('indicators'));
  const bodyLaidOutRef = useRef(false);
  const scheduledLaunchRevisionRef = useRef<number | null>(null);

  // Removes the copy once this real page is focused and laid out (it is identical, so the switch
  // cannot be seen). Runs once per launch.
  const removeLaunchCopyIfReady = useCallback(() => {
    if (
      !isScreenFocused
      || launchRevision === undefined
      || !bodyLaidOutRef.current
      || scheduledLaunchRevisionRef.current === launchRevision
    ) {
      return;
    }

    scheduledLaunchRevisionRef.current = launchRevision;
    scheduleChartActionLaunchCovered('indicators', launchRevision);
  }, [isScreenFocused, launchRevision]);

  const handleBodyLayout = useCallback(() => {
    bodyLaidOutRef.current = true;
    removeLaunchCopyIfReady();
  }, [removeLaunchCopyIfReady]);

  useEffect(() => {
    removeLaunchCopyIfReady();
  }, [removeLaunchCopyIfReady]);

  // Opens the settings screen for the tapped indicator, passing its id.
  // Selecting built-in "Volumes" enables chart tick volumes directly instead of
  // opening a duplicate sub-pane.
  const handleSelectIndicator = useCallback((name: string) => {
    if (!INDICATORS_AVAILABLE) return;

    const id = INDICATOR_ID_BY_NAME[name];

    // The name has no matching indicator id (not built yet): do nothing.
    if (!id) return;
    if (id === 'volumes') {
      const prefs = useUserPreferences.getState();
      prefs.setChartDisplaySetting('showTickVolumes', true);
      prefs.setChartDisplaySetting('showRealVolumes', false);
      safeRouterBack(router, '/(tabs)/chart');
      return;
    }

    router.push({ pathname: '/chart/indicator-config', params: { id } });
  }, []);

  // Back arrow: returns to the chart.
  const handleBack = useCallback(() => safeRouterBack(router, '/(tabs)/chart'), []);

  return (
    <IndicatorsPage
      onBack={handleBack}
      onSelect={handleSelectIndicator}
      onLayout={handleBodyLayout}
    />
  );
}

// Does nothing. Given to the rows of the display-only copy.
const ignoreIndicatorSelection = () => {};

/**
 * A display-only copy of the Indicators page, kept ready in the chart's launch layer
 * (ChartActionLaunchShell). The radial tap reveals it at once; the real screen then mounts
 * underneath the identical frame and takes over. Only Back responds here.
 */
export const IndicatorsLaunchPage = memo(function IndicatorsLaunchPage({
  onBack,
}: {
  onBack: () => void;
}) {
  return <IndicatorsPage displayOnly onBack={onBack} onSelect={ignoreIndicatorSelection} />;
});

/**
 * The page itself, shared by the real screen and its display-only copy so the two cannot drift
 * apart. With displayOnly the list neither scrolls nor takes taps.
 */
function IndicatorsPage({
  displayOnly = false,
  onBack,
  onSelect,
  onLayout,
}: {
  displayOnly?: boolean;
  onBack: () => void;
  onSelect: (name: string) => void;
  onLayout?: () => void;
}) {
  // Translation, theme colors, dark mode, safe area insets, and the styles. useMemo remembers the
  // styles and only rebuilds them when the theme changes.
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  return (
    <Screen style={s.screen} collapsable={false} onLayout={onLayout}>
      {/* Top bar. The top padding leaves room for the phone's status bar. */}
      <View style={[s.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
        {/* Back arrow: returns to the chart. It reacts on finger down for speed. */}
        <Pressable
          onPress={onBack}
          activateOnPressIn
          hitSlop={16}
          style={s.headerBackBtn}
        >
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </Pressable>

        {/* The title "Indicators". */}
        <Text style={s.headerTitle} numberOfLines={1}>{t('Indicators')}</Text>
      </View>

      {/* Locked notice shown while indicator backend support is unavailable. */}
      {!INDICATORS_AVAILABLE ? (
        <View style={s.lockedBanner}>
          <View style={s.lockedBannerIconWrap}>
            <Ionicons name="lock-closed-outline" size={18} color={T.accent} />
          </View>
          <View style={s.lockedBannerBody}>
            <Text style={s.lockedBannerTitle}>{t(INDICATORS_LOCKED_TITLE)}</Text>
            <Text style={s.lockedBannerMessage}>{t(INDICATORS_LOCKED_MESSAGE)}</Text>
          </View>
        </View>
      ) : null}

      {/* The scrolling list of groups. */}
      <ScrollView
        pointerEvents={displayOnly ? 'none' : 'auto'}
        scrollEnabled={!displayOnly}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        contentContainerStyle={s.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* One block per group. */}
        {INDICATOR_SECTIONS.map((section) => (
          <View key={section.title} style={s.section}>
            {/* The group title in upper case, then a thin line under it. */}
            <View style={s.sectionHeaderRow}>
              <Text style={s.sectionTitle}>{t(section.title).toUpperCase()}</Text>
            </View>
            <View style={s.sectionDivider} />

            {/* One tappable row per indicator name. The row gets a light background while pressed. */}
            {section.items.map((item, idx) => (
              <Pressable
                key={item}
                disabled={!INDICATORS_AVAILABLE}
                onPress={() => onSelect(item)}
                style={({ pressed }) => [
                  s.itemRow,
                  idx !== 0 && s.itemDivider,
                  !INDICATORS_AVAILABLE && s.itemRowLocked,
                  INDICATORS_AVAILABLE && pressed && s.itemRowPressed,
                ]}
              >
                {/* The indicator name in the user's language. */}
                <Text style={s.itemText}>{t(item)}</Text>
                {!INDICATORS_AVAILABLE ? (
                  <Ionicons name="lock-closed-outline" size={16} color={T.textMuted} />
                ) : null}
              </Pressable>
            ))}
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}

// All styles for this screen. They depend on the theme colors and dark mode.
function makeStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    // The whole screen background.
    screen: {
      flex: 1,
      backgroundColor: T.bg,
    },

    // The top bar: back button and title in one row.
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingBottom: 16,
      backgroundColor: T.bg,
    },

    // The fixed-size box for the back arrow.
    headerBackBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // The title text, a little to the right of the arrow.
    headerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
      marginLeft: 8,
    },

    // Theme-aware locked banner shown while indicator backend functionality is offline.
    lockedBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
      marginHorizontal: 16,
      marginBottom: 8,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderColor: isDark ? T.border : '#E3E8F0',
    },

    lockedBannerIconWrap: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: T.accentGlow,
    },

    lockedBannerBody: {
      flex: 1,
      gap: 3,
    },

    lockedBannerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      lineHeight: LINE_HEIGHT.base,
    },

    lockedBannerMessage: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: LINE_HEIGHT.sm,
    },

    // Space at the bottom of the list, and space above each group.
    scrollContent: {
      paddingBottom: 40,
    },

    section: {
      marginTop: 8,
    },

    // The group title area and its text.
    sectionHeaderRow: {
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 10,
    },

    sectionTitle: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.4,
    },

    // The thin line under each group title.
    sectionDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.12)',
      marginHorizontal: 20,
    },

    // One indicator row, its pressed look, locked muted state, and its (empty) divider style.
    itemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingHorizontal: 20,
      paddingVertical: 14,
    },

    itemRowLocked: {
      opacity: 0.52,
    },

    itemRowPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)',
    },

    itemDivider: {
      borderTopWidth: 0,
    },

    // The indicator name text.
    itemText: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.regular,
    },
  });
}
