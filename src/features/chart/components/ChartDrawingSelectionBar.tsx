import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import type { PersistedChartDrawing } from '../drawingPersistence';
import { DRAWING_TOOL_META } from '../ObjectsScreen/drawingMeta';
import {
  DRAWING_STYLE_COLOR_SWATCHES,
  DRAWING_STYLE_EXTEND_MODE_OPTIONS,
  DRAWING_STYLE_LINE_STYLE_OPTIONS,
  applyDrawingStylePatch,
  getDrawingStyleEditorValues,
  type DrawingStyleExtendMode,
  type DrawingStyleLineStyle,
} from '../ObjectsScreen/drawingStyleEditor';
import {
  applyPositionPlanPatch,
  drawingSupportsPositionPlanEditor,
  formatPositionPlanNumber,
  formatPositionPlanRiskReward,
  getPositionPlanEditorValues,
  parsePositionPlanNumber,
  parsePositionPlanRiskPercent,
  resetPositionPlan,
} from '../ObjectsScreen/positionPlanEditor';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

export type ChartDrawingSelectionPanel = 'none' | 'position' | 'color' | 'style';

export type ChartDrawingSelectionBarProps = {
  drawing: PersistedChartDrawing | null;
  isDark: boolean;
  accentColor: string;
  buyColor: string;
  sellColor: string;
  displayDecimals: number;
  tickSize: number;
  bottomOffset: number;
  horizontalInset?: number;
  requestedPanel?: ChartDrawingSelectionPanel;
  requestedPanelVersion?: number;
  onUpdateDrawing: (drawingId: string, updated: PersistedChartDrawing) => void;
  onEditText?: (drawing: PersistedChartDrawing) => void;
  onDuplicate: () => void;
  onToggleLock: () => void;
  onHide: () => void;
  onDelete: () => void;
  onDeselect: () => void;
};

const LINE_WIDTH_PRESETS = [1, 2, 3, 4, 6] as const;
const OPACITY_PRESETS: Array<{ label: string; value: number }> = [
  { label: '25%', value: 0.25 },
  { label: '50%', value: 0.5 },
  { label: '75%', value: 0.75 },
  { label: '100%', value: 1 },
];

const TEXT_EDITABLE_KINDS = new Set(['text', 'textLevel', 'smiley']);

function formatSignedPriceStep(value: number, step: number, decimals: number) {
  const safeDecimals = Math.max(0, Math.min(6, Math.round(decimals)));
  const factor = 10 ** safeDecimals;
  return Math.max(0.00001, Math.round((value + step) * factor) / factor);
}

/**
 * Compact floating in-chart editor bar shown on both Android and iOS whenever a
 * drawing object is selected. Allows instant editing of Position Plan levels
 * (Entry, TP, SL, Risk %, Account Size) for Long/Short Position drawings, plus
 * color, stroke width, line style, opacity, extend mode, text, duplicate, lock,
 * hide, delete, and deselect without leaving the chart.
 */
