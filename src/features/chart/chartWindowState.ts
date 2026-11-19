// =============================================================================
// FILE: chartWindowState.ts
//
// The rules for the chart screen's "windows" (split chart), written as pure functions. Like
// MetaTrader 5 (MT5, the trading platform this app copies), the user can open a "New Window" to
// see a second chart next to the first one. Each window ("pane") shows one symbol (for example
// EURUSD) and one timeframe (for example H1). The state remembers: the list of windows, which one
// is active (drawn by the main chart engine), which window the toolbar buttons act on, the layout
// (side by side or one above the other) and a counter to make new window ids. Main pieces, in
// order:
// - limits and types, including the list of actions the screen can send
// - helpers that build frozen (read-only) panes and states
// - one function per action: open, select, claim toolbar target, select by tap, update symbol or
//   timeframe, change layout, remove and move a window
// - chartWindowReducer: picks the right function for each action
// Every function returns the SAME state object when nothing changes, so React can skip work. Used
// by useChartWindowsFeature.ts, which keeps this state for the chart screen.
// =============================================================================

// At most two chart windows at once. A new screen starts in the side-by-side layout.
export const CHART_WINDOW_MAX_PANES = 2 as const;
export const DEFAULT_CHART_WINDOW_LAYOUT = 'horizontal' as const;

// Window ids look like "chart-window-1", "chart-window-2", ...
const CHART_WINDOW_PANE_ID_PREFIX = 'chart-window-';

/**
 * How two windows are placed on screen. A window id is plain text.
 */
export type ChartWindowLayout = 'horizontal' | 'vertical';

export type ChartWindowPaneId = string;

/**
 * What a window shows: one symbol and one timeframe.
 */
export type ChartWindowContext = Readonly<{
  symbol: string;
  timeframe: string;
}>;

/**
 * One chart window: its id plus what it shows.
 */
export type ChartWindowPane = Readonly<ChartWindowContext & {
  id: ChartWindowPaneId;
}>;

/**
 * The whole window state. activePaneId is the window drawn by the main chart engine.
 * nextPaneSequence is the number used for the next new window id.
 */
export type ChartWindowState = Readonly<{
  activePaneId: ChartWindowPaneId;

  /** Null means toolbar actions target every divided pane. */
  toolbarTargetPaneId: ChartWindowPaneId | null;
  layout: ChartWindowLayout;
  nextPaneSequence: number;
  panes: readonly ChartWindowPane[];
}>;

/**
 * What is needed to make the first state: the starting symbol and timeframe, and optionally the id
 * of the first window.
 */
export type CreateChartWindowStateInput = ChartWindowContext & Readonly<{
  paneId?: ChartWindowPaneId;
}>;

/**
 * Every change the screen can ask for. Each one matches a function further down.
 */
export type ChartWindowAction =
  | Readonly<{ type: 'new-window' }>
  | Readonly<{ type: 'select-pane'; paneId: ChartWindowPaneId }>
  | Readonly<{ type: 'claim-toolbar-target'; paneId: ChartWindowPaneId }>
  | Readonly<{ type: 'select-pane-from-tap'; paneId: ChartWindowPaneId }>
  | Readonly<{ type: 'update-active-pane'; patch: Partial<ChartWindowContext> }>
  | Readonly<{ type: 'update-toolbar-target'; patch: Partial<ChartWindowContext> }>
  | Readonly<{ type: 'set-layout'; layout: ChartWindowLayout }>
  | Readonly<{ type: 'remove-pane'; paneId?: ChartWindowPaneId }>
  | Readonly<{ type: 'move-pane'; paneId: ChartWindowPaneId; toIndex: number }>;

// Makes a frozen (read-only) window object.
const createPane = (
  id: ChartWindowPaneId,
  context: ChartWindowContext,
): ChartWindowPane => Object.freeze({
  id,
  symbol: context.symbol,
  timeframe: context.timeframe,
});

