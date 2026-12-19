// =============================================================================
// FILE: IndicatorConfigScreen.tsx
//
// The indicator settings screen ("indicator config"), built to look like the MT5 mobile app. MT5
// is the MetaTrader 5 trading platform. An indicator is a calculated line drawn on or under the
// chart, for example a Moving Average or RSI. How the user gets here: Chart -> Indicators list ->
// tap an indicator. The list opens this screen with the indicator's id in the address (route) of
// the screen. What this file does: it finds the indicator's description (parameters, lines,
// levels) in the indicator registry, loads it into the temporary edit store, and shows the screen
// body (ConfigBody), which draws all sections. When the id is unknown it shows only a top bar with
// a back button and the title "Unknown". Done / back clears the temporary edit store and returns
// to the chart. Used by the app route for the indicator config screen; the styles come from the
// styles file.
// =============================================================================

// The app's fast-reacting button.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

// Icons, navigation (router and the screen's address values), React hooks, basic native pieces,
// the phone's safe-area sizes (notch, home bar), theme, translation, the temporary indicator edit
// store, the registry lookup, the screen body and the styles.
/**
 * Chart Feature UI: IndicatorConfigScreen
 *
 * MT5-style indicator configuration screen. Parameters, Style, Levels,
 * and Visualization sections — each style line and level opens its own
 * dedicated editor screen, mirroring MT5's mobile flow.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  INDICATORS_AVAILABLE,
  INDICATORS_LOCKED_MESSAGE,
  INDICATORS_LOCKED_TITLE,
} from '../../../config/indicatorAvailability';
import { Screen } from '../../../ui/components/Screen';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTranslation } from '../../../i18n/useTranslation';
import { useTheme } from '../../../ui/theme/useTheme';
import type { ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT } from '../../../ui/theme/typography';
import { useUserPreferences } from '../../../state/userPreferences';
import { safeRouterBack } from '../../../utils/navigation';
import { useIndicatorEditState } from '../indicatorEditState';
import { getIndicatorMeta } from '../indicatorRegistry';
import { ConfigBody } from './ConfigBody';
import { makeIndicatorConfigStyles } from './styles';

/**
 * The indicator settings screen. Reads the indicator id from the screen address.
 */
export function IndicatorConfigScreen() {
  // The indicator id passed by the Indicators list.
  const { id } = useLocalSearchParams<{ id: string }>();

  // Translation, theme colors, dark mode and the phone's safe-area sizes.
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the indicator's description from the registry (null for an unknown id).
  const meta = useMemo(() => getIndicatorMeta(id as string), [id]);

  // From the temporary edit store: the function that loads an indicator, the function that empties
  // the store, and the indicator that is loaded now.
  const initialize = useIndicatorEditState((s) => s.initialize);
  const clear = useIndicatorEditState((s) => s.clear);
  const editMeta = useIndicatorEditState((s) => s.meta);

  // useEffect = runs after the screen is drawn and again when the listed values change. Here: load
  // this indicator into the edit store once, unless it is already the one being edited (so
  // returning from a sub-screen does not reset the user's changes).
  useEffect(() => {
    if (meta && (!editMeta || editMeta.id !== meta.id)) {
      initialize(meta);
    }
  }, [meta, editMeta, initialize]);

  // Build the styles from the theme; rebuilt only when the theme changes.
  const bgColor = T.bg;
  const styles = useMemo(() => makeIndicatorConfigStyles(bgColor, isDark, T), [bgColor, isDark, T]);
  const lockedStyles = useMemo(() => makeLockedBannerStyles(T, isDark), [T, isDark]);

  // Unknown indicator id (for example an old link): show only a top bar with back and "Unknown".
  if (!meta) {
    return (
      <Screen style={styles.screen}>
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
          {/* Back arrow: returns to the Indicators list. */}
          <Pressable
            onPress={() => safeRouterBack(router, '/chart/indicators')}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          {/* Centered title. It ignores touches so it never blocks the back button. */}
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle}>{t('Unknown')}</Text>
          </View>

          {/* Empty box the size of the back button, so the title stays centered. */}
          <View style={styles.headerBackBtn} />
        </View>
      </Screen>
    );
  }

  // Defensively block chart indicator mutations while the feature flag is locked.
  const applyIndicatorChanges = () => {
    if (!INDICATORS_AVAILABLE) return;
    if (meta.id === 'volumes') {
      const prefs = useUserPreferences.getState();
      prefs.setChartDisplaySetting('showTickVolumes', true);
      prefs.setChartDisplaySetting('showRealVolumes', false);
    }
  };

  // Known indicator: show the full settings body.
  return (
    <View style={styles.screen}>
      <ConfigBody
        metaId={meta.id}
        styles={styles}
        isDark={isDark}
        insets={insets}
        T={T}

        // Done / back: enable built-in chart volume for `'volumes'` when unlocked, clear edit store, and return.
        onDone={() => {
          applyIndicatorChanges();
          clear();
          safeRouterBack(router, '/(tabs)/chart');
        }}
      />
      {!INDICATORS_AVAILABLE ? (
        <View
          style={[
            lockedStyles.banner,
            { paddingBottom: Math.max(insets.bottom, 12) },
          ]}
        >
          <Ionicons name="lock-closed-outline" size={16} color={T.accent} style={lockedStyles.bannerIcon} />
          <View style={lockedStyles.bannerBody}>
            <Text style={lockedStyles.bannerTitle}>{t(INDICATORS_LOCKED_TITLE)}</Text>
            <Text style={lockedStyles.bannerMessage}>{t(INDICATORS_LOCKED_MESSAGE)}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function makeLockedBannerStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    banner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: isDark ? T.border : '#E3E8F0',
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
    },
    bannerIcon: {
      marginTop: 2,
    },
    bannerBody: {
      flex: 1,
      gap: 2,
    },
    bannerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      lineHeight: LINE_HEIGHT.sm,
    },
    bannerMessage: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: LINE_HEIGHT.xs,
    },
  });
}
