// =============================================================================
// FILE: useChartWindowsFeature.ts
//
// React hook that runs the chart screen's "windows" feature (split chart), like MT5's "New Window"
// (MT5 = MetaTrader 5, the trading platform this app copies). The user can open a second chart
// window, pick which window is active, close windows, change the layout (side by side or one above
// the other) and reorder them. Each window ("pane") shows one symbol (for example EURUSD) and one
// timeframe (for example H1). Important idea: the app has only ONE full chart engine. Switching to
// another window means the main chart must load that window's symbol and timeframe first. So
// window changes are done as "transactions": the hook asks the chart screen to switch, waits until
// the screen really shows the new symbol and timeframe, and only then saves the change. If the
// user cancels, leaves the screen, or picks something else in between, the old window state is
// kept. Main pieces, in order:
// - types for confirmations, removal plans and pending transitions
// - planChartWindowPaneRemoval / commitConfirmedChartWindowPaneRemoval: close windows safely
// - the options and the controller (what the hook returns)
// - useChartWindowsFeature: the state, the pending transition logic, and one function per user
//   action (open, select, remove, layout, move, toolbar target)
// The pure state rules live in chartWindowState.ts. Used by ChartScreen.native.tsx.
// =============================================================================

// React hooks, and the pure window state functions and types.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  canOpenNewChartWindow,
  claimChartWindowToolbarTarget,
  createInitialChartWindowState,
  getActiveChartWindowPane,
  getChartWindowToolbarTargetPaneIds,
  moveChartWindowPane,
  openNewChartWindow,
  removeChartWindowPane,
  selectChartWindowPane,
  selectChartWindowPaneFromTap,
  setChartWindowLayout,
  updateActiveChartWindowContext,
  updateToolbarTargetChartWindowContext,
  type ChartWindowContext,
  type ChartWindowLayout,
  type ChartWindowPane,
  type ChartWindowState,
} from './chartWindowState';

/**
 * A symbol and timeframe pair, as shown on the chart at one moment.
 */
export type ChartWindowContextSnapshot = Readonly<{
  symbol: string;
  timeframe: string;
}>;

/**
 * Toolbar buttons act on all windows, or on one window.
 */
export type ChartWindowToolbarTargetMode = 'all' | 'pane';

/**
 * Given to a toolbar action once its target is confirmed: the mode, the target window id (null for
 * all), the ids of the windows to change, the window now active, and the symbol and timeframe the
 * main chart really shows.
 */
export type ChartWindowToolbarTargetConfirmation = Readonly<{
  mode: ChartWindowToolbarTargetMode;
  toolbarTargetPaneId: string | null;
  targetPaneIds: readonly string[];
  targetPane: ChartWindowPane;
  confirmedContext: ChartWindowContextSnapshot;
}>;

/**
 * A plan to close windows: the state after closing, the ids to close in order, whether the main
 * chart must first switch to another symbol/timeframe, and the window that will be active.
 */
export type ChartWindowRemovalTransactionPlan = Readonly<{
  nextState: ChartWindowState;
  orderedRemovalIds: readonly string[];
  requiresContextCommit: boolean;
  targetPane: ChartWindowPane;
}>;

// A change that waits for the main chart to show a new symbol and timeframe:
// - kind: select a window, close windows, or change the toolbar target's symbol/timeframe
// - origin: the symbol and timeframe before the change (to notice when something else won)
// - targetPane: the window that should become active
// - optional: tap flag, a callback when done, the removal plan, the toolbar change, and the
//   toolbar target ids to check and to save
type PendingChartWindowTransition = Readonly<{
  kind: 'select-pane' | 'remove-panes' | 'update-toolbar-context';
  originSymbol: string;
  originTimeframe: string;
  targetPane: ChartWindowPane;
  selectFromTap?: boolean;
  onSelectionConfirmed?: (
    pane: ChartWindowPane,
    confirmedContext: ChartWindowContextSnapshot,
  ) => void;
  removalPlan?: ChartWindowRemovalTransactionPlan;
  toolbarContextPatch?: Partial<ChartWindowContext>;
  expectedToolbarTargetPaneId?: string | null;
  toolbarTargetPaneIdToCommit?: string;
}>;