// Makes a frozen state object. All other functions build their result through here, so the toolbar
// target is always cleaned up in one place.
const createState = (
  panes: readonly ChartWindowPane[],
  activePaneId: ChartWindowPaneId,
  toolbarTargetPaneId: ChartWindowPaneId | null,
  layout: ChartWindowLayout,
  nextPaneSequence: number,
): ChartWindowState => {
  // The toolbar target is only kept when there are two windows and the target window still exists.
  // Otherwise it becomes null, which means "toolbar acts on all windows".
  const normalizedToolbarTargetPaneId =
    panes.length > 1
    && toolbarTargetPaneId !== null
    && panes.some((pane) => pane.id === toolbarTargetPaneId)
      ? toolbarTargetPaneId
      : null;

  return Object.freeze({
    activePaneId,
    toolbarTargetPaneId: normalizedToolbarTargetPaneId,
    layout,
    nextPaneSequence,

    // Reuse an already frozen list; otherwise freeze a copy so nobody can change it later.
    panes: Object.isFrozen(panes) ? panes : Object.freeze([...panes]),
  });
};

// Picks the id for a new window from the counter, skipping ids that are already used. Also returns
// the counter value to use the time after.
const resolveNextPaneIdentity = (
  state: ChartWindowState,
): Readonly<{ id: ChartWindowPaneId; nextPaneSequence: number }> => {
  // Ids already in use, and a safe start value for the counter (a whole number, at least 1).
  const existingIds = new Set(state.panes.map((pane) => pane.id));
  let sequence = Math.max(1, Math.floor(state.nextPaneSequence));
  let id = `${CHART_WINDOW_PANE_ID_PREFIX}${sequence}`;

  // Count up until the id is free.
  while (existingIds.has(id)) {
    sequence += 1;
    id = `${CHART_WINDOW_PANE_ID_PREFIX}${sequence}`;
  }

  return Object.freeze({ id, nextPaneSequence: sequence + 1 });
};

/**
 * Makes the starting state: one window showing the given symbol and timeframe, active, with no
 * toolbar target and the default layout. The counter starts at 2 because id 1 is taken.
 */
export function createInitialChartWindowState(
  input: CreateChartWindowStateInput,
): ChartWindowState {
  // Use the given window id, or "chart-window-1" when none (or only spaces) was given.
  const paneId = input.paneId?.trim() || `${CHART_WINDOW_PANE_ID_PREFIX}1`;
  const initialPane = createPane(paneId, input);

  return createState(
    [initialPane],
    initialPane.id,
    null,
    DEFAULT_CHART_WINDOW_LAYOUT,
    2,
  );
}

/**
 * Returns the active window. Falls back to the first window if the active id is not found.
 */
export function getActiveChartWindowPane(
  state: ChartWindowState,
): ChartWindowPane {
  return state.panes.find((pane) => pane.id === state.activePaneId) ?? state.panes[0];
}

// Returns the ids of the windows a toolbar button should change.
/** Resolves the pane IDs affected by a toolbar action in stable pane order. */
export function getChartWindowToolbarTargetPaneIds(
  state: ChartWindowState,
): readonly ChartWindowPaneId[] {
  // No explicit target: the toolbar acts on every window, in screen order.
  if (state.toolbarTargetPaneId === null) {
    return Object.freeze(state.panes.map((pane) => pane.id));
  }

  // An explicit target: only that one window.
  return Object.freeze([state.toolbarTargetPaneId]);
}

/**
 * True while there is still room for another window (fewer than two).
 */
export function canOpenNewChartWindow(state: ChartWindowState): boolean {
  return state.panes.length < CHART_WINDOW_MAX_PANES;
}

// Adds a second window that copies the active window's symbol and timeframe, and makes the new
// window active. The toolbar goes back to acting on all windows.
/** MT5 New Window duplicates the active chart and makes the duplicate active. */
export function openNewChartWindow(state: ChartWindowState): ChartWindowState {
  // Already two windows: do nothing.
  if (!canOpenNewChartWindow(state)) {
    return state;
  }

  const activePane = getActiveChartWindowPane(state);

  // No window at all (should not happen): do nothing.
  if (!activePane) {
    return state;
  }

  // Get a free id and build the copy of the active window.
  const nextIdentity = resolveNextPaneIdentity(state);
  const nextPane = createPane(nextIdentity.id, activePane);

  return createState(
    [...state.panes, nextPane],
    nextPane.id,
    null,
    state.layout,
    nextIdentity.nextPaneSequence,
  );
}

/**
 * Makes another window the active one. Keeps the toolbar target as it is.
 */
