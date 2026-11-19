// =============================================================================
// FILE: actionSheetSelection.ts
//
// One small helper for the drawing menus on the chart screen (the Drawing Tools sheet, the quick
// actions sheet and the menu for one selected drawing). It changes every menu row so that a tap
// first closes the sheet and only then runs the row's own action. The chart screen wraps its menu
// rows with this helper before showing them.
// =============================================================================

// The shape of one row in a drawing menu.
import type { DrawingToolsActionSheetAction } from './types';

// Returns a copy of the menu rows where each tap closes the sheet first and then runs the row's
// action. Picking a tool changes the chart at once, so the sheet must start closing before that
// work, or the two can get in each other's way.
/**
 * Drawing Tools changes chart/WebView state synchronously. Close the retained
 * sheet first so that state work cannot race the sheet's hidden commit.
 */
export function dismissBeforeDrawingToolsSelection(
  actions: DrawingToolsActionSheetAction[],
  dismiss: () => void,
): DrawingToolsActionSheetAction[] {
  // Keep every row as it is (label, icon, colors) and only replace what happens on tap.
  return actions.map((action) => ({
    ...action,
    onPress: () => {
      // Close the sheet first...
      dismiss();

      // ...then run the row's own action, if it has one.
      action.onPress?.();
    },
  }));
}