// True when two symbol/timeframe pairs are the same.
const chartWindowContextsMatch = (
  left: ChartWindowContextSnapshot,
  right: ChartWindowContextSnapshot,
): boolean => left.symbol === right.symbol && left.timeframe === right.timeframe;

// Builds the frozen confirmation object given to a toolbar action.
const createToolbarTargetConfirmation = (
  state: ChartWindowState,
  targetPane: ChartWindowPane,
  confirmedContext: ChartWindowContextSnapshot,
): ChartWindowToolbarTargetConfirmation => Object.freeze({
  mode: state.toolbarTargetPaneId === null ? 'all' : 'pane',
  toolbarTargetPaneId: state.toolbarTargetPaneId,
  targetPaneIds: getChartWindowToolbarTargetPaneIds(state),
  targetPane,
  confirmedContext: Object.freeze({ ...confirmedContext }),
});

// Plans closing the given windows without changing the live state. At least one window always
// stays open. If the window that becomes active shows another symbol or timeframe than the main
// chart, the plan says the chart must switch first.
/**
 * Builds a removal without mutating the live state. If removing the active
 * pane requires another symbol/timeframe, callers keep the current state until
 * that context is confirmed.
 */
export function planChartWindowPaneRemoval(
  state: ChartWindowState,
  paneIds: readonly string[],
  currentContext: ChartWindowContextSnapshot,
): ChartWindowRemovalTransactionPlan {
  // Pick the windows to close in screen order, but never all of them (one must remain).
  let nextState = state;
  const selectedIds = new Set(paneIds);
  const orderedRemovalIds = state.panes
    .filter((pane) => selectedIds.has(pane.id))
    .slice(0, Math.max(0, state.panes.length - 1))
    .map((pane) => pane.id);

  // Close them one by one on a copy of the state.
  orderedRemovalIds.forEach((paneId) => {
    nextState = removeChartWindowPane(nextState, paneId);
  });

  // The window that will be active afterwards.
  const targetPane = getActiveChartWindowPane(nextState);

  return Object.freeze({
    nextState,
    orderedRemovalIds: Object.freeze(orderedRemovalIds),

    // A switch is needed when something was closed and the new active window differs from what the
    // main chart shows now.
    requiresContextCommit:
      nextState !== state && !chartWindowContextsMatch(targetPane, currentContext),
    targetPane,
  });
}

// Applies a removal plan once the main chart shows the planned window's symbol and timeframe.
// Returns null (and changes nothing) when the chart shows something else.
/**
 * Applies a deferred removal only for its confirmed target context. Returning
 * null leaves the pre-removal state intact on cancellation, blur, or override.
 */
export function commitConfirmedChartWindowPaneRemoval(
  state: ChartWindowState,
  plan: ChartWindowRemovalTransactionPlan,
  confirmedContext: ChartWindowContextSnapshot,
): ChartWindowState | null {
  // The chart did not end up on the planned symbol/timeframe: keep the state.
  if (!chartWindowContextsMatch(plan.targetPane, confirmedContext)) {
    return null;
  }

  // Close each planned window, in order, on the current state.
  return plan.orderedRemovalIds.reduce(
    (nextState, paneId) => removeChartWindowPane(nextState, paneId),
    state,
  );
}

/**
 * What the hook needs: the symbol and timeframe the main chart shows now, whether the chart screen
 * is active, a function to ask the chart to switch symbol/timeframe, and a function to cancel such
 * a request.
 */
export type UseChartWindowsFeatureOptions = Readonly<{
  symbol: string;
  timeframe: string;
  active: boolean;

  /** Uses the chart's existing warm switch path so history and viewport stay stable. */
  onCommitContext: (symbol: string, timeframe: string) => void;

  /** Cancels ChartScreen's deferred context scheduler during reselection/blur. */
  onCancelPendingContext: () => void;
}>;

