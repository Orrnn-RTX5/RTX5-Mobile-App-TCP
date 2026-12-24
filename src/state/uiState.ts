// ============================================================================
// FILE: src/state/uiState.ts
// WHAT THIS FILE DOES:
//   Defines the global `useUIState` Zustand store for ephemeral, non-persisted
//   UI coordination state across the app: navigation drawer visibility, chart
//   fullscreen mode, global search active state, chart inline text input and
//   Android keyboard tab-bar lift, one-shot chart drawing tool and viewport
//   commands, and global + feature-scoped `ActionSheet` bottom sheets with
//   background layout pre-warming.
//
// WHAT THIS DOES IN THE UI:
//   - Controls opening/closing the main left navigation drawer (`sidebarOpen`).
//   - Expands/collapses the Chart screen to fullscreen (`isChartFullscreen`).
//   - Tracks global search mode (`isSearchActive`) and Chart inline text-entry
//     keyboard avoidance (`isChartInlineInputActive`, `chartTabBarKeyboardLift`).
//   - Hands off selected drawing tools (`pendingChartDrawingTool`) and viewport
//     commands (`pendingChartCommand`: scroll to last bar / reset vertical scale)
//     from sub-screens back to the interactive Chart WebView.
//   - Powers every bottom ActionSheet menu across `quotes`, `chart`, `trade`,
//     `history`, `settingsAccounts`, and `settingsBrokerDetail` with zero-delay
//     preloaded measurement (`preloadedScopedActionSheets`) and monotonic open
//     revisions (`actionSheetOpenRevision`).
// ============================================================================

import React from 'react';
import type { TextStyle } from 'react-native';
import { create } from 'zustand';
import type { ChartDrawingKind } from '../features/chart/drawingPersistence';

// UI: One-shot chart viewport adjustment commands queued from chart menus/sub-screens.
export type PendingChartCommand = 'scrollToLastBar' | 'resetVerticalScale';

/** UI: Represents a single interactive button row in an ActionSheet */
type ActionSheetAction = {
  /** UI: Display label for the button */
  label: string;

  /** UI: Optional secondary line below the main label */
  subtitle?: string;

  /** UI: If true, styles the current choice with the active brand color */
  selected?: boolean;

  /** UI: When defined, renders an MT5-style trailing checkbox showing boolean on/off state */
  checked?: boolean;

  /** UI: If true, renders text like a disabled row while keeping the action tappable */
  muted?: boolean;

  /** UI: If true, styles the button as a destructive/danger action */
  danger?: boolean;

  /** UI: Optional override for the primary label color */
  textColor?: string;

  /** UI: Optional override for the primary label font weight */
  textFontWeight?: TextStyle['fontWeight'];

  /** UI: If true, the action appears greyed-out and is not interactive */
  disabled?: boolean;

  /** UI: If true, fires on press-in for tiny non-scroll action groups */
  activateOnPressIn?: boolean;

  /** UI: Let a retained destination paint before React reconciles the hidden sheet. */
  deferCloseCommitForVisualHandoff?: boolean;

  /** UI: Callback fired when the user taps this action */
  onPress?: () => void;

  /** UI: Optional leading icon element */
  icon?: React.ReactNode;
};

