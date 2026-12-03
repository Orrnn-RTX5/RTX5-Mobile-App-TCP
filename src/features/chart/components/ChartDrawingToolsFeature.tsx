// =============================================================================
// FILE: ChartDrawingToolsFeature.tsx
//
// The drawing tools UI of the Chart screen. Drawing tools let the user draw lines, shapes,
// Fibonacci levels and so on over the price chart. This file has three pieces, in order:
// - ChartDrawingToolbarButton: the pencil button in the chart toolbar that opens the drawing
//   tools.
// - ChartDrawingToolsSidebar: the narrow vertical bar on the left of the chart with one icon per
//   tool (line, ray, rectangle...) and command icons (undo, redo, zoom, magnet, lock, hide,
//   clear).
// - ChartDrawingToolsActionSheet: the full list of drawing tools in a bottom sheet, with search.
// The list of tools, their icons and what each command does come from the drawingTools folder. The
// Chart screen owns the drawing state and passes it in, with the callbacks to change it. Words
// used: "magnet mode" = new points snap to candle prices; "sticky" (stay in drawing mode) = the
// tool stays selected after one drawing; "lock all" = drawings cannot be moved; "hide all" =
// drawings are hidden.
// =============================================================================

// Imports: a fast-reacting button, icons, the bottom sheet, translations, the "+" icon, and the
// drawing tool lists and command helpers.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { ScrollView, StyleSheet, View, Platform } from 'react-native';
import { ActionSheet } from '../../../ui/components/ActionSheet';
import { useTranslation } from '../../../i18n/useTranslation';
import {
  TvRadialPlus,
} from './ChartToolbarIcons';
import {
  createDrawingToolsActionSheetActions,
  createDrawingToolsCommandHandlers,
  DRAWING_TOOL_SIDEBAR_GROUPS,
  type DrawingToolCommandHandlers,
  type DrawingToolSidebarEntry,
  type DrawingToolsCommandState,
} from '../drawingTools';

// Props of the pencil button: theme, icon color and what to do on tap.
type ChartDrawingToolbarButtonProps = {
  isDark: boolean;
  textMutedColor: string;
  onPress: () => void;
};

// Props of the left sidebar: the selected tool, the on / off state of hide, lock, magnet and
// sticky, optional colors, layout flags, and one callback per tool or command.
type ChartDrawingToolsSidebarProps = {
  activeTool: string;
  chartHideAll: boolean;
  chartLockAll: boolean;

  // Colors from the chart theme. The optional ones replace the default sidebar colors when given.
  colors: {
    background?: string;
    border?: string;
    separator?: string;
    blue: string;
    textMuted: string;
  };
  drawingMagnetMode: boolean;

  // True when the chart is in full (expanded) mode. Then the sidebar sits next to the chart;
  // otherwise it floats over the left edge of the chart.
  isChartExpanded: boolean;
  isDark: boolean;
  onClearDrawings: () => void;
  onOpenDrawingTools: () => void;
  onRedoDrawing: () => void;
  onSelectTool: (tool: string) => void;
  onToggleHide: () => void;
  onToggleLock: () => void;
  onToggleMagnetMode: () => void;
  onToggleStickyMode: () => void;
  onUndoDrawing: () => void;
  onZoomTool: () => void;

  // When false the sidebar is not drawn at all.
  showDrawingToolbar: boolean;
  stickyDrawingMode: boolean;
};

// Props of the drawing tools bottom sheet: open or not, the same on / off states, icon colors, the
// top space to keep free, and the same callbacks plus close.
type ChartDrawingToolsActionSheetProps = {
  chartHideAll: boolean;
  chartLockAll: boolean;
  dangerIconColor?: string;
  drawingMagnetMode: boolean;
  iconColor?: string;
  minimumTopInset?: number;
  onClearDrawings: () => void;
  onClose: () => void;
  onRedoDrawing: () => void;
  onSelectTool: (tool: string) => void;
  onToggleHide: () => void;
  onToggleLock: () => void;
  onToggleMagnetMode: () => void;
  onToggleStickyMode: () => void;
  onUndoDrawing: () => void;
  onZoomTool: () => void;
  stickyDrawingMode: boolean;
  visible: boolean;
};


// Styles shared by light and dark mode (sizes and positions).
const baseStyles = StyleSheet.create({
  // One slot in the chart toolbar that holds the pencil button, with a thin line on its left.
  toolbarSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderLeftWidth: 1,
  },

  // The pencil button itself.
  toolbarIconButton: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // The left sidebar: always exactly 54 points wide, with a line on its right side.
  leftToolbar: {
    width: 54,
    minWidth: 54,
    maxWidth: 54,
    flexShrink: 0,
    flexGrow: 0,
    borderRightWidth: 1,
  },

  // Extra style when the sidebar floats over the chart: pinned to the left edge, full height, on
  // top.
  leftToolbarOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    zIndex: 50,
    height: '100%',
    borderRightWidth: 1,
  },

  // Inside the sidebar: icons centered in one column with small gaps.
  leftToolbarContent: {
    alignItems: 'center',
    paddingVertical: 12,
    gap: 4,
  },

  // One square tool button with rounded corners.
  toolIcon: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
  },

  // The blue "+" button at the top, with a soft shadow on iOS.
  toolIconPrimary: {
    marginBottom: 2,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 0,
  },

  // The short line between groups of tools.
  toolSeparator: {
    width: 20,
    height: 1,
    marginVertical: -4,
  },
});