export function selectChartWindowPane(
  state: ChartWindowState,
  paneId: ChartWindowPaneId,
): ChartWindowState {
  // Nothing to do when that window is already active or does not exist.
  if (
    paneId === state.activePaneId
    || !state.panes.some((pane) => pane.id === paneId)
  ) {
    return state;
  }

  // Same windows and target; only the active window changes.
  return createState(
    state.panes,
    paneId,
    state.toolbarTargetPaneId,
    state.layout,
    state.nextPaneSequence,
  );
}

// Runs as soon as the finger touches a window. It points the toolbar at that window but does not
// change the active window yet.
/**
 * Records pointer-down ownership without moving the production chart engine.
 * This makes a fast toolbar press target the touched pane immediately while
 * the single-vs-double-tap recognizer is still waiting for its second tap.
 */
export function claimChartWindowToolbarTarget(
  state: ChartWindowState,
  paneId: ChartWindowPaneId,
): ChartWindowState {
  // Nothing to do with only one window, when that window is already the target, or when it does
  // not exist.
  if (
    state.panes.length <= 1
    || paneId === state.toolbarTargetPaneId
    || !state.panes.some((pane) => pane.id === paneId)
  ) {
    return state;
  }

  // Same active window; only the toolbar target changes.
  return createState(
    state.panes,
    state.activePaneId,
    paneId,
    state.layout,
    state.nextPaneSequence,
  );
}

// Runs after a confirmed single tap on a window: that window becomes both active and the toolbar
// target.
/** A confirmed single pane tap both activates and explicitly targets that pane. */
export function selectChartWindowPaneFromTap(
  state: ChartWindowState,
  paneId: ChartWindowPaneId,
): ChartWindowState {
  // The tapped window no longer exists.
  if (!state.panes.some((pane) => pane.id === paneId)) {
    return state;
  }

  // The tapped window is already active and already the toolbar target.
  if (
    paneId === state.activePaneId
    && paneId === state.toolbarTargetPaneId
  ) {
    return state;
  }

  // The tapped window becomes active and the toolbar target.
  return createState(
    state.panes,
    paneId,
    paneId,
    state.layout,
    state.nextPaneSequence,
  );
}

/**
 * Changes the symbol and/or timeframe of the active window (for example the user picked a new
 * symbol). Fields not given in the patch stay the same.
 */
export function updateActiveChartWindowContext(
  state: ChartWindowState,
  patch: Partial<ChartWindowContext>,
): ChartWindowState {
  // Find where the active window sits in the list; stop if it is missing.
  const activePaneIndex = state.panes.findIndex((pane) => pane.id === state.activePaneId);
  if (activePaneIndex < 0) {
    return state;
  }

  // Work out the new symbol and timeframe; stop when both are the same as now.
  const activePane = state.panes[activePaneIndex];
  const symbol = patch.symbol ?? activePane.symbol;
  const timeframe = patch.timeframe ?? activePane.timeframe;
  if (symbol === activePane.symbol && timeframe === activePane.timeframe) {
    return state;
  }

  // Copy the list and put an updated window in the same place.
  const panes = [...state.panes];
  panes[activePaneIndex] = createPane(activePane.id, { symbol, timeframe });

  return createState(
    panes,
    state.activePaneId,
    state.toolbarTargetPaneId,
    state.layout,
    state.nextPaneSequence,
  );
}

// Applies a symbol and/or timeframe change from the toolbar to the toolbar's target windows. With
// no explicit target every window changes. With a target only that window changes, and it also
// becomes the active window.
/**
 * Produces the state that may be committed after the global full-chart context
 * confirms. Broadcast mode patches every pane; an explicit target patches and
 * activates only that pane.
 */
export function updateToolbarTargetChartWindowContext(
  state: ChartWindowState,
  patch: Partial<ChartWindowContext>,
): ChartWindowState {
  // The windows to change.
  const targetPaneIds = new Set(getChartWindowToolbarTargetPaneIds(state));
  let changed = false;

  // Build the new window list: windows that are not targets, or that already show the requested
  // values, are kept as the same object.
  const panes = state.panes.map((pane) => {
    if (!targetPaneIds.has(pane.id)) return pane;
    const symbol = patch.symbol ?? pane.symbol;
    const timeframe = patch.timeframe ?? pane.timeframe;
    if (symbol === pane.symbol && timeframe === pane.timeframe) return pane;
    changed = true;

    return createPane(pane.id, { symbol, timeframe });
  });

  // An explicit target becomes the active window; otherwise the active window stays.
  const activePaneId = state.toolbarTargetPaneId ?? state.activePaneId;

  // Nothing changed at all: keep the old state.
  if (!changed && activePaneId === state.activePaneId) {
    return state;
  }

  return createState(
    panes,
    activePaneId,
    state.toolbarTargetPaneId,
    state.layout,
    state.nextPaneSequence,
  );
}