/** UI: Configuration object for triggering the global or scoped ActionSheet component */
export type ActionSheetConfig = {
  /** UI: Optional title to display at the top of the sheet */
  title?: string;

  /** UI: Optional title alignment override for sheets that need centered headers */
  titleAlign?: 'left' | 'center';

  /** UI: Use compact text sizing for dense picker rows */
  compactText?: boolean;

  /** UI: Optional visual treatment for feature-specific native parity sheets */
  presentation?: 'default' | 'mt5Plain' | 'mt5TimeframeGrid';

  /** UI: Keep leading action icons visible even in plain presentations */
  showActionIcons?: boolean;

  /** UI: For long sheets, mount only the opening viewport and render more rows while scrolling. */
  deferOffscreenActions?: boolean;

  /** UI: Optional cap for how many fixed-height action rows are visible at once. */
  maximumVisibleActionRows?: number;

  /** UI: List of buttons to render */
  actions: ActionSheetAction[];

  /** UI: Enable search filtering in the sheet */
  searchable?: boolean;

  /** UI: Optional placeholder for searchable sheets */
  searchPlaceholder?: string;

  /** UI: Sheet sizing detent */
  detent?: 'auto' | 'adaptive' | 'large';

  /** UI: Minimum distance from the top of the screen */
  minimumTopInset?: number;

  /** UI: If true, mounts the sheet visible immediately without the entry delay */
  instantOpen?: boolean;

  /** UI: Optional entry motion; MT5 slide keeps first-pixel response immediate while animating native values. */
  entryMotion?: 'instant' | 'mt5Slide' | 'standard';

  /** UI: Optional MT5 slide timing profile (`'fast'` uses Frame-0 reveal on iOS and tighter glide durations). */
  mt5SlideMotionProfile?: 'default' | 'fast';

  /** UI: Hide the retained host synchronously on close without changing the entry animation. */
  immediateHostHideOnClose?: boolean;

  /** UI: Opaque identity used to reveal an exact retained sheet before React adopts visibility. */
  visualKey?: string;

  /** UI: If true, defers action execution until after sheet dismiss animation */
  runActionAfterClose?: boolean;

  /** UI: Android keyboard avoidance mode for searchable sheets */
  androidKeyboardAvoidance?: 'event' | 'resize';

  /**
   * UI: Opt-in for fixed-height searchable lists such as Symbol Picker and Drawing
   * Tools. The search box and top results stay put while the keyboard overlays
   * the lower part of the list. Other sheets keep their existing avoidance.
   */
  keepFullHeightOnKeyboard?: boolean;
};

// UI: Feature scopes that own independent ActionSheet slots in the shared sheet host.
export type ActionSheetScope =
  | 'quotes'
  | 'chart'
  | 'trade'
  | 'history'
  | 'settingsAccounts'
  | 'settingsBrokerDetail';

// Map of each `ActionSheetScope` to its currently active or preloaded `ActionSheetConfig`.
type ScopedActionSheetState = Record<ActionSheetScope, ActionSheetConfig | null>;

// Ordered list of all supported feature ActionSheet scopes.
const ACTION_SHEET_SCOPES: ActionSheetScope[] = [
  'quotes',
  'chart',
  'trade',
  'history',
  'settingsAccounts',
  'settingsBrokerDetail',
];

// Creates a fresh `ScopedActionSheetState` record with all scopes set to `null`.
const createEmptyScopedActionSheets = (): ScopedActionSheetState => ({
  quotes: null,
  chart: null,
  trade: null,
  history: null,
  settingsAccounts: null,
  settingsBrokerDetail: null,
});

// Returns `true` if at least one feature scope currently holds a non-null `ActionSheetConfig`.
const hasScopedActionSheet = (sheets: ScopedActionSheetState) =>
  ACTION_SHEET_SCOPES.some((scope) => sheets[scope] !== null);

// Ensures `instantOpen: true` is set on the config while preserving object reference if already `true`.
const withInstantActionSheetOpen = (config: ActionSheetConfig): ActionSheetConfig => (
  config.instantOpen === true ? config : { ...config, instantOpen: true }
);

// Updates `sheets[scope]` with `instantOpen: true`, returning `sheets` unchanged if the exact reference is already held.
const openScopedActionSheet = (
  sheets: ScopedActionSheetState,
  scope: ActionSheetScope,
  config: ActionSheetConfig,
): ScopedActionSheetState => {
  const nextConfig = withInstantActionSheetOpen(config);

  // Re-publishing an already-held config must not re-render the giant sheet
  // host — focus effects re-preload the same object on every dependency tick,
  // and sheet openers preload synchronously on the tap's critical path.
  return sheets[scope] === nextConfig ? sheets : { ...sheets, [scope]: nextConfig };
};

