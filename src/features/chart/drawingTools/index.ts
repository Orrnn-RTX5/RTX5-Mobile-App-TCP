// =============================================================================
// FILE: index.ts
//
// The main entry point of the drawing tools folder. Other code imports drawing tools from here.
//
// What it holds, in order:
// 1. Imports of every tool and command entry (one small file each in this folder).
// 2. Re-exports, so callers can import any tool, type or chart-side runtime from this one place.
// 3. Tool lists: the short list for the left drawing toolbar, the full list for the Drawing Tools
//    sheet, and the list of all commands.
// 4. The groups of buttons shown in the left drawing toolbar.
// 5. A table that links every command name to the function that runs it.
// 6. Builders for two menus (action sheets) on the chart screen:
//    - the full Drawing Tools sheet: undo/redo, then all drawing tools, then utility commands;
//    - the quick actions sheet, opened by double-tapping empty chart space while drawings exist:
//      only commands that manage existing drawings.
//
// Words used: a "selectable" tool is one the user picks and then draws with; a "command" runs once
// on tap (undo, lock all...). The real drawing code runs inside the chart WebView (a small
// built-in browser) and lives in the runtime folder. Used by the chart screen and the chart
// drawing toolbar component.
// =============================================================================

// Every tool and command entry, one per file, plus the shared types and the label helper.
import { arrowMarkerDrawingTool } from './arrowMarkerTool';
import { clearDrawingsDrawingToolAction } from './clearDrawingsTool';
import { crosshairDrawingTool } from './crosshairTool';
import { deleteSelectedDrawingToolAction } from './deleteSelectedDrawingTool';
import { ellipseDrawingTool } from './ellipseTool';
import { elliottWaveDrawingTool } from './elliottWaveTool';
import { extendedLineDrawingTool } from './extendedLineTool';
import { fibExtensionDrawingTool } from './fibExtensionTool';
import { fibZoneDrawingTool } from './fibZoneTool';
import { freehandBrushDrawingTool } from './freehandBrushTool';
import { gannFanDrawingTool } from './gannFanTool';
import { hideAllDrawingsDrawingToolAction } from './hideAllDrawingsTool';
import { hideSelectedDrawingToolAction } from './hideSelectedDrawingTool';
import { highlightBoxDrawingTool } from './highlightBoxTool';
import { horizontalLineDrawingTool } from './horizontalLineTool';
import { horizontalRayDrawingTool } from './horizontalRayTool';
import { lockAllDrawingsDrawingToolAction } from './lockAllDrawingsTool';
import { lockSelectedDrawingToolAction } from './lockSelectedDrawingTool';
import { longPositionDrawingTool } from './longPositionTool';
import { magnetModeDrawingToolAction } from './magnetModeTool';
import { measureRangeDrawingTool } from './measureRangeTool';
import { parallelChannelDrawingTool } from './parallelChannelTool';
import { patternPathDrawingTool } from './patternPathTool';
import { pitchforkDrawingTool } from './pitchforkTool';
import { rayDrawingTool } from './rayTool';
import { rectangleDrawingTool } from './rectangleTool';
import { redoDrawingToolAction } from './redoDrawingTool';
import { regressionChannelDrawingTool } from './regressionChannelTool';
import { selectDrawingToolAction } from './selectDrawingTool';
import { shortPositionDrawingTool } from './shortPositionTool';
import { showAllDrawingsToolAction } from './showAllDrawingsTool';
import { stayInDrawingModeDrawingToolAction } from './stayInDrawingModeTool';
import { stickerDrawingTool } from './stickerTool';
import { textLabelDrawingTool } from './textLabelTool';
import { textLevelDrawingTool } from './textLevelTool';
import { trendLineDrawingTool } from './trendLineTool';
import { undoDrawingToolAction } from './undoDrawingTool';
import { unlockAllDrawingsToolAction } from './unlockAllDrawingsTool';
import { verticalLineDrawingTool } from './verticalLineTool';
import { xabcdDrawingTool } from './xabcdTool';
import { zoomToFitDrawingToolAction } from './zoomToFitTool';
import type {
  DrawingToolCommandDefinition,
  DrawingToolCommandHandlers,
  DrawingToolCommandKey,
  DrawingToolSidebarGroup,
  DrawingToolsActionSheetAction,
  DrawingToolsActionSheetConfig,
  DrawingToolsCommandState,
  SelectableDrawingToolDefinition,
} from './types';
import { resolveDrawingToolCommandLabel } from './types';

