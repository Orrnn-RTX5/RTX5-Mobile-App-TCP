// =============================================================================
// FILE: ObjectsScreen.tsx
//
// What this file does:
// The Objects screen, opened from the chart's "More" menu. It manages the drawings (chart objects)
// on the current chart, like MetaTrader 5 does: trend lines, Fibonacci levels, text, rectangles,
// Elliott waves, XABCD patterns, long/short position boxes and more.
//
// What the user sees and can do:
// - The home view (from ObjectsHomeView): Add object / Add text / Add text level, the "Locked all"
//   and "Hidden all" switches, and the list of drawings on this chart.
// - "Add object" opens a sheet of all drawing tools. Picking one goes back to the chart with that
//   tool ready to draw.
// - Tapping a drawing opens a sheet of actions: rename, lock/unlock, edit Fibonacci levels, edit
//   Elliott waves, edit XABCD ratios, edit risk/reward, edit style, create a price alert, clone,
//   hide/show, add another of the same kind, delete.
// - Five editors replace the home view while open (only one at a time): Fibonacci levels, Elliott
//   waves, XABCD ratios, risk/reward (position plan) and style. The header then shows the editor
//   name and a check mark that closes it.
// - A small pop-up to rename a drawing.
//
// Every change is saved at once in the user preferences store (the saved drawings per symbol); the
// chart reads the same store and redraws. When the chart is split into panes ("Chart Windows"),
// only the drawings of the pane that opened Objects are shown and changed.
//
// Fast opening: a display-only copy (ObjectsLaunchPage) covers the screen while this screen loads.
// Once this screen has drawn itself, it tells the launch controller, which removes the copy.
//
// Main pieces, in order:
// 1. Imports and two small controls: StyleSegmentedControl (a row of joined buttons) and
//    StyleStepper (minus / value / plus).
// 2. ObjectsScreen: route values, saved settings, launch cover hand-off, screen state.
// 3. Drawings for this chart (and pane), the selected drawing and each editor's data.
// 4. Effects that keep editor state valid and fill the text boxes.
// 5. Handlers: open/close editors, add tool, delete, hide, lock, rename, clone, price alert, and
//    all editor changes.
// 6. Sheet actions, header values, then the layout (JSX) for each editor and the home view, the
//    two action sheets and the rename pop-up.
// =============================================================================

// The app's quick-response tappable area, used in place of the normal one.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';