// Clears `sheets[scope]` to `null`, preserving object identity if already `null`.
const hideScopedActionSheetState = (
  sheets: ScopedActionSheetState,
  scope: ActionSheetScope,
): ScopedActionSheetState => (
  sheets[scope] === null ? sheets : { ...sheets, [scope]: null }
);

// Closes the active sheet for `scope` while retaining `actionSheetScope` if a preloaded config exists for that scope.
const closeScopedActionSheet = (
  state: {
    actionSheetScope: ActionSheetScope | null;
    scopedActionSheets: ScopedActionSheetState;
    preloadedScopedActionSheets: ScopedActionSheetState;
  },
  scope: ActionSheetScope,
) => {
  const nextSheets = hideScopedActionSheetState(state.scopedActionSheets, scope);
  const nextScope = state.actionSheetScope === scope
    ? (state.preloadedScopedActionSheets[scope] ? scope : null)
    : state.actionSheetScope;

  // Return original `state` if nothing changed to prevent unnecessary React re-renders.
  if (nextSheets === state.scopedActionSheets && nextScope === state.actionSheetScope) {
    return state;
  }

  return {
    actionSheetScope: nextScope,
    scopedActionSheets: nextSheets,
  };
};

/**
 * Zustand interface for ephemereal, pure UI states that don't need persistence.
 */
type UIState = {
  /** UI: Controls visibility of the main app sidebar/drawer */
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;

  /** UI: Controls whether the chart view is expanded to conceal the trade panels */
  isChartFullscreen: boolean;
  setChartFullscreen: (open: boolean) => void;

  /** UI: Tracks whether Bar Replay mode is open on the Chart tab (auto-hides the bottom menubar until replay exits) */
  isChartBarReplayActive: boolean;
  setChartBarReplayActive: (active: boolean) => void;

  /** UI: Tracks if a global search modal/input is active */
  isSearchActive: boolean;
  setSearchActive: (active: boolean) => void;

  /** UI: Tracks whether the chart is running an inline text-entry flow */
  isChartInlineInputActive: boolean;
  setChartInlineInputActive: (active: boolean) => void;

  /** UI: Lifts the chart tab bar above Android keyboards when the host app does not resize */
  chartTabBarKeyboardLift: number;
  setChartTabBarKeyboardLift: (height: number) => void;

  /** UI: Tool selection requested from the objects screen and consumed by the chart */
  pendingChartDrawingTool: ChartDrawingKind | null;
  queueChartDrawingTool: (tool: ChartDrawingKind) => void;
  clearPendingChartDrawingTool: () => void;

  /** UI: One-shot chart viewport command requested from another chart screen. */
  pendingChartCommand: PendingChartCommand | null;
  queueChartCommand: (command: PendingChartCommand) => void;
  clearPendingChartCommand: () => void;

  /** UI: Current active action sheet config. Null means closed. */
  actionSheet: ActionSheetConfig | null;

  /** UI: Identifies each open request, including a batched close/reopen of the same config. */
  actionSheetOpenRevision: number;

  /** UI: Action sheet config to render invisibly in the background to pre-warm the layout engine */
  preloadedActionSheet: ActionSheetConfig | null;

  /** UI: Independent action sheet configs for feature-owned dropdowns. */
  scopedActionSheets: ScopedActionSheetState;

  /** UI: Feature-owned preloaded configs for local dropdown warmup. */
  preloadedScopedActionSheets: ScopedActionSheetState;

  /** UI: Scope currently rendered by the shared host. */
  actionSheetScope: ActionSheetScope | null;

  /** UI: Opens the global action sheet with the provided config */
  showActionSheet: (config: ActionSheetConfig) => void;

  /** UI: Pre-loads a config into the hidden action sheet to trigger Native UI measurement */
  preloadActionSheet: (config: ActionSheetConfig) => void;

  /** UI: Closes/hides the active action sheet */
  hideActionSheet: () => void;

  /** UI: Opens a scoped action sheet for a specific feature screen */
  showScopedActionSheet: (scope: ActionSheetScope, config: ActionSheetConfig) => void;

  /** UI: Pre-warms a scoped action sheet invisibly in the shared host */
  preloadScopedActionSheet: (scope: ActionSheetScope, config: ActionSheetConfig) => void;

  /** UI: Closes the scoped action sheet for `scope` */
  hideScopedActionSheet: (scope: ActionSheetScope) => void;

  /** UI: Convenience opener for the Quotes screen action sheet */
  showQuotesActionSheet: (config: ActionSheetConfig) => void;

  /** UI: Convenience preloader for the Quotes screen action sheet */
  preloadQuotesActionSheet: (config: ActionSheetConfig) => void;

  /** UI: Convenience closer for the Quotes screen action sheet */
  hideQuotesActionSheet: () => void;

  /** UI: Convenience opener for the Chart screen action sheet */
  showChartActionSheet: (config: ActionSheetConfig) => void;

  /** UI: Convenience closer for the Chart screen action sheet */
  hideChartActionSheet: () => void;

  /** UI: Convenience opener for the Trade screen action sheet */
  showTradeActionSheet: (config: ActionSheetConfig) => void;

  /** UI: Convenience closer for the Trade screen action sheet */
  hideTradeActionSheet: () => void;

  /** UI: Convenience opener for the History screen action sheet */
  showHistoryActionSheet: (config: ActionSheetConfig) => void;

  /** UI: Convenience closer for the History screen action sheet */
  hideHistoryActionSheet: () => void;

  /** UI: Convenience opener for the Settings Accounts screen action sheet */
  showAccountsActionSheet: (config: ActionSheetConfig) => void;

  /** UI: Convenience closer for the Settings Accounts screen action sheet */
  hideAccountsActionSheet: () => void;

  /** UI: Convenience opener for the Settings Broker Detail screen action sheet */
  showBrokerDetailActionSheet: (config: ActionSheetConfig) => void;

  /** UI: Convenience closer for the Settings Broker Detail screen action sheet */
  hideBrokerDetailActionSheet: () => void;
};