// Re-export the shared types and helpers so callers need only this one import path.
export type {
  DrawingToolCommandHandlers,
  DrawingToolCommandDefinition,
  DrawingToolCommandKey,
  DrawingToolIconRenderer,
  DrawingToolSidebarEntry,
  DrawingToolSidebarGroup,
  DrawingToolsActionSheetAction,
  DrawingToolsActionSheetConfig,
  DrawingToolsCommandState,
  EnhancedDrawingToolRuntime,
  SelectableDrawingToolDefinition,
} from './types';

export { resolveDrawingToolCommandLabel } from './types';

// The builder for the menu of one selected drawing.
export {
  createSelectedDrawingActionSheetActions,
} from './selectedDrawingActionSheet';

export type { SelectedDrawingActionSheetConfig } from './selectedDrawingActionSheet';

// Re-export every single tool and command entry.
export { arrowMarkerDrawingTool } from './arrowMarkerTool';
export { clearDrawingsDrawingToolAction } from './clearDrawingsTool';
export { crosshairDrawingTool } from './crosshairTool';
export { deleteSelectedDrawingToolAction } from './deleteSelectedDrawingTool';
export { ellipseDrawingTool } from './ellipseTool';
export { elliottWaveDrawingTool } from './elliottWaveTool';
export { extendedLineDrawingTool } from './extendedLineTool';
export { fibExtensionDrawingTool } from './fibExtensionTool';
export { fibZoneDrawingTool } from './fibZoneTool';
export { freehandBrushDrawingTool } from './freehandBrushTool';
export { gannFanDrawingTool } from './gannFanTool';
export { hideAllDrawingsDrawingToolAction } from './hideAllDrawingsTool';
export { hideSelectedDrawingToolAction } from './hideSelectedDrawingTool';
export { highlightBoxDrawingTool } from './highlightBoxTool';
export { horizontalLineDrawingTool } from './horizontalLineTool';
export { horizontalRayDrawingTool } from './horizontalRayTool';
export { lockAllDrawingsDrawingToolAction } from './lockAllDrawingsTool';
export { lockSelectedDrawingToolAction } from './lockSelectedDrawingTool';
export { longPositionDrawingTool } from './longPositionTool';
export { magnetModeDrawingToolAction } from './magnetModeTool';
export { measureRangeDrawingTool } from './measureRangeTool';
export { parallelChannelDrawingTool } from './parallelChannelTool';
export { patternPathDrawingTool } from './patternPathTool';
export { pitchforkDrawingTool } from './pitchforkTool';
export { rayDrawingTool } from './rayTool';
export { rectangleDrawingTool } from './rectangleTool';
export { redoDrawingToolAction } from './redoDrawingTool';
export { regressionChannelDrawingTool } from './regressionChannelTool';
export { selectDrawingToolAction } from './selectDrawingTool';
export { shortPositionDrawingTool } from './shortPositionTool';
export { showAllDrawingsToolAction } from './showAllDrawingsTool';
export { stayInDrawingModeDrawingToolAction } from './stayInDrawingModeTool';
export { stickerDrawingTool } from './stickerTool';
export { textLabelDrawingTool } from './textLabelTool';
export { textLevelDrawingTool } from './textLevelTool';
export { trendLineDrawingTool } from './trendLineTool';
export { undoDrawingToolAction } from './undoDrawingTool';
export { unlockAllDrawingsToolAction } from './unlockAllDrawingsTool';
export { verticalLineDrawingTool } from './verticalLineTool';
export { xabcdDrawingTool } from './xabcdTool';
export { zoomToFitDrawingToolAction } from './zoomToFitTool';

// Re-export the chart-side code of every tool (runs inside the chart WebView), and the joined
// script that holds all of it.
export {
  arrowMarkerEnhancedDrawingToolRuntime,
  crosshairEnhancedDrawingToolRuntime,
  ellipseEnhancedDrawingToolRuntime,
  elliottWaveEnhancedDrawingToolRuntime,
  ENHANCED_DRAWING_TOOL_RUNTIMES,
  ENHANCED_DRAWING_TOOLS_RUNTIME_JS,
  extendedLineEnhancedDrawingToolRuntime,
  fibExtensionEnhancedDrawingToolRuntime,
  fibZoneEnhancedDrawingToolRuntime,
  freehandBrushEnhancedDrawingToolRuntime,
  gannFanEnhancedDrawingToolRuntime,
  highlightBoxEnhancedDrawingToolRuntime,
  horizontalLineEnhancedDrawingToolRuntime,
  horizontalRayEnhancedDrawingToolRuntime,
  longPositionEnhancedDrawingToolRuntime,
  measureRangeEnhancedDrawingToolRuntime,
  parallelChannelEnhancedDrawingToolRuntime,
  patternPathEnhancedDrawingToolRuntime,
  pitchforkEnhancedDrawingToolRuntime,
  rayEnhancedDrawingToolRuntime,
  rectangleEnhancedDrawingToolRuntime,
  regressionChannelEnhancedDrawingToolRuntime,
  shortPositionEnhancedDrawingToolRuntime,
  stickerEnhancedDrawingToolRuntime,
  textLabelEnhancedDrawingToolRuntime,
  textLevelEnhancedDrawingToolRuntime,
  trendLineEnhancedDrawingToolRuntime,
  verticalLineEnhancedDrawingToolRuntime,
  xabcdEnhancedDrawingToolRuntime,
} from './runtime';