export const ChartDrawingSelectionBar = memo(function ChartDrawingSelectionBar({
  drawing,
  isDark,
  accentColor,
  buyColor,
  sellColor,
  displayDecimals,
  tickSize,
  bottomOffset,
  horizontalInset = 10,
  requestedPanel,
  requestedPanelVersion,
  onUpdateDrawing,
  onEditText,
  onDuplicate,
  onToggleLock,
  onHide,
  onDelete,
  onDeselect,
}: ChartDrawingSelectionBarProps) {
  const [activePanel, setActivePanel] = useState<ChartDrawingSelectionPanel>('none');
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [entryDraft, setEntryDraft] = useState('');
  const [tpDraft, setTpDraft] = useState('');
  const [slDraft, setSlDraft] = useState('');
  const [riskDraft, setRiskDraft] = useState('');
  const [accountDraft, setAccountDraft] = useState('');

  const drawingId = drawing?.id ?? null;
  const isPositionDrawing = drawing ? drawingSupportsPositionPlanEditor(drawing.kind) : false;
  const isTextEditable = drawing ? TEXT_EDITABLE_KINDS.has(drawing.kind) : false;
  const isLocked = drawing?.locked === true;

  const styleValues = useMemo(
    () => (drawing ? getDrawingStyleEditorValues(drawing) : null),
    [drawing],
  );
  const positionValues = useMemo(
    () => (drawing ? getPositionPlanEditorValues(drawing) : null),
    [drawing],
  );

  // Close open sub-panel when switching to a different drawing or clearing selection.
  useEffect(() => {
    setActivePanel('none');
    setFocusedField(null);
  }, [drawingId]);

  // Honor external request to open a specific sub-panel (e.g. from "Edit Properties" in action sheet).
  useEffect(() => {
    if (!drawingId || !requestedPanel || requestedPanel === 'none') {
      return;
    }
    if (requestedPanel === 'position' && !isPositionDrawing) {
      setActivePanel('style');
      return;
    }
    setActivePanel(requestedPanel);
  }, [drawingId, isPositionDrawing, requestedPanel, requestedPanelVersion]);

  // Keep draft inputs in sync with live handle drags on the chart when not actively typing.
  useEffect(() => {
    if (!positionValues) {
      return;
    }
    const maxDecimals = Math.max(0, Math.min(5, displayDecimals || 5));
    if (focusedField !== 'entry') {
      setEntryDraft(formatPositionPlanNumber(positionValues.entryPrice, maxDecimals));
    }
    if (focusedField !== 'tp') {
      setTpDraft(formatPositionPlanNumber(positionValues.targetPrice, maxDecimals));
    }
    if (focusedField !== 'sl') {
      setSlDraft(formatPositionPlanNumber(positionValues.stopPrice, maxDecimals));
    }
    if (focusedField !== 'risk') {
      setRiskDraft(formatPositionPlanNumber(positionValues.riskPercent, 2));
    }
    if (focusedField !== 'account') {
      setAccountDraft(
        positionValues.accountSize !== null
          ? formatPositionPlanNumber(positionValues.accountSize, 2)
          : '',
      );
    }
  }, [displayDecimals, focusedField, positionValues]);

  const effectivePriceStep = useMemo(() => {
    if (Number.isFinite(tickSize) && tickSize > 0) {
      return tickSize * 10;
    }
    const safeDecimals = Math.max(0, Math.min(5, Math.round(displayDecimals || 2)));
    return 10 ** -Math.max(0, safeDecimals - 1);
  }, [displayDecimals, tickSize]);

  const togglePanel = useCallback((panel: ChartDrawingSelectionPanel) => {
    setActivePanel((current) => (current === panel ? 'none' : panel));
  }, []);

  const handleApplyColor = useCallback(
    (color: string) => {
      if (!drawing || isLocked) return;
      onUpdateDrawing(drawing.id, applyDrawingStylePatch(drawing, { color }));
    },
    [drawing, isLocked, onUpdateDrawing],
  );

  const handleApplyWidth = useCallback(
    (width: number) => {
      if (!drawing || isLocked) return;
      onUpdateDrawing(drawing.id, applyDrawingStylePatch(drawing, { width }));
    },
    [drawing, isLocked, onUpdateDrawing],
  );

  const handleApplyLineStyle = useCallback(
    (lineStyle: DrawingStyleLineStyle) => {
      if (!drawing || isLocked) return;
      onUpdateDrawing(drawing.id, applyDrawingStylePatch(drawing, { lineStyle }));
    },
    [drawing, isLocked, onUpdateDrawing],
  );

  const handleApplyOpacity = useCallback(
    (opacity: number) => {
      if (!drawing || isLocked) return;
      onUpdateDrawing(drawing.id, applyDrawingStylePatch(drawing, { opacity }));
    },
    [drawing, isLocked, onUpdateDrawing],
  );

  const handleApplyExtend = useCallback(
    (extendMode: DrawingStyleExtendMode) => {
      if (!drawing || isLocked) return;
      onUpdateDrawing(drawing.id, applyDrawingStylePatch(drawing, { extendMode }));
    },
    [drawing, isLocked, onUpdateDrawing],
  );

  const commitPositionField = useCallback(
    (field: 'entry' | 'tp' | 'sl' | 'risk' | 'account', rawValue: string) => {
      if (!drawing || isLocked) return;
      if (field === 'entry') {
        const parsed = parsePositionPlanNumber(rawValue);
        if (parsed !== null) {
          onUpdateDrawing(drawing.id, applyPositionPlanPatch(drawing, { entryPrice: parsed }));
        }
        return;
      }
      if (field === 'tp') {
        const parsed = parsePositionPlanNumber(rawValue);
        if (parsed !== null) {
          onUpdateDrawing(drawing.id, applyPositionPlanPatch(drawing, { targetPrice: parsed }));
        }
        return;
      }
      if (field === 'sl') {
        const parsed = parsePositionPlanNumber(rawValue);
        if (parsed !== null) {
          onUpdateDrawing(drawing.id, applyPositionPlanPatch(drawing, { stopPrice: parsed }));
        }
        return;
      }
      if (field === 'risk') {
        const parsed = rawValue.trim() === '' ? null : parsePositionPlanRiskPercent(rawValue);
        onUpdateDrawing(drawing.id, applyPositionPlanPatch(drawing, { riskPercent: parsed }));
        return;
      }
      const parsed = rawValue.trim() === '' ? null : parsePositionPlanNumber(rawValue);
      onUpdateDrawing(drawing.id, applyPositionPlanPatch(drawing, { accountSize: parsed }));
    },
    [drawing, isLocked, onUpdateDrawing],
  );

  const stepPositionField = useCallback(
    (field: 'entry' | 'tp' | 'sl', direction: 1 | -1) => {
      if (!drawing || !positionValues || isLocked) return;
      const base =
        field === 'entry'
          ? positionValues.entryPrice
          : field === 'tp'
            ? positionValues.targetPrice
            : positionValues.stopPrice;
      const next = formatSignedPriceStep(base, direction * effectivePriceStep, displayDecimals || 5);
      if (field === 'entry') {
        onUpdateDrawing(drawing.id, applyPositionPlanPatch(drawing, { entryPrice: next }));
      } else if (field === 'tp') {
        onUpdateDrawing(drawing.id, applyPositionPlanPatch(drawing, { targetPrice: next }));
      } else {
        onUpdateDrawing(drawing.id, applyPositionPlanPatch(drawing, { stopPrice: next }));
      }
    },
    [displayDecimals, drawing, effectivePriceStep, isLocked, onUpdateDrawing, positionValues],
  );

  const handleResetPlan = useCallback(() => {
    if (!drawing || isLocked) return;
    onUpdateDrawing(drawing.id, resetPositionPlan(drawing));
  }, [drawing, isLocked, onUpdateDrawing]);

  if (!drawing || !styleValues) {
    return null;
  }

  const meta = DRAWING_TOOL_META[drawing.kind];
  const palette = isDark
    ? {
        surface: 'rgba(24, 27, 34, 0.96)',
        panelSurface: 'rgba(20, 23, 30, 0.98)',
        border: 'rgba(255, 255, 255, 0.12)',
        chipBg: 'rgba(255, 255, 255, 0.07)',
        chipActiveBg: 'rgba(41, 98, 255, 0.22)',
        inputBg: 'rgba(255, 255, 255, 0.06)',
        text: '#F8FAFC',
        muted: '#94A3B8',
      }
    : {
        surface: 'rgba(255, 255, 255, 0.97)',
        panelSurface: 'rgba(255, 255, 255, 0.99)',
        border: 'rgba(15, 23, 42, 0.12)',
        chipBg: 'rgba(15, 23, 42, 0.05)',
        chipActiveBg: 'rgba(41, 98, 255, 0.14)',
        inputBg: 'rgba(15, 23, 42, 0.04)',
        text: '#0F172A',
        muted: '#64748B',
      };

  const rrLabel = positionValues ? formatPositionPlanRiskReward(positionValues.riskReward) : '—';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      enabled={Platform.OS === 'ios'}
      pointerEvents="box-none"
      style={[
        styles.overlayHost,
        {
          paddingLeft: horizontalInset,
          paddingRight: horizontalInset,
        },
      ]}
    >
      <View
        style={[styles.columnWrap, { marginBottom: Math.max(8, bottomOffset) }]}
        pointerEvents="box-none"
      >
        {/* Expandable property tray rendered directly above the compact bar */}
        {activePanel === 'position' && positionValues ? (
          <View
            style={[
              styles.trayCard,
              { backgroundColor: palette.panelSurface, borderColor: palette.border },
            ]}
          >
            <View style={styles.trayHeaderRow}>
              <Text style={[styles.trayTitle, { color: palette.text }]}>
                {positionValues.direction === 'short' ? 'Short Position Levels' : 'Long Position Levels'}
              </Text>
              <View style={styles.trayHeaderMeta}>
                <View style={[styles.rrBadge, { backgroundColor: palette.chipActiveBg }]}>
                  <Text style={[styles.rrBadgeText, { color: accentColor }]}>R:R {rrLabel}</Text>
                </View>
                {positionValues.stopIsCustom ? (
                  <Pressable
                    onPress={handleResetPlan}
                    disabled={isLocked}
                    style={[styles.miniPill, { backgroundColor: palette.chipBg }]}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.miniPillText, { color: palette.muted }]}>Reset 1:1</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            {isLocked ? (
              <Text style={[styles.lockedNotice, { color: palette.muted }]}>
                Drawing is locked. Tap Unlock below to edit levels.
              </Text>
            ) : (
              <>
                {(
                  [
                    {
                      key: 'tp' as const,
                      label: 'Take Profit',
                      color: buyColor,
                      value: tpDraft,
                      onChange: setTpDraft,
                    },
                    {
                      key: 'entry' as const,
                      label: 'Entry',
                      color: accentColor,
                      value: entryDraft,
                      onChange: setEntryDraft,
                    },
                    {
                      key: 'sl' as const,
                      label: 'Stop Loss',
                      color: sellColor,
                      value: slDraft,
                      onChange: setSlDraft,
                    },
                  ] as const
                ).map((row) => (
                  <View key={row.key} style={styles.levelRow}>
                    <View style={styles.levelLabelWrap}>
                      <View style={[styles.levelDot, { backgroundColor: row.color }]} />
                      <Text style={[styles.levelLabel, { color: palette.text }]}>{row.label}</Text>
                    </View>
                    <View style={styles.stepperGroup}>
                      <Pressable
                        onPress={() => stepPositionField(row.key, -1)}
                        style={[styles.stepBtn, { backgroundColor: palette.chipBg }]}
                        accessibilityRole="button"
                        accessibilityLabel={`Decrease ${row.label}`}
                      >
                        <Text style={[styles.stepBtnText, { color: palette.text }]}>−</Text>
                      </Pressable>
                      <TextInput
                        value={row.value}
                        onChangeText={row.onChange}
                        onFocus={() => setFocusedField(row.key)}
                        onBlur={() => {
                          setFocusedField(null);
                          commitPositionField(row.key, row.value);
                        }}
                        onSubmitEditing={() => commitPositionField(row.key, row.value)}
                        keyboardType={Platform.OS === 'ios' ? 'decimal-pad' : 'numeric'}
                        returnKeyType="done"
                        selectTextOnFocus
                        style={[
                          styles.priceInput,
                          {
                            color: palette.text,
                            backgroundColor: palette.inputBg,
                            borderColor: focusedField === row.key ? row.color : palette.border,
                          },
                        ]}
                      />
                      <Pressable
                        onPress={() => stepPositionField(row.key, 1)}
                        style={[styles.stepBtn, { backgroundColor: palette.chipBg }]}
                        accessibilityRole="button"
                        accessibilityLabel={`Increase ${row.label}`}
                      >
                        <Text style={[styles.stepBtnText, { color: palette.text }]}>+</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}

                <View style={styles.planMetaRow}>
                  <View style={styles.planMetaField}>
                    <Text style={[styles.planMetaLabel, { color: palette.muted }]}>Risk %</Text>
                    <TextInput
                      value={riskDraft}
                      onChangeText={setRiskDraft}
                      onFocus={() => setFocusedField('risk')}
                      onBlur={() => {
                        setFocusedField(null);
                        commitPositionField('risk', riskDraft);
                      }}
                      onSubmitEditing={() => commitPositionField('risk', riskDraft)}
                      keyboardType={Platform.OS === 'ios' ? 'decimal-pad' : 'numeric'}
                      returnKeyType="done"
                      placeholder="1"
                      placeholderTextColor={palette.muted}
                      style={[
                        styles.metaInput,
                        {
                          color: palette.text,
                          backgroundColor: palette.inputBg,
                          borderColor: focusedField === 'risk' ? accentColor : palette.border,
                        },
                      ]}
                    />
                  </View>
                  <View style={styles.planMetaField}>
                    <Text style={[styles.planMetaLabel, { color: palette.muted }]}>Account</Text>
                    <TextInput
                      value={accountDraft}
                      onChangeText={setAccountDraft}
                      onFocus={() => setFocusedField('account')}
                      onBlur={() => {
                        setFocusedField(null);
                        commitPositionField('account', accountDraft);
                      }}
                      onSubmitEditing={() => commitPositionField('account', accountDraft)}
                      keyboardType={Platform.OS === 'ios' ? 'decimal-pad' : 'numeric'}
                      returnKeyType="done"
                      placeholder="Optional"
                      placeholderTextColor={palette.muted}
                      style={[
                        styles.metaInput,
                        {
                          color: palette.text,
                          backgroundColor: palette.inputBg,
                          borderColor: focusedField === 'account' ? accentColor : palette.border,
                        },
                      ]}
                    />
                  </View>
                </View>
              </>
            )}
          </View>
        ) : null}

        {activePanel === 'color' ? (
          <View
            style={[
              styles.trayCard,
              { backgroundColor: palette.panelSurface, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.trayTitle, { color: palette.text }]}>Color</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              contentContainerStyle={styles.swatchRow}
            >
              {DRAWING_STYLE_COLOR_SWATCHES.map((swatch) => {
                const selected = styleValues.color.toLowerCase() === swatch.toLowerCase();
                return (
                  <Pressable
                    key={swatch}
                    disabled={isLocked}
                    onPress={() => handleApplyColor(swatch)}
                    style={[
                      styles.swatchOuter,
                      {
                        borderColor: selected ? accentColor : palette.border,
                        opacity: isLocked ? 0.45 : 1,
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Set color ${swatch}`}
                  >
                    <View style={[styles.swatchDot, { backgroundColor: swatch }]} />
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {activePanel === 'style' ? (
          <View
            style={[
              styles.trayCard,
              { backgroundColor: palette.panelSurface, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.trayTitle, { color: palette.text }]}>Style & Stroke</Text>

            <View style={styles.styleRow}>
              <Text style={[styles.styleRowLabel, { color: palette.muted }]}>Width</Text>
              <View style={styles.pillGroup}>
                {LINE_WIDTH_PRESETS.map((width) => {
                  const active = styleValues.width === width;
                  return (
                    <Pressable
                      key={width}
                      disabled={isLocked}
                      onPress={() => handleApplyWidth(width)}
                      style={[
                        styles.optionPill,
                        {
                          backgroundColor: active ? palette.chipActiveBg : palette.chipBg,
                          borderColor: active ? accentColor : 'transparent',
                          opacity: isLocked ? 0.45 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.optionPillText,
                          { color: active ? accentColor : palette.text },
                        ]}
                      >
                        {width}px
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.styleRow}>
              <Text style={[styles.styleRowLabel, { color: palette.muted }]}>Line</Text>
              <View style={styles.pillGroup}>
                {DRAWING_STYLE_LINE_STYLE_OPTIONS.map((opt) => {
                  const active = styleValues.lineStyle === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      disabled={isLocked}
                      onPress={() => handleApplyLineStyle(opt.value)}
                      style={[
                        styles.optionPill,
                        {
                          backgroundColor: active ? palette.chipActiveBg : palette.chipBg,
                          borderColor: active ? accentColor : 'transparent',
                          opacity: isLocked ? 0.45 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.optionPillText,
                          { color: active ? accentColor : palette.text },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.styleRow}>
              <Text style={[styles.styleRowLabel, { color: palette.muted }]}>Opacity</Text>
              <View style={styles.pillGroup}>
                {OPACITY_PRESETS.map((opt) => {
                  const active = Math.abs(styleValues.opacity - opt.value) < 0.08;
                  return (
                    <Pressable
                      key={opt.label}
                      disabled={isLocked}
                      onPress={() => handleApplyOpacity(opt.value)}
                      style={[
                        styles.optionPill,
                        {
                          backgroundColor: active ? palette.chipActiveBg : palette.chipBg,
                          borderColor: active ? accentColor : 'transparent',
                          opacity: isLocked ? 0.45 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.optionPillText,
                          { color: active ? accentColor : palette.text },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {styleValues.supportsExtendMode ? (
              <View style={styles.styleRow}>
                <Text style={[styles.styleRowLabel, { color: palette.muted }]}>Extend</Text>
                <View style={styles.pillGroup}>
                  {DRAWING_STYLE_EXTEND_MODE_OPTIONS.map((opt) => {
                    const active = styleValues.extendMode === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        disabled={isLocked}
                        onPress={() => handleApplyExtend(opt.value)}
                        style={[
                          styles.optionPill,
                          {
                            backgroundColor: active ? palette.chipActiveBg : palette.chipBg,
                            borderColor: active ? accentColor : 'transparent',
                            opacity: isLocked ? 0.45 : 1,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.optionPillText,
                            { color: active ? accentColor : palette.text },
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Main compact floating toolbar */}
        <View
          style={[
            styles.barCard,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            contentContainerStyle={styles.barScrollContent}
          >
            {/* Drawing name chip */}
            <View style={styles.kindChip}>
              <View style={[styles.kindAccentDot, { backgroundColor: styleValues.color }]} />
              <Text style={[styles.kindLabel, { color: palette.text }]} numberOfLines={1}>
                {meta?.label ?? 'Drawing'}
              </Text>
            </View>

            {/* Position levels button for Long / Short Position */}
            {isPositionDrawing ? (
              <Pressable
                onPress={() => togglePanel('position')}
                style={[
                  styles.barActionChip,
                  {
                    backgroundColor:
                      activePanel === 'position' ? palette.chipActiveBg : palette.chipBg,
                  },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Edit position levels"
              >
                <Ionicons
                  name="options-outline"
                  size={15}
                  color={activePanel === 'position' ? accentColor : palette.text}
                />
                <Text
                  style={[
                    styles.barActionText,
                    { color: activePanel === 'position' ? accentColor : palette.text },
                  ]}
                >
                  Levels {rrLabel !== '—' ? `· ${rrLabel}` : ''}
                </Text>
              </Pressable>
            ) : null}

            {/* Edit Text for Text / Text Level / Sticker */}
            {isTextEditable && onEditText ? (
              <Pressable
                disabled={isLocked}
                onPress={() => onEditText(drawing)}
                style={[
                  styles.barActionChip,
                  { backgroundColor: palette.chipBg, opacity: isLocked ? 0.45 : 1 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Edit drawing text"
              >
                <Ionicons name="create-outline" size={15} color={palette.text} />
                <Text style={[styles.barActionText, { color: palette.text }]}>Text</Text>
              </Pressable>
            ) : null}

            {/* Color picker toggle */}
            <Pressable
              onPress={() => togglePanel('color')}
              style={[
                styles.barIconBtn,
                {
                  backgroundColor:
                    activePanel === 'color' ? palette.chipActiveBg : palette.chipBg,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Change drawing color"
            >
              <View
                style={[
                  styles.colorPreviewDot,
                  {
                    backgroundColor: styleValues.color,
                    borderColor: palette.border,
                  },
                ]}
              />
            </Pressable>

            {/* Style toggle */}
            <Pressable
              onPress={() => togglePanel('style')}
              style={[
                styles.barIconBtn,
                {
                  backgroundColor:
                    activePanel === 'style' ? palette.chipActiveBg : palette.chipBg,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Edit drawing style"
            >
              <Ionicons
                name="color-wand-outline"
                size={16}
                color={activePanel === 'style' ? accentColor : palette.text}
              />
            </Pressable>

            {/* Duplicate */}
            <Pressable
              onPress={onDuplicate}
              style={[styles.barIconBtn, { backgroundColor: palette.chipBg }]}
              accessibilityRole="button"
              accessibilityLabel="Duplicate drawing"
            >
              <Ionicons name="copy-outline" size={16} color={palette.text} />
            </Pressable>

            {/* Lock / Unlock */}
            <Pressable
              onPress={onToggleLock}
              style={[
                styles.barIconBtn,
                { backgroundColor: isLocked ? palette.chipActiveBg : palette.chipBg },
              ]}
              accessibilityRole="button"
              accessibilityLabel={isLocked ? 'Unlock drawing' : 'Lock drawing'}
            >
              <Ionicons
                name={isLocked ? 'lock-closed' : 'lock-open-outline'}
                size={16}
                color={isLocked ? accentColor : palette.text}
              />
            </Pressable>

            {/* Hide */}
            <Pressable
              onPress={onHide}
              style={[styles.barIconBtn, { backgroundColor: palette.chipBg }]}
              accessibilityRole="button"
              accessibilityLabel="Hide drawing"
            >
              <Ionicons name="eye-off-outline" size={16} color={palette.text} />
            </Pressable>

            {/* Delete */}
            <Pressable
              onPress={onDelete}
              style={[styles.barIconBtn, { backgroundColor: 'rgba(239, 68, 68, 0.14)' }]}
              accessibilityRole="button"
              accessibilityLabel="Delete drawing"
            >
              <Ionicons name="trash-outline" size={16} color={sellColor} />
            </Pressable>

            {/* Done / Deselect */}
            <Pressable
              onPress={onDeselect}
              style={[styles.barIconBtn, { backgroundColor: palette.chipBg }]}
              accessibilityRole="button"
              accessibilityLabel="Deselect drawing"
            >
              <Ionicons name="close" size={17} color={palette.muted} />
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
});

const styles = StyleSheet.create({
  overlayHost: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 45,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  columnWrap: {
    width: '100%',
    maxWidth: 520,
    gap: 8,
  },
  barCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
    paddingHorizontal: 8,
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.18,
          shadowRadius: 10,
        }
      : {
          elevation: 8,
        }),
  },
  barScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  kindChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    gap: 6,
    maxWidth: 126,
  },
  kindAccentDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  kindLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
  },
  barActionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 34,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  barActionText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  barIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorPreviewDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1,
  },
  trayCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 10,
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.2,
          shadowRadius: 12,
        }
      : {
          elevation: 10,
        }),
  },
  trayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  trayHeaderMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  trayTitle: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },
  rrBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  rrBadgeText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
  },
  miniPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  miniPillText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
  },
  lockedNotice: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
  },
  levelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  levelLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minWidth: 92,
  },
  levelDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  levelLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
  },
  stepperGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  stepBtn: {
    minWidth: 34,
    minHeight: 34,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    lineHeight: 20,
  },
  priceInput: {
    minWidth: 108,
    flex: 1,
    maxWidth: 164,
    minHeight: 34,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    paddingVertical: 4,
  },
  planMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 2,
  },
  planMetaField: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  planMetaLabel: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
  },
  metaInput: {
    flex: 1,
    minHeight: 32,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 8,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    paddingVertical: 4,
  },
  swatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 2,
  },
  swatchOuter: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  styleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  styleRowLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    minWidth: 52,
  },
  pillGroup: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 6,
  },
  optionPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  optionPillText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
  },
});
