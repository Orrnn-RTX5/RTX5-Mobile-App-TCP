// =============================================================================
// FILE: useChartWindowToolbarRouter.ts
//
// Sends taps on the chart's top toolbar to the right chart window when the screen is split. In
// split mode there are two chart windows but only one toolbar. Before a toolbar button (crosshair,
// timeframe, SL/TP, one-click trading, drawings, settings, more) does its job, the split-window
// logic must confirm which window(s) it applies to. SL/TP means stop loss / take profit, the price
// levels that close a trade automatically. This hook returns one function: call it with a button
// name, it asks the split-window logic for the target, and then runs that button's handler with
// the confirmed target. Used by ChartScreen.native.tsx together with useChartWindowsFeature.ts.
// =============================================================================

// React hooks.
import { useCallback, useRef } from 'react';

/**
 * The toolbar buttons that go through this router.
 */
export const CHART_WINDOW_TOOLBAR_ACTIONS = [
  'crosshair',
  'timeframe',
  'replay',
  'pending',
  'sltp',
  'oneClick',
  'drawings',
  'settings',
  'indicators',
  'more',
] as const;

/**
 * One of the toolbar button names above.
 */
export type ChartWindowToolbarAction = typeof CHART_WINDOW_TOOLBAR_ACTIONS[number];

/**
 * The confirmed target: 'all' windows or one 'pane' (window), the toolbar target window id (null
 * for all), and the list of window ids the action should change.
 */
export type ChartWindowToolbarTargetConfirmation = Readonly<{
  mode: 'all' | 'pane';
  toolbarTargetPaneId: string | null;
  targetPaneIds: readonly string[];
}>;

/**
 * One handler function per toolbar button. Each gets the confirmed target.
 */
export type ChartWindowToolbarActionHandlers = Readonly<
  Record<
    ChartWindowToolbarAction,
    (confirmation: ChartWindowToolbarTargetConfirmation) => void
  >
>;

/**
 * A function from the split-window logic: it confirms the target, then calls the given function.
 */
export type RunOnChartWindowToolbarTarget = (
  onTargetConfirmed: (confirmation: ChartWindowToolbarTargetConfirmation) => void,
) => void;

// Returns a function that runs a toolbar button's handler on the confirmed target window(s).
/**
 * Routes the shared top toolbar through the split-window controller before an
 * action runs. The handler ref is deliberately refreshed every render: a pane
 * handoff may finish later, and executing a render-time closure from the old
 * symbol/timeframe would apply the command to the wrong chart.
 */
export function useChartWindowToolbarRouter(
  runOnToolbarTarget: RunOnChartWindowToolbarTarget,
  handlers: ChartWindowToolbarActionHandlers,
) {
  // useRef is a box that keeps a value between redraws without causing a redraw. It always holds
  // the newest handlers. The confirmation may finish later, and an old handler could still point
  // at the previous symbol or timeframe.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  // useCallback keeps the same function between redraws so children do not redraw for nothing.
  // When a button is tapped: wait for the target confirmation, then run the newest handler.
  return useCallback((action: ChartWindowToolbarAction) => {
    runOnToolbarTarget((confirmation) => {
      handlersRef.current[action](confirmation);
    });
  }, [runOnToolbarTarget]);
}