/**
 * The main drawing tools, in display order. They appear in the left drawing toolbar and at the top
 * of the tool part of the Drawing Tools sheet.
 */
export const DRAWING_TOOL_OPTIONS: SelectableDrawingToolDefinition[] = [
  crosshairDrawingTool,
  trendLineDrawingTool,
  extendedLineDrawingTool,
  horizontalRayDrawingTool,
  fibZoneDrawingTool,
  textLabelDrawingTool,
  textLevelDrawingTool,
  longPositionDrawingTool,
];

/**
 * All drawing tools in the Drawing Tools sheet: the main tools first, then the extra ones.
 */
export const DRAWING_SHEET_OPTIONS: SelectableDrawingToolDefinition[] = [
  ...DRAWING_TOOL_OPTIONS,
  horizontalLineDrawingTool,
  verticalLineDrawingTool,
  rayDrawingTool,
  arrowMarkerDrawingTool,
  parallelChannelDrawingTool,
  fibExtensionDrawingTool,
  rectangleDrawingTool,
  ellipseDrawingTool,
  freehandBrushDrawingTool,
  highlightBoxDrawingTool,
  patternPathDrawingTool,
  pitchforkDrawingTool,
  gannFanDrawingTool,
  regressionChannelDrawingTool,
  elliottWaveDrawingTool,
  xabcdDrawingTool,
  shortPositionDrawingTool,
  stickerDrawingTool,
  measureRangeDrawingTool,
];

/**
 * Every command, in the order the menus show them.
 */
export const DRAWING_TOOL_COMMANDS: DrawingToolCommandDefinition[] = [
  undoDrawingToolAction,
  redoDrawingToolAction,
  selectDrawingToolAction,
  deleteSelectedDrawingToolAction,
  lockSelectedDrawingToolAction,
  hideSelectedDrawingToolAction,
  zoomToFitDrawingToolAction,
  magnetModeDrawingToolAction,
  stayInDrawingModeDrawingToolAction,
  lockAllDrawingsDrawingToolAction,
  unlockAllDrawingsToolAction,
  hideAllDrawingsDrawingToolAction,
  showAllDrawingsToolAction,
  clearDrawingsDrawingToolAction,
];

// Commands shown at the top of the Drawing Tools sheet: undo and redo.
const HISTORY_COMMAND_KEYS = new Set<DrawingToolCommandKey>(['undoDrawing', 'redoDrawing']);

// Commands shown at the bottom of the Drawing Tools sheet.
// The classic Drawing Tools sheet keeps its original roster and order; the
// selection-management commands are reachable through the double-tap quick
// menu on the chart instead.
const CLASSIC_UTILITY_COMMAND_KEYS = new Set<DrawingToolCommandKey>([
  'zoomToFit',
  'toggleMagnetMode',
  'stayInDrawingMode',
  'lockAllDrawings',
  'hideAllDrawings',
  'clearDrawings',
]);

/**
 * The buttons of the left drawing toolbar on the chart, in groups. A thin line separates groups.
 */
