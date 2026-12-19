// =============================================================================
// FILE: ConfigBody.tsx
//
// The main part of the indicator settings screen (like MT5's indicator settings). What the user
// sees, top to bottom:
// - a top bar: back arrow, the indicator name, and "Done";
// - Parameters: one row per setting (for example Period 14, Apply to Close). Number rows open a
//   small number box; choice rows open a list sheet; yes/no rows have a switch;
// - Style: one row per drawn line with a small preview of its color, width and dash style. A tap
//   opens the line style screen;
// - Levels (only for indicators that allow levels, such as RSI): one row per level line and an
//   "Add level" row. A tap opens the level screen;
// - Visualization: switches for "Show in data window" and "All timeframes", and (for indicators
//   with levels) a fixed minimum / maximum for the indicator's window.
// All values live in the temporary indicator edit store, which the line style and level screens
// share, so changes stay when the user moves between those screens. Pieces in order: store values,
// the number box state, the choice sheet state, saving a typed number, a fallback for the first
// frame, one function that draws a parameter row, then the screen layout, the number box pop-up
// and the choice sheet. Used only by the indicator config screen file.
// =============================================================================

// The app's fast-reacting button.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

// Icons, navigation, React state, native pieces, the bottom choice sheet, the screen frame, shared
// pop-up settings, the row/card building blocks of indicator screens, the temporary edit store, a
// helper that times taps, the indicator registry, and types.
/**
 * Inner body of IndicatorConfigScreen — renders parameter rows, style lines,
 * levels, and visualization controls. Extracted from the screen wrapper so
 * the screen file stays under the 500-line ceiling.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import {
  KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  INDICATORS_AVAILABLE,
} from '../../../config/indicatorAvailability';
import { useTranslation } from '../../../i18n/useTranslation';
import { safeRouterBack } from '../../../utils/navigation';
import { ActionSheet } from '../../../ui/components/ActionSheet';
import { Screen } from '../../../ui/components/Screen';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import {
  Card,
  LinePreview,
  Row,
  SectionHeader,
  Separator,
} from '../components/IndicatorConfigPrimitives';
import { useIndicatorEditState } from '../indicatorEditState';
import { runImmediateAction } from '../../../utils/actionLatency';
import {
  APPLY_TO_OPTIONS,
  getIndicatorMeta,
  IndicatorParam,
  MA_METHOD_OPTIONS,
} from '../indicatorRegistry';
import type { useTheme } from '../../../ui/theme/useTheme';
import type { IndicatorConfigStyles } from './styles';

/**
 * The body of the indicator settings screen. metaId is the indicator's id; styles, colors, dark
 * mode and safe-area sizes come from the screen file; onCancel discards changes on Back, and
 * onDone saves/applies changes on Done.
 */
