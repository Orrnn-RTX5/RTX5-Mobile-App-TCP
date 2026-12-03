// =============================================================================
// FILE: ChartWindowManagerOverlay.tsx
//
// The "Charts" window manager pop-up, made to look like the one in MetaTrader 5 (MT5). On the
// chart screen the user can show one or two charts at the same time ("chart windows" or "panes").
// This pop-up lets the user:
// - open a "New Window" (only while fewer than two charts are open),
// - tick charts and remove them with the red "Remove" button,
// - swap the two charts with the move handle on each row,
// - show two charts side by side or one above the other ("Tile Vertically" / "Tile Horizontally").
// It is a dark see-through layer with a centered panel. Tapping outside the panel or pressing the
// Android back button closes it. The parent (the chart screen) owns all the state; this file only
// draws and reports taps. The small decision rules live in chartWindowManagerUiState.ts. Main
// pieces, in order: types, a small tile icon, the overlay component, and the styles.
// =============================================================================

// Imports: icons, React, React Native parts, the fast button, theme colors, and the window rules.
import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useCallback, useEffect, useMemo } from 'react';
import { BackHandler, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { GDark, GLight } from '../../../ui/theme/glass';
import { useTheme, type ThemeColors } from '../../../ui/theme/useTheme';
import {
  canOpenChartWindowFromManager,
  resolveChartWindowMoveTargetIndex,
  resolveChartWindowRemovalIds,
} from './chartWindowManagerUiState';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

/**
 * One chart window as shown in the list: its id, symbol (for example EURUSD) and timeframe (for
 * example H1, one-hour candles).
 */
export type ChartWindowManagerPane = Readonly<{
  id: string;
  symbol: string;
  timeframe: string;
}>;

/**
 * Props: whether the pop-up is open, the chart list, which charts are ticked for removal, two
 * optional flags that can block "New Window", and the actions the parent runs for each button.
 */
export type ChartWindowManagerOverlayProps = Readonly<{
  visible: boolean;
  panes: readonly ChartWindowManagerPane[];
  selectedRemovalIds: ReadonlySet<string> | readonly string[];

  /** Optional parent capability gate; pane count is always enforced too. */
  canOpen?: boolean;

  /** Supports parents that already expose the inverse capability. */
  maxReached?: boolean;
  onClose: () => void;
  onNewWindow: () => void;
  onToggleRemoval: (paneId: string) => void;
  onRemove: (paneIds: readonly string[]) => void;
  onSetHorizontal: () => void;
  onSetVertical: () => void;
  onMovePane: (paneId: string, toIndex: number) => void;
}>;

// Props of the small tile icon: its color and which way the line inside it runs.
type TileLayoutIconProps = Readonly<{
  color: string;
  orientation: 'horizontal' | 'vertical';
}>;

// Small square icon with one line inside, drawn with plain boxes: a flat line for "horizontally",
// an upright line for "vertically".
function TileLayoutIcon({ color, orientation }: TileLayoutIconProps) {
  return (
    <View style={[stylesBase.tileIcon, { borderColor: color }]} pointerEvents="none">
      <View
        style={[
          stylesBase.tileDivider,
          orientation === 'horizontal'
            ? stylesBase.tileDividerHorizontal
            : stylesBase.tileDividerVertical,
          { backgroundColor: color },
        ]}
      />
    </View>
  );
}

// The pop-up itself. memo = skip redrawing when the props did not change.
/**
 * Controlled MT5-style chart window manager. It is intentionally unmounted
 * while closed so neither the backdrop nor the native WebView can retain a
 * stale interception/visual layer after dismissal.
 */
export const ChartWindowManagerOverlay = memo(function ChartWindowManagerOverlay({
  visible,
  panes,
  selectedRemovalIds,
  canOpen,
  maxReached,
  onClose,
  onNewWindow,
  onToggleRemoval,
  onRemove,
  onSetHorizontal,
  onSetVertical,
  onMovePane,
}: ChartWindowManagerOverlayProps) {
  // Theme colors. While closed, the theme is read in a cheaper, delayed way.
  const T = useTheme({ active: visible });
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Pick the styles for the current theme.
  const themedStyles = useMemo(() => makeStyles(T), [T]);

  // Ticked chart ids as a set, for quick "is it ticked?" checks.
  const selectedIdSet = useMemo(
    () => new Set<string>(selectedRemovalIds),
    [selectedRemovalIds],
  );

  // The ticked charts that really exist, without repeats, in list order.
  const removalIds = useMemo(
    () => resolveChartWindowRemovalIds(panes, selectedIdSet),
    [panes, selectedIdSet],
  );

  // "New Window" works only while fewer than two charts are open and the parent allows it.
  const newWindowEnabled = canOpenChartWindowFromManager({
    paneCount: panes.length,
    canOpen,
    maxReached,
  });

  // "Remove" works only when at least one chart is ticked.
  const removeEnabled = removalIds.length > 0;

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. While the pop-up is open, the Android back button closes it.
  useEffect(() => {
    if (!visible) {
      return undefined;
    }

    // Returning true tells Android the back press is handled, so it does not leave the screen.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });

    // Stop listening when the pop-up closes.
    return () => subscription.remove();
  }, [onClose, visible]);

  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  // Remove all ticked charts at once.
  const handleRemove = useCallback(() => {
    if (removalIds.length > 0) {
      onRemove(removalIds);
    }
  }, [onRemove, removalIds]);

  // Move handle tap: with two charts, swap this chart with the other one.
  const handleMovePane = useCallback((paneId: string) => {
    const targetIndex = resolveChartWindowMoveTargetIndex(panes, paneId);
    if (targetIndex !== null) {
      onMovePane(paneId, targetIndex);
    }
  }, [onMovePane, panes]);

  // Closed: draw nothing at all. Leaving nothing behind makes sure no hidden layer keeps blocking
  // touches on the chart.
  if (!visible) {
    return null;
  }

  const panelMaxHeight = Math.max(200, windowHeight - insets.top - insets.bottom - 24);

  return (
    // Full-screen dark layer. Screen readers treat it like a dialog.
    <View
      testID="chart-window-manager-overlay"
      accessibilityViewIsModal
      importantForAccessibility="yes"
      style={[
        themedStyles.overlay,
        {
          paddingTop: Math.max(16, insets.top + 8),
          paddingBottom: Math.max(16, insets.bottom + 8),
          paddingLeft: Math.max(20, insets.left + 12),
          paddingRight: Math.max(20, insets.right + 12),
        },
      ]}
    >
      {/* The dark area around the panel. Tapping it closes the pop-up at the first touch. */}
      <Pressable
        testID="chart-window-manager-backdrop"
        accessibilityLabel="Close Charts"
        style={StyleSheet.absoluteFillObject}
        onPress={onClose}
        activateOnPressIn
        latencyLabel="chart.windowManager.closeBackdrop"
        unstable_pressDelay={0}
      />

      {/* The centered panel. */}
      <View
        testID="chart-window-manager-panel"
        accessibilityRole="summary"
        style={[themedStyles.panel, { maxHeight: panelMaxHeight }]}
      >
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
        >
        {/* Panel title "Charts". */}
        <Text accessibilityRole="header" style={themedStyles.title}>Charts</Text>

        {/* "New Window" row with a plus icon. Grey and disabled when no more charts can be opened. */}
        <Pressable
          testID="chart-window-manager-new-window"
          accessibilityRole="button"
          accessibilityLabel="New Window"
          accessibilityState={{ disabled: !newWindowEnabled }}
          disabled={!newWindowEnabled}
          onPress={onNewWindow}

          // All buttons in this pop-up act at the first touch, not when the finger lifts, so they
          // feel instant. The latency label names the tap when the app measures response time.
          activateOnPressIn
          latencyLabel="chart.windowManager.newWindow"
          unstable_pressDelay={0}
          style={({ pressed }) => [
            themedStyles.actionRow,
            themedStyles.newWindowRow,
            pressed && newWindowEnabled && themedStyles.rowPressed,
          ]}
        >
          {/* Plus icon: blue when the button works, faded when it does not. */}
          <Ionicons
            name="add-outline"
            size={24}
            color={newWindowEnabled ? T.accent : T.textFaint}
          />

          {/* "New Window" text, faded when disabled. */}
          <Text
            style={[
              themedStyles.actionText,
              !newWindowEnabled && themedStyles.disabledText,
            ]}
          >
            New Window
          </Text>
        </Pressable>

        {/* Thin line under "New Window". */}
        <View style={themedStyles.divider} />

        {/* List with one row per open chart. */}
        <View accessibilityRole="list" style={themedStyles.paneList}>
          {panes.map((pane, index) => {
            // Is this chart ticked for removal. Moving only makes sense when there are two charts.
            const selected = selectedIdSet.has(pane.id);
            const canMove = panes.length > 1;

            return (
              // One chart row, with a thin line under it except for the last row.
              <View
                key={pane.id}
                testID={`chart-window-manager-pane-${pane.id}`}
                accessibilityRole="none"
                style={[
                  themedStyles.paneRow,
                  index < panes.length - 1 && themedStyles.paneRowBorder,
                ]}
              >
                {/* Left part of the row: a check box and the symbol. Tapping it ticks or unticks
                    the chart. */}
                <Pressable
                  testID={`chart-window-manager-select-${pane.id}`}
                  accessibilityRole="checkbox"
                  accessibilityLabel={`Select ${pane.symbol}, ${pane.timeframe} for removal`}
                  accessibilityState={{ checked: selected }}
                  onPress={() => onToggleRemoval(pane.id)}
                  activateOnPressIn
                  latencyLabel={`chart.windowManager.toggleRemoval.${pane.id}`}
                  unstable_pressDelay={0}
                  hitSlop={6}
                  style={({ pressed }) => [
                    themedStyles.paneSelection,
                    pressed && themedStyles.rowPressed,
                  ]}
                >
                  {/* The check box: blue with a white tick mark when ticked. */}
                  <View
                    pointerEvents="none"
                    style={[
                      themedStyles.checkbox,
                      selected && themedStyles.checkboxSelected,
                    ]}
                  >
                    {selected ? <Ionicons name="checkmark" size={15} color="#FFFFFF" /> : null}
                  </View>

                  {/* The chart's symbol. */}
                  <Text numberOfLines={1} style={themedStyles.paneSymbol}>{pane.symbol}</Text>
                </Pressable>

                {/* Move handle (three lines) on the right. Tapping it swaps this chart with the
                    other one. Faded and disabled when only one chart is open. */}
                <Pressable
                  testID={`chart-window-manager-move-${pane.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Move ${pane.symbol}, ${pane.timeframe}`}
                  accessibilityHint={canMove ? 'Swaps this chart with the other chart' : undefined}
                  accessibilityState={{ disabled: !canMove }}
                  disabled={!canMove}
                  onPress={() => handleMovePane(pane.id)}
                  activateOnPressIn
                  latencyLabel={`chart.windowManager.move.${pane.id}`}
                  unstable_pressDelay={0}

                  // Make the touch area a little bigger than the icon.
                  hitSlop={8}
                  style={({ pressed }) => [
                    themedStyles.reorderButton,
                    pressed && canMove && themedStyles.rowPressed,
                  ]}
                >
                  {/* Three-line move icon, faded when moving is not possible. */}
                  <Ionicons
                    name="reorder-three-outline"
                    size={25}
                    color={canMove ? T.textMuted : T.textFaint}
                  />
                </Pressable>
              </View>
            );
          })}
        </View>

        {/* Layout buttons, shown only when two charts are open. */}
        {panes.length > 1 ? (
          <>
            <View style={themedStyles.divider} />

            {/* "Tile Horizontally" button. */}
            <Pressable
              testID="chart-window-manager-tile-horizontal"
              accessibilityRole="button"
              accessibilityLabel="Tile Horizontally"
              onPress={onSetHorizontal}
              activateOnPressIn
              latencyLabel="chart.windowManager.tileHorizontal"
              unstable_pressDelay={0}
              style={({ pressed }) => [themedStyles.actionRow, pressed && themedStyles.rowPressed]}
            >
              <TileLayoutIcon color={T.textSub} orientation="horizontal" />
              <Text style={themedStyles.actionText}>Tile Horizontally</Text>
            </Pressable>

            {/* "Tile Vertically" button. */}
            <Pressable
              testID="chart-window-manager-tile-vertical"
              accessibilityRole="button"
              accessibilityLabel="Tile Vertically"
              onPress={onSetVertical}
              activateOnPressIn
              latencyLabel="chart.windowManager.tileVertical"
              unstable_pressDelay={0}
              style={({ pressed }) => [themedStyles.actionRow, pressed && themedStyles.rowPressed]}
            >
              <TileLayoutIcon color={T.textSub} orientation="vertical" />
              <Text style={themedStyles.actionText}>Tile Vertically</Text>
            </Pressable>
          </>
        ) : null}

        {/* Red "Remove" button with a trash icon. Grey and disabled while nothing is ticked. */}
        <Pressable
          testID="chart-window-manager-remove"
          accessibilityRole="button"
          accessibilityLabel="Remove selected charts"
          accessibilityState={{ disabled: !removeEnabled }}
          disabled={!removeEnabled}
          onPress={handleRemove}
          activateOnPressIn
          latencyLabel="chart.windowManager.remove"
          unstable_pressDelay={0}

          // Red when it works, grey when disabled, darker red while pressed.
          style={({ pressed }) => [
            themedStyles.removeButton,
            !removeEnabled && themedStyles.removeButtonDisabled,
            pressed && removeEnabled && themedStyles.removeButtonPressed,
          ]}
        >
          {/* Trash icon and the "Remove" text, white when enabled and faded when disabled. */}
          <Ionicons
            name="trash-outline"
            size={19}
            color={removeEnabled ? '#FFFFFF' : T.textFaint}
          />
          <Text
            style={[
              themedStyles.removeText,
              !removeEnabled && themedStyles.removeTextDisabled,
            ]}
          >
            Remove
          </Text>
        </Pressable>
        </ScrollView>
      </View>
    </View>
  );
});

// Styles that do not depend on the theme: the small tile icon and the line inside it.
const stylesBase = StyleSheet.create({
  tileIcon: {
    width: 23,
    height: 19,
    borderRadius: 2,
    borderWidth: 1.5,
    overflow: 'hidden',
  },

  tileDivider: {
    position: 'absolute',
  },

  tileDividerHorizontal: {
    left: 0,
    right: 0,
    top: 8,
    height: 1.5,
  },

  tileDividerVertical: {
    top: 0,
    bottom: 0,
    left: 9.75,
    width: 1.5,
  },
});

// Builds all theme-based styles of the pop-up from one color set.
function createChartWindowManagerStyles(T: ThemeColors) {
  return StyleSheet.create({
    // Full-screen dark see-through layer that centers the panel. It sits above other chart layers.
    overlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 150,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 20,
      backgroundColor: 'rgba(0,0,0,0.52)',
    },

    // The panel: rounded card, at most 360 points wide, with a shadow.
    panel: {
      width: '100%',
      maxWidth: 360,
      overflow: 'hidden',
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: T.border,
      backgroundColor: T.bgSecondary,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.24,
      shadowRadius: 18,
      elevation: 12,
    },

    // The "Charts" title.
    title: {
      paddingTop: 20,
      paddingHorizontal: 20,
      paddingBottom: 13,
      color: T.text,
      fontSize: FONT_SIZE.heading,
      lineHeight: 26,
      fontWeight: FONT_WEIGHT.medium,
    },

    // Thin divider lines.
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: T.border,
    },

    // Rows for "New Window" and the tile buttons: icon and text side by side.
    actionRow: {
      minHeight: 50,
      paddingHorizontal: 20,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 17,
    },

    newWindowRow: {
      minHeight: 52,
    },

    // Text in those rows, and its faded version when disabled.
    actionText: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.xl,
      lineHeight: 21,
      fontWeight: FONT_WEIGHT.regular,
    },

    disabledText: {
      color: T.textFaint,
    },

    // Light background while a row is pressed.
    rowPressed: {
      backgroundColor: T.glass3,
    },

    // The chart list and each chart row.
    paneList: {
      paddingVertical: 2,
    },

    paneRow: {
      minHeight: 54,
      marginLeft: 20,
      paddingRight: 12,
      flexDirection: 'row',
      alignItems: 'center',
    },

    paneRowBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: T.borderSubtle,
    },

    // Tap area with the check box and symbol.
    paneSelection: {
      minHeight: 52,
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: 5,
    },

    // Empty check box, and the filled blue version when ticked.
    checkbox: {
      width: 21,
      height: 21,
      marginRight: 16,
      borderRadius: 2,
      borderWidth: 1.5,
      borderColor: T.textMuted,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
    },

    checkboxSelected: {
      borderColor: T.accent,
      backgroundColor: T.accent,
    },

    // Symbol text, and a timeframe text style.
    paneSymbol: {
      maxWidth: '57%',
      color: T.text,
      fontSize: FONT_SIZE.xl,
      lineHeight: 21,
      fontWeight: FONT_WEIGHT.medium,
    },

    paneTimeframe: {
      flexShrink: 1,
      color: T.textSub,
      fontSize: FONT_SIZE.xl,
      lineHeight: 21,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Square tap area for the move handle.
    reorderButton: {
      width: 42,
      height: 42,
      marginLeft: 8,
      borderRadius: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Round red "Remove" button, its grey disabled look, and its darker pressed look.
    removeButton: {
      minHeight: 48,
      margin: 14,
      borderRadius: 28,
      flexDirection: 'row',
      gap: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: T.trading.sell.primary,
    },

    removeButtonDisabled: {
      backgroundColor: T.glass1,
    },

    removeButtonPressed: {
      backgroundColor: T.trading.sell.active,
    },

    // "REMOVE" text in capitals, and its faded version when disabled.
    removeText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.lg,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textTransform: 'uppercase',
    },

    removeTextDisabled: {
      color: T.textFaint,
    },
  });
}

// Build the dark and light style sets once, when the app loads, so opening the pop-up is fast.
const DARK_CHART_WINDOW_MANAGER_STYLES = createChartWindowManagerStyles(GDark);
const LIGHT_CHART_WINDOW_MANAGER_STYLES = createChartWindowManagerStyles(GLight);

// Return the ready-made style set for the dark or light theme; build new styles only for any other
// color set.
function makeStyles(T: ThemeColors) {
  if (T === GDark) return DARK_CHART_WINDOW_MANAGER_STYLES;
  if (T === GLight) return LIGHT_CHART_WINDOW_MANAGER_STYLES;
  return createChartWindowManagerStyles(T);
}