/**
 * Switches between side by side and one above the other.
 */
export function setChartWindowLayout(
  state: ChartWindowState,
  layout: ChartWindowLayout,
): ChartWindowState {
  if (layout === state.layout) {
    return state;
  }

  // Same windows; only the layout changes.
  return createState(
    state.panes,
    state.activePaneId,
    state.toolbarTargetPaneId,
    layout,
    state.nextPaneSequence,
  );
}

/**
 * Closes a window (by default the active one). The last window can never be closed.
 */
export function removeChartWindowPane(
  state: ChartWindowState,
  paneId: ChartWindowPaneId = state.activePaneId,
): ChartWindowState {
  // Only one window left: it must stay.
  if (state.panes.length <= 1) {
    return state;
  }

  // Find the window to close; stop if it does not exist.
  const removedIndex = state.panes.findIndex((pane) => pane.id === paneId);
  if (removedIndex < 0) {
    return state;
  }

  // Remove it. If it was the active window, the window that moves into its place (or the last one)
  // becomes active. The toolbar target is cleaned up by createState.
  const panes = state.panes.filter((pane) => pane.id !== paneId);
  const activePaneId = state.activePaneId === paneId
    ? panes[Math.min(removedIndex, panes.length - 1)].id
    : state.activePaneId;

  // Save the shorter window list.
  return createState(
    panes,
    activePaneId,
    state.toolbarTargetPaneId,
    state.layout,
    state.nextPaneSequence,
  );
}

/**
 * Moves a window to another place in the list (this changes which side of the screen it is on).
 */
export function moveChartWindowPane(
  state: ChartWindowState,
  paneId: ChartWindowPaneId,
  toIndex: number,
): ChartWindowState {
  const fromIndex = state.panes.findIndex((pane) => pane.id === paneId);

  // Unknown window or a broken target position.
  if (fromIndex < 0 || !Number.isFinite(toIndex)) {
    return state;
  }

  // Keep the target position inside the list; stop if the window is already there.
  const targetIndex = Math.max(
    0,
    Math.min(state.panes.length - 1, Math.trunc(toIndex)),
  );

  if (fromIndex === targetIndex) {
    return state;
  }

  // Take the window out of its old place and insert it at the new place.
  const panes = [...state.panes];
  const [pane] = panes.splice(fromIndex, 1);
  panes.splice(targetIndex, 0, pane);

  return createState(
    panes,
    state.activePaneId,
    state.toolbarTargetPaneId,
    state.layout,
    state.nextPaneSequence,
  );
}

/**
 * The reducer: given the current state and one action, returns the next state. (A reducer is the
 * function React's useReducer calls for every change.)
 */
export function chartWindowReducer(
  state: ChartWindowState,
  action: ChartWindowAction,
): ChartWindowState {
  switch (action.type) {
    // Opening, selecting and targeting windows.
    case 'new-window':
      return openNewChartWindow(state);
    case 'select-pane':
      return selectChartWindowPane(state, action.paneId);
    case 'claim-toolbar-target':
      return claimChartWindowToolbarTarget(state, action.paneId);
    case 'select-pane-from-tap':
      return selectChartWindowPaneFromTap(state, action.paneId);

    // Changing what windows show, and how they are placed.
    case 'update-active-pane':
      return updateActiveChartWindowContext(state, action.patch);
    case 'update-toolbar-target':
      return updateToolbarTargetChartWindowContext(state, action.patch);
    case 'set-layout':
      return setChartWindowLayout(state, action.layout);

    // Closing and reordering windows.
    case 'remove-pane':
      return removeChartWindowPane(state, action.paneId);
    case 'move-pane':
      return moveChartWindowPane(state, action.paneId, action.toIndex);

    // Unknown action: keep the state.
    default:
      return state;
  }
}