export function ConfigBody({
  metaId,
  styles,
  isDark,
  insets,
  T,
  onDone,
  onCancel,
}: {
  metaId: string;
  styles: IndicatorConfigStyles;
  isDark: boolean;
  insets: ReturnType<typeof useSafeAreaInsets>;
  T: ReturnType<typeof useTheme>;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();

  // Read the indicator being edited and its current values, lines, levels and visualization
  // options from the temporary edit store, plus the functions that change them.
  const meta = useIndicatorEditState((s) => s.meta);
  const values = useIndicatorEditState((s) => s.values);
  const styleLines = useIndicatorEditState((s) => s.styleLines);
  const levels = useIndicatorEditState((s) => s.levels);
  const viz = useIndicatorEditState((s) => s.visualization);
  const setValue = useIndicatorEditState((s) => s.setValue);
  const addLevel = useIndicatorEditState((s) => s.addLevel);
  const setVisualization = useIndicatorEditState((s) => s.setVisualization);
  const clear = useIndicatorEditState((s) => s.clear);

  const handleCancel = () => {
    if (onCancel) {
      onCancel();
      return;
    }
    clear();
    safeRouterBack(router, '/chart/indicators');
  };

  // useState = a value the screen remembers; changing it redraws the screen. Here: the number
  // being typed in the number box (which setting, its label, the typed text, its decimals, and
  // whether it is a parameter or the fixed minimum / maximum). null = box closed.
  const [numberEdit, setNumberEdit] = useState<{
    key: string;
    label: string;
    value: string;
    decimals?: number;
    target: 'param' | 'fixedMin' | 'fixedMax';
  } | null>(null);

  // The open choice sheet: its title, its choices and what to do with the picked one. null =
  // closed.
  const [selectSheet, setSelectSheet] = useState<{
    title: string;
    options: Array<{ value: string; label: string }>;
    onPick: (v: string) => void;
  } | null>(null);

  // Saves the number typed in the number box, then closes the box.
  const commitNumber = () => {
    if (!INDICATORS_AVAILABLE) {
      setNumberEdit(null);
      return;
    }

    // The box is not open: nothing to save.
    if (!numberEdit) return;

    // Read the text as a number. Text that is not a number is ignored (the old value stays).
    const parsed = Number(numberEdit.value);
    if (Number.isFinite(parsed)) {
      // An indicator parameter: keep it inside the parameter's allowed range before saving.
      if (numberEdit.target === 'param') {
        const paramDef = (meta ?? getIndicatorMeta(metaId))?.parameters.find((p) => p.key === numberEdit.key);
        let nextVal = parsed;
        if (paramDef?.kind === 'number') {
          if (paramDef.min !== undefined) nextVal = Math.max(paramDef.min, nextVal);
          if (paramDef.max !== undefined) nextVal = Math.min(paramDef.max, nextVal);
        }

        setValue(numberEdit.key, nextVal);

      // The fixed minimum or fixed maximum of the indicator window.
      } else if (numberEdit.target === 'fixedMin') {
        setVisualization({ fixedMin: parsed });
      } else if (numberEdit.target === 'fixedMax') {
        setVisualization({ fixedMax: parsed });
      }
    }

    setNumberEdit(null);
  };

  // On the very first frame the store may not hold this indicator yet; read it from the registry.
  // Guard: before initialize fires, meta in store may be null. Fall back to registry meta.
  const fallbackMeta = !meta || meta.id !== metaId ? getIndicatorMeta(metaId) : meta;

  // Unknown indicator: draw nothing.
  if (!fallbackMeta) return null;

  // Use the store's values once it holds this indicator. Before that, show the registry's default
  // lines, no levels and the default parameter values, so the screen does not flicker.
  // Use store data when ready; otherwise render nothing to avoid flicker.
  const usingStore = meta && meta.id === metaId;
  const displayLines = usingStore ? styleLines : fallbackMeta.styles;
  const displayLevels = usingStore ? levels : [];
  const displayValues = usingStore ? values : (() => {
    const v: Record<string, number | string | boolean> = {};
    for (const p of fallbackMeta.parameters) v[p.key] = p.default;
    return v;
  })();

  // Draws one parameter row; the kind of parameter decides how it looks and what a tap does.
  const renderParamRow = (param: IndicatorParam) => {
    const current = displayValues[param.key];
    switch (param.kind) {
      // Number parameter: show the value (with fixed decimals when the parameter has them). A tap
      // opens the number box.
      case 'number': {
        const display =
          typeof current === 'number'
            ? param.decimals !== undefined
              ? current.toFixed(param.decimals)
              : String(current)
            : String(current);

        // Row with the setting name on the left and the value on the right.
        return (
          <Row
            label={t(param.label)}
            rightText={display}

            // A tap opens the number box with the shown value, remembering which setting it is
            // for.
            onPress={() => {
              if (!INDICATORS_AVAILABLE) return;
              setNumberEdit({
                key: param.key,
                label: t(param.label),
                value: display,
                decimals: param.decimals,
                target: 'param',
              });
            }}
            T={T}
            isDark={isDark}
          />
        );
      }

      // Choice parameter: "Apply to" (which price to use), "MA method" (kind of moving average) or
      // an indicator's own list. Show the chosen label; a tap opens the choice sheet.
      case 'applyTo':
      case 'maMethod':
      case 'select': {
        // Pick the list of choices for this kind of parameter.
        const options =
          param.kind === 'applyTo'
            ? APPLY_TO_OPTIONS
            : param.kind === 'maMethod'
              ? MA_METHOD_OPTIONS
              : param.options;

        // The choice that matches the current value (its label is shown on the right).
        const currentOption = options.find((o) => o.value === current);

        return (
          <Row
            label={t(param.label)}
            rightText={currentOption ? t(currentOption.label) : String(current)}
            onPress={() => {
              if (!INDICATORS_AVAILABLE) return;
              // Open the sheet at once; the helper also records if the tap was slow.
              runImmediateAction('chart.indicatorConfig.selectSheet.open', () =>
                setSelectSheet({
                  title: t(param.label),
                  options: options.map((opt) => ({ value: opt.value, label: t(opt.label) })),
                  onPick: (v) => {
                    if (!INDICATORS_AVAILABLE) return;
                    setValue(param.key, v);
                  },
                }),
              );
            }}
            T={T}
            isDark={isDark}
          />
        );
      }

      // Yes/no parameter: a switch on the right, no arrow.
      case 'boolean': {
        return (
          // Row with the setting name and a switch.
          <View style={styles.rowWrap}>
            <Row
              label={t(param.label)}
              rightNode={
                // The switch saves the new yes/no value at once. Its "on" color is the theme's buy
                // color.
                <Switch
                  value={!!current}
                  disabled={!INDICATORS_AVAILABLE}
                  onValueChange={(v) => {
                    if (!INDICATORS_AVAILABLE) return;
                    setValue(param.key, v);
                  }}
                  trackColor={{ false: isDark ? '#3F4B5C' : '#D1D5DB', true: T.trading.buy.primary }}
                  thumbColor="#FFFFFF"
                />
              }
              T={T}
              isDark={isDark}
              showChevron={false}
            />
          </View>
        );
      }
    }
  };

  // The screen layout.
  return (
    <Screen style={styles.screen}>
      {/* Moves the content up when the keyboard opens (on iPhone). */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        {/* Top bar, placed below the phone's status bar area. */}
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
          {/* Back arrow: cancels and returns without applying changes. */}
          <Pressable
            onPress={handleCancel}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
            accessibilityRole="button"
            accessibilityLabel={t('Back')}
          >
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          {/* The indicator's full name, centered, on one line. */}
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle} numberOfLines={1}>{t(fallbackMeta.name)}</Text>
          </View>

          {/* "Done" button on the right. */}
          <Pressable onPress={onDone} hitSlop={16} style={styles.headerDoneBtn}>
            <Text style={styles.headerDoneText}>{t('Done')}</Text>
          </Pressable>
        </View>

        {/* The scrolling list of sections. Taps work even while the keyboard is open. */}
        <ScrollView
          canCancelContentTouches={Platform.OS === 'ios'}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
        >
          {/* Parameters section, only when the indicator has parameters. A thin line separates
              rows. */}
          {fallbackMeta.parameters.length > 0 && (
            <>
              <SectionHeader title={t('Parameters')} isDark={isDark} />
              <Card isDark={isDark}>
                {fallbackMeta.parameters.map((param, idx) => (
                  <View key={param.key}>
                    {renderParamRow(param)}
                    {idx < fallbackMeta.parameters.length - 1 && <Separator isDark={isDark} />}
                  </View>
                ))}
              </Card>
            </>
          )}

          {/* Style section: one row per drawn line. */}
          <SectionHeader title={t('Style')} isDark={isDark} />
          <Card isDark={isDark}>
            {displayLines.map((line, idx) => (
              <View key={line.key}>
                {/* Line name with a small preview of the line. A tap opens the line style screen
                    for this line. */}
                <Row
                  label={t(line.name)}
                  rightNode={<LinePreview color={line.color} style={line.style} width={line.width} />}

                  // Open the line style screen and tell it which line to edit (guarded when locked).
                  onPress={() => {
                    if (!INDICATORS_AVAILABLE) return;
                    router.push({
                      pathname: '/chart/indicator-line-style',
                      params: { lineKey: line.key },
                    });
                  }}
                  T={T}
                  isDark={isDark}
                />
                {idx < displayLines.length - 1 && <Separator isDark={isDark} />}
              </View>
            ))}
          </Card>

          {/* Levels section, only for indicators that support level lines. */}
          {fallbackMeta.levelsEnabled && (
            <>
              <SectionHeader title={t('Levels')} isDark={isDark} />
              <Card isDark={isDark}>
                {displayLevels.map((lvl, idx) => (
                  <View key={lvl.id}>
                    {/* Level value with a preview of its line. A tap opens the level screen for
                        this level. */}
                    <Row
                      label={String(lvl.value)}
                      rightNode={<LinePreview color={lvl.color} style={lvl.style} width={lvl.width} />}

                      // Open the level screen and tell it which level to edit (guarded when locked).
                      onPress={() => {
                        if (!INDICATORS_AVAILABLE) return;
                        router.push({
                          pathname: '/chart/indicator-level',
                          params: { levelId: lvl.id },
                        });
                      }}
                      T={T}
                      isDark={isDark}
                    />
                    {idx < displayLevels.length - 1 && <Separator isDark={isDark} />}
                  </View>
                ))}

                {/* A line above "Add level" when there are levels. */}
                {displayLevels.length > 0 && <Separator isDark={isDark} />}

                {/* "Add level" row: adds a new level to the store and opens it in the level screen. */}
                <Pressable
                  disabled={!INDICATORS_AVAILABLE}
                  // A light highlight while the finger is on the row.
                  style={({ pressed }) => [
                    styles.addRow,
                    pressed && { backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)' },
                  ]}

                  // Add a new level to the store (it returns the new level's id) and open it right
                  // away.
                  onPress={() => {
                    if (!INDICATORS_AVAILABLE) return;
                    const id = addLevel();
                    router.push({
                      pathname: '/chart/indicator-level',
                      params: { levelId: id },
                    });
                  }}
                >
                  {/* Plus icon and "Add level" text in the theme's buy color. */}
                  <Ionicons name="add" size={20} color={T.trading.buy.primary} />
                  <Text style={[styles.addRowText, { color: T.trading.buy.primary }]}>{t('Add level')}</Text>
                </Pressable>
              </Card>
            </>
          )}

          {/* Visualization section. */}
          <SectionHeader title={t('Visualization')} isDark={isDark} />
          <Card isDark={isDark}>
            {/* "Show in data window" switch. */}
            <Row
              label={t('Show in data window')}
              rightNode={
                // Each visualization switch saves its new value at once in the store.
                <Switch
                  value={viz.showInDataWindow}
                  disabled={!INDICATORS_AVAILABLE}
                  onValueChange={(v) => {
                    if (!INDICATORS_AVAILABLE) return;
                    setVisualization({ showInDataWindow: v });
                  }}
                  trackColor={{ false: isDark ? '#3F4B5C' : '#D1D5DB', true: T.trading.buy.primary }}
                  thumbColor="#FFFFFF"
                />
              }
              T={T}
              isDark={isDark}
              showChevron={false}
            />
            <Separator isDark={isDark} />

            {/* "All timeframes" switch. */}
            <Row
              label={t('All timeframes')}
              rightNode={
                <Switch
                  value={viz.allTimeframes}
                  disabled={!INDICATORS_AVAILABLE}
                  onValueChange={(v) => {
                    if (!INDICATORS_AVAILABLE) return;
                    setVisualization({ allTimeframes: v });
                  }}
                  trackColor={{ false: isDark ? '#3F4B5C' : '#D1D5DB', true: T.trading.buy.primary }}
                  thumbColor="#FFFFFF"
                />
              }
              T={T}
              isDark={isDark}
              showChevron={false}
            />

            {/* Fixed minimum / maximum, only for indicators with levels (those drawn in their own
                window). */}
            {fallbackMeta.levelsEnabled && (
              <>
                <Separator isDark={isDark} />

                {/* "Fixed minimum" switch. When on, a "Minimum" row appears below; a tap opens the
                    number box. */}
                <Row
                  label={t('Fixed minimum')}
                  rightNode={
                    // Turn the fixed minimum on or off.
                    <Switch
                      value={viz.fixedMinEnabled}
                      disabled={!INDICATORS_AVAILABLE}
                      onValueChange={(v) => {
                        if (!INDICATORS_AVAILABLE) return;
                        setVisualization({ fixedMinEnabled: v });
                      }}
                      trackColor={{ false: isDark ? '#3F4B5C' : '#D1D5DB', true: T.trading.buy.primary }}
                      thumbColor="#FFFFFF"
                    />
                  }
                  T={T}
                  isDark={isDark}
                  showChevron={false}
                />

                {/* Only while the fixed minimum is on: the row with its value. */}
                {viz.fixedMinEnabled && (
                  <>
                    <Separator isDark={isDark} />

                    {/* Shows the minimum; a tap opens the number box for it. */}
                    <Row
                      label={t('Minimum')}
                      rightText={String(viz.fixedMin)}
                      onPress={() => {
                        if (!INDICATORS_AVAILABLE) return;
                        setNumberEdit({
                          key: 'fixedMin',
                          label: t('Minimum'),
                          value: String(viz.fixedMin),
                          target: 'fixedMin',
                        });
                      }}
                      T={T}
                      isDark={isDark}
                    />
                  </>
                )}
                <Separator isDark={isDark} />

                {/* "Fixed maximum" switch. When on, a "Maximum" row appears below; a tap opens the
                    number box. */}
                <Row
                  label={t('Fixed maximum')}
                  rightNode={
                    // Turn the fixed maximum on or off.
                    <Switch
                      value={viz.fixedMaxEnabled}
                      disabled={!INDICATORS_AVAILABLE}
                      onValueChange={(v) => {
                        if (!INDICATORS_AVAILABLE) return;
                        setVisualization({ fixedMaxEnabled: v });
                      }}
                      trackColor={{ false: isDark ? '#3F4B5C' : '#D1D5DB', true: T.trading.buy.primary }}
                      thumbColor="#FFFFFF"
                    />
                  }
                  T={T}
                  isDark={isDark}
                  showChevron={false}
                />

                {/* Only while the fixed maximum is on: the row with its value. */}
                {viz.fixedMaxEnabled && (
                  <>
                    <Separator isDark={isDark} />

                    {/* Shows the maximum; a tap opens the number box for it. */}
                    <Row
                      label={t('Maximum')}
                      rightText={String(viz.fixedMax)}
                      onPress={() => {
                        if (!INDICATORS_AVAILABLE) return;
                        setNumberEdit({
                          key: 'fixedMax',
                          label: t('Maximum'),
                          value: String(viz.fixedMax),
                          target: 'fixedMax',
                        });
                      }}
                      T={T}
                      isDark={isDark}
                    />
                  </>
                )}
              </>
            )}
          </Card>

          {/* Empty space at the end of the list. */}
          <View style={{ height: 24 }} />
        </ScrollView>
      </KeyboardAvoidingView>

      {/* The number box pop-up. Mounted only while a number is being edited; the Android back button
          closes it without saving. */}
      {numberEdit !== null ? (
      <Modal
        visible
        transparent
        animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
        {...OVERLAY_MODAL_PROPS}
        onRequestClose={() => setNumberEdit(null)}
      >
        <View style={[styles.modalBackdrop, { padding: 0 }]}>
          {/* Dark background: a tap outside the card closes the box without saving. */}
          <Pressable style={StyleSheet.absoluteFillObject} onPress={() => setNumberEdit(null)} />
          <KeyboardAvoidingView
            behavior="padding"
            enabled
            pointerEvents="box-none"
            style={{ flex: 1, width: '100%' }}
          >
            <View
              pointerEvents="box-none"
              style={{
                flex: 1,
                alignItems: 'center',
                justifyContent: 'center',
                paddingTop: Math.max(insets.top, 20),
                paddingBottom: Math.max(insets.bottom, 20),
                paddingLeft: Math.max(insets.left, 20),
                paddingRight: Math.max(insets.right, 20),
              }}
            >
              {/* The card. Taps on it do not reach the background, so they do not close the box. */}
              <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>
                <Text style={styles.modalTitle}>{numberEdit?.label}</Text>

                {/* Number field with a decimal keyboard. It opens focused with the text selected; the
                    keyboard's done key saves. */}
                <TextInput
                  style={styles.modalInput}
                  value={numberEdit?.value ?? ''}

                  // Keep the typed text in the number box state as the user types.
                  onChangeText={(text) =>
                    setNumberEdit((prev) => (prev ? { ...prev, value: text } : prev))
                  }
                  keyboardType="decimal-pad"
                  autoFocus
                  selectTextOnFocus
                  onSubmitEditing={commitNumber}
                  returnKeyType="done"
                  placeholderTextColor={isDark ? '#475569' : '#94A3B8'}
                />

                {/* Cancel (close without saving) and OK (save). */}
                <View style={styles.modalActions}>
                  <Pressable style={styles.modalBtn} onPress={() => setNumberEdit(null)}>
                    <Text style={styles.modalBtnText}>{t('Cancel')}</Text>
                  </Pressable>
                  <Pressable style={[styles.modalBtn, styles.modalBtnPrimary]} onPress={commitNumber}>
                    <Text style={[styles.modalBtnText, styles.modalBtnTextPrimary]}>{t('OK')}</Text>
                  </Pressable>
                </View>
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
      ) : null}

      {/* The choice sheet for list parameters. Picking a row saves the value and closes the sheet. */}
      <ActionSheet
        visible={selectSheet !== null}
        title={selectSheet?.title}
        onClose={() => setSelectSheet(null)}
        detent="adaptive"
        instantOpen

        // One sheet row per choice.
        actions={(selectSheet?.options ?? []).map((opt) => ({
          label: opt.label,
          onPress: () => {
            selectSheet?.onPick(opt.value);
            setSelectSheet(null);
          },
        }))}
      />
    </Screen>
  );
}
