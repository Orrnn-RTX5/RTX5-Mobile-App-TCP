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
import { Ionicons } from '@expo/vector-icons';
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
import { captureActiveBrokerSession, subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import {
  bindWorkspaceTenantFromSession,
  workspaceSyncClient,
  type WorkspaceIndicator,
  type WorkspaceScript,
} from '../../services/workspaceSyncClient';
import { useUserPreferences } from '../../state/userPreferences';
import { safeRouterBack } from '../../utils/navigation';
import { INDICATOR_ID_BY_NAME } from './indicatorRegistry';
import {
  buildIndicatorConfigRouteParams,
  ensureSingleVolumesIndicatorInstance,
  normalizeBuiltinIndicatorId,
} from './chartSyncedIndicators';
import {
  getVisibleChartActionLaunchRevision,
  scheduleChartActionLaunchCovered,
} from './chartActionLaunchController';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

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

  const chartSymbol = useUserPreferences((state) => state.chartSymbol);
  const chartTimeframe = useUserPreferences((state) => state.chartTimeframe);
  const [syncRevision, setSyncRevision] = useState(0);

  useEffect(() => {
    if (!isScreenFocused) return;
    const syncAndFetch = () => {
      const bound = bindWorkspaceTenantFromSession(captureActiveBrokerSession());
      setSyncRevision((n) => n + 1);
      if (bound) {
        void workspaceSyncClient
          .fetchSnapshot({ symbol: chartSymbol, timeframe: chartTimeframe })
          .catch(() => {});
      }
    };
    syncAndFetch();
    const unsubSync = workspaceSyncClient.subscribe(() => {
      setSyncRevision((n) => n + 1);
    });
    const unsubSession = subscribeActiveBrokerSession(() => {
      syncAndFetch();
    });
    return () => {
      unsubSync();
      unsubSession();
    };
  }, [isScreenFocused, chartSymbol, chartTimeframe]);

  const activeIndicators = useMemo(() => {
    void syncRevision;
    return workspaceSyncClient.getActiveIndicators({
      symbol: chartSymbol,
      timeframe: chartTimeframe,
    });
  }, [syncRevision, chartSymbol, chartTimeframe]);

  const customScripts = useMemo(() => {
    void syncRevision;
    const snap = workspaceSyncClient.getStateSnapshot();
    if (!snap) return [] as WorkspaceScript[];
    return snap.scripts.filter((sc) => sc.mode === 'indicator' && !sc.deleted_at);
  }, [syncRevision]);

  const handleEditActiveIndicator = useCallback((indicator: WorkspaceIndicator) => {
    router.push({
      pathname: '/chart/indicator-config',
      params: buildIndicatorConfigRouteParams(indicator),
    });
  }, []);

  const handleDeleteActiveIndicator = useCallback((instanceId: string) => {
    bindWorkspaceTenantFromSession(captureActiveBrokerSession());
    void workspaceSyncClient.deleteIndicator(instanceId).catch(() => {});
  }, []);

  const handleSelectCustomScript = useCallback((script: WorkspaceScript) => {
    const bound = bindWorkspaceTenantFromSession(captureActiveBrokerSession());
    if (bound) {
      void workspaceSyncClient
        .upsertIndicator({
          symbol: chartSymbol,
          timeframe: chartTimeframe,
          scopeMode: 'symbol_tf',
          scriptId: script.script_id,
          paneId: 'main',
          inputsJson: {},
          styleJson: {},
        })
        .catch(() => {});
    }
    safeRouterBack(router, '/(tabs)/chart');
  }, [chartSymbol, chartTimeframe]);

  // Opens the settings screen for the tapped indicator, passing its id.
  // Selecting built-in "Volumes" enables chart tick volumes directly instead of
  // opening a duplicate sub-pane.
  const handleSelectIndicator = useCallback((name: string) => {
    const id = INDICATOR_ID_BY_NAME[name];

    // The name has no matching indicator id (not built yet): do nothing.
    if (!id) return;
    if (id === 'volumes') {
      const prefs = useUserPreferences.getState();
      prefs.setChartDisplaySetting('showTickVolumes', true);
      prefs.setChartDisplaySetting('showRealVolumes', false);
      const bound = bindWorkspaceTenantFromSession(captureActiveBrokerSession());
      if (bound) {
        void ensureSingleVolumesIndicatorInstance(workspaceSyncClient, {
          symbol: prefs.chartSymbol,
          timeframe: prefs.chartTimeframe,
        }).catch(() => {});
      }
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
      activeIndicators={activeIndicators}
      customScripts={customScripts}
      onEditActiveIndicator={handleEditActiveIndicator}
      onDeleteActiveIndicator={handleDeleteActiveIndicator}
      onSelectCustomScript={handleSelectCustomScript}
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
const NAME_BY_INDICATOR_ID: Record<string, string> = Object.fromEntries(
  Object.entries(INDICATOR_ID_BY_NAME).map(([label, indicatorId]) => [indicatorId, label]),
);

function IndicatorsPage({
  displayOnly = false,
  onBack,
  onSelect,
  onLayout,
  activeIndicators = [],
  customScripts = [],
  onEditActiveIndicator,
  onDeleteActiveIndicator,
  onSelectCustomScript,
}: {
  displayOnly?: boolean;
  onBack: () => void;
  onSelect: (name: string) => void;
  onLayout?: () => void;
  activeIndicators?: readonly WorkspaceIndicator[];
  customScripts?: readonly WorkspaceScript[];
  onEditActiveIndicator?: (indicator: WorkspaceIndicator) => void;
  onDeleteActiveIndicator?: (instanceId: string) => void;
  onSelectCustomScript?: (script: WorkspaceScript) => void;
}) {
  // Translation, theme colors, dark mode, safe area insets, and the styles. useMemo remembers the
  // styles and only rebuilds them when the theme changes.
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const scriptNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const sc of customScripts) {
      map.set(sc.script_id, sc.name);
    }
    return map;
  }, [customScripts]);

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

      {/* The scrolling list of groups. */}
      <ScrollView
        pointerEvents={displayOnly ? 'none' : 'auto'}
        scrollEnabled={!displayOnly}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        contentContainerStyle={s.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {!displayOnly && activeIndicators.length > 0 ? (
          <View style={s.section}>
            <View style={s.sectionHeaderRow}>
              <Text style={s.sectionTitle}>{t('Active on Chart').toUpperCase()}</Text>
            </View>
            <View style={s.sectionDivider} />
            {activeIndicators.map((ind) => {
              const resolvedBuiltinId = ind.builtin_id
                ? (normalizeBuiltinIndicatorId(ind.builtin_id)?.canonicalId ?? ind.builtin_id)
                : '';
              const title = ind.script_id
                ? (scriptNameById.get(ind.script_id) ?? t('Custom Indicator'))
                : (resolvedBuiltinId ? t(NAME_BY_INDICATOR_ID[resolvedBuiltinId] ?? resolvedBuiltinId) : t('Indicator'));
              const scopeLabel = ind.scope_mode === 'symbol_all_tf' ? t('All timeframes') : ind.timeframe;
              return (
                <View key={ind.instance_id} style={s.activeRowWrap}>
                  <Pressable
                    onPress={() => onEditActiveIndicator?.(ind)}
                    style={({ pressed }) => [
                      s.activeRowMain,
                      pressed && s.itemRowPressed,
                    ]}
                  >
                    <Text style={s.itemText} numberOfLines={1}>{title}</Text>
                    <Text style={s.activeMetaText} numberOfLines={1}>
                      {`${ind.symbol} • ${scopeLabel} • ${ind.pane_id}`}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('Delete')}
                    hitSlop={10}
                    onPress={() => onDeleteActiveIndicator?.(ind.instance_id)}
                    style={({ pressed }) => [
                      s.deleteBtn,
                      pressed && s.itemRowPressed,
                    ]}
                  >
                    <Ionicons name="trash-outline" size={18} color={T.trading.sell.primary} />
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}

        {!displayOnly && customScripts.length > 0 ? (
          <View style={s.section}>
            <View style={s.sectionHeaderRow}>
              <Text style={s.sectionTitle}>{t('Custom Scripts').toUpperCase()}</Text>
            </View>
            <View style={s.sectionDivider} />
            {customScripts.map((script) => (
              <Pressable
                key={script.script_id}
                onPress={() => onSelectCustomScript?.(script)}
                style={({ pressed }) => [
                  s.itemRow,
                  pressed && s.itemRowPressed,
                ]}
              >
                <Text style={s.itemText} numberOfLines={1}>{script.name}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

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
                onPress={() => onSelect(item)}
                style={({ pressed }) => [
                  s.itemRow,
                  idx !== 0 && s.itemDivider,
                  pressed && s.itemRowPressed,
                ]}
              >
                {/* The indicator name in the user's language. */}
                <Text style={s.itemText}>{t(item)}</Text>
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

    // One indicator row, its pressed look, and its (empty) divider style.
    itemRow: {
      paddingHorizontal: 20,
      paddingVertical: 14,
    },

    itemRowPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)',
    },

    itemDivider: {
      borderTopWidth: 0,
    },

    // The indicator name text.
    itemText: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.regular,
    },

    activeRowWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingRight: 12,
    },

    activeRowMain: {
      flex: 1,
      paddingHorizontal: 20,
      paddingVertical: 12,
    },

    activeMetaText: {
      color: T.textMuted,
      fontSize: 12,
      marginTop: 2,
    },

    deleteBtn: {
      width: 36,
      height: 36,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
}