// Icons, navigation, React, React Native parts, app state stores, theme, translation, navigation
// helpers, the launch controller, and the drawing helpers and editors from this folder.
/**
 * Chart Feature UI: ObjectsScreen
 *
 * MetaTrader-style chart objects manager backed by persisted drawing records.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/shallow';
import { ActionSheet } from '../../../ui/components/ActionSheet';
import { useTranslation } from '../../../i18n/useTranslation';
import { Screen } from '../../../ui/components/Screen';
import { useThemeMode } from '../../../state/themeMode';
import { useUserPreferences } from '../../../state/userPreferences';
import { useUIState } from '../../../state/uiState';
import { useTheme } from '../../../ui/theme/useTheme';
import { safeRouterBack } from '../../../utils/navigation';
import { runImmediateAction } from '../../../utils/actionLatency';
import { scheduleChartActionLaunchCovered } from '../chartActionLaunchController';
import {
  type ChartDrawingKind,
  type PersistedChartDrawing,
  getChartDrawingBucketKey,
} from '../drawingPersistence';
import {
  ADD_OBJECT_TOOLS,
  DRAWING_TOOL_META,
  type DisplayDrawing,
} from './drawingMeta';
import {
  cloneDrawingObjectRecord,
  getDrawingObjectPriceAlertDraft,
  renameDrawingObjectRecord,
  sanitizeDrawingObjectLabel,
  toggleDrawingObjectLock,
} from './drawingObjectActions';
import {
  DRAWING_STYLE_COLOR_SWATCHES,
  DRAWING_STYLE_EXTEND_MODE_OPTIONS,
  DRAWING_STYLE_LINE_STYLE_OPTIONS,
  applyDrawingStylePatch,
  drawingSupportsStyleEditor,
  getDrawingStyleEditorValues,
  type DrawingStyleExtendMode,
  type DrawingStyleLineStyle,
  type DrawingStylePatch,
} from './drawingStyleEditor';
import {
  ELLIOTT_WAVE_PRESETS,
  applyElliottWavePatch,
  applyElliottWavePreset,
  describeElliottWavePivot,
  drawingSupportsElliottWaveEditor,
  getActiveElliottWavePresetId,
  getElliottWaveEditorWaves,
  resetElliottWaves,
  type ElliottWavePresetId,
} from './elliottWaveEditor';
import {
  addFibLevel,
  applyFibLevelPatch,
  drawingSupportsFibLevelEditor,
  formatFibLevelPercent,
  formatFibLevelValue,
  getFibLevelEditorLevels,
  parseFibLevelValue,
  removeFibLevel,
  resetFibLevels,
} from './fibLevelEditor';
import {
  applyPositionPlanPatch,
  drawingSupportsPositionPlanEditor,
  formatPositionPlanNumber,
  formatPositionPlanRiskReward,
  getPositionPlanEditorValues,
  parsePositionPlanNumber,
  parsePositionPlanRiskPercent,
  resetPositionPlan,
} from './positionPlanEditor';
import {
  ObjectsHomeSections,
  ObjectsScreenHeader,
  buildObjectsDisplayDrawings,
  formatObjectsHomeSubtitle,
} from './ObjectsHomeView';
import { ToggleRow } from './rows';
import { makeObjectsScreenStyles, type ObjectsScreenStyles } from './styles';
import {
  XABCD_PRESETS,
  XABCD_RATIO_LEGS,
  applyXabcdRatioPatch,
  applyXabcdRatioPreset,
  drawingSupportsXabcdRatioEditor,
  formatXabcdTargetValue,
  getActiveXabcdPresetId,
  getXabcdRatioEditorRatios,
  parseXabcdTargetValue,
  resetXabcdRatios,
  type XabcdPresetId,
} from './xabcdRatioEditor';

// Each tap on the opacity stepper changes opacity by 10%.
const STYLE_OPACITY_STEP = 0.1;

// Stable module-level empty drawings list so empty buckets never allocate a fresh `[]` per render.
const EMPTY_DRAWINGS: PersistedChartDrawing[] = [];

// Opacity as a percent, for example 0.8 becomes "80%".
function formatOpacity(value: number) {
  return `${Math.round(value * 100)}%`;
}

// A row of joined buttons where exactly one is chosen (for example Solid / Dashed / Dotted).
// Tapping a button reports its value.
function StyleSegmentedControlInner<T extends string>({
  options,
  value,
  onChange,
  styles,
}: {
  options: Array<{ label: string; value: T }>;
  value: T;
  onChange: (value: T) => void;
  styles: ObjectsScreenStyles;
}) {
  // The translate function: gives the text in the user's language.
  const { t } = useTranslation();

  return (
    <View style={styles.segmentedControl}>
      {/* One button per option; the chosen one is highlighted. */}
      {options.map((option) => {
        const active = option.value === value;

        return (
          <Pressable
            key={option.value}
            style={[styles.segmentItem, active && styles.segmentItemActive]}
            onPress={() => onChange(option.value)}
          >
            <Text style={[styles.segmentText, active && styles.segmentTextActive]} numberOfLines={1}>
              {t(option.label)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const StyleSegmentedControl = React.memo(StyleSegmentedControlInner) as typeof StyleSegmentedControlInner;

// A row with a label and a "minus / value / plus" control, for example for line width.
const StyleStepper = React.memo(function StyleStepper({
  label,
  value,
  onDecrease,
  onIncrease,
  styles,
}: {
  label: string;
  value: string;
  onDecrease: () => void;
  onIncrease: () => void;
  styles: ObjectsScreenStyles;
}) {
  return (
    <View style={styles.styleStepperRow}>
      {/* Label on the left. */}
      <Text style={styles.styleControlLabel}>{label}</Text>
      <View style={styles.stepperControl}>
        {/* Minus button (with a slightly larger touch area). */}
        <Pressable style={styles.stepperButton} onPress={onDecrease} hitSlop={8}>
          <Ionicons name="remove" size={18} color="#2563EB" />
        </Pressable>

        {/* Current value in the middle. */}
        <Text style={styles.stepperValue} numberOfLines={1}>{value}</Text>

        {/* Plus button. */}
        <Pressable style={styles.stepperButton} onPress={onIncrease} hitSlop={8}>
          <Ionicons name="add" size={18} color="#2563EB" />
        </Pressable>
      </View>
    </View>
  );
});

// The Objects screen component (see the file header).
/**
 * Screen displaying a list of all active drawing objects (trendlines, fibonacci, etc.) on the current chart symbol.
 */
export function ObjectsScreen() {
  // Values passed in the screen's route (address): the launch number of this opening, and which
  // chart pane opened Objects and whether the chart is split.
  const {
    launchRevision,
    chartWindowPaneId,
    chartWindowSplit,
  } = useLocalSearchParams<{
    launchRevision?: string;
    chartWindowPaneId?: string;
    chartWindowSplit?: string;
  }>();

  // Saved user settings and their change functions: select ONLY the active symbol's drawing
  // bucket (never the entire map) so edits to unrelated symbols never re-render ObjectsScreen.
  const {
    chartSymbol,
    chartLockAll,
    chartHideAll,
    chartDrawings: legacyChartDrawings,
    symbolChartDrawings,
    setChartLockAll,
    setChartHideAll,
    addChartDrawing,
    removeChartDrawing,
    setChartDrawingRecordsForSymbol: setAllChartDrawingRecordsForSymbol,
    removeChartDrawingRecordForSymbol,
  } = useUserPreferences(
    useShallow((state) => ({
      chartSymbol: state.chartSymbol,
      chartLockAll: state.chartLockAll,
      chartHideAll: state.chartHideAll,
      chartDrawings: state.chartDrawings,
      symbolChartDrawings: state.chartDrawingRecordsBySymbol[getChartDrawingBucketKey(state.chartSymbol)] ?? EMPTY_DRAWINGS,
      setChartLockAll: state.setChartLockAll,
      setChartHideAll: state.setChartHideAll,
      addChartDrawing: state.addChartDrawing,
      removeChartDrawing: state.removeChartDrawing,
      setChartDrawingRecordsForSymbol: state.setChartDrawingRecordsForSymbol,
      removeChartDrawingRecordForSymbol: state.removeChartDrawingRecordForSymbol,
    })),
  );

  // Translation, plus the shared UI store functions that tell the chart which drawing tool to
  // start when the user comes back.
  const { t } = useTranslation();
  const queueChartDrawingTool = useUIState((state) => state.queueChartDrawingTool);
  const clearPendingChartDrawingTool = useUIState((state) => state.clearPendingChartDrawingTool);

  // Theme colours, dark or light mode, safe-area insets (space for status bar and bottom bar).
  const T = useTheme();
  const themeMode = useThemeMode();
  const isDark = themeMode === 'dark';
  const insets = useSafeAreaInsets();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the style sheet.
  const styles = useMemo(() => makeObjectsScreenStyles(T, isDark), [T, isDark]);

  // True while this screen is the one on top.
  const isScreenFocused = useIsFocused();

  // The launch number as a number, or undefined when the screen was opened another way (then there
  // is no launch cover to remove).
  const parsedLaunchRevision = Number(launchRevision);
  const resolvedLaunchRevision = Number.isFinite(parsedLaunchRevision)
    ? parsedLaunchRevision
    : undefined;

  // useRef = a box that keeps a value between redraws without causing a redraw. These remember
  // whether the screen has been laid out, and for which launch the "cover can go" message was
  // already sent (so it is sent only once).
  const launchBodyLaidOutRef = useRef(false);
  const scheduledCoverageRevisionRef = useRef<number | null>(null);

  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  // Tells the launch controller that the real screen is now drawn under the launch copy, so the
  // copy can be removed. Only when all of these are true: the screen is on top, it was opened by a
  // launch, it has been laid out, and this launch was not reported yet.
  const scheduleLaunchCoverageIfReady = useCallback(() => {
    if (
      !isScreenFocused
      || resolvedLaunchRevision === undefined
      || !launchBodyLaidOutRef.current
      || scheduledCoverageRevisionRef.current === resolvedLaunchRevision
    ) {
      return;
    }

    // Remember this launch, then report it.
    scheduledCoverageRevisionRef.current = resolvedLaunchRevision;
    scheduleChartActionLaunchCovered('objects', resolvedLaunchRevision);
  }, [isScreenFocused, resolvedLaunchRevision]);

  // Called when the screen has been measured and placed for the first time.
  const handleLaunchBodyLayout = useCallback(() => {
    launchBodyLaidOutRef.current = true;
    scheduleLaunchCoverageIfReady();
  }, [scheduleLaunchCoverageIfReady]);

  // useEffect = runs after the screen is drawn and again when the listed values change. Also try
  // the report when focus or the launch number changes.
  useEffect(() => {
    scheduleLaunchCoverageIfReady();
  }, [scheduleLaunchCoverageIfReady]);

  // useState = a value the screen remembers; changing it redraws the screen. Whether the "Add
  // object" sheet is open, and which drawing the action sheet is for.
  const [showAddObjectSheet, setShowAddObjectSheet] = useState(false);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);

  // Which drawing the style editor is open for (none when closed).
  const [styleEditorDrawingId, setStyleEditorDrawingId] = useState<string | null>(null);

  // Fibonacci editor: which drawing, which level is selected, and the typed value and label.
  const [fibEditorDrawingId, setFibEditorDrawingId] = useState<string | null>(null);
  const [selectedFibLevelId, setSelectedFibLevelId] = useState<string | null>(null);
  const [fibLevelValueDraft, setFibLevelValueDraft] = useState('');
  const [fibLevelLabelDraft, setFibLevelLabelDraft] = useState('');

  // Elliott wave editor: which drawing, which point is selected, and the typed label.
  const [elliottEditorDrawingId, setElliottEditorDrawingId] = useState<string | null>(null);
  const [selectedElliottWaveId, setSelectedElliottWaveId] = useState<string | null>(null);
  const [elliottWaveLabelDraft, setElliottWaveLabelDraft] = useState('');

  // XABCD editor: which drawing, which ratio is selected, and the typed target.
  const [xabcdEditorDrawingId, setXabcdEditorDrawingId] = useState<string | null>(null);
  const [selectedXabcdRatioId, setSelectedXabcdRatioId] = useState<string | null>(null);
  const [xabcdTargetDraft, setXabcdTargetDraft] = useState('');

  // Risk/reward editor: which drawing, and the typed entry, take profit, stop loss, account size
  // and risk percent. Typed text is kept separately and only saved when the user leaves the box.
  const [positionEditorDrawingId, setPositionEditorDrawingId] = useState<string | null>(null);
  const [positionEntryDraft, setPositionEntryDraft] = useState('');
  const [positionTargetDraft, setPositionTargetDraft] = useState('');
  const [positionStopDraft, setPositionStopDraft] = useState('');
  const [positionAccountDraft, setPositionAccountDraft] = useState('');
  const [positionRiskPercentDraft, setPositionRiskPercentDraft] = useState('');

  // Rename pop-up: which drawing, and the typed new name.
  const [renameDrawingId, setRenameDrawingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // All saved drawings for this chart's symbol (stable module-level EMPTY_DRAWINGS when empty).
  const allChartDrawings = symbolChartDrawings;

  // True when the chart is split into panes and Objects belongs to one pane.
  const chartWindowScoped = chartWindowSplit === 'true' && Boolean(chartWindowPaneId);

  // The drawings this screen works on: only the pane's drawings when split, else all of them.
  const chartDrawings = useMemo(
    () => (chartWindowScoped
      ? allChartDrawings.filter(
        (drawing) => drawing.chartWindowPaneId === chartWindowPaneId,
      )
      : allChartDrawings),
    [allChartDrawings, chartWindowPaneId, chartWindowScoped],
  );

  // Saves a new list of drawings. Not split: replace the whole list for the symbol. Split: keep
  // the other panes' drawings as they are and replace only this pane's drawings (each tagged with
  // the pane id).
  const setChartDrawingRecordsForSymbol = useCallback((
    symbol: string,
    nextPaneDrawings: typeof chartDrawings,
  ) => {
    // Not split: save the list as it is.
    if (!chartWindowScoped || !chartWindowPaneId) {
      setAllChartDrawingRecordsForSymbol(symbol, nextPaneDrawings);
      return;
    }

    // Read the latest saved list directly from the store (not the copy from the last redraw).
    const currentBucket = useUserPreferences.getState()
      .chartDrawingRecordsBySymbol[getChartDrawingBucketKey(symbol)] ?? [];

    // Drawings of other panes stay unchanged.
    const retained = currentBucket.filter(
      (drawing) => drawing.chartWindowPaneId !== chartWindowPaneId,
    );

    // Make sure every drawing of this pane carries the pane id.
    const scopedNext = nextPaneDrawings.map((drawing) => ({
      ...drawing,
      chartWindowPaneId,
    }));

    setAllChartDrawingRecordsForSymbol(symbol, [...retained, ...scopedNext]);
  }, [chartWindowPaneId, chartWindowScoped, setAllChartDrawingRecordsForSymbol]);

  // The rows for the drawing list, built the same way as on the launch copy.
  const displayDrawings = useMemo<DisplayDrawing[]>(
    () => buildObjectsDisplayDrawings(chartDrawings, legacyChartDrawings, chartWindowScoped, t),
    [chartDrawings, chartWindowScoped, legacyChartDrawings, t],
  );

  // The drawing row the action sheet is open for (none when closed).
  const selectedDrawing = useMemo(
    () => displayDrawings.find((drawing) => drawing.id === selectedDrawingId) ?? null,
    [displayDrawings, selectedDrawingId],
  );

  // The saved drawing the style editor is open for.
  const styleEditorDrawing = useMemo(
    () => chartDrawings.find((drawing) => drawing.id === styleEditorDrawingId) ?? null,
    [chartDrawings, styleEditorDrawingId],
  );

  // The saved drawing the Fibonacci editor is open for (only when it really is a Fibonacci
  // drawing).
  const fibEditorDrawing = useMemo(
    () => chartDrawings.find((drawing) =>
      drawing.id === fibEditorDrawingId && drawingSupportsFibLevelEditor(drawing.kind),
    ) ?? null,
    [chartDrawings, fibEditorDrawingId],
  );

  // Its levels, sorted by value.
  const fibEditorLevels = useMemo(
    () => getFibLevelEditorLevels(fibEditorDrawing),
    [fibEditorDrawing],
  );

  // The selected level; the first level when none (or a removed one) is selected.
  const selectedFibLevel = useMemo(
    () => fibEditorLevels.find((level) => level.id === selectedFibLevelId) ?? fibEditorLevels[0] ?? null,
    [fibEditorLevels, selectedFibLevelId],
  );

  // The saved drawing the Elliott wave editor is open for, its 6 points, the selected point (first
  // by default) and which preset matches its labels.
  const elliottEditorDrawing = useMemo(
    () => chartDrawings.find((drawing) =>
      drawing.id === elliottEditorDrawingId && drawingSupportsElliottWaveEditor(drawing.kind),
    ) ?? null,
    [chartDrawings, elliottEditorDrawingId],
  );

  const elliottEditorWaves = useMemo(
    () => getElliottWaveEditorWaves(elliottEditorDrawing),
    [elliottEditorDrawing],
  );

  const selectedElliottWave = useMemo(
    () => elliottEditorWaves.find((wave) => wave.id === selectedElliottWaveId) ?? elliottEditorWaves[0] ?? null,
    [elliottEditorWaves, selectedElliottWaveId],
  );

  const activeElliottPresetId = useMemo(
    () => getActiveElliottWavePresetId(elliottEditorWaves),
    [elliottEditorWaves],
  );

  // The saved drawing the XABCD editor is open for, its 3 ratios, the selected ratio (first by
  // default) and which preset matches its targets.
  const xabcdEditorDrawing = useMemo(
    () => chartDrawings.find((drawing) =>
      drawing.id === xabcdEditorDrawingId && drawingSupportsXabcdRatioEditor(drawing.kind),
    ) ?? null,
    [chartDrawings, xabcdEditorDrawingId],
  );

  const xabcdEditorRatios = useMemo(
    () => getXabcdRatioEditorRatios(xabcdEditorDrawing),
    [xabcdEditorDrawing],
  );

  const selectedXabcdRatio = useMemo(
    () => xabcdEditorRatios.find((ratio) => ratio.id === selectedXabcdRatioId) ?? xabcdEditorRatios[0] ?? null,
    [selectedXabcdRatioId, xabcdEditorRatios],
  );

  const activeXabcdPresetId = useMemo(
    () => getActiveXabcdPresetId(xabcdEditorRatios),
    [xabcdEditorRatios],
  );

  // The saved drawing the risk/reward editor is open for, and all numbers the editor shows.
  const positionEditorDrawing = useMemo(
    () => chartDrawings.find((drawing) =>
      drawing.id === positionEditorDrawingId && drawingSupportsPositionPlanEditor(drawing.kind),
    ) ?? null,
    [chartDrawings, positionEditorDrawingId],
  );

  const positionPlanValues = useMemo(
    () => getPositionPlanEditorValues(positionEditorDrawing),
    [positionEditorDrawing],
  );

  // The saved drawing being renamed.
  const renameDrawing = useMemo(
    () => chartDrawings.find((drawing) => drawing.id === renameDrawingId) ?? null,
    [chartDrawings, renameDrawingId],
  );

  // The saved record of the selected row (old name-only rows have none).
  const selectedDrawingRecord = useMemo(
    () => selectedDrawing?.supportsVisibility
      ? chartDrawings.find((drawing) => drawing.id === selectedDrawing.id) ?? null
      : null,
    [chartDrawings, selectedDrawing],
  );

  // Pre-filled price alert values when the selected drawing marks one price (horizontal line,
  // horizontal ray or text level); otherwise none, and the "Create price alert" action is hidden.
  const selectedDrawingPriceAlertDraft = useMemo(
    () => selectedDrawingRecord ? getDrawingObjectPriceAlertDraft(selectedDrawingRecord, chartSymbol) : null,
    [chartSymbol, selectedDrawingRecord],
  );

  // The current look of the drawing in the style editor.
  const styleEditorValues = useMemo(
    () => styleEditorDrawing ? getDrawingStyleEditorValues(styleEditorDrawing) : null,
    [styleEditorDrawing],
  );

  // The drawing in the style editor was deleted (for example on the chart): close the editor.
  useEffect(() => {
    if (styleEditorDrawingId && !styleEditorDrawing) {
      setStyleEditorDrawingId(null);
    }
  }, [styleEditorDrawing, styleEditorDrawingId]);

  // The drawing in the Fibonacci editor is gone: close the editor and clear its state.
  useEffect(() => {
    if (fibEditorDrawingId && !fibEditorDrawing) {
      setFibEditorDrawingId(null);
      setSelectedFibLevelId(null);
      setFibLevelValueDraft('');
      setFibLevelLabelDraft('');
    }
  }, [fibEditorDrawing, fibEditorDrawingId]);

  // Keep the selected level valid: select the first level when nothing is selected, or follow the
  // level that the screen falls back to.
  useEffect(() => {
    if (!fibEditorDrawing) {
      return;
    }

    if (!selectedFibLevel && fibEditorLevels[0]) {
      setSelectedFibLevelId(fibEditorLevels[0].id);
      return;
    }

    if (selectedFibLevel && selectedFibLevel.id !== selectedFibLevelId) {
      setSelectedFibLevelId(selectedFibLevel.id);
    }
  }, [fibEditorDrawing, fibEditorLevels, selectedFibLevel, selectedFibLevelId]);

  // When the selected level changes, fill the value and label boxes with its saved values (or
  // clear them when there is no level).
  useEffect(() => {
    if (!selectedFibLevel) {
      setFibLevelValueDraft('');
      setFibLevelLabelDraft('');
      return;
    }

    setFibLevelValueDraft(formatFibLevelValue(selectedFibLevel.value));
    setFibLevelLabelDraft(selectedFibLevel.label);
  }, [selectedFibLevel]);

  // The drawing in the Elliott wave editor is gone: close the editor and clear its state.
  useEffect(() => {
    if (elliottEditorDrawingId && !elliottEditorDrawing) {
      setElliottEditorDrawingId(null);
      setSelectedElliottWaveId(null);
      setElliottWaveLabelDraft('');
    }
  }, [elliottEditorDrawing, elliottEditorDrawingId]);

  // Keep the selected wave point valid, the same way as for Fibonacci levels.
  useEffect(() => {
    if (!elliottEditorDrawing) {
      return;
    }

    if (!selectedElliottWave && elliottEditorWaves[0]) {
      setSelectedElliottWaveId(elliottEditorWaves[0].id);
      return;
    }

    if (selectedElliottWave && selectedElliottWave.id !== selectedElliottWaveId) {
      setSelectedElliottWaveId(selectedElliottWave.id);
    }
  }, [elliottEditorDrawing, elliottEditorWaves, selectedElliottWave, selectedElliottWaveId]);

  // Fill the label box with the selected point's label.
  useEffect(() => {
    setElliottWaveLabelDraft(selectedElliottWave ? selectedElliottWave.label : '');
  }, [selectedElliottWave]);

  // The drawing in the XABCD editor is gone: close the editor and clear its state.
  useEffect(() => {
    if (xabcdEditorDrawingId && !xabcdEditorDrawing) {
      setXabcdEditorDrawingId(null);
      setSelectedXabcdRatioId(null);
      setXabcdTargetDraft('');
    }
  }, [xabcdEditorDrawing, xabcdEditorDrawingId]);

  // Keep the selected ratio valid, the same way as for Fibonacci levels.
  useEffect(() => {
    if (!xabcdEditorDrawing) {
      return;
    }

    if (!selectedXabcdRatio && xabcdEditorRatios[0]) {
      setSelectedXabcdRatioId(xabcdEditorRatios[0].id);
      return;
    }

    if (selectedXabcdRatio && selectedXabcdRatio.id !== selectedXabcdRatioId) {
      setSelectedXabcdRatioId(selectedXabcdRatio.id);
    }
  }, [selectedXabcdRatio, selectedXabcdRatioId, xabcdEditorDrawing, xabcdEditorRatios]);

  // Fill the target box with the selected ratio's target (empty when it has none).
  useEffect(() => {
    setXabcdTargetDraft(selectedXabcdRatio ? formatXabcdTargetValue(selectedXabcdRatio.target) : '');
  }, [selectedXabcdRatio]);

  // The drawing in the risk/reward editor is gone: close the editor.
  useEffect(() => {
    if (positionEditorDrawingId && !positionEditorDrawing) {
      setPositionEditorDrawingId(null);
    }
  }, [positionEditorDrawing, positionEditorDrawingId]);

  // Fill the risk/reward text boxes whenever the plan changes. With no plan, clear them all.
  useEffect(() => {
    if (!positionPlanValues) {
      setPositionEntryDraft('');
      setPositionTargetDraft('');
      setPositionStopDraft('');
      setPositionAccountDraft('');
      setPositionRiskPercentDraft('');

      return;
    }

    // Entry and take profit always show. The stop shows only when the user set one (otherwise the
    // box is empty and the automatic stop shows as a hint).
    setPositionEntryDraft(formatPositionPlanNumber(positionPlanValues.entryPrice));
    setPositionTargetDraft(formatPositionPlanNumber(positionPlanValues.targetPrice));
    setPositionStopDraft(positionPlanValues.stopIsCustom ? formatPositionPlanNumber(positionPlanValues.stopPrice) : '');

    // Account size with 2 decimals. The risk percent box stays empty while it is the default 1%
    // and no account size is set.
    setPositionAccountDraft(formatPositionPlanNumber(positionPlanValues.accountSize, 2));
    setPositionRiskPercentDraft(positionPlanValues.accountSize !== null || positionPlanValues.riskPercent !== 1
      ? formatPositionPlanNumber(positionPlanValues.riskPercent, 2)
      : '');
  }, [positionPlanValues]);

  // The drawing being renamed is gone: close the rename pop-up.
  useEffect(() => {
    if (renameDrawingId && !renameDrawing) {
      setRenameDrawingId(null);
      setRenameDraft('');
    }
  }, [renameDrawing, renameDrawingId]);

  // Opens the "Add object" sheet at once (the helper also measures how fast the tap was handled).
  /**
   * Opens a bottom sheet action menu allowing the user to select a new drawing tool to add to the chart.
   */
  const handleOpenAddObjectSheet = useCallback(() => {
    runImmediateAction('chart.objects.addObjectSheet.open', () => setShowAddObjectSheet(true));
  }, []);

  // Close functions for each editor and the rename pop-up. Each clears that editor's state.
  const handleCloseStyleEditor = useCallback(() => {
    setStyleEditorDrawingId(null);
  }, []);

  // Close the Fibonacci editor and forget the selected level and typed text.
  const handleCloseFibLevelEditor = useCallback(() => {
    setFibEditorDrawingId(null);
    setSelectedFibLevelId(null);
    setFibLevelValueDraft('');
    setFibLevelLabelDraft('');
  }, []);

  // Close the Elliott wave editor and forget the selected point and typed label.
  const handleCloseElliottWaveEditor = useCallback(() => {
    setElliottEditorDrawingId(null);
    setSelectedElliottWaveId(null);
    setElliottWaveLabelDraft('');
  }, []);

  // Close the XABCD editor and forget the selected ratio and typed target.
  const handleCloseXabcdRatioEditor = useCallback(() => {
    setXabcdEditorDrawingId(null);
    setSelectedXabcdRatioId(null);
    setXabcdTargetDraft('');
  }, []);

  // Close the risk/reward editor (its boxes are cleared by the effect above).
  const handleClosePositionPlanEditor = useCallback(() => {
    setPositionEditorDrawingId(null);
  }, []);

  // Close the rename pop-up and forget the typed name.
  const handleCloseRenameDialog = useCallback(() => {
    setRenameDrawingId(null);
    setRenameDraft('');
  }, []);

  // Close the sheet and clear any tool that was already waiting.
  /**
   * Fired when the user selects a specific drawing tool from the 'Add Object' bottom sheet, activating the tool on the chart.
   */
  const handleSelectTool = useCallback((tool: ChartDrawingKind) => {
    setShowAddObjectSheet(false);
    clearPendingChartDrawingTool();

    // On the web version there is no drawing chart: only add a named entry to the old list.
    if (Platform.OS === 'web') {
      const selectedTool = DRAWING_TOOL_META[tool];
      addChartDrawing(`${selectedTool.label} ${legacyChartDrawings.length + 1}`);
      return;
    }

    // On the phone: turn off "lock all" and "hide all" so the new drawing can be drawn and seen.
    if (chartLockAll) {
      setChartLockAll(false);
    }

    if (chartHideAll) {
      setChartHideAll(false);
    }

    // Ask the chart to start this tool, then go back to the chart (or open it when there is no
    // screen to go back to).
    queueChartDrawingTool(tool);
    safeRouterBack(router, '/(tabs)/chart');
  }, [
    addChartDrawing,
    chartHideAll,
    chartLockAll,
    clearPendingChartDrawingTool,
    legacyChartDrawings.length,
    queueChartDrawingTool,
    setChartHideAll,
    setChartLockAll,
  ]);

  // A saved drawing record: delete it by id.
  /**
   * Deletes the selected drawing object from the chart permanently.
   */
  const handleRemoveDrawing = useCallback((drawing: DisplayDrawing) => {
    if (chartDrawings.length > 0 && drawing.supportsVisibility) {
      removeChartDrawingRecordForSymbol(chartSymbol, drawing.id);
      return;
    }

    // An old name-only drawing: delete it by name.
    removeChartDrawing(drawing.label);
  }, [chartDrawings.length, chartSymbol, removeChartDrawing, removeChartDrawingRecordForSymbol]);

  // Old name-only drawings cannot be hidden one by one.
  /**
   * Temporarily hides or shows a specific drawing object without deleting it.
   */
  const handleToggleDrawingVisibility = useCallback((drawing: DisplayDrawing) => {
    if (!drawing.supportsVisibility) {
      return;
    }

    // Flip the hidden flag of this drawing and save the list.
    const nextDrawings = chartDrawings.map((record) =>
      record.id === drawing.id
        ? { ...record, hidden: !record.hidden }
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, setChartDrawingRecordsForSymbol]);

  // Locks or unlocks a drawing (not possible for old name-only drawings) and closes the sheet.
  const handleToggleDrawingLock = useCallback((drawing: DisplayDrawing) => {
    if (!drawing.supportsVisibility) {
      return;
    }

    setSelectedDrawingId(null);
    setChartDrawingRecordsForSymbol(
      chartSymbol,
      toggleDrawingObjectLock(chartDrawings, drawing.id),
    );
  }, [chartDrawings, chartSymbol, setChartDrawingRecordsForSymbol]);

  // Closes the sheet and opens the rename pop-up with the current name filled in.
  const handleOpenRenameDialog = useCallback((drawing: DisplayDrawing) => {
    if (!drawing.supportsVisibility) {
      return;
    }

    setSelectedDrawingId(null);
    setRenameDrawingId(drawing.id);
    setRenameDraft(drawing.label);
  }, []);

  // Saves the new name (cleaned) and closes the pop-up.
  const handleSubmitRename = useCallback(() => {
    // The drawing no longer exists: just close.
    if (!renameDrawing) {
      handleCloseRenameDialog();
      return;
    }

    setChartDrawingRecordsForSymbol(
      chartSymbol,
      renameDrawingObjectRecord(chartDrawings, renameDrawing.id, renameDraft),
    );

    handleCloseRenameDialog();
  }, [
    chartDrawings,
    chartSymbol,
    handleCloseRenameDialog,
    renameDraft,
    renameDrawing,
    setChartDrawingRecordsForSymbol,
  ]);

  // Makes a copy of a drawing right after the original, and closes the sheet.
  const handleCloneDrawing = useCallback((drawing: DisplayDrawing) => {
    if (!drawing.supportsVisibility) {
      return;
    }

    setSelectedDrawingId(null);
    setChartDrawingRecordsForSymbol(
      chartSymbol,
      cloneDrawingObjectRecord(chartDrawings, drawing.id),
    );
  }, [chartDrawings, chartSymbol, setChartDrawingRecordsForSymbol]);

  // Opens the style editor for a drawing. The tool must support it.
  const handleOpenStyleEditor = useCallback((drawing: DisplayDrawing) => {
    if (!drawing.kind || !drawingSupportsStyleEditor(drawing.kind)) {
      return;
    }

    // Close the sheet and any other editor, so only one editor is open.
    setSelectedDrawingId(null);
    setFibEditorDrawingId(null);
    setElliottEditorDrawingId(null);
    setXabcdEditorDrawingId(null);
    setPositionEditorDrawingId(null);
    setStyleEditorDrawingId(drawing.id);
  }, []);

  // Opens the Fibonacci level editor (only for Fibonacci drawings) and closes the sheet and the
  // other editors.
  const handleOpenFibLevelEditor = useCallback((drawing: DisplayDrawing) => {
    if (!drawing.kind || !drawingSupportsFibLevelEditor(drawing.kind)) {
      return;
    }

    setSelectedDrawingId(null);
    setStyleEditorDrawingId(null);
    setElliottEditorDrawingId(null);
    setXabcdEditorDrawingId(null);
    setPositionEditorDrawingId(null);
    setFibEditorDrawingId(drawing.id);
  }, []);

  // Opens the Elliott wave editor (only for Elliott wave drawings) and closes the others.
  const handleOpenElliottWaveEditor = useCallback((drawing: DisplayDrawing) => {
    if (!drawing.kind || !drawingSupportsElliottWaveEditor(drawing.kind)) {
      return;
    }

    setSelectedDrawingId(null);
    setStyleEditorDrawingId(null);
    setFibEditorDrawingId(null);
    setXabcdEditorDrawingId(null);
    setPositionEditorDrawingId(null);
    setElliottEditorDrawingId(drawing.id);
  }, []);

  // Opens the XABCD ratio editor (only for XABCD drawings) and closes the others.
  const handleOpenXabcdRatioEditor = useCallback((drawing: DisplayDrawing) => {
    if (!drawing.kind || !drawingSupportsXabcdRatioEditor(drawing.kind)) {
      return;
    }

    setSelectedDrawingId(null);
    setStyleEditorDrawingId(null);
    setFibEditorDrawingId(null);
    setElliottEditorDrawingId(null);
    setPositionEditorDrawingId(null);
    setXabcdEditorDrawingId(drawing.id);
  }, []);

  // Opens the risk/reward editor (only for long/short position drawings) and closes the others.
  const handleOpenPositionPlanEditor = useCallback((drawing: DisplayDrawing) => {
    if (!drawing.kind || !drawingSupportsPositionPlanEditor(drawing.kind)) {
      return;
    }

    setSelectedDrawingId(null);
    setStyleEditorDrawingId(null);
    setFibEditorDrawingId(null);
    setElliottEditorDrawingId(null);
    setXabcdEditorDrawingId(null);
    setPositionEditorDrawingId(drawing.id);
  }, []);

  // Opens the Price Alerts screen with the form already filled from the selected drawing (price,
  // symbol, condition and message).
  const handleOpenPriceAlertFromDrawing = useCallback(() => {
    // The drawing cannot become an alert.
    if (!selectedDrawingPriceAlertDraft) {
      return;
    }

    setSelectedDrawingId(null);

    // Go to the alerts screen and pass the values in the address.
    router.push({
      pathname: '/chart/alerts',
      params: {
        condition: selectedDrawingPriceAlertDraft.condition,
        drawingId: selectedDrawingPriceAlertDraft.drawingId,
        drawingKind: selectedDrawingPriceAlertDraft.drawingKind,
        message: selectedDrawingPriceAlertDraft.message,
        price: selectedDrawingPriceAlertDraft.price,
        symbol: selectedDrawingPriceAlertDraft.symbol,
      },
    });
  }, [selectedDrawingPriceAlertDraft]);

  // Applies a style change from the style editor to the open drawing and saves the list.
  const handleUpdateDrawingStyle = useCallback((patch: DrawingStylePatch) => {
    // No drawing open in the style editor.
    if (!styleEditorDrawing) {
      return;
    }

    // Change only the open drawing and save the whole list.
    const nextDrawings = chartDrawings.map((record) =>
      record.id === styleEditorDrawing.id
        ? applyDrawingStylePatch(record, patch)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, setChartDrawingRecordsForSymbol, styleEditorDrawing]);

  // Applies a change to one Fibonacci level of the open drawing and saves the list.
  const handleUpdateFibLevel = useCallback((levelId: string, patch: Parameters<typeof applyFibLevelPatch>[2]) => {
    // No drawing open in the Fibonacci editor.
    if (!fibEditorDrawing) {
      return;
    }

    const nextDrawings = chartDrawings.map((record) =>
      record.id === fibEditorDrawing.id
        ? applyFibLevelPatch(record, levelId, patch)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, fibEditorDrawing, setChartDrawingRecordsForSymbol]);

  // Adds a level to the open Fibonacci drawing and selects the new level.
  const handleAddFibLevel = useCallback(() => {
    if (!fibEditorDrawing) {
      return;
    }

    // Remember the level ids before adding, to find which one is new.
    const currentIds = new Set(fibEditorLevels.map((level) => level.id));
    let nextSelectedLevelId = selectedFibLevelId;
    const nextDrawings = chartDrawings.map((record) => {
      if (record.id !== fibEditorDrawing.id) {
        return record;
      }

      // Add the level, then find the id that was not there before.
      const next = addFibLevel(record);
      const addedLevel = getFibLevelEditorLevels(next).find((level) => !currentIds.has(level.id));
      nextSelectedLevelId = addedLevel?.id ?? nextSelectedLevelId;

      return next;
    });

    // Select the new level and save.
    setSelectedFibLevelId(nextSelectedLevelId);
    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [
    chartDrawings,
    chartSymbol,
    fibEditorDrawing,
    fibEditorLevels,
    selectedFibLevelId,
    setChartDrawingRecordsForSymbol,
  ]);

  // Deletes the selected level and selects the first remaining one. The last level cannot be
  // deleted (the delete function keeps it).
  const handleRemoveSelectedFibLevel = useCallback(() => {
    // No drawing or no selected level.
    if (!fibEditorDrawing || !selectedFibLevel) {
      return;
    }

    let nextSelectedLevelId: string | null = null;
    const nextDrawings = chartDrawings.map((record) => {
      if (record.id !== fibEditorDrawing.id) {
        return record;
      }

      // Remove the level, then pick the first level left.
      const next = removeFibLevel(record, selectedFibLevel.id);
      nextSelectedLevelId = getFibLevelEditorLevels(next)[0]?.id ?? null;

      return next;
    });

    setSelectedFibLevelId(nextSelectedLevelId);
    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [
    chartDrawings,
    chartSymbol,
    fibEditorDrawing,
    selectedFibLevel,
    setChartDrawingRecordsForSymbol,
  ]);

  // Puts back the default levels and selects the first one.
  const handleResetFibLevels = useCallback(() => {
    if (!fibEditorDrawing) {
      return;
    }

    let nextSelectedLevelId: string | null = null;
    const nextDrawings = chartDrawings.map((record) => {
      if (record.id !== fibEditorDrawing.id) {
        return record;
      }

      // Reset, then pick the first level.
      const next = resetFibLevels(record);
      nextSelectedLevelId = getFibLevelEditorLevels(next)[0]?.id ?? null;

      return next;
    });

    setSelectedFibLevelId(nextSelectedLevelId);
    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, fibEditorDrawing, setChartDrawingRecordsForSymbol]);

  // Saves the typed level value when the user leaves the box or presses enter.
  const handleCommitFibLevelValue = useCallback(() => {
    if (!selectedFibLevel) {
      return;
    }

    // Not a valid number: put the saved value back in the box.
    const nextValue = parseFibLevelValue(fibLevelValueDraft);
    if (nextValue === null) {
      setFibLevelValueDraft(formatFibLevelValue(selectedFibLevel.value));
      return;
    }

    handleUpdateFibLevel(selectedFibLevel.id, { value: nextValue });
  }, [fibLevelValueDraft, handleUpdateFibLevel, selectedFibLevel]);

  // Saves the typed level label. An empty box falls back to the level value as label.
  const handleCommitFibLevelLabel = useCallback(() => {
    if (!selectedFibLevel) {
      return;
    }

    const nextLabel = fibLevelLabelDraft.trim() || formatFibLevelValue(selectedFibLevel.value);
    setFibLevelLabelDraft(nextLabel);
    handleUpdateFibLevel(selectedFibLevel.id, { label: nextLabel });
  }, [fibLevelLabelDraft, handleUpdateFibLevel, selectedFibLevel]);

  // Applies a change to one Elliott wave point of the open drawing and saves the list.
  const handleUpdateElliottWave = useCallback((waveId: string, patch: Parameters<typeof applyElliottWavePatch>[2]) => {
    // No drawing open in the Elliott wave editor.
    if (!elliottEditorDrawing) {
      return;
    }

    const nextDrawings = chartDrawings.map((record) =>
      record.id === elliottEditorDrawing.id
        ? applyElliottWavePatch(record, waveId, patch)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, elliottEditorDrawing, setChartDrawingRecordsForSymbol]);

  // Replaces all wave labels with the chosen preset.
  const handleApplyElliottWavePreset = useCallback((presetId: ElliottWavePresetId) => {
    if (!elliottEditorDrawing) {
      return;
    }

    const nextDrawings = chartDrawings.map((record) =>
      record.id === elliottEditorDrawing.id
        ? applyElliottWavePreset(record, presetId)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, elliottEditorDrawing, setChartDrawingRecordsForSymbol]);

  // Removes custom wave labels (back to 1 to 5).
  const handleResetElliottWaves = useCallback(() => {
    if (!elliottEditorDrawing) {
      return;
    }

    const nextDrawings = chartDrawings.map((record) =>
      record.id === elliottEditorDrawing.id
        ? resetElliottWaves(record)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, elliottEditorDrawing, setChartDrawingRecordsForSymbol]);

  // Saves the typed wave label when the user leaves the box or presses enter.
  const handleCommitElliottWaveLabel = useCallback(() => {
    if (!selectedElliottWave) {
      return;
    }

    handleUpdateElliottWave(selectedElliottWave.id, { label: elliottWaveLabelDraft });
  }, [elliottWaveLabelDraft, handleUpdateElliottWave, selectedElliottWave]);

  // Applies a change to one XABCD ratio of the open drawing and saves the list.
  const handleUpdateXabcdRatio = useCallback((ratioId: string, patch: Parameters<typeof applyXabcdRatioPatch>[2]) => {
    // No drawing open in the XABCD editor.
    if (!xabcdEditorDrawing) {
      return;
    }

    const nextDrawings = chartDrawings.map((record) =>
      record.id === xabcdEditorDrawing.id
        ? applyXabcdRatioPatch(record, ratioId, patch)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, setChartDrawingRecordsForSymbol, xabcdEditorDrawing]);

  // Sets all three targets from the chosen pattern preset.
  const handleApplyXabcdPreset = useCallback((presetId: XabcdPresetId) => {
    if (!xabcdEditorDrawing) {
      return;
    }

    const nextDrawings = chartDrawings.map((record) =>
      record.id === xabcdEditorDrawing.id
        ? applyXabcdRatioPreset(record, presetId)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, setChartDrawingRecordsForSymbol, xabcdEditorDrawing]);

  // Removes all target ratios.
  const handleResetXabcdRatios = useCallback(() => {
    if (!xabcdEditorDrawing) {
      return;
    }

    const nextDrawings = chartDrawings.map((record) =>
      record.id === xabcdEditorDrawing.id
        ? resetXabcdRatios(record)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, setChartDrawingRecordsForSymbol, xabcdEditorDrawing]);

  // Saves the typed target ratio when the user leaves the box or presses enter.
  const handleCommitXabcdTarget = useCallback(() => {
    if (!selectedXabcdRatio) {
      return;
    }

    // Empty box: remove the target.
    if (xabcdTargetDraft.trim().length === 0) {
      handleUpdateXabcdRatio(selectedXabcdRatio.id, { target: null });
      return;
    }

    // Not a valid number: put the saved target back in the box.
    const nextTarget = parseXabcdTargetValue(xabcdTargetDraft);
    if (nextTarget === null) {
      setXabcdTargetDraft(formatXabcdTargetValue(selectedXabcdRatio.target));
      return;
    }

    handleUpdateXabcdRatio(selectedXabcdRatio.id, { target: nextTarget });
  }, [handleUpdateXabcdRatio, selectedXabcdRatio, xabcdTargetDraft]);

  // Applies a change to the risk/reward plan of the open drawing and saves the list.
  const handleUpdatePositionPlan = useCallback((patch: Parameters<typeof applyPositionPlanPatch>[1]) => {
    // No drawing open in the risk/reward editor.
    if (!positionEditorDrawing) {
      return;
    }

    const nextDrawings = chartDrawings.map((record) =>
      record.id === positionEditorDrawing.id
        ? applyPositionPlanPatch(record, patch)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, positionEditorDrawing, setChartDrawingRecordsForSymbol]);

  // Removes the saved plan (stop, account size, risk percent).
  const handleResetPositionPlan = useCallback(() => {
    if (!positionEditorDrawing) {
      return;
    }

    const nextDrawings = chartDrawings.map((record) =>
      record.id === positionEditorDrawing.id
        ? resetPositionPlan(record)
        : record,
    );

    setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
  }, [chartDrawings, chartSymbol, positionEditorDrawing, setChartDrawingRecordsForSymbol]);

  // Saves the typed entry price. An invalid number puts the saved price back in the box.
  const handleCommitPositionEntry = useCallback(() => {
    if (!positionPlanValues) {
      return;
    }

    const nextEntry = parsePositionPlanNumber(positionEntryDraft);
    if (nextEntry === null) {
      setPositionEntryDraft(formatPositionPlanNumber(positionPlanValues.entryPrice));
      return;
    }

    handleUpdatePositionPlan({ entryPrice: nextEntry });
  }, [handleUpdatePositionPlan, positionEntryDraft, positionPlanValues]);

  // Saves the typed take profit price. An invalid number puts the saved price back in the box.
  const handleCommitPositionTarget = useCallback(() => {
    if (!positionPlanValues) {
      return;
    }

    const nextTarget = parsePositionPlanNumber(positionTargetDraft);
    if (nextTarget === null) {
      setPositionTargetDraft(formatPositionPlanNumber(positionPlanValues.targetPrice));
      return;
    }

    handleUpdatePositionPlan({ targetPrice: nextTarget });
  }, [handleUpdatePositionPlan, positionPlanValues, positionTargetDraft]);

  // Saves the typed stop loss price.
  const handleCommitPositionStop = useCallback(() => {
    if (!positionPlanValues) {
      return;
    }

    // Empty box: go back to the automatic stop (same distance as the target, other side).
    if (positionStopDraft.trim().length === 0) {
      handleUpdatePositionPlan({ stopPrice: null });
      return;
    }

    // Not a valid number: show the saved custom stop again (or nothing).
    const nextStop = parsePositionPlanNumber(positionStopDraft);
    if (nextStop === null) {
      setPositionStopDraft(positionPlanValues.stopIsCustom ? formatPositionPlanNumber(positionPlanValues.stopPrice) : '');
      return;
    }

    handleUpdatePositionPlan({ stopPrice: nextStop });
  }, [handleUpdatePositionPlan, positionPlanValues, positionStopDraft]);

  // Saves the typed account size. Empty removes it; invalid puts the saved value back.
  const handleCommitPositionAccount = useCallback(() => {
    if (!positionPlanValues) {
      return;
    }

    // Empty box: remove the account size.
    if (positionAccountDraft.trim().length === 0) {
      handleUpdatePositionPlan({ accountSize: null });
      return;
    }

    const nextAccount = parsePositionPlanNumber(positionAccountDraft);
    if (nextAccount === null) {
      setPositionAccountDraft(formatPositionPlanNumber(positionPlanValues.accountSize, 2));
      return;
    }

    handleUpdatePositionPlan({ accountSize: nextAccount });
  }, [handleUpdatePositionPlan, positionAccountDraft, positionPlanValues]);

  // Saves the typed risk percent. Empty goes back to the default 1%; invalid puts the saved value
  // back.
  const handleCommitPositionRiskPercent = useCallback(() => {
    if (!positionPlanValues) {
      return;
    }

    // Empty box: back to the default.
    if (positionRiskPercentDraft.trim().length === 0) {
      handleUpdatePositionPlan({ riskPercent: null });
      return;
    }

    const nextRiskPercent = parsePositionPlanRiskPercent(positionRiskPercentDraft);
    if (nextRiskPercent === null) {
      setPositionRiskPercentDraft(formatPositionPlanNumber(positionPlanValues.riskPercent, 2));
      return;
    }

    handleUpdatePositionPlan({ riskPercent: nextRiskPercent });
  }, [handleUpdatePositionPlan, positionPlanValues, positionRiskPercentDraft]);

  // The rows of the "Add object" sheet: one per tool, with its name, coloured icon and tap action.
  const addObjectActions = useMemo(
    () =>
      ADD_OBJECT_TOOLS.map((tool) => {
        const meta = DRAWING_TOOL_META[tool];

        return {
          label: t(meta.label),
          icon: <meta.Icon color={meta.accent} />,
          onPress: () => handleSelectTool(tool),
        };
      }),
    [handleSelectTool, t],
  );

  // The rows of the action sheet for the tapped drawing. Which rows show depends on the drawing.
  const selectedDrawingActions = useMemo(() => {
    // No drawing tapped: no rows.
    if (!selectedDrawing) {
      return [];
    }

    const actions: Array<{ label: string; danger?: boolean; onPress?: () => void }> = [];

    // Saved drawings (not old name-only ones) can be renamed and locked/unlocked.
    if (selectedDrawing.supportsVisibility) {
      actions.push({
        label: t('Rename'),
        onPress: () => handleOpenRenameDialog(selectedDrawing),
      });

      actions.push({
        label: selectedDrawing.locked ? t('Unlock object') : t('Lock object'),
        onPress: () => handleToggleDrawingLock(selectedDrawing),
      });
    }

    // Fibonacci drawings: "Edit Fibonacci levels".
    if (selectedDrawing.kind && drawingSupportsFibLevelEditor(selectedDrawing.kind)) {
      actions.push({
        label: t('Edit Fibonacci levels'),
        onPress: () => handleOpenFibLevelEditor(selectedDrawing),
      });
    }

    // Elliott wave drawings: "Edit Elliott waves".
    if (selectedDrawing.kind && drawingSupportsElliottWaveEditor(selectedDrawing.kind)) {
      actions.push({
        label: t('Edit Elliott waves'),
        onPress: () => handleOpenElliottWaveEditor(selectedDrawing),
      });
    }

    // XABCD drawings: "Edit XABCD ratios".
    if (selectedDrawing.kind && drawingSupportsXabcdRatioEditor(selectedDrawing.kind)) {
      actions.push({
        label: t('Edit XABCD ratios'),
        onPress: () => handleOpenXabcdRatioEditor(selectedDrawing),
      });
    }

    // Long/short position drawings: "Edit risk / reward".
    if (selectedDrawing.kind && drawingSupportsPositionPlanEditor(selectedDrawing.kind)) {
      actions.push({
        label: t('Edit risk / reward'),
        onPress: () => handleOpenPositionPlanEditor(selectedDrawing),
      });
    }

    // Tools with a style editor: "Edit style".
    if (selectedDrawing.kind && drawingSupportsStyleEditor(selectedDrawing.kind)) {
      actions.push({
        label: t('Edit style'),
        onPress: () => handleOpenStyleEditor(selectedDrawing),
      });
    }

    // Single-price drawings: "Create price alert".
    if (selectedDrawingPriceAlertDraft) {
      actions.push({
        label: t('Create price alert'),
        onPress: handleOpenPriceAlertFromDrawing,
      });
    }

    // Saved drawings can be cloned and hidden/shown.
    if (selectedDrawing.supportsVisibility) {
      actions.push({
        label: t('Duplicate / clone'),
        onPress: () => handleCloneDrawing(selectedDrawing),
      });

      actions.push({
        label: selectedDrawing.hidden ? t('Show on chart') : t('Hide on chart'),
        onPress: () => handleToggleDrawingVisibility(selectedDrawing),
      });
    }

    // "Add another ..." starts the same tool again on the chart.
    if (selectedDrawing.kind && ADD_OBJECT_TOOLS.includes(selectedDrawing.kind)) {
      actions.push({
        label: `${t('Add another')} ${t(DRAWING_TOOL_META[selectedDrawing.kind].label)}`,
        onPress: () => handleSelectTool(selectedDrawing.kind as ChartDrawingKind),
      });
    }

    // "Delete" is always last and shown in red.
    actions.push({
      label: t('Delete'),
      danger: true,
      onPress: () => handleRemoveDrawing(selectedDrawing),
    });

    return actions;
  }, [
    handleCloneDrawing,
    handleOpenElliottWaveEditor,
    handleOpenFibLevelEditor,
    handleOpenPositionPlanEditor,
    handleOpenRenameDialog,
    handleOpenXabcdRatioEditor,
    handleOpenPriceAlertFromDrawing,
    handleOpenStyleEditor,
    handleRemoveDrawing,
    handleSelectTool,
    handleToggleDrawingLock,
    handleToggleDrawingVisibility,
    selectedDrawing,
    selectedDrawingPriceAlertDraft,
    t,
  ]);

  // Which editor is open (at most one), and whether any editor is open.
  const styleEditorOpen = Boolean(styleEditorDrawing && styleEditorValues);
  const fibLevelEditorOpen = Boolean(fibEditorDrawing);
  const elliottWaveEditorOpen = Boolean(elliottEditorDrawing);
  const xabcdRatioEditorOpen = Boolean(xabcdEditorDrawing);
  const positionPlanEditorOpen = Boolean(positionEditorDrawing && positionPlanValues);
  const editorOpen = styleEditorOpen || fibLevelEditorOpen || elliottWaveEditorOpen || xabcdRatioEditorOpen || positionPlanEditorOpen;

  // The close function of the open editor (used by Back and by the check mark).
  const closeOpenEditor = fibLevelEditorOpen
    ? handleCloseFibLevelEditor
    : (elliottWaveEditorOpen
      ? handleCloseElliottWaveEditor
      : (xabcdRatioEditorOpen
        ? handleCloseXabcdRatioEditor
        : (positionPlanEditorOpen ? handleClosePositionPlanEditor : handleCloseStyleEditor)));

  // The header title of the open editor.
  const editorHeaderTitle = fibLevelEditorOpen
    ? t('Fib levels')
    : (elliottWaveEditorOpen
      ? t('Elliott waves')
      : (xabcdRatioEditorOpen
        ? t('XABCD ratios')
        : (positionPlanEditorOpen ? t('Risk / reward') : t('Style'))));

  // The name that would be saved after cleaning. Save is disabled when it equals the current name.
  const renameLabelPreview = renameDrawing
    ? sanitizeDrawingObjectLabel(renameDraft, renameDrawing.label)
    : '';

  const renameSaveDisabled = renameDrawing
    ? renameLabelPreview === renameDrawing.label
    : true;

  // The page. Its first layout reports to the launch controller that the launch copy can be
  // removed.
  return (
    <Screen
      collapsable={false}
      onLayout={handleLaunchBodyLayout}
      style={styles.screen}
    >
      {/* Header. With an editor open: the editor name, the drawing name as subtitle, and Back and
          the check mark both close the editor. Otherwise: "Objects", "<symbol> chart objects", Back
          returns to the chart and "+" opens the Add object sheet. */}
      <ObjectsScreenHeader
        title={editorOpen ? editorHeaderTitle : t('Objects')}
        subtitle={fibEditorDrawing?.label ?? elliottEditorDrawing?.label ?? xabcdEditorDrawing?.label ?? positionEditorDrawing?.label ?? styleEditorDrawing?.label ?? formatObjectsHomeSubtitle(chartSymbol, t)}
        action={editorOpen ? 'done' : 'add'}
        topInset={insets.top}
        isDark={isDark}
        styles={styles}
        onBack={editorOpen ? closeOpenEditor : () => safeRouterBack(router, '/(tabs)/chart')}
        onAction={editorOpen ? closeOpenEditor : handleOpenAddObjectSheet}
      />

      {/* Scrolling body: home view renders a virtualized FlatList with fixed getItemLayout;
          sub-editors render inside a ScrollView. */}
      {!editorOpen ? (
        <ObjectsHomeSections
          displayDrawings={displayDrawings}
          chartLockAll={chartLockAll}
          chartHideAll={chartHideAll}
          isDark={isDark}
          styles={styles}
          t={t}
          onOpenAddObject={handleOpenAddObjectSheet}
          onSelectTool={handleSelectTool}
          onSetLockAll={setChartLockAll}
          onSetHideAll={setChartHideAll}
          onSelectDrawing={setSelectedDrawingId}
          virtualized
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 24 }}
        />
      ) : (
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 24 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Fibonacci level editor. */}
        {fibEditorDrawing ? (
          <>
            {/* "Levels": one row per level. */}
            <Text style={styles.sectionLabel}>{t('Levels')}</Text>
            <View style={styles.panel}>
              {fibEditorLevels.map((level, index) => {
                // The level's colour and whether it is the selected one.
                const color = level.lineColor ?? level.color ?? '#64748B';
                const selected = selectedFibLevel?.id === level.id;

                return (
                  <React.Fragment key={level.id}>
                    {/* Tapping a row selects the level (it gets a tint and a check mark). */}
                    <Pressable
                      style={[styles.fibLevelRow, selected && styles.fibLevelRowSelected]}
                      onPress={() => setSelectedFibLevelId(level.id)}
                    >
                      {/* Colour dot, level label, and value with percent (for example "0.618 |
                          61.8%"). */}
                      <View style={styles.rowLeft}>
                        <View style={[styles.fibLevelColorDot, { backgroundColor: color }]} />
                        <View style={styles.rowCopy}>
                          <Text style={styles.rowTitle} numberOfLines={1}>{level.label}</Text>
                          <Text style={styles.rowSubtitle} numberOfLines={1}>
                            {formatFibLevelValue(level.value)} | {formatFibLevelPercent(level.value)}
                          </Text>
                        </View>
                      </View>

                      {/* Check mark when selected, and a switch to show or hide this level on the
                          chart. */}
                      <View style={styles.fibLevelRight}>
                        {selected ? <Ionicons name="checkmark-circle" size={18} color="#2563EB" /> : null}
                        <Switch
                          value={level.visible}
                          onValueChange={(visible) => handleUpdateFibLevel(level.id, { visible })}
                          trackColor={{ false: isDark ? '#1E1E1E' : '#CBD5E1', true: '#3B82F6' }}
                          thumbColor="#FFFFFF"
                        />
                      </View>
                    </Pressable>

                    {/* Divider between rows (not after the last one). */}
                    {index < fibEditorLevels.length - 1 ? <View style={styles.panelDivider} /> : null}
                  </React.Fragment>
                );
              })}
            </View>

            {/* "Add level" and "Reset" buttons. */}
            <View style={[styles.panel, styles.fibActionPanel]}>
              <Pressable style={styles.fibActionButton} onPress={handleAddFibLevel}>
                <Ionicons name="add-circle-outline" size={18} color="#2563EB" />
                <Text style={styles.fibActionText}>{t('Add level')}</Text>
              </Pressable>
              <View style={styles.fibActionDivider} />
              <Pressable style={styles.fibActionButton} onPress={handleResetFibLevels}>
                <Ionicons name="refresh-outline" size={18} color="#2563EB" />
                <Text style={styles.fibActionText}>{t('Reset')}</Text>
              </Pressable>
            </View>

            {/* Settings of the selected level. */}
            {selectedFibLevel ? (
              <>
                <Text style={styles.sectionLabel}>{t('Selected level')}</Text>
                <View style={styles.panel}>
                  {/* Value box (numbers only). Saved when the user leaves the box or presses enter. */}
                  <View style={styles.fibInputRow}>
                    <Text style={styles.styleControlLabel}>{t('Value')}</Text>

                    {/* Number keypad; the text is selected on focus so typing replaces it. */}
                    <TextInput
                      value={fibLevelValueDraft}
                      onChangeText={setFibLevelValueDraft}
                      onBlur={handleCommitFibLevelValue}
                      onSubmitEditing={handleCommitFibLevelValue}
                      keyboardType="decimal-pad"
                      selectTextOnFocus
                      style={styles.fibTextInput}
                    />
                  </View>
                  <View style={styles.panelDivider} />

                  {/* Label box (max 24 characters). Saved the same way. */}
                  <View style={styles.fibInputRow}>
                    <Text style={styles.styleControlLabel}>{t('Label')}</Text>
                    <TextInput
                      value={fibLevelLabelDraft}
                      onChangeText={setFibLevelLabelDraft}
                      onBlur={handleCommitFibLevelLabel}
                      onSubmitEditing={handleCommitFibLevelLabel}
                      selectTextOnFocus
                      maxLength={24}
                      style={styles.fibTextInput}
                    />
                  </View>
                </View>

                {/* "Color": one round swatch per colour; the level's colour has a check mark. */}
                <Text style={styles.sectionLabel}>{t('Color')}</Text>
                <View style={[styles.panel, styles.colorSwatchPanel]}>
                  {DRAWING_STYLE_COLOR_SWATCHES.map((color) => {
                    // Is this swatch the level's current colour?
                    const active = color.toLowerCase() === (selectedFibLevel.lineColor ?? selectedFibLevel.color ?? '').toLowerCase();

                    return (
                      <Pressable
                        key={color}
                        style={[
                          styles.colorSwatch,
                          { backgroundColor: color },
                          color === '#FFFFFF' && styles.colorSwatchLight,
                          active && styles.colorSwatchActive,
                        ]}
                        onPress={() => handleUpdateFibLevel(selectedFibLevel.id, { color })}
                        accessibilityLabel={`Set Fibonacci level color ${color}`}
                      >
                        {/* Check mark, dark on the white swatch and white on the others. */}
                        {active ? (
                          <Ionicons name="checkmark" size={18} color={color === '#FFFFFF' ? '#0F172A' : '#FFFFFF'} />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>

                {/* "Stroke": line width stepper and line type buttons (solid / dashed / dotted). */}
                <Text style={styles.sectionLabel}>{t('Stroke')}</Text>
                <View style={[styles.panel, styles.styleControlsPanel]}>
                  {/* Width: minus and plus change it by 1 (kept between 1 and 5). */}
                  <StyleStepper
                    label={t('Width')}
                    value={`${Number((selectedFibLevel.lineWidth ?? 1).toFixed(2))}px`}
                    onDecrease={() =>
                      handleUpdateFibLevel(selectedFibLevel.id, { lineWidth: (selectedFibLevel.lineWidth ?? 1) - 1 })
                    }
                    onIncrease={() =>
                      handleUpdateFibLevel(selectedFibLevel.id, { lineWidth: (selectedFibLevel.lineWidth ?? 1) + 1 })
                    }
                    styles={styles}
                  />
                  <View style={styles.panelDivider} />

                  {/* Line type buttons. */}
                  <View style={styles.styleControlBlock}>
                    <Text style={styles.styleControlLabel}>{t('Pattern')}</Text>
                    <StyleSegmentedControl<DrawingStyleLineStyle>
                      options={DRAWING_STYLE_LINE_STYLE_OPTIONS}
                      value={selectedFibLevel.lineStyle ?? 'solid'}
                      onChange={(lineStyle) => handleUpdateFibLevel(selectedFibLevel.id, { lineStyle })}
                      styles={styles}
                    />
                  </View>
                </View>

                {/* "Labels": switches to show the price and the percent next to this level on the
                    chart. */}
                <Text style={styles.sectionLabel}>{t('Labels')}</Text>
                <View style={styles.panel}>
                  {/* Show the price next to the level. */}
                  <ToggleRow
                    label={t('Price label')}
                    description={t('Show price beside this level')}
                    value={selectedFibLevel.showPrice !== false}
                    onValueChange={(showPrice) => handleUpdateFibLevel(selectedFibLevel.id, { showPrice })}
                    styles={styles}
                    isDark={isDark}
                  />
                  <View style={styles.panelDivider} />

                  {/* Show the percent next to the level. */}
                  <ToggleRow
                    label={t('Percent label')}
                    description={t('Show percent beside this level')}
                    value={selectedFibLevel.showPercent !== false}
                    onValueChange={(showPercent) => handleUpdateFibLevel(selectedFibLevel.id, { showPercent })}
                    styles={styles}
                    isDark={isDark}
                  />
                </View>

                {/* Red "Delete selected level" button. Grey and disabled when only one level is
                    left. */}
                <View style={styles.panel}>
                  {/* Delete button; it cannot be pressed when only one level is left. */}
                  <Pressable
                    style={[
                      styles.fibDeleteButton,
                      fibEditorLevels.length <= 1 && styles.fibDeleteButtonDisabled,
                    ]}
                    onPress={handleRemoveSelectedFibLevel}
                    disabled={fibEditorLevels.length <= 1}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={18}
                      color={fibEditorLevels.length <= 1 ? (isDark ? '#64748B' : '#94A3B8') : '#EF4444'}
                    />
                    <Text
                      style={[
                        styles.fibDeleteText,
                        fibEditorLevels.length <= 1 && styles.fibDeleteTextDisabled,
                      ]}
                    >
                      {t('Delete selected level')}
                    </Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </>
        ) : elliottEditorDrawing ? (
          // Elliott wave editor.
          <>
            {/* "Wave pattern": the presets. Tapping one sets all labels; the matching preset has a
                check mark. */}
            <Text style={styles.sectionLabel}>{t('Wave pattern')}</Text>
            <View style={styles.panel}>
              {/* One row per preset with its name and description. */}
              {ELLIOTT_WAVE_PRESETS.map((preset, index) => {
                const active = activeElliottPresetId === preset.id;

                return (
                  <React.Fragment key={preset.id}>
                    <Pressable
                      style={[styles.fibLevelRow, active && styles.fibLevelRowSelected]}
                      onPress={() => handleApplyElliottWavePreset(preset.id)}
                    >
                      <View style={styles.rowLeft}>
                        <View style={styles.rowCopy}>
                          <Text style={styles.rowTitle} numberOfLines={1}>{t(preset.label)}</Text>
                          <Text style={styles.rowSubtitle} numberOfLines={1}>{t(preset.description)}</Text>
                        </View>
                      </View>
                      {active ? <Ionicons name="checkmark-circle" size={18} color="#2563EB" /> : null}
                    </Pressable>
                    {index < ELLIOTT_WAVE_PRESETS.length - 1 ? <View style={styles.panelDivider} /> : null}
                  </React.Fragment>
                );
              })}
            </View>

            {/* "Waves": one row per point with its label and a show/hide switch. Tapping selects
                it. */}
            <Text style={styles.sectionLabel}>{t('Waves')}</Text>
            <View style={styles.panel}>
              {/* One row per wave point. */}
              {elliottEditorWaves.map((wave, index) => {
                const selected = selectedElliottWave?.id === wave.id;

                return (
                  <React.Fragment key={wave.id}>
                    <Pressable
                      style={[styles.fibLevelRow, selected && styles.fibLevelRowSelected]}
                      onPress={() => setSelectedElliottWaveId(wave.id)}
                    >
                      <View style={styles.rowLeft}>
                        <View style={styles.rowCopy}>
                          {/* Label (or "No label"), and "Origin pivot" or "Wave N pivot" under it. */}
                          <Text style={styles.rowTitle} numberOfLines={1}>{wave.label || t('No label')}</Text>
                          <Text style={styles.rowSubtitle} numberOfLines={1}>
                            {index === 0 ? t('Origin pivot') : t('Wave {index} pivot').replace('{index}', String(index))}
                          </Text>
                        </View>
                      </View>

                      {/* Check mark when selected, and the show/hide switch for this label. */}
                      <View style={styles.fibLevelRight}>
                        {selected ? <Ionicons name="checkmark-circle" size={18} color="#2563EB" /> : null}
                        <Switch
                          value={wave.visible}
                          onValueChange={(visible) => handleUpdateElliottWave(wave.id, { visible })}
                          trackColor={{ false: isDark ? '#1E1E1E' : '#CBD5E1', true: '#3B82F6' }}
                          thumbColor="#FFFFFF"
                        />
                      </View>
                    </Pressable>
                    {index < elliottEditorWaves.length - 1 ? <View style={styles.panelDivider} /> : null}
                  </React.Fragment>
                );
              })}
            </View>

            {/* "Reset" button: back to the default labels. */}
            <View style={[styles.panel, styles.fibActionPanel]}>
              <Pressable style={styles.fibActionButton} onPress={handleResetElliottWaves}>
                <Ionicons name="refresh-outline" size={18} color="#2563EB" />
                <Text style={styles.fibActionText}>{t('Reset')}</Text>
              </Pressable>
            </View>

            {/* Label box of the selected point (max 12 characters), saved when the user leaves it. */}
            {selectedElliottWave ? (
              <>
                <Text style={styles.sectionLabel}>{t('Selected wave')}</Text>
                <View style={styles.panel}>
                  <View style={styles.fibInputRow}>
                    <Text style={styles.styleControlLabel}>{t('Label')}</Text>

                    {/* Empty shows "No label" as a hint. */}
                    <TextInput
                      value={elliottWaveLabelDraft}
                      onChangeText={setElliottWaveLabelDraft}
                      onBlur={handleCommitElliottWaveLabel}
                      onSubmitEditing={handleCommitElliottWaveLabel}
                      selectTextOnFocus
                      maxLength={12}
                      placeholder={t('No label')}
                      style={styles.fibTextInput}
                    />
                  </View>
                </View>
              </>
            ) : null}
          </>
        ) : xabcdEditorDrawing ? (
          // XABCD ratio editor.
          <>
            {/* "Harmonic pattern": Gartley, Bat, Butterfly, Crab. Tapping one sets all three
                targets. */}
            <Text style={styles.sectionLabel}>{t('Harmonic pattern')}</Text>
            <View style={styles.panel}>
              {/* One row per pattern with its target numbers. */}
              {XABCD_PRESETS.map((preset, index) => {
                const active = activeXabcdPresetId === preset.id;

                return (
                  <React.Fragment key={preset.id}>
                    <Pressable
                      style={[styles.fibLevelRow, active && styles.fibLevelRowSelected]}
                      onPress={() => handleApplyXabcdPreset(preset.id)}
                    >
                      <View style={styles.rowLeft}>
                        <View style={styles.rowCopy}>
                          <Text style={styles.rowTitle} numberOfLines={1}>{t(preset.label)}</Text>
                          <Text style={styles.rowSubtitle} numberOfLines={1}>{preset.description}</Text>
                        </View>
                      </View>
                      {active ? <Ionicons name="checkmark-circle" size={18} color="#2563EB" /> : null}
                    </Pressable>
                    {index < XABCD_PRESETS.length - 1 ? <View style={styles.panelDivider} /> : null}
                  </React.Fragment>
                );
              })}
            </View>

            {/* "Leg ratios": one row per ratio with its target and a show/hide switch. Tapping
                selects it. */}
            <Text style={styles.sectionLabel}>{t('Leg ratios')}</Text>
            <View style={styles.panel}>
              {/* One row per ratio. */}
              {xabcdEditorRatios.map((ratio, index) => {
                // Row title and description for this ratio, and "Target 1.272" or "No target".
                const leg = XABCD_RATIO_LEGS[index];
                const selected = selectedXabcdRatio?.id === ratio.id;
                const targetText = ratio.target !== null
                  ? `${t('Target')} ${formatXabcdTargetValue(ratio.target)}`
                  : t('No target');

                return (
                  <React.Fragment key={ratio.id}>
                    <Pressable
                      style={[styles.fibLevelRow, selected && styles.fibLevelRowSelected]}
                      onPress={() => setSelectedXabcdRatioId(ratio.id)}
                    >
                      <View style={styles.rowLeft}>
                        <View style={styles.rowCopy}>
                          <Text style={styles.rowTitle} numberOfLines={1}>{leg?.title ?? ratio.id}</Text>
                          <Text style={styles.rowSubtitle} numberOfLines={1}>
                            {leg ? t(leg.description) : ''} | {targetText}
                          </Text>
                        </View>
                      </View>

                      {/* Check mark when selected, and the show/hide switch for this ratio label. */}
                      <View style={styles.fibLevelRight}>
                        {selected ? <Ionicons name="checkmark-circle" size={18} color="#2563EB" /> : null}
                        <Switch
                          value={ratio.visible}
                          onValueChange={(visible) => handleUpdateXabcdRatio(ratio.id, { visible })}
                          trackColor={{ false: isDark ? '#1E1E1E' : '#CBD5E1', true: '#3B82F6' }}
                          thumbColor="#FFFFFF"
                        />
                      </View>
                    </Pressable>
                    {index < xabcdEditorRatios.length - 1 ? <View style={styles.panelDivider} /> : null}
                  </React.Fragment>
                );
              })}
            </View>

            {/* "Reset" button: removes all targets. */}
            <View style={[styles.panel, styles.fibActionPanel]}>
              <Pressable style={styles.fibActionButton} onPress={handleResetXabcdRatios}>
                <Ionicons name="refresh-outline" size={18} color="#2563EB" />
                <Text style={styles.fibActionText}>{t('Reset')}</Text>
              </Pressable>
            </View>

            {/* Target box of the selected ratio (empty means no target), plus a short help text. */}
            {selectedXabcdRatio ? (
              <>
                <Text style={styles.sectionLabel}>{t('Selected leg')}</Text>
                <View style={styles.panel}>
                  <View style={styles.fibInputRow}>
                    <Text style={styles.styleControlLabel}>{t('Target')}</Text>

                    {/* Number keypad; empty shows "No target" as a hint. */}
                    <TextInput
                      value={xabcdTargetDraft}
                      onChangeText={setXabcdTargetDraft}
                      onBlur={handleCommitXabcdTarget}
                      onSubmitEditing={handleCommitXabcdTarget}
                      keyboardType="decimal-pad"
                      selectTextOnFocus
                      placeholder={t('No target')}
                      style={styles.fibTextInput}
                    />
                  </View>
                </View>

                {/* Help: the chart shows "measured / target" and turns the label green when they
                    match. */}
                <Text style={styles.sectionLabel}>
                  {t('Chart shows measured / target; the label turns green when they match within 0.05')}
                </Text>
              </>
            ) : null}
          </>
        ) : positionEditorDrawing && positionPlanValues ? (
          // Risk/reward (position plan) editor.
          <>
            {/* "Plan summary": direction, risk/reward ratio, reward and risk per unit of price. */}
            <Text style={styles.sectionLabel}>{t('Plan summary')}</Text>
            <View style={styles.panel}>
              {/* Long or Short. */}
              <View style={styles.fibInputRow}>
                <Text style={styles.styleControlLabel}>{t('Direction')}</Text>
                <Text style={styles.rowTitle}>
                  {positionPlanValues.direction === 'short' ? t('Short') : t('Long')}
                </Text>
              </View>
              <View style={styles.panelDivider} />

              {/* Risk/reward ratio, for example "1 : 2.5". */}
              <View style={styles.fibInputRow}>
                <Text style={styles.styleControlLabel}>{t('Risk : reward')}</Text>
                <Text style={styles.rowTitle}>{formatPositionPlanRiskReward(positionPlanValues.riskReward)}</Text>
              </View>
              <View style={styles.panelDivider} />

              {/* Price distance to the take profit, then to the stop loss. */}
              <View style={styles.fibInputRow}>
                <Text style={styles.styleControlLabel}>{t('Reward / unit')}</Text>
                <Text style={styles.rowTitle}>{formatPositionPlanNumber(positionPlanValues.rewardPerUnit) || '0'}</Text>
              </View>
              <View style={styles.panelDivider} />
              <View style={styles.fibInputRow}>
                <Text style={styles.styleControlLabel}>{t('Risk / unit')}</Text>
                <Text style={styles.rowTitle}>{formatPositionPlanNumber(positionPlanValues.riskPerUnit) || '0'}</Text>
              </View>

              {/* With an account size: money at risk, money to gain and position size. */}
              {positionPlanValues.accountSize !== null ? (
                <>
                  <View style={styles.panelDivider} />

                  {/* Money at risk, money to gain (dash when unknown) and position size. */}
                  <View style={styles.fibInputRow}>
                    <Text style={styles.styleControlLabel}>{t('Risk amount')}</Text>
                    <Text style={styles.rowTitle}>{formatPositionPlanNumber(positionPlanValues.riskAmount, 2)}</Text>
                  </View>
                  <View style={styles.panelDivider} />
                  <View style={styles.fibInputRow}>
                    <Text style={styles.styleControlLabel}>{t('Reward amount')}</Text>
                    <Text style={styles.rowTitle}>
                      {formatPositionPlanNumber(positionPlanValues.rewardAmount, 2) || '—'}
                    </Text>
                  </View>
                  <View style={styles.panelDivider} />
                  <View style={styles.fibInputRow}>
                    <Text style={styles.styleControlLabel}>{t('Position size')}</Text>
                    <Text style={styles.rowTitle}>
                      {formatPositionPlanNumber(positionPlanValues.quantity, 2) || '—'}
                    </Text>
                  </View>
                </>
              ) : null}
            </View>

            {/* "Price levels": entry, take profit and stop loss boxes. Each is saved when the user
                leaves it. The empty stop box shows the automatic 1:1 stop as a hint. */}
            <Text style={styles.sectionLabel}>{t('Price levels')}</Text>
            <View style={styles.panel}>
              {/* Entry price box. */}
              <View style={styles.fibInputRow}>
                <Text style={styles.styleControlLabel}>{t('Entry')}</Text>
                <TextInput
                  value={positionEntryDraft}
                  onChangeText={setPositionEntryDraft}
                  onBlur={handleCommitPositionEntry}
                  onSubmitEditing={handleCommitPositionEntry}
                  keyboardType="decimal-pad"
                  selectTextOnFocus
                  style={styles.fibTextInput}
                />
              </View>
              <View style={styles.panelDivider} />

              {/* Take profit price box. */}
              <View style={styles.fibInputRow}>
                <Text style={styles.styleControlLabel}>{t('Take Profit')}</Text>
                <TextInput
                  value={positionTargetDraft}
                  onChangeText={setPositionTargetDraft}
                  onBlur={handleCommitPositionTarget}
                  onSubmitEditing={handleCommitPositionTarget}
                  keyboardType="decimal-pad"
                  selectTextOnFocus
                  style={styles.fibTextInput}
                />
              </View>
              <View style={styles.panelDivider} />

              {/* Stop loss price box. */}
              <View style={styles.fibInputRow}>
                <Text style={styles.styleControlLabel}>{t('Stop Loss')}</Text>
                <TextInput
                  value={positionStopDraft}
                  onChangeText={setPositionStopDraft}
                  onBlur={handleCommitPositionStop}
                  onSubmitEditing={handleCommitPositionStop}
                  keyboardType="decimal-pad"
                  selectTextOnFocus
                  placeholder={`${formatPositionPlanNumber(positionPlanValues.stopPrice)} (1:1)`}
                  style={styles.fibTextInput}
                />
              </View>
            </View>

            {/* "Position sizing": optional account size and risk percent (hint "1"). */}
            <Text style={styles.sectionLabel}>{t('Position sizing')}</Text>
            <View style={styles.panel}>
              {/* Account size box (optional). */}
              <View style={styles.fibInputRow}>
                <Text style={styles.styleControlLabel}>{t('Account size')}</Text>
                <TextInput
                  value={positionAccountDraft}
                  onChangeText={setPositionAccountDraft}
                  onBlur={handleCommitPositionAccount}
                  onSubmitEditing={handleCommitPositionAccount}
                  keyboardType="decimal-pad"
                  selectTextOnFocus
                  placeholder={t('Optional')}
                  style={styles.fibTextInput}
                />
              </View>
              <View style={styles.panelDivider} />

              {/* Risk percent box. */}
              <View style={styles.fibInputRow}>
                <Text style={styles.styleControlLabel}>{t('Risk %')}</Text>
                <TextInput
                  value={positionRiskPercentDraft}
                  onChangeText={setPositionRiskPercentDraft}
                  onBlur={handleCommitPositionRiskPercent}
                  onSubmitEditing={handleCommitPositionRiskPercent}
                  keyboardType="decimal-pad"
                  selectTextOnFocus
                  placeholder="1"
                  style={styles.fibTextInput}
                />
              </View>
            </View>

            {/* "Reset plan" button. */}
            <View style={[styles.panel, styles.fibActionPanel]}>
              <Pressable style={styles.fibActionButton} onPress={handleResetPositionPlan}>
                <Ionicons name="refresh-outline" size={18} color="#2563EB" />
                <Text style={styles.fibActionText}>{t('Reset plan')}</Text>
              </Pressable>
            </View>

            {/* Help text: entry and take profit move the drawing; the stop is automatic until set. */}
            <Text style={styles.sectionLabel}>
              {t('Entry and take profit move the drawing on the chart; stop loss defaults to a 1:1 mirror until set')}
            </Text>
          </>
        ) : styleEditorDrawing && styleEditorValues ? (
          // Style editor.
          <>
            {/* "Preview": drawing name, tool name, a colour circle and a sample line in the current
                colour, width, line type and opacity. */}
            <Text style={styles.sectionLabel}>{t('Preview')}</Text>
            <View style={[styles.panel, styles.stylePreviewPanel]}>
              {/* Drawing name and tool name, with a circle in the current colour. */}
              <View style={styles.stylePreviewHeader}>
                <View style={styles.stylePreviewCopy}>
                  <Text style={styles.rowTitle} numberOfLines={1}>{styleEditorDrawing.label}</Text>
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {t(DRAWING_TOOL_META[styleEditorDrawing.kind].label)}
                  </Text>
                </View>
                <View style={[styles.styleColorPill, { backgroundColor: styleEditorValues.color }]} />
              </View>

              {/* A sample line drawn with the current colour, width, line type and opacity. */}
              <View style={styles.stylePreviewLineTrack}>
                <View
                  style={[
                    styles.stylePreviewLine,
                    {
                      borderTopColor: styleEditorValues.color,
                      borderTopWidth: styleEditorValues.width,
                      borderStyle: styleEditorValues.lineStyle,
                      opacity: styleEditorValues.opacity,
                    },
                  ]}
                />
              </View>
            </View>

            {/* "Color": swatches; tapping one recolours the drawing. */}
            <Text style={styles.sectionLabel}>{t('Color')}</Text>
            <View style={[styles.panel, styles.colorSwatchPanel]}>
              {/* One swatch per colour; the current one has a check mark. */}
              {DRAWING_STYLE_COLOR_SWATCHES.map((color) => {
                // Is this swatch the drawing's current colour?
                const active = color.toLowerCase() === styleEditorValues.color.toLowerCase();

                return (
                  <Pressable
                    key={color}
                    style={[
                      styles.colorSwatch,
                      { backgroundColor: color },
                      color === '#FFFFFF' && styles.colorSwatchLight,
                      active && styles.colorSwatchActive,
                    ]}
                    onPress={() => handleUpdateDrawingStyle({ color })}
                    accessibilityLabel={`Set drawing color ${color}`}
                  >
                    {active ? (
                      <Ionicons name="checkmark" size={18} color={color === '#FFFFFF' ? '#0F172A' : '#FFFFFF'} />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>

            {/* "Stroke": width stepper (1 to 8 px) and line type buttons. */}
            <Text style={styles.sectionLabel}>{t('Stroke')}</Text>
            <View style={[styles.panel, styles.styleControlsPanel]}>
              {/* Width in pixels: minus and plus change it by 1. */}
              <StyleStepper
                label={t('Width')}
                value={`${styleEditorValues.width}px`}
                onDecrease={() => handleUpdateDrawingStyle({ width: styleEditorValues.width - 1 })}
                onIncrease={() => handleUpdateDrawingStyle({ width: styleEditorValues.width + 1 })}
                styles={styles}
              />
              <View style={styles.panelDivider} />

              {/* Line type buttons. */}
              <View style={styles.styleControlBlock}>
                <Text style={styles.styleControlLabel}>{t('Pattern')}</Text>
                <StyleSegmentedControl<DrawingStyleLineStyle>
                  options={DRAWING_STYLE_LINE_STYLE_OPTIONS}
                  value={styleEditorValues.lineStyle}
                  onChange={(lineStyle) => handleUpdateDrawingStyle({ lineStyle })}
                  styles={styles}
                />
              </View>
            </View>

            {/* "Opacity": stepper in 10% steps (10% to 100%). */}
            <Text style={styles.sectionLabel}>{t('Opacity')}</Text>
            <View style={styles.panel}>
              {/* Opacity in percent. */}
              <StyleStepper
                label={t('Opacity')}
                value={formatOpacity(styleEditorValues.opacity)}
                onDecrease={() =>
                  handleUpdateDrawingStyle({ opacity: styleEditorValues.opacity - STYLE_OPACITY_STEP })
                }
                onIncrease={() =>
                  handleUpdateDrawingStyle({ opacity: styleEditorValues.opacity + STYLE_OPACITY_STEP })
                }
                styles={styles}
              />
            </View>

            {/* "Extend": none / left / right / both, only for tools that support it. */}
            {styleEditorValues.supportsExtendMode ? (
              <>
                <Text style={styles.sectionLabel}>{t('Extend')}</Text>

                {/* Extend buttons. */}
                <View style={[styles.panel, styles.styleControlBlock]}>
                  <Text style={styles.styleControlLabel}>{t('Mode')}</Text>
                  <StyleSegmentedControl<DrawingStyleExtendMode>
                    options={DRAWING_STYLE_EXTEND_MODE_OPTIONS}
                    value={styleEditorValues.extendMode}
                    onChange={(extendMode) => handleUpdateDrawingStyle({ extendMode })}
                    styles={styles}
                  />
                </View>
              </>
            ) : null}
          </>
        ) : null}
      </ScrollView>
      )}

      {/* "Add object" sheet: all drawing tools with icons. It opens at once, without animation
          delay. */}
      <ActionSheet
        visible={showAddObjectSheet}
        onClose={() => setShowAddObjectSheet(false)}
        title={t('Add object')}
        detent="auto"
        instantOpen
        presentation="mt5Plain"
        showActionIcons
        actions={addObjectActions}
      />

      {/* Action sheet for the tapped drawing, titled with its name. Closing it clears the
          selection. */}
      <ActionSheet
        visible={Boolean(selectedDrawing)}
        onClose={() => setSelectedDrawingId(null)}
        title={selectedDrawing?.label ?? t('Object')}
        detent="adaptive"
        instantOpen
        presentation="mt5Plain"
        showActionIcons
        actions={selectedDrawingActions}
      />

      {/* Rename pop-up: mounted only while renaming an object. The Android back
          button closes it. */}
      {renameDrawing ? (
      <Modal
        visible
        transparent
        animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
        {...OVERLAY_MODAL_PROPS}
        onRequestClose={handleCloseRenameDialog}
      >
        {/* Keep the rename card above the keyboard and clear of system insets on both iOS and Android. */}
        <View style={[styles.renameModalOverlay, { paddingHorizontal: 0 }]}>
          {/* Tapping outside the card closes the pop-up. */}
          <Pressable style={styles.renameModalBackdrop} onPress={handleCloseRenameDialog} />
          <KeyboardAvoidingView
            behavior="padding"
            enabled
            pointerEvents="box-none"
            style={{ flex: 1 }}
          >
            <View
              pointerEvents="box-none"
              style={{
                flex: 1,
                justifyContent: 'center',
                paddingTop: Math.max(insets.top, 16),
                paddingBottom: Math.max(insets.bottom, 16),
                paddingLeft: Math.max(insets.left, 24),
                paddingRight: Math.max(insets.right, 24),
              }}
            >
              <View style={styles.renameModalSheet}>
            {/* Title and the current name. */}
            <Text style={styles.renameModalTitle}>{t('Rename object')}</Text>
            <Text style={styles.renameModalSubtitle} numberOfLines={1}>
              {renameDrawing?.label ?? t('Chart object')}
            </Text>

            {/* Name box: opens the keyboard at once, selects the text, max 64 characters, "done"
                saves. */}
            <TextInput
              value={renameDraft}
              onChangeText={setRenameDraft}
              autoFocus
              selectTextOnFocus
              maxLength={64}
              returnKeyType="done"
              onSubmitEditing={handleSubmitRename}
              placeholder={t('Object name')}
              placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
              style={styles.renameInput}
            />

            {/* Cancel and Save buttons. Save is grey and disabled when the name did not change. */}
            <View style={styles.renameModalActions}>
              {/* Cancel: close without saving. */}
              <Pressable style={styles.renameModalButton} onPress={handleCloseRenameDialog}>
                <Text style={styles.renameModalCancelText}>{t('Cancel')}</Text>
              </Pressable>

              {/* Save: store the new name. */}
              <Pressable
                style={[styles.renameModalButton, styles.renameModalSaveButton, renameSaveDisabled && styles.renameModalSaveDisabled]}
                onPress={handleSubmitRename}
                disabled={renameSaveDisabled}
              >
                <Text style={[styles.renameModalSaveText, renameSaveDisabled && styles.renameModalSaveTextDisabled]}>
                  {t('Save')}
                </Text>
              </Pressable>
            </View>
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
      ) : null}
    </Screen>
  );
}
