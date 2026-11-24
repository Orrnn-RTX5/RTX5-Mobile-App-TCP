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
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../../ui/components/Screen';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTranslation } from '../../../i18n/useTranslation';
import { useTheme } from '../../../ui/theme/useTheme';
import { useUserPreferences } from '../../../state/userPreferences';
import { captureActiveBrokerSession } from '../../../state/activeBrokerSession';
import {
  bindWorkspaceTenantFromSession,
  buildIndicatorSyncInputFromEditState,
  workspaceSyncClient,
} from '../../../services/workspaceSyncClient';
import { safeRouterBack } from '../../../utils/navigation';
import {
  buildHydratedIndicatorEditSnapshot,
  normalizeBuiltinIndicatorId,
} from '../chartSyncedIndicators';
import { useIndicatorEditState } from '../indicatorEditState';
import { getIndicatorMeta } from '../indicatorRegistry';
import { ConfigBody } from './ConfigBody';
import { makeIndicatorConfigStyles } from './styles';

let lastHydratedSyncTargetKey: string | null = null;

/**
 * The indicator settings screen. Reads the indicator id from the screen address.
 */
export function IndicatorConfigScreen() {
  // The indicator id (and optional synced instanceId/scriptId) passed by the Indicators list.
  const { id, instanceId, scriptId } = useLocalSearchParams<{
    id?: string;
    instanceId?: string;
    scriptId?: string;
  }>();
  const chartSymbol = useUserPreferences((state) => state.chartSymbol);
  const chartTimeframe = useUserPreferences((state) => state.chartTimeframe);

  // Translation, theme colors, dark mode and the phone's safe-area sizes.
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  const trimmedInstanceId = typeof instanceId === 'string' ? instanceId.trim() : '';
  const existingInstance = useMemo(() => {
    if (!trimmedInstanceId) return null;
    bindWorkspaceTenantFromSession(captureActiveBrokerSession());
    const normalizedTarget = trimmedInstanceId.toLowerCase();
    const snap = workspaceSyncClient.getStateSnapshot();
    if (snap) {
      const fromSnap = snap.indicators.find(
        (item) => !item.deleted_at && item.instance_id.toLowerCase() === normalizedTarget,
      );
      if (fromSnap) return fromSnap;
    }
    return (
      workspaceSyncClient
        .getActiveIndicators()
        .find((item) => item.instance_id.toLowerCase() === normalizedTarget) ?? null
    );
  }, [trimmedInstanceId]);

  const rawBuiltinId = useMemo(() => {
    if (typeof id === 'string' && id.trim()) return id.trim();
    if (typeof existingInstance?.builtin_id === 'string' && existingInstance.builtin_id.trim()) {
      return existingInstance.builtin_id.trim();
    }
    return '';
  }, [existingInstance?.builtin_id, id]);

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the indicator's description from the registry (supporting desktop/web aliases).
  const meta = useMemo(() => {
    if (!rawBuiltinId) return null;
    const direct = getIndicatorMeta(rawBuiltinId);
    if (direct) return direct;
    const aliased = normalizeBuiltinIndicatorId(rawBuiltinId);
    return aliased ? getIndicatorMeta(aliased.canonicalId) : null;
  }, [rawBuiltinId]);

  const resolvedScriptId = useMemo(() => {
    if (typeof scriptId === 'string' && scriptId.trim()) return scriptId.trim();
    if (typeof existingInstance?.script_id === 'string' && existingInstance.script_id.trim()) {
      return existingInstance.script_id.trim();
    }
    return '';
  }, [existingInstance?.script_id, scriptId]);

  const matchedScript = useMemo(() => {
    if (!resolvedScriptId) return null;
    const snap = workspaceSyncClient.getStateSnapshot();
    return snap?.scripts.find((sc) => sc.script_id === resolvedScriptId && !sc.deleted_at) ?? null;
  }, [resolvedScriptId]);

  const [customAllTimeframes, setCustomAllTimeframes] = useState(
    () => existingInstance?.scope_mode === 'symbol_all_tf',
  );
  useEffect(() => {
    if (existingInstance) {
      setCustomAllTimeframes(existingInstance.scope_mode === 'symbol_all_tf');
    }
  }, [existingInstance]);

  // From the temporary edit store: the function that loads an indicator, the function that empties
  // the store, and the indicator that is loaded now.
  const initialize = useIndicatorEditState((s) => s.initialize);
  const clear = useIndicatorEditState((s) => s.clear);
  const editMeta = useIndicatorEditState((s) => s.meta);

  const hydrationTargetKey = meta ? `${meta.id}::${trimmedInstanceId}` : '';

  // Load or hydrate the edit store when opening an indicator/instance, while keeping
  // edits intact when returning from Line Style / Levels sub-screens for the same instance.
  useEffect(() => {
    if (!meta) return;
    if (editMeta?.id === meta.id && lastHydratedSyncTargetKey === hydrationTargetKey) {
      return;
    }
    lastHydratedSyncTargetKey = hydrationTargetKey;
    if (existingInstance) {
      const hydrated = buildHydratedIndicatorEditSnapshot(
        meta,
        existingInstance,
        rawBuiltinId,
        T.textMuted,
      );
      useIndicatorEditState.setState({
        meta,
        values: hydrated.values,
        styleLines: hydrated.styleLines,
        levels: hydrated.levels,
        visualization: hydrated.visualization,
      });
    } else {
      initialize(meta);
    }
  }, [T.textMuted, editMeta?.id, existingInstance, hydrationTargetKey, initialize, meta, rawBuiltinId]);

  // Build the styles from the theme; rebuilt only when the theme changes.
  const bgColor = T.bg;
  const styles = useMemo(() => makeIndicatorConfigStyles(bgColor, isDark, T), [bgColor, isDark, T]);

  const deleteFooter = trimmedInstanceId ? (
    <View
      style={{
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: Math.max(insets.bottom, 12),
        borderTopWidth: 1,
        borderTopColor: T.borderSubtle,
        backgroundColor: T.bg,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          bindWorkspaceTenantFromSession(captureActiveBrokerSession());
          void workspaceSyncClient
            .deleteIndicator(trimmedInstanceId, {
              baseEntityRev: existingInstance?.entity_rev,
            })
            .catch(() => {});
          lastHydratedSyncTargetKey = null;
          clear();
          safeRouterBack(router, '/(tabs)/chart');
        }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingVertical: 12,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: T.trading.sell.primary,
        }}
      >
        <Ionicons name="trash-outline" size={18} color={T.trading.sell.primary} />
        <Text style={{ color: T.trading.sell.primary, fontSize: 15, fontWeight: '600' }}>
          {t('Delete')}
        </Text>
      </Pressable>
    </View>
  ) : null;

  // Custom `.rx5` script indicator instance (`script_id` without a builtin registry entry):
  // display its title, scope, pane metadata, timeframe scope toggle, Done & Delete actions.
  if (!meta && resolvedScriptId) {
    const rawStyleObj =
      existingInstance?.style_json && typeof existingInstance.style_json === 'object'
        ? (existingInstance.style_json as Record<string, unknown>)
        : null;
    const customTitle =
      matchedScript?.name ||
      (rawStyleObj && typeof rawStyleObj.title === 'string' && rawStyleObj.title.trim()) ||
      t('Custom Indicator');
    const customSymbol = existingInstance?.symbol || chartSymbol;
    const customPane = existingInstance?.pane_id || 'main';
    const customTimeframeLabel = customAllTimeframes
      ? t('All timeframes')
      : existingInstance?.timeframe || chartTimeframe;

    return (
      <Screen style={styles.screen}>
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
          <Pressable
            onPress={() => safeRouterBack(router, '/chart/indicators')}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle} numberOfLines={1}>{customTitle}</Text>
          </View>

          <Pressable
            onPress={() => {
              const boundTenant = bindWorkspaceTenantFromSession(captureActiveBrokerSession());
              if (boundTenant) {
                const targetTf = customAllTimeframes
                  ? '*'
                  : existingInstance?.timeframe && existingInstance.timeframe !== '*'
                    ? existingInstance.timeframe
                    : chartTimeframe;
                void workspaceSyncClient
                  .upsertIndicator({
                    instanceId: trimmedInstanceId || undefined,
                    symbol: customSymbol,
                    timeframe: targetTf,
                    scopeMode: customAllTimeframes ? 'symbol_all_tf' : 'symbol_tf',
                    scriptId: resolvedScriptId,
                    paneId: customPane,
                    inputsJson: existingInstance?.inputs_json ?? {},
                    styleJson: existingInstance?.style_json ?? {},
                    visible: existingInstance?.visible ?? true,
                    zOrder: existingInstance?.z_order ?? 0,
                    ...(typeof existingInstance?.entity_rev === 'number'
                      ? { baseEntityRev: existingInstance.entity_rev }
                      : {}),
                  })
                  .catch(() => {});
              }
              lastHydratedSyncTargetKey = null;
              clear();
              safeRouterBack(router, '/(tabs)/chart');
            }}
            style={styles.headerDoneBtn}
          >
            <Text style={styles.headerDoneText}>{t('Done')}</Text>
          </Pressable>
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
        >
          <View style={[styles.addRow, { justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: T.borderSubtle }]}>
            <Text style={[styles.addRowText, { color: T.textSub }]}>{t('Symbol')}</Text>
            <Text style={[styles.addRowText, { color: T.text }]}>{customSymbol}</Text>
          </View>
          <View style={[styles.addRow, { justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: T.borderSubtle }]}>
            <Text style={[styles.addRowText, { color: T.textSub }]}>{t('Timeframe')}</Text>
            <Text style={[styles.addRowText, { color: T.text }]}>{customTimeframeLabel}</Text>
          </View>
          <View style={[styles.addRow, { justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: T.borderSubtle }]}>
            <Text style={[styles.addRowText, { color: T.textSub }]}>{t('Pane')}</Text>
            <Text style={[styles.addRowText, { color: T.text }]}>{customPane}</Text>
          </View>
          <View style={[styles.addRow, { justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: T.borderSubtle }]}>
            <Text style={[styles.addRowText, { color: T.text }]}>{t('Show on all timeframes')}</Text>
            <Switch
              value={customAllTimeframes}
              onValueChange={setCustomAllTimeframes}
              trackColor={{ false: T.border, true: T.accent }}
            />
          </View>
        </ScrollView>

        {deleteFooter}
      </Screen>
    );
  }

  // Unknown indicator id (for example an old link): still allow Back and Delete when an instanceId is present.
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
        <View style={{ flex: 1 }} />
        {deleteFooter}
      </Screen>
    );
  }

  // Known indicator: show the full settings body.
  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ConfigBody
        metaId={meta.id}
        styles={styles}
        isDark={isDark}
        insets={insets}
        T={T}

        // Done / back: enable built-in chart volume for `'volumes'`, persist
        // `chart_indicator_instances` to workspaceSyncClient, clear edit store, and return.
        onDone={() => {
          if (meta.id === 'volumes') {
            const prefs = useUserPreferences.getState();
            prefs.setChartDisplaySetting('showTickVolumes', true);
            prefs.setChartDisplaySetting('showRealVolumes', false);
          }
          const editState = useIndicatorEditState.getState();
          const boundTenant = bindWorkspaceTenantFromSession(captureActiveBrokerSession());
          if (boundTenant) {
            void workspaceSyncClient
              .upsertIndicator(
                buildIndicatorSyncInputFromEditState({
                  metaId: meta.id,
                  symbol: chartSymbol,
                  timeframe: chartTimeframe,
                  instanceId: trimmedInstanceId || undefined,
                  scriptId: resolvedScriptId || undefined,
                  values: editState.values,
                  styleLines: editState.styleLines,
                  levels: editState.levels,
                  visualization: editState.visualization,
                  existing: existingInstance,
                }),
              )
              .catch(() => {});
          }
          lastHydratedSyncTargetKey = null;
          clear();
          safeRouterBack(router, '/(tabs)/chart');
        }}
      />
      {deleteFooter}
    </View>
  );
}
