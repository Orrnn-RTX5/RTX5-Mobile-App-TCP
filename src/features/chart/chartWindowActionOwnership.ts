// =============================================================================
// FILE: chartWindowActionOwnership.ts
//
// Decides which chart pane "owns" a toolbar command. The Chart screen can be split into several
// panes (small charts side by side). When the user starts a tool from the toolbar (for example a
// drawing tool, or setting SL / TP), the tool may belong to one pane, or be shared by all panes.
// - resolveChartWindowCommandOwnerPaneId: finds the owner pane of a command, or none (shared).
// - shouldReleaseChartWindowOwnedAction: says if a command must stop because the user moved to
//   another pane.
// Used by ChartScreen.native.tsx.
// =============================================================================

// Import: the toolbar's confirmation of which pane(s) a command targets.
import type {
  ChartWindowToolbarTargetConfirmation,
} from './useChartWindowToolbarRouter';

// Returns the pane that owns a toolbar command, or null when the command is shared by all panes. A
// pane only counts as owner when the toolbar was in "one pane" mode, the pane id is real, and that
// pane is in the confirmed target list.
/**
 * Null is intentional broadcast/shared ownership. A pane owner is accepted
 * only when it is part of the controller's immutable confirmation snapshot.
 */
export const resolveChartWindowCommandOwnerPaneId = (
  confirmation: ChartWindowToolbarTargetConfirmation,
): string | null => {
  const paneId = confirmation.toolbarTargetPaneId;

  return confirmation.mode === 'pane'
    && typeof paneId === 'string'
    && paneId.length > 0
    && confirmation.targetPaneIds.includes(paneId)
    ? paneId
    : null;
};

// True when a command belongs to one pane and the user is now on a different pane, so the command
// (for example an open drawing tool) should be stopped. Shared commands (no owner) are never
// stopped this way.
/** Shared commands survive pane changes; explicitly owned commands do not. */
export const shouldReleaseChartWindowOwnedAction = (
  ownerPaneId: string | null,
  activePaneId: string,
): boolean => ownerPaneId !== null && ownerPaneId !== activePaneId;
