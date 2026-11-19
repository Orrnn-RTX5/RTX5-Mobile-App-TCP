// =============================================================================
// FILE: types.ts
//
// Shared types for the chart drawing tools. There are two kinds of menu entries:
// - a "selectable" tool: the user picks it and then draws on the chart (trend line, rectangle...);
// - a "command": one tap does something right away (undo, lock all, delete all...).
// This file describes both kinds, the chart drawing state that commands look at, the groups of the
// left drawing toolbar, one row of a drawing menu (action sheet), and the settings the chart
// screen passes in to build the menus. It also has one helper that picks a command's label. Used
// by every tool file in this folder, by the drawing tools index file and by the chart screen.
// =============================================================================

// ReactNode = anything React can draw (here: an icon).
import type { ReactNode } from 'react';

/**
 * A function that draws a tool's icon in the given color.
 */
export type DrawingToolIconRenderer = (color: string) => ReactNode;

/**
 * A tool the user picks and then draws with. actionLabel is the name in the menus. runtimeLabel is
 * the name the chart script gives drawings of this tool. renderIcon draws the icon. tool is the id
 * the chart script knows the tool by.
 */
export type SelectableDrawingToolDefinition = {
  actionLabel: string;
  runtimeLabel?: string;
  renderIcon: DrawingToolIconRenderer;
  tool: string;
};

/**
 * The chart-side code of one tool: a piece of JavaScript (as text) that runs inside the chart
 * WebView, plus the tool id it belongs to. See the runtime folder.
 */
export type EnhancedDrawingToolRuntime = {
  script: string;
  tool: string;
};

/**
 * The current drawing state of the chart, used to decide each command's label, highlight and
 * whether it is greyed out or hidden. Fields marked optional may be unknown (not sent yet).
 */
export type DrawingToolsCommandState = {
  // Is there something to redo / undo?
  canRedoDrawing?: boolean;
  canUndoDrawing?: boolean;

  // Are all drawings hidden / locked right now?
  chartHideAll: boolean;
  chartLockAll: boolean;

  // Is magnet mode on (points snap to candle prices)?
  drawingMagnetMode: boolean;

  // Does the chart have any drawings, any drawing hidden on its own, any drawing locked on its
  // own, and is one drawing selected (and locked)?
  hasDrawings?: boolean;
  hasHiddenDrawings?: boolean;
  hasLockedDrawings?: boolean;
  hasSelectedDrawing?: boolean;
  selectedDrawingLocked?: boolean;

  // Is "Stay in Drawing Mode" on (the tool stays active after each drawing)?
  stickyDrawingMode: boolean;
};

/**
 * The names of all commands. Each name is linked to one handler in the drawing tools index file.
 */
export type DrawingToolCommandKey =
  | 'undoDrawing'
  | 'redoDrawing'
  | 'selectDrawing'
  | 'deleteSelectedDrawing'
  | 'lockSelectedDrawing'
  | 'hideSelectedDrawing'
  | 'zoomToFit'
  | 'toggleMagnetMode'
  | 'stayInDrawingMode'
  | 'lockAllDrawings'
  | 'unlockAllDrawings'
  | 'hideAllDrawings'
  | 'showAllDrawings'
  | 'clearDrawings';

/**
 * A one-tap command. Its label may be fixed text or a function of the drawing state (for example
 * "Lock All" vs "Unlock All"). danger marks it red. isActive highlights it in the toolbar.
 */
export type DrawingToolCommandDefinition = {
  actionLabel: string | ((state: DrawingToolsCommandState) => string);
  danger?: boolean;
  isActive?: (state: DrawingToolsCommandState) => boolean;

  /** Row stays listed but is greyed out and non-pressable when true. */
  isDisabled?: (state: DrawingToolsCommandState) => boolean;

  /** Row is omitted from the action sheet entirely when false. */
  isVisible?: (state: DrawingToolsCommandState) => boolean;

  // Which handler runs when it is pressed, and the icon to show.
  key: DrawingToolCommandKey;
  renderIcon: DrawingToolIconRenderer;
};

/**
 * One button in the left drawing toolbar: either a selectable tool or a command.
 */
export type DrawingToolSidebarEntry =
  | { kind: 'selectable'; definition: SelectableDrawingToolDefinition }
  | { kind: 'command'; definition: DrawingToolCommandDefinition };

/**
 * A group of toolbar buttons. The toolbar draws a thin line between groups.
 */
export type DrawingToolSidebarGroup = {
  entries: DrawingToolSidebarEntry[];
  key: string;
};

/**
 * One row in a drawing menu (action sheet): its name, icon, red "danger" look, greyed-out state
 * and what to run on tap. activateOnPressIn lets the row react as soon as the finger touches it.
 */
export type DrawingToolsActionSheetAction = {
  activateOnPressIn?: boolean;
  danger?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  label: string;
  onPress?: () => void;
};

/**
 * Everything the chart screen passes in to build the Drawing Tools menus: the drawing state above,
 * optional icon colors, and one function for each command.
 */
export type DrawingToolsActionSheetConfig = DrawingToolsCommandState & {
  dangerIconColor?: string;
  iconColor?: string;
  onClearDrawings: () => void;
  onDeleteSelectedDrawing?: () => void;
  onHideSelectedDrawing?: () => void;
  onRedoDrawing: () => void;
  onSelectDrawingMode?: () => void;

  // Called with a tool id when the user picks a drawing tool.
  onSelectTool: (tool: string) => void;
  onShowAllDrawings?: () => void;
  onToggleHide: () => void;
  onToggleLock: () => void;
  onToggleMagnetMode: () => void;
  onToggleSelectedDrawingLock?: () => void;
  onToggleStickyMode: () => void;
  onUndoDrawing: () => void;
  onUnlockAllDrawings?: () => void;
  onZoomTool: () => void;
};

/**
 * A table that gives, for every command name, the function to run.
 */
export type DrawingToolCommandHandlers = Record<DrawingToolCommandKey, () => void>;

/**
 * Returns the text to show for a command: either its fixed label, or the label worked out from the
 * current drawing state.
 */
export function resolveDrawingToolCommandLabel(
  definition: DrawingToolCommandDefinition,
  state: DrawingToolsCommandState,
) {
  return typeof definition.actionLabel === 'function'
    ? definition.actionLabel(state)
    : definition.actionLabel;
}