// Colors for light mode: white sidebar, light gray lines, light blue behind the selected tool.
const lightStyles = StyleSheet.create({
  toolbarSlot: {
    borderLeftColor: 'rgba(0,0,0,0.08)',
  },

  leftToolbar: {
    backgroundColor: '#FFFFFF',
    borderRightColor: '#E3E8F0',
  },

  leftToolbarOverlay: {
    backgroundColor: '#FFFFFF',
    borderRightColor: '#E3E8F0',
  },

  toolIconActive: {
    backgroundColor: 'rgba(59, 130, 246, 0.1)',
  },

  toolSeparator: {
    backgroundColor: '#E3E8F0',
  },
});

// Colors for dark mode: near-black sidebar, faint white lines, blue behind the selected tool.
const darkStyles = StyleSheet.create({
  toolbarSlot: {
    borderLeftColor: 'rgba(255,255,255,0.08)',
  },

  leftToolbar: {
    backgroundColor: '#121212',
    borderRightColor: 'rgba(255,255,255,0.08)',
  },

  leftToolbarOverlay: {
    backgroundColor: '#121212',
    borderRightColor: 'rgba(255,255,255,0.08)',
  },

  toolIconActive: {
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
  },

  toolSeparator: {
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
});

/**
 * Pencil button in the chart toolbar. Tapping it opens the drawing tools.
 */
export function ChartDrawingToolbarButton({
  isDark,
  textMutedColor,
  onPress,
}: ChartDrawingToolbarButtonProps) {
  // Pick the light or dark colors.
  const themeStyles = isDark ? darkStyles : lightStyles;

  return (
    <View style={[baseStyles.toolbarSlot, themeStyles.toolbarSlot]}>
      {/* The button reacts on the very first touch, with no delay, and has a bigger touch area than
          its icon so it is easy to hit. */}
      <Pressable
        style={baseStyles.toolbarIconButton}
        onPress={onPress}
        activateOnPressIn
        activateOnTouchStart
        hitSlop={8}
        unstable_pressDelay={0}
      >
        <Ionicons name="pencil-outline" size={18} color={textMutedColor} />
      </Pressable>
    </View>
  );
}

/**
 * Left vertical bar with the "+" button (opens the full list) and the drawing tool icons, in
 * groups separated by short lines. Draws nothing when the bar is turned off.
 */
export function ChartDrawingToolsSidebar({
  activeTool,
  chartHideAll,
  chartLockAll,
  colors,
  drawingMagnetMode,
  isChartExpanded,
  isDark,
  onClearDrawings,
  onOpenDrawingTools,
  onRedoDrawing,
  onSelectTool,
  onToggleHide,
  onToggleLock,
  onToggleMagnetMode,
  onToggleStickyMode,
  onUndoDrawing,
  onZoomTool,
  showDrawingToolbar,
  stickyDrawingMode,
}: ChartDrawingToolsSidebarProps) {
  const themeStyles = isDark ? darkStyles : lightStyles;

  // The current on / off states, used to show which command icons are "on".
  const commandState: DrawingToolsCommandState = {
    chartHideAll,
    chartLockAll,
    drawingMagnetMode,
    stickyDrawingMode,
  };

  // One tap function per command (undo, redo, zoom, magnet, sticky, lock, hide, clear), built from
  // the callbacks we received.
  const commandHandlers: DrawingToolCommandHandlers = createDrawingToolsCommandHandlers({
    onClearDrawings,
    onRedoDrawing,
    onToggleHide,
    onToggleLock,
    onToggleMagnetMode,
    onToggleStickyMode,
    onUndoDrawing,
    onZoomTool,
  });

  // Draws one icon of the sidebar. There are two kinds of entries:
  // a tool you select (then draw with), and a command that acts at once.
  const renderSidebarEntry = (entry: DrawingToolSidebarEntry) => {
    // A tool to select (for example the trend line). It is highlighted when it is the current
    // tool.
    if (entry.kind === 'selectable') {
      const active = activeTool === entry.definition.tool;

      return (
        <Pressable
          key={entry.definition.tool}
          style={[baseStyles.toolIcon, active && themeStyles.toolIconActive]}

          // Tapping makes this the current drawing tool.
          onPress={() => onSelectTool(entry.definition.tool)}
          activateOnPressIn={Platform.OS !== 'ios'}
          activateOnTouchStart={Platform.OS !== 'ios'}
          hitSlop={6}
          unstable_pressDelay={0}
        >
          {/* Blue icon for the selected tool, gray for the others. */}
          {entry.definition.renderIcon(active ? colors.blue : colors.textMuted)}
        </Pressable>
      );
    }

    // A command (for example magnet mode). Some commands show as "on" (highlighted) from the
    // current state; commands without an on / off state are never highlighted.
    const active = entry.definition.isActive?.(commandState) ?? false;

    return (
      <Pressable
        key={entry.definition.key}
        style={[baseStyles.toolIcon, active && themeStyles.toolIconActive]}

        // Tapping runs the command that matches this entry.
        onPress={commandHandlers[entry.definition.key]}
        activateOnPressIn={Platform.OS !== 'ios'}
        activateOnTouchStart={Platform.OS !== 'ios'}
        hitSlop={6}
        unstable_pressDelay={0}
      >
        {entry.definition.renderIcon(active ? colors.blue : colors.textMuted)}
      </Pressable>
    );
  };

  // The user turned the drawing sidebar off: draw nothing.
  if (!showDrawingToolbar) {
    return null;
  }

  // The sidebar is a vertical scroll list so all tools fit on short screens.
  return (
    <ScrollView

      // Taps work even while the keyboard is open. On iOS, a drag on a button scrolls the list
      // instead.
      keyboardShouldPersistTaps="always"
      canCancelContentTouches={Platform.OS === 'ios'}
      style={[
        baseStyles.leftToolbar,
        themeStyles.leftToolbar,

        // In normal mode the bar floats over the chart. Theme colors from the chart replace the
        // defaults when they are given.
        !isChartExpanded && baseStyles.leftToolbarOverlay,
        !isChartExpanded && themeStyles.leftToolbarOverlay,
        colors.background ? { backgroundColor: colors.background } : null,
        colors.border ? { borderRightColor: colors.border } : null,
      ]}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={baseStyles.leftToolbarContent}
    >
      {/* Blue "+" button at the top: opens the full drawing tools list. */}
      <Pressable
        style={[
          baseStyles.toolIcon,
          baseStyles.toolIconPrimary,
          { backgroundColor: colors.blue, shadowColor: colors.blue },
        ]}
        onPress={onOpenDrawingTools}
        activateOnPressIn={Platform.OS !== 'ios'}
        activateOnTouchStart={Platform.OS !== 'ios'}
        hitSlop={6}
        unstable_pressDelay={0}
      >
        <TvRadialPlus color="#FFFFFF" />
      </Pressable>

      {/* Each group of icons (main tools, undo/redo, measure and zoom, drawing state, clear), with
          a separator line after every group except the last. */}
      {DRAWING_TOOL_SIDEBAR_GROUPS.map((group, groupIndex) => (
        <React.Fragment key={group.key}>
          {group.entries.map(renderSidebarEntry)}
          {groupIndex < DRAWING_TOOL_SIDEBAR_GROUPS.length - 1 ? (
            <View
              style={[
                baseStyles.toolSeparator,
                themeStyles.toolSeparator,
                colors.separator ? { backgroundColor: colors.separator } : null,
              ]}
            />
          ) : null}
        </React.Fragment>
      ))}
    </ScrollView>
  );
}

/**
 * Bottom sheet with every drawing tool and command in one searchable list. It opens from the "+"
 * button or the pencil button.
 */
export function ChartDrawingToolsActionSheet({
  chartHideAll,
  chartLockAll,

  // Default icon colors: red for dangerous actions (clear all), gray for the rest.
  dangerIconColor = '#DC2626',
  drawingMagnetMode,
  iconColor = '#64748B',
  minimumTopInset,
  onClearDrawings,
  onClose,
  onRedoDrawing,
  onSelectTool,
  onToggleHide,
  onToggleLock,
  onToggleMagnetMode,
  onToggleStickyMode,
  onUndoDrawing,
  onZoomTool,
  stickyDrawingMode,
  visible,
}: ChartDrawingToolsActionSheetProps) {
  // Function that translates texts into the user's language.
  const { t } = useTranslation();

  return (
    // The shared bottom sheet, set up to look like the MetaTrader 5 (MT5) app: plain rows with
    // icons, small text, a search box, full height, opens at once and slides in like MT5.
    <ActionSheet
      visible={visible}
      onClose={onClose}
      title={t('Drawing Tools')}
      searchable
      searchPlaceholder={t('Search drawing tools...')}
      compactText
      presentation="mt5Plain"
      showActionIcons

      // Only build rows that are visible first (about 12), the rest later, so the sheet opens
      // fast.
      deferOffscreenActions
      maximumVisibleActionRows={12}
      minimumTopInset={minimumTopInset}
      detent="large"
      instantOpen
      entryMotion="mt5Slide"

      // Keep the sheet at full height when the search keyboard opens.
      keepFullHeightOnKeyboard

      // Build the list rows from the drawing tool definitions, with the current on / off states
      // and the callbacks.
      actions={createDrawingToolsActionSheetActions({
        chartHideAll,
        chartLockAll,
        dangerIconColor,
        drawingMagnetMode,
        iconColor,
        onClearDrawings,
        onRedoDrawing,
        onSelectTool,
        onToggleHide,
        onToggleLock,
        onToggleMagnetMode,
        onToggleStickyMode,
        onUndoDrawing,
        onZoomTool,
        stickyDrawingMode,
      })}
    />
  );
}