export const DRAWING_TOOL_SIDEBAR_GROUPS: DrawingToolSidebarGroup[] = [
  // Group 1: the main drawing tools.
  {
    key: 'main-tools',
    entries: DRAWING_TOOL_OPTIONS.map((definition) => ({ kind: 'selectable', definition })),
  },

  // Group 2: undo and redo.
  {
    key: 'history',
    entries: [
      { kind: 'command', definition: undoDrawingToolAction },
      { kind: 'command', definition: redoDrawingToolAction },
    ],
  },

  // Group 3: the measure tool, zoom to fit and magnet mode.
  {
    key: 'measure-and-zoom',
    entries: [
      { kind: 'selectable', definition: measureRangeDrawingTool },
      { kind: 'command', definition: zoomToFitDrawingToolAction },
      { kind: 'command', definition: magnetModeDrawingToolAction },
    ],
  },

  // Group 4: switches that change how drawings behave (stay in drawing mode, lock all, hide all).
  {
    key: 'drawing-state',
    entries: [
      { kind: 'command', definition: stayInDrawingModeDrawingToolAction },
      { kind: 'command', definition: lockAllDrawingsDrawingToolAction },
      { kind: 'command', definition: hideAllDrawingsDrawingToolAction },
    ],
  },

  // Group 5: delete all drawings, kept apart at the end because it is destructive.
  {
    key: 'destructive',
    entries: [
      { kind: 'command', definition: clearDrawingsDrawingToolAction },
    ],
  },
];

// The functions the caller must or may give, one per command. Some are optional because not every
// screen offers every command.
type DrawingToolCommandHandlerConfig = Pick<
  DrawingToolsActionSheetConfig,
  | 'onClearDrawings'
  | 'onDeleteSelectedDrawing'
  | 'onHideSelectedDrawing'
  | 'onRedoDrawing'
  | 'onSelectDrawingMode'
  | 'onShowAllDrawings'
  | 'onToggleHide'
  | 'onToggleLock'
  | 'onToggleMagnetMode'
  | 'onToggleSelectedDrawingLock'
  | 'onToggleStickyMode'
  | 'onUndoDrawing'
  | 'onUnlockAllDrawings'
  | 'onZoomTool'
>;

// A function that does nothing, used when the caller gave no handler for a command.
const noopDrawingToolCommand = () => undefined;

// Builds the table that links every command name to the function that runs it.
function createDrawingToolCommandHandlers(
  config: DrawingToolCommandHandlerConfig,
): DrawingToolCommandHandlers {
  return {
    clearDrawings: config.onClearDrawings,

    // Commands for a selected drawing do nothing when the caller did not give a handler.
    deleteSelectedDrawing: config.onDeleteSelectedDrawing ?? noopDrawingToolCommand,
    hideAllDrawings: config.onToggleHide,
    hideSelectedDrawing: config.onHideSelectedDrawing ?? noopDrawingToolCommand,
    lockAllDrawings: config.onToggleLock,
    lockSelectedDrawing: config.onToggleSelectedDrawingLock ?? noopDrawingToolCommand,
    redoDrawing: config.onRedoDrawing,
    selectDrawing: config.onSelectDrawingMode ?? noopDrawingToolCommand,

    // "Show all" and "Unlock all" fall back to the hide-all and lock-all switches when the caller
    // has no special handler for them.
    showAllDrawings: config.onShowAllDrawings ?? config.onToggleHide,
    stayInDrawingMode: config.onToggleStickyMode,
    toggleMagnetMode: config.onToggleMagnetMode,
    undoDrawing: config.onUndoDrawing,
    unlockAllDrawings: config.onUnlockAllDrawings ?? config.onToggleLock,
    zoomToFit: config.onZoomTool,
  };
}

/**
 * Public version of the handler table builder, used by the left drawing toolbar.
 */
export function createDrawingToolsCommandHandlers(
  config: DrawingToolCommandHandlerConfig,
): DrawingToolCommandHandlers {
  return createDrawingToolCommandHandlers(config);
}

/**
 * Builds the rows of the full Drawing Tools sheet: undo and redo first, then every drawing tool,
 * then the utility commands (zoom, magnet, stay in drawing mode, lock all, hide all, delete all).
 */