/**
 * What the hook gives to the chart screen: the state, helper values (active window, toolbar
 * target, split or not, manager dialog open, windows ticked for removal, room for a new window)
 * and one function per user action.
 */
export type ChartWindowsFeatureController = Readonly<{
  state: ChartWindowState;
  activePane: ChartWindowPane;
  toolbarTargetPaneId: string | null;
  toolbarTargetsAllPanes: boolean;
  isSplit: boolean;
  managerVisible: boolean;
  selectedRemovalIds: ReadonlySet<string>;
  canOpenNewWindow: boolean;

  // Open / close the windows manager dialog, and open a new window.
  openManager: () => void;
  closeManager: () => void;
  openNewWindow: () => void;

  // Point the toolbar at a window when a finger touches it.
  claimToolbarTarget: (paneId: string) => void;

  // Make a window active (from a list, or from a tap); the callback runs when it is shown.
  selectPane: (
    paneId: string,
    onSelectionConfirmed?: (
      pane: ChartWindowPane,
      confirmedContext: ChartWindowContextSnapshot,
    ) => void,
  ) => void;
  selectPaneFromTap: (
    paneId: string,
    onSelectionConfirmed?: (
      pane: ChartWindowPane,
      confirmedContext: ChartWindowContextSnapshot,
    ) => void,
  ) => void;

  // Run a toolbar action once its target window is confirmed.
  runOnToolbarTarget: (
    onConfirmed: (confirmation: ChartWindowToolbarTargetConfirmation) => void,
  ) => void;

  // Change the symbol/timeframe of the toolbar target window(s).
  updateToolbarTargetContext: (patch: Partial<ChartWindowContext>) => void;

  // Tick a window for closing, close windows, change the layout, move a window.
  toggleRemoval: (paneId: string) => void;
  removePanes: (paneIds: readonly string[]) => void;
  setLayout: (layout: ChartWindowLayout) => void;
  movePane: (paneId: string, toIndex: number) => void;
}>;

// Keeps the chart window state for the chart screen and returns the controller above. Changes that
// need the main chart to switch symbol/timeframe are only saved after the switch is confirmed.
/**
 * Owns MT5-style chart-window state outside the already large ChartScreen.
 * Active-pane transitions are transactional: selection and removal change the
 * logical active pane only after the established warm chart path confirms its
 * symbol/timeframe. Cancelling or leaving the screen retains the original pane
 * state and never overwrites a saved context with a transient global value.
 */