/**
 * Global store for ephemeral UI state (modals, overlays, toggles).
 * State is not persisted between app launches.
 */
export const useUIState = create<UIState>((set) => ({
  // UI: Main left navigation drawer starts closed.
  sidebarOpen: false,

  // UI: Guard against redundant state updates when `sidebarOpen` is already equal to `open`.
  setSidebarOpen: (open) => set((state) => (state.sidebarOpen === open ? state : { sidebarOpen: open })),

  // UI: Chart starts in normal (non-fullscreen) mode.
  isChartFullscreen: false,
  setChartFullscreen: (open) =>
    set((state) => (state.isChartFullscreen === open ? state : { isChartFullscreen: open })),

  // UI: Bar Replay starts closed so the bottom menubar stays visible until Replay opens.
  isChartBarReplayActive: false,
  setChartBarReplayActive: (active) =>
    set((state) => (state.isChartBarReplayActive === active ? state : { isChartBarReplayActive: active })),

  // UI: Global search overlay starts inactive.
  isSearchActive: false,
  setSearchActive: (active) =>
    set((state) => (state.isSearchActive === active ? state : { isSearchActive: active })),

  // UI: Chart inline text editor starts inactive.
  isChartInlineInputActive: false,
  setChartInlineInputActive: (active) =>
    set((state) => (state.isChartInlineInputActive === active ? state : { isChartInlineInputActive: active })),

  // UI: Pixel offset lifting the bottom tab bar when the Android keyboard opens over the chart.
  chartTabBarKeyboardLift: 0,
  setChartTabBarKeyboardLift: (height) => {
    const nextHeight = Math.max(0, Math.round(height));
    set((state) => (state.chartTabBarKeyboardLift === nextHeight ? state : { chartTabBarKeyboardLift: nextHeight }));
  },

  // UI: Pending drawing tool queued from the Objects screen for the Chart screen to activate.
  pendingChartDrawingTool: null,
  queueChartDrawingTool: (tool) =>
    set((state) => (state.pendingChartDrawingTool === tool ? state : { pendingChartDrawingTool: tool })),
  clearPendingChartDrawingTool: () =>
    set((state) => (state.pendingChartDrawingTool === null ? state : { pendingChartDrawingTool: null })),

  // UI: Pending one-shot chart viewport command (`scrollToLastBar` | `resetVerticalScale`).
  pendingChartCommand: null,
  queueChartCommand: (command) =>
    set((state) => (state.pendingChartCommand === command ? state : { pendingChartCommand: command })),
  clearPendingChartCommand: () =>
    set((state) => (state.pendingChartCommand === null ? state : { pendingChartCommand: null })),

  // UI: Shared ActionSheet state and preloaded configurations.
  actionSheet: null,
  actionSheetOpenRevision: 0,
  preloadedActionSheet: null,
  scopedActionSheets: createEmptyScopedActionSheets(),
  preloadedScopedActionSheets: createEmptyScopedActionSheets(),
  actionSheetScope: null,

  // UI: Opens a global ActionSheet and increments `actionSheetOpenRevision`.
  showActionSheet: (config) => set((state) => ({
    actionSheet: withInstantActionSheetOpen(config),
    actionSheetOpenRevision: state.actionSheetOpenRevision + 1,
  })),

  // UI: Pre-warms the global ActionSheet invisibly without incrementing `actionSheetOpenRevision`.
  preloadActionSheet: (config) => set({ preloadedActionSheet: withInstantActionSheetOpen(config) }),

  // UI: Dismisses any active global or scoped ActionSheet while preserving `actionSheetOpenRevision`
  // and retaining `actionSheetScope` when that scope already holds a preloaded sheet so calling
  // `hideActionSheet()` while no sheet is open (e.g. on sidebar open) is a strict referential no-op.
  hideActionSheet: () => set((state) => {
    const nextScope =
      state.actionSheetScope !== null && state.preloadedScopedActionSheets[state.actionSheetScope]
        ? state.actionSheetScope
        : null;
    const hasScoped = hasScopedActionSheet(state.scopedActionSheets);
    if (
      state.actionSheet === null &&
      state.actionSheetScope === nextScope &&
      !hasScoped
    ) {
      return state;
    }

    return {
      actionSheet: null,
      actionSheetScope: nextScope,
      scopedActionSheets: hasScoped ? createEmptyScopedActionSheets() : state.scopedActionSheets,
    };
  }),

  // UI: Opens a feature-scoped ActionSheet, clears any unscoped sheet, and increments `actionSheetOpenRevision`.
  showScopedActionSheet: (scope, config) => set((state) => ({
    actionSheetOpenRevision: state.actionSheetOpenRevision + 1,
    actionSheet: null,
    actionSheetScope: scope,
    scopedActionSheets: openScopedActionSheet(state.scopedActionSheets, scope, config),
  })),

  // UI: Preloads a feature-scoped ActionSheet into the hidden host without interrupting an actively open sheet.
  preloadScopedActionSheet: (scope, config) => set((state) => {
    const nextScope = hasScopedActionSheet(state.scopedActionSheets)
      ? (state.actionSheetScope ?? scope)
      : scope;
    const nextPreloaded = openScopedActionSheet(
      state.preloadedScopedActionSheets,
      scope,
      config,
    );
    if (
      nextScope === state.actionSheetScope &&
      nextPreloaded === state.preloadedScopedActionSheets
    ) {
      return state;
    }
    return {
      actionSheetScope: nextScope,
      preloadedScopedActionSheets: nextPreloaded,
    };
  }),

  // UI: Closes the active sheet for `scope`.
  hideScopedActionSheet: (scope) => set((state) => closeScopedActionSheet(state, scope)),

  // UI: Opens the Quotes symbol context menu ActionSheet.
  showQuotesActionSheet: (config) => set((state) => ({
    actionSheetOpenRevision: state.actionSheetOpenRevision + 1,
    actionSheet: null,
    actionSheetScope: 'quotes',
    scopedActionSheets: openScopedActionSheet(state.scopedActionSheets, 'quotes', config),
  })),

  // UI: Preloads the Quotes symbol context menu ActionSheet for instant first-tap response.
  preloadQuotesActionSheet: (config) => set((state) => {
    const nextScope = hasScopedActionSheet(state.scopedActionSheets)
      ? (state.actionSheetScope ?? 'quotes')
      : 'quotes';
    const nextPreloaded = openScopedActionSheet(
      state.preloadedScopedActionSheets,
      'quotes',
      config,
    );
    if (
      nextScope === state.actionSheetScope &&
      nextPreloaded === state.preloadedScopedActionSheets
    ) {
      return state;
    }
    return {
      actionSheetScope: nextScope,
      preloadedScopedActionSheets: nextPreloaded,
    };
  }),

  // UI: Closes the Quotes symbol context menu ActionSheet.
  hideQuotesActionSheet: () => set((state) => closeScopedActionSheet(state, 'quotes')),

  // UI: Opens the Chart ActionSheet (Symbol Picker, Drawing Tools, Timeframes, More menu).
  showChartActionSheet: (config) => set((state) => ({
    actionSheetOpenRevision: state.actionSheetOpenRevision + 1,
    actionSheet: null,
    actionSheetScope: 'chart',
    scopedActionSheets: openScopedActionSheet(state.scopedActionSheets, 'chart', config),
  })),

  // UI: Closes the Chart ActionSheet.
  hideChartActionSheet: () => set((state) => closeScopedActionSheet(state, 'chart')),

  // UI: Opens the Trade tab ActionSheet (position/order context actions, bulk close menu).
  showTradeActionSheet: (config) => set((state) => ({
    actionSheetOpenRevision: state.actionSheetOpenRevision + 1,
    actionSheet: null,
    actionSheetScope: 'trade',
    scopedActionSheets: openScopedActionSheet(state.scopedActionSheets, 'trade', config),
  })),

  // UI: Closes the Trade tab ActionSheet.
  hideTradeActionSheet: () => set((state) => closeScopedActionSheet(state, 'trade')),

  // UI: Opens the History tab ActionSheet (symbol filter, date range filter, sort menu).
  showHistoryActionSheet: (config) => set((state) => ({
    actionSheetOpenRevision: state.actionSheetOpenRevision + 1,
    actionSheet: null,
    actionSheetScope: 'history',
    scopedActionSheets: openScopedActionSheet(state.scopedActionSheets, 'history', config),
  })),

  // UI: Closes the History tab ActionSheet.
  hideHistoryActionSheet: () => set((state) => closeScopedActionSheet(state, 'history')),

  // UI: Opens the Settings -> Accounts ActionSheet (account management options).
  showAccountsActionSheet: (config) => set((state) => ({
    actionSheetOpenRevision: state.actionSheetOpenRevision + 1,
    actionSheet: null,
    actionSheetScope: 'settingsAccounts',
    scopedActionSheets: openScopedActionSheet(state.scopedActionSheets, 'settingsAccounts', config),
  })),

  // UI: Closes the Settings -> Accounts ActionSheet.
  hideAccountsActionSheet: () => set((state) => closeScopedActionSheet(state, 'settingsAccounts')),

  // UI: Opens the Settings -> Broker Detail ActionSheet.
  showBrokerDetailActionSheet: (config) => set((state) => ({
    actionSheetOpenRevision: state.actionSheetOpenRevision + 1,
    actionSheet: null,
    actionSheetScope: 'settingsBrokerDetail',
    scopedActionSheets: openScopedActionSheet(state.scopedActionSheets, 'settingsBrokerDetail', config),
  })),

  // UI: Closes the Settings -> Broker Detail ActionSheet.
  hideBrokerDetailActionSheet: () => set((state) => closeScopedActionSheet(state, 'settingsBrokerDetail')),
}));