export function createDrawingToolsActionSheetActions(
  config: DrawingToolsActionSheetConfig,
): DrawingToolsActionSheetAction[] {
  // Grey icons and red icons for dangerous rows, unless the caller gives other colors.
  const iconColor = config.iconColor ?? '#64748B';
  const dangerIconColor = config.dangerIconColor ?? '#DC2626';

  // Copy only the drawing state out of the settings. Commands use it to pick their label and to
  // decide if they are greyed out.
  const commandState: DrawingToolsCommandState = {
    canRedoDrawing: config.canRedoDrawing,
    canUndoDrawing: config.canUndoDrawing,
    chartHideAll: config.chartHideAll,
    chartLockAll: config.chartLockAll,
    drawingMagnetMode: config.drawingMagnetMode,
    hasDrawings: config.hasDrawings,
    hasHiddenDrawings: config.hasHiddenDrawings,
    hasLockedDrawings: config.hasLockedDrawings,
    hasSelectedDrawing: config.hasSelectedDrawing,
    selectedDrawingLocked: config.selectedDrawingLocked,
    stickyDrawingMode: config.stickyDrawingMode,
  };

  // Which function each command runs.
  const commandHandlers = createDrawingToolCommandHandlers(config);

  // Turns one command into a menu row: red when dangerous, greyed out when the command says so,
  // with its icon, its current label and its handler.
  const buildCommandAction = (definition: DrawingToolCommandDefinition): DrawingToolsActionSheetAction => ({
    danger: definition.danger,
    disabled: definition.isDisabled ? definition.isDisabled(commandState) === true : undefined,
    icon: definition.renderIcon(definition.danger ? dangerIconColor : iconColor),
    label: resolveDrawingToolCommandLabel(definition, commandState),
    onPress: commandHandlers[definition.key],
  });

  // Pick the undo/redo commands and the utility commands, keeping their list order.
  const historyCommands = DRAWING_TOOL_COMMANDS.filter(
    (definition) => HISTORY_COMMAND_KEYS.has(definition.key),
  );

  const utilityCommands = DRAWING_TOOL_COMMANDS.filter(
    (definition) => CLASSIC_UTILITY_COMMAND_KEYS.has(definition.key),
  );

  // The final row order: undo/redo, all drawing tools, then utility commands.
  return [
    ...historyCommands.map(buildCommandAction),

    // Each drawing tool row tells the chart screen which tool id was picked.
    ...DRAWING_SHEET_OPTIONS.map((definition) => ({
      icon: definition.renderIcon(iconColor),
      label: definition.actionLabel,
      onPress: () => config.onSelectTool(definition.tool),
    })),
    ...utilityCommands.map(buildCommandAction),
  ];
}

// Commands offered in the quick actions sheet.
// Drawing-management commands only — the shortcut sheet opened by
// double-tapping empty chart space while at least one drawing exists. The
// full Drawing Tools sheet (with the tool catalog) stays available as-is.
const QUICK_ACTION_COMMAND_KEYS = new Set<DrawingToolCommandKey>([
  'undoDrawing',
  'redoDrawing',
  'selectDrawing',
  'deleteSelectedDrawing',
  'lockSelectedDrawing',
  'hideSelectedDrawing',
  'lockAllDrawings',
  'unlockAllDrawings',
  'hideAllDrawings',
  'showAllDrawings',
  'clearDrawings',
]);

/**
 * Builds the rows of the quick actions sheet. It holds only commands that manage existing drawings
 * (undo, select, lock, hide, delete...), and leaves out rows that make no sense right now.
 */
export function createDrawingQuickActionsSheetActions(
  config: DrawingToolsActionSheetConfig,
): DrawingToolsActionSheetAction[] {
  // Grey icons and red icons for dangerous rows, unless the caller gives other colors.
  const iconColor = config.iconColor ?? '#64748B';
  const dangerIconColor = config.dangerIconColor ?? '#DC2626';

  // The current drawing state, used for labels, hiding and greying out rows.
  const commandState: DrawingToolsCommandState = {
    canRedoDrawing: config.canRedoDrawing,
    canUndoDrawing: config.canUndoDrawing,
    chartHideAll: config.chartHideAll,
    chartLockAll: config.chartLockAll,
    drawingMagnetMode: config.drawingMagnetMode,
    hasDrawings: config.hasDrawings,
    hasHiddenDrawings: config.hasHiddenDrawings,
    hasLockedDrawings: config.hasLockedDrawings,
    hasSelectedDrawing: config.hasSelectedDrawing,
    selectedDrawingLocked: config.selectedDrawingLocked,
    stickyDrawingMode: config.stickyDrawingMode,
  };

  // Which function each command runs.
  const commandHandlers = createDrawingToolCommandHandlers(config);

  // Keep only the quick-action commands...
  return DRAWING_TOOL_COMMANDS
    .filter((definition) => QUICK_ACTION_COMMAND_KEYS.has(definition.key))

    // ...drop the ones that should be hidden now (for example "Show All" when nothing is
    // hidden)...
    .filter((definition) => !definition.isVisible || definition.isVisible(commandState))

    // ...and turn each one into a menu row.
    .map((definition) => ({
      danger: definition.danger,
      disabled: definition.isDisabled ? definition.isDisabled(commandState) === true : undefined,
      icon: definition.renderIcon(definition.danger ? dangerIconColor : iconColor),
      label: resolveDrawingToolCommandLabel(definition, commandState),
      onPress: commandHandlers[definition.key],
    }));
}