export function useChartWindowsFeature({
  symbol,
  timeframe,
  active,
  onCommitContext,
  onCancelPendingContext,
}: UseChartWindowsFeatureOptions): ChartWindowsFeatureController {
  // useState is a value the hook remembers; changing it redraws the screen. The window state
  // starts with one window showing the current symbol and timeframe.
  const [state, setState] = useState<ChartWindowState>(() => (
    createInitialChartWindowState({ symbol, timeframe })
  ));

  // Is the "windows manager" dialog open, and which windows are ticked for closing in it.
  const [managerVisible, setManagerVisible] = useState(false);
  const [selectedRemovalIds, setSelectedRemovalIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );

  // useRef is a box that keeps a value between redraws without causing a redraw. Boxes for: the
  // latest state, the chart's current symbol/timeframe, the two callbacks, the transition that is
  // waiting for confirmation, and a counter that makes old toolbar requests invalid.
  const stateRef = useRef(state);
  const currentContextRef = useRef({ symbol, timeframe });
  const onCommitContextRef = useRef(onCommitContext);
  const onCancelPendingContextRef = useRef(onCancelPendingContext);
  const pendingTransitionRef = useRef<PendingChartWindowTransition | null>(null);
  const toolbarConfirmationRevisionRef = useRef(0);

  // Refresh the boxes on every redraw so async code reads fresh values.
  stateRef.current = state;
  currentContextRef.current = { symbol, timeframe };
  onCommitContextRef.current = onCommitContext;
  onCancelPendingContextRef.current = onCancelPendingContext;

  // Saves a new state in the box at once and in React state (which redraws the screen).
  // useCallback keeps the same function between redraws.
  const commitState = useCallback((nextState: ChartWindowState) => {
    stateRef.current = nextState;
    setState(nextState);
  }, []);

  // Drops any waiting transition: old toolbar requests become invalid, and the chart screen is
  // told to cancel its pending symbol/timeframe switch.
  const cancelPendingTransition = useCallback(() => {
    toolbarConfirmationRevisionRef.current += 1;
    pendingTransitionRef.current = null;
    onCancelPendingContextRef.current();
  }, []);

  // Asks to make a window active. If the chart already shows its symbol and timeframe, this
  // happens at once; otherwise the chart is asked to switch and the change waits.
  const requestPaneSelection = useCallback((
    pane: ChartWindowPane,
    onSelectionConfirmed?: (
      pane: ChartWindowPane,
      confirmedContext: ChartWindowContextSnapshot,
    ) => void,
    selectFromTap: boolean = false,
  ) => {
    const currentState = stateRef.current;
    const currentContext = currentContextRef.current;

    // A new request replaces any older waiting one.
    cancelPendingTransition();

    // The chart already shows this window's symbol and timeframe: select it now and report back.
    if (
      pane.symbol === currentContext.symbol
      && pane.timeframe === currentContext.timeframe
    ) {
      commitState(selectFromTap
        ? selectChartWindowPaneFromTap(currentState, pane.id)
        : selectChartWindowPane(currentState, pane.id));

      onSelectionConfirmed?.(pane, currentContext);
      return;
    }

    // Otherwise remember what we wait for, then ask the chart to switch.
    pendingTransitionRef.current = {
      kind: 'select-pane',
      originSymbol: currentContext.symbol,
      originTimeframe: currentContext.timeframe,
      targetPane: pane,
      selectFromTap,
      onSelectionConfirmed,
    };

    onCommitContextRef.current(pane.symbol, pane.timeframe);
  }, [cancelPendingTransition, commitState]);

  // Runs every time the chart's symbol or timeframe changes, before the screen is painted. It
  // either finishes a waiting transition or updates the active window.
  useLayoutEffect(() => {
    const pendingTransition = pendingTransitionRef.current;

    // A transition is waiting.
    if (pendingTransition) {
      // Did the chart switch to exactly the waiting window's symbol and timeframe?
      const targetConfirmed =
        pendingTransition.targetPane.symbol === symbol
        && pendingTransition.targetPane.timeframe === timeframe;

      if (targetConfirmed) {
        // Yes: the wait is over. Only continue if that window still exists.
        pendingTransitionRef.current = null;
        const targetStillExists = stateRef.current.panes.some(
          (pane) => pane.id === pendingTransition.targetPane.id,
        );

        if (targetStillExists) {
          // Closing windows: apply the removal plan now.
          if (pendingTransition.kind === 'remove-panes' && pendingTransition.removalPlan) {
            const nextState = commitConfirmedChartWindowPaneRemoval(
              stateRef.current,
              pendingTransition.removalPlan,
              { symbol, timeframe },
            );

            if (nextState) {
              commitState(nextState);
            }

          // A toolbar change of symbol/timeframe: only apply it if the toolbar target did not
          // change in the meantime.
          } else if (pendingTransition.kind === 'update-toolbar-context') {
            if (
              pendingTransition.toolbarContextPatch
              && stateRef.current.toolbarTargetPaneId
                === pendingTransition.expectedToolbarTargetPaneId
            ) {
              // If a target window was chosen for this action, make it active and targeted first.
              const toolbarTargetState = pendingTransition.toolbarTargetPaneIdToCommit
                ? selectChartWindowPaneFromTap(
                  stateRef.current,
                  pendingTransition.toolbarTargetPaneIdToCommit,
                )
                : stateRef.current;

              // Apply the new symbol/timeframe to the target window(s), save, and report back.
              const nextState = updateToolbarTargetChartWindowContext(
                toolbarTargetState,
                pendingTransition.toolbarContextPatch,
              );

              commitState(nextState);
              pendingTransition.onSelectionConfirmed?.(
                getActiveChartWindowPane(nextState),
                { symbol, timeframe },
              );
            }

          // Selecting a window: make it active (and toolbar target when it came from a tap), then
          // report.
          } else {
            // From a tap: the window becomes active and the toolbar target.
            if (pendingTransition.selectFromTap) {
              commitState(selectChartWindowPaneFromTap(
                stateRef.current,
                pendingTransition.targetPane.id,
              ));

            // Otherwise: the window only becomes active.
            } else {
              commitState(selectChartWindowPane(
                stateRef.current,
                pendingTransition.targetPane.id,
              ));
            }

            // Tell the caller the window is now shown.
            pendingTransition.onSelectionConfirmed?.(
              pendingTransition.targetPane,
              { symbol, timeframe },
            );
          }
        }

      // The chart switched to something else (another toolbar or picker action won): forget the
      // waiting transition and give the new symbol/timeframe to the active window.
      } else if (
        symbol !== pendingTransition.originSymbol
        || timeframe !== pendingTransition.originTimeframe
      ) {
        // A toolbar/picker action superseded the pending transition. Its scheduler
        // already cancelled the older request, so keep the pre-transition state
        // and apply the newly confirmed context to its active pane.
        pendingTransitionRef.current = null;
        commitState(updateActiveChartWindowContext(stateRef.current, { symbol, timeframe }));
      }

      // While the chart has not switched yet, wait.
      return;
    }

    // No transition: a normal symbol/timeframe change belongs to the active window.
    // Ordinary symbol/timeframe changes belong only to the confirmed active pane.
    commitState(updateActiveChartWindowContext(stateRef.current, { symbol, timeframe }));
  }, [commitState, symbol, timeframe]);

  // useEffect runs after the screen is drawn and again when the listed values change. When the
  // chart screen stops being active (the user left it): drop any waiting change and close the
  // windows manager dialog.
  useEffect(() => {
    if (!active) {
      cancelPendingTransition();
      setManagerVisible(false);
      setSelectedRemovalIds(new Set<string>());
    }
  }, [active, cancelPendingTransition]);

  // Opens the windows manager dialog with nothing ticked.
  const openManager = useCallback(() => {
    setSelectedRemovalIds(new Set<string>());
    setManagerVisible(true);
  }, []);

  // Closes the windows manager dialog and clears the ticks.
  const closeManager = useCallback(() => {
    setManagerVisible(false);
    setSelectedRemovalIds(new Set<string>());
  }, []);

  // "New Window": drop any waiting change, add a copy of the active window, and close the dialog.
  const openNewWindow = useCallback(() => {
    cancelPendingTransition();
    commitState(openNewChartWindow(stateRef.current));
    setSelectedRemovalIds(new Set<string>());
    setManagerVisible(false);
  }, [cancelPendingTransition, commitState]);

  // Runs when a finger touches a window: point the toolbar at that window right away.
  const claimToolbarTarget = useCallback((paneId: string) => {
    const currentState = stateRef.current;
    const nextState = claimChartWindowToolbarTarget(currentState, paneId);

    // Nothing changed (already the target, or only one window).
    if (nextState === currentState) return;

    // The new touch wins over any waiting change. Save the new toolbar target.
    // A new pointer-down is newer user intent than an in-flight pane/context
    // handoff. Keep the active engine where it is until the tap recognizer
    // confirms a single or double tap, but route any immediate toolbar action
    // to this pane now.
    cancelPendingTransition();
    commitState(nextState);
  }, [cancelPendingTransition, commitState]);

  // Makes a window active (for example from the windows manager). The optional callback runs once
  // the chart shows that window.
  const selectPane = useCallback((
    paneId: string,
    onSelectionConfirmed?: (
      pane: ChartWindowPane,
      confirmedContext: ChartWindowContextSnapshot,
    ) => void,
  ) => {
    const pane = stateRef.current.panes.find((candidate) => candidate.id === paneId);

    // The window no longer exists: just drop any waiting change.
    if (!pane) {
      cancelPendingTransition();
      return;
    }

    // Already the active window: confirm at once.
    if (pane.id === stateRef.current.activePaneId) {
      cancelPendingTransition();
      onSelectionConfirmed?.(pane, currentContextRef.current);
      return;
    }

    // Otherwise switch the chart to it and wait.
    requestPaneSelection(pane, onSelectionConfirmed);
  }, [cancelPendingTransition, requestPaneSelection]);

  // Like selectPane, but for a confirmed single tap on a window: the window also becomes the
  // toolbar target.
  const selectPaneFromTap = useCallback((
    paneId: string,
    onSelectionConfirmed?: (
      pane: ChartWindowPane,
      confirmedContext: ChartWindowContextSnapshot,
    ) => void,
  ) => {
    const pane = stateRef.current.panes.find((candidate) => candidate.id === paneId);

    // The window no longer exists: just drop any waiting change.
    if (!pane) {
      cancelPendingTransition();
      return;
    }

    // A toolbar action is already waiting for this same window: keep it, so its callback is not
    // lost when this late tap arrives.
    const pendingTransition = pendingTransitionRef.current;
    if (
      !onSelectionConfirmed
      && pendingTransition?.targetPane.id === paneId
      && (
        pendingTransition.kind === 'select-pane'
        || pendingTransition.kind === 'update-toolbar-context'
      )
    ) {
      // A toolbar action already owns this delayed single tap. Do not replace
      // its confirmation callback when the tap timer eventually fires.
      return;
    }

    // Switch the chart to the tapped window and wait.
    requestPaneSelection(pane, onSelectionConfirmed, true);
  }, [cancelPendingTransition, requestPaneSelection]);

  // Runs a toolbar action only after its target window is confirmed (see
  // useChartWindowToolbarRouter.ts). If the chart must switch window first, the action waits.
  const runOnToolbarTarget = useCallback((
    onConfirmed: (confirmation: ChartWindowToolbarTargetConfirmation) => void,
  ) => {
    // Calls the action with the confirmation, unless the toolbar target has moved to another
    // window in the meantime.
    const confirmToolbarTarget = (
      confirmedPane: ChartWindowPane,
      confirmedContext: ChartWindowContextSnapshot,
    ) => {
      const confirmedState = stateRef.current;

      // The user has since pointed the toolbar at the other window: skip this action.
      if (
        confirmedState.toolbarTargetPaneId !== null
        && confirmedState.toolbarTargetPaneId !== confirmedPane.id
      ) return;

      // With "all windows" the active window is reported; otherwise the confirmed window.
      onConfirmed(createToolbarTargetConfirmation(
        confirmedState,
        confirmedState.toolbarTargetPaneId === null
          ? getActiveChartWindowPane(confirmedState)
          : confirmedPane,
        confirmedContext,
      ));
    };

    // Same, but one frame later, so the window's own look and drawings are restored before the
    // action reads them. If anything newer cancelled it, it does nothing.
    const confirmToolbarTargetAfterPaneCommit = (
      confirmedPane: ChartWindowPane,
      confirmedContext: ChartWindowContextSnapshot,
    ) => {
      const revision = toolbarConfirmationRevisionRef.current;

      // Same-context pane promotion commits React state synchronously. Defer
      // the menu/tool callback one task so pane-local visual and drawing
      // snapshots restore before the latest handler configuration is read.
      requestAnimationFrame(() => {
        if (revision !== toolbarConfirmationRevisionRef.current) return;
        confirmToolbarTarget(confirmedPane, confirmedContext);
      });
    };

    // A tap-selection or toolbar change is already waiting: add this action to its callback, so it
    // runs after that change is confirmed.
    const pendingToolbarTarget = pendingTransitionRef.current;
    if (
      (pendingToolbarTarget?.kind === 'select-pane'
        && pendingToolbarTarget.selectFromTap)
      || pendingToolbarTarget?.kind === 'update-toolbar-context'
    ) {
      // Wrap the old callback: first run it, then (even if it fails) run this action.
      const previousConfirmation = pendingToolbarTarget.onSelectionConfirmed;
      pendingTransitionRef.current = Object.freeze({
        ...pendingToolbarTarget,
        onSelectionConfirmed: (
          confirmedPane: ChartWindowPane,
          confirmedContext: ChartWindowContextSnapshot,
        ) => {
          try {
            previousConfirmation?.(confirmedPane, confirmedContext);
          } finally {
            confirmToolbarTargetAfterPaneCommit(confirmedPane, confirmedContext);
          }
        },
      });

      // The action now waits inside the existing transition.
      return;
    }

    // No toolbar target means "all windows": run the action now on the active window.
    const currentState = stateRef.current;
    if (currentState.toolbarTargetPaneId === null) {
      cancelPendingTransition();
      const activePane = getActiveChartWindowPane(currentState);
      if (!activePane) return;
      onConfirmed(createToolbarTargetConfirmation(
        currentState,
        activePane,
        currentContextRef.current,
      ));

      return;
    }

    // Find the toolbar's target window; if it is gone, drop any waiting change and stop.
    const targetPane = currentState.panes.find(
      (pane) => pane.id === currentState.toolbarTargetPaneId,
    );

    if (!targetPane) {
      cancelPendingTransition();
      return;
    }

    // The target window is already active and shown: run the action now.
    if (
      targetPane.id === currentState.activePaneId
      && chartWindowContextsMatch(targetPane, currentContextRef.current)
    ) {
      // This pane is already committed: no pane-state render or restoration
      // frame is needed before opening its toolbar options.
      cancelPendingTransition();
      confirmToolbarTarget(targetPane, currentContextRef.current);
      return;
    }

    // Otherwise switch the chart to the target window first, then run the action.
    requestPaneSelection(targetPane, (confirmedPane, confirmedContext) => {
      confirmToolbarTargetAfterPaneCommit(confirmedPane, confirmedContext);
    });
  }, [cancelPendingTransition, requestPaneSelection]);

  // Changes the symbol and/or timeframe from the toolbar (for example the user picked H4). It
  // applies to the toolbar's target window(s) after the main chart has switched.
  const updateToolbarTargetContext = useCallback((
    patch: Partial<ChartWindowContext>,
  ) => {
    // Look at what is waiting now: a tap that selects a window, or an earlier toolbar change.
    const pendingToolbarTransition = pendingTransitionRef.current;
    const pendingTapSelection = pendingToolbarTransition?.kind === 'select-pane'
      && pendingToolbarTransition.selectFromTap
      ? pendingToolbarTransition
      : null;

    const pendingToolbarUpdate = pendingToolbarTransition?.kind === 'update-toolbar-context'
      ? pendingToolbarTransition
      : null;

    // Replace it with this new request.
    cancelPendingTransition();
    const currentState = stateRef.current;
    const currentContext = currentContextRef.current;

    // Keep the window chosen by that waiting tap or change, and make it the active target first.
    const toolbarTargetPaneIdToCommit =
      pendingTapSelection?.targetPane.id
      ?? pendingToolbarUpdate?.toolbarTargetPaneIdToCommit;

    const toolbarTargetState = toolbarTargetPaneIdToCommit
      ? selectChartWindowPaneFromTap(currentState, toolbarTargetPaneIdToCommit)
      : currentState;

    // Merge an earlier waiting change with this one (for example a new symbol, then a new
    // timeframe).
    const cumulativePatch = Object.freeze({
      ...(pendingToolbarUpdate?.toolbarContextPatch ?? {}),
      ...patch,
    });

    // The state after the change, and the window that will be active.
    const nextState = updateToolbarTargetChartWindowContext(
      toolbarTargetState,
      cumulativePatch,
    );

    const targetPane = getActiveChartWindowPane(nextState);
    if (!targetPane) return;

    // Keep the callback of the replaced request, so it still runs.
    const pendingSelectionConfirmation =
      pendingTapSelection?.onSelectionConfirmed
      ?? pendingToolbarUpdate?.onSelectionConfirmed;

    // The chart already shows the result: save now and report back.
    if (chartWindowContextsMatch(targetPane, currentContext)) {
      commitState(nextState);
      pendingSelectionConfirmation?.(targetPane, currentContext);
      return;
    }

    // Otherwise remember the change and ask the chart to switch; it is saved once confirmed.
    pendingTransitionRef.current = {
      kind: 'update-toolbar-context',
      originSymbol: currentContext.symbol,
      originTimeframe: currentContext.timeframe,
      targetPane,
      toolbarContextPatch: cumulativePatch,
      expectedToolbarTargetPaneId: currentState.toolbarTargetPaneId,
      toolbarTargetPaneIdToCommit,
      onSelectionConfirmed: pendingSelectionConfirmation,
    };

    onCommitContextRef.current(targetPane.symbol, targetPane.timeframe);
  }, [cancelPendingTransition, commitState]);

  // Ticks or unticks a window for closing in the windows manager.
  const toggleRemoval = useCallback((paneId: string) => {
    if (!stateRef.current.panes.some((pane) => pane.id === paneId)) return;
    setSelectedRemovalIds((current) => {
      const next = new Set(current);
      next.has(paneId) ? next.delete(paneId) : next.add(paneId);
      return next;
    });
  }, []);

  // Closes the given windows. If the chart must switch to the remaining window's symbol or
  // timeframe first, the closing waits for that.
  const removePanes = useCallback((paneIds: readonly string[]) => {
    cancelPendingTransition();
    const currentState = stateRef.current;
    const currentContext = currentContextRef.current;

    // Plan the closing and close the dialog.
    const removalPlan = planChartWindowPaneRemoval(
      currentState,
      paneIds,
      currentContext,
    );

    setSelectedRemovalIds(new Set<string>());
    setManagerVisible(false);

    // No chart switch needed: close the windows now.
    if (!removalPlan.requiresContextCommit) {
      commitState(removalPlan.nextState);
      return;
    }

    // Otherwise remember the plan and ask the chart to switch.
    pendingTransitionRef.current = {
      kind: 'remove-panes',
      originSymbol: currentContext.symbol,
      originTimeframe: currentContext.timeframe,
      targetPane: removalPlan.targetPane,
      removalPlan,
    };

    onCommitContextRef.current(
      removalPlan.targetPane.symbol,
      removalPlan.targetPane.timeframe,
    );
  }, [cancelPendingTransition, commitState]);

  // Changes the layout (side by side or one above the other) and closes the dialog.
  const setLayout = useCallback((layout: ChartWindowLayout) => {
    commitState(setChartWindowLayout(stateRef.current, layout));
    setManagerVisible(false);
    setSelectedRemovalIds(new Set<string>());
  }, [commitState]);

  // Moves a window to another place.
  const movePane = useCallback((paneId: string, toIndex: number) => {
    commitState(moveChartWindowPane(stateRef.current, paneId, toIndex));
  }, [commitState]);

  // The window that is active now.
  const activePane = getActiveChartWindowPane(state);

  // Give everything to the chart screen. useMemo keeps the same object until one of the values
  // changes, so the screen does not redraw for nothing.
  return useMemo(() => ({
    state,
    activePane,

    // Helper values worked out from the state: the toolbar target, "acts on all windows", "split",
    // and "room for another window".
    toolbarTargetPaneId: state.toolbarTargetPaneId,
    toolbarTargetsAllPanes: state.toolbarTargetPaneId === null,
    isSplit: state.panes.length > 1,
    managerVisible,
    selectedRemovalIds,
    canOpenNewWindow: canOpenNewChartWindow(state),

    // The action functions.
    openManager,
    closeManager,
    openNewWindow,
    claimToolbarTarget,
    selectPane,
    selectPaneFromTap,
    runOnToolbarTarget,
    updateToolbarTargetContext,
    toggleRemoval,
    removePanes,
    setLayout,
    movePane,

  // Build a new object only when one of these values changes.
  }), [
    activePane,
    closeManager,
    claimToolbarTarget,
    managerVisible,
    movePane,
    openManager,
    openNewWindow,
    removePanes,
    runOnToolbarTarget,
    selectPane,
    selectPaneFromTap,
    selectedRemovalIds,
    setLayout,
    state,
    toggleRemoval,
    updateToolbarTargetContext,
  ]);
}
