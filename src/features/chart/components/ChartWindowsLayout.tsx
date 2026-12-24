// =============================================================================
// FILE: ChartWindowsLayout.tsx
//
// Places the one or two chart windows ("panes") of the chart screen. With one chart it simply
// shows the main chart. With two charts (split view) it shows:
// - the "active" pane: the full main chart (a WebView, a small built-in browser that draws the
//   chart with the Lightweight Charts library), passed in as children by the chart screen;
// - the "auxiliary" pane: a lighter chart for the other window (AuxiliaryChartPane), with its own
//   small Sell / Lot / Buy row (ChartWindowTradeRow).
// The panes sit side by side ("vertical" layout) or one above the other ("horizontal" layout).
// Important trick: the main chart always keeps the same place in the React tree. When the user
// picks the other pane, the main chart is not rebuilt; only the order of the two boxes is flipped
// on screen, and the light pane shows the other symbol. Rebuilding the big WebView would be slow.
// It also reports which pane the user touches, opens the round tap menu on a double tap in the
// light pane, and reports where the light pane's chart sits on screen. Used by:
// ChartScreen.native.tsx.
// =============================================================================

// Imports: React, React Native, data types (positions, chart window state, drawings, price lines,
// per-pane look settings), the tap menu request helper, the light chart pane and its trade row.
import React, { memo, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { PositionItem } from '../../../domain/tradingModels';
import { GDark, GLight } from '../../../ui/theme/glass';
import type { ChartWindowPane, ChartWindowState } from '../chartWindowState';
import type { PersistedChartDrawing } from '../drawingPersistence';
import type { PreviewOverlayPriceLine } from '../preview/LiveChartPreview.native';
import type {
  ChartWindowVisualPreferencesByPane,
} from '../chartWindowVisualPreferences';
import {
  createChartWindowRadialMenuRequest,
  type ChartWindowPaneGesture,
  type ChartWindowRadialMenuRequest,
} from '../chartWindowRadialMenu';
import {
  AuxiliaryChartPane,
  type AuxiliaryChartSurfaceFrame,
  type AuxiliaryChartTradeRowRenderContext,
} from './AuxiliaryChartPane';
import {
  ChartWindowTradeRow,
  type ChartWindowTradeRowProps,
} from './ChartWindowTradeRow';

/**
 * Where a pane's chart area sits on the screen (x, y, width, height), plus the pane id.
 */
export type ChartWindowPaneFrame = AuxiliaryChartSurfaceFrame & Readonly<{
  paneId: string;
}>;

// Older name for the same type.
export type AuxiliaryChartPaneFrame = ChartWindowPaneFrame;

// Stable empty fallback collections so memoized AuxiliaryChartPane does not receive
// fresh `[]` identities on every parent render when a pane has no drawings/overlays.
const EMPTY_AUXILIARY_DRAWINGS: readonly PersistedChartDrawing[] = [];
const EMPTY_AUXILIARY_OVERLAY_PRICE_LINES: readonly PreviewOverlayPriceLine[] = [];

/**
 * Props from the chart screen: the window state (panes, active pane, layout), per-pane data (look
 * settings, drawings, view commands, price lines), the user's open positions, the main chart as
 * children, focus and theme, lot size and trade row options, and the callbacks for touches, menus,
 * symbol picking and trades.
 */
export type ChartWindowsLayoutProps = Readonly<{
  state: ChartWindowState;
  visualPreferencesByPane?: ChartWindowVisualPreferencesByPane;
  drawingsByPane?: Readonly<Record<string, readonly PersistedChartDrawing[]>>;

  // One-time view commands per pane, such as "scroll to the newest candle". A new revision number
  // means "run it again".
  viewportCommandsByPane?: Readonly<Record<string, Readonly<{
    revision: number;
    type: 'scrollToLastBar' | 'resetVerticalScale' | 'resetViewport';
  }>>>;
  overlayPriceLinesByPane?: Readonly<
    Record<string, readonly PreviewOverlayPriceLine[]>
  >;

  // Open positions (open trades), so the light pane can draw their lines.
  positions: readonly PositionItem[];
  children: ReactNode;
  isScreenFocused: boolean;
  isDark: boolean;
  lotSize: number;
  showTradeRow: boolean;
  executionDisabled?: boolean;
  lotInvalid?: boolean;
  invalidLotDisplay?: string;

  /** Immediate navigation-focus check used only by the trade tap safety gate. */
  isTradeExecutionFocused?: () => boolean;
  radialMenuOpen?: boolean;

  /** Fullscreen keeps both panes unless an explicit toolbar target was chosen. */
  showOnlyActivePane?: boolean;

  // Called the moment a finger touches a pane, so the toolbar knows which pane it now controls.
  /** Claims toolbar ownership on pointer down without waiting for tap disambiguation. */
  onClaimPane: (paneId: string) => void;

  // Called on a confirmed tap: makes that pane the active one.
  onSelectPane: (paneId: string) => void;
  onOpenPaneRadialMenu?: (request: ChartWindowRadialMenuRequest) => void;
  onOpenPaneSymbolPicker?: (paneId: string) => void;

  // Reports where the light pane's chart sits, or null when there is no light pane any more.
  onAuxiliaryPaneFrameChange?: (frame: ChartWindowPaneFrame | null) => void;
  onTradeResult?: ChartWindowTradeRowProps['onTradeResult'];
  onTradeQueueEvent?: ChartWindowTradeRowProps['onTradeQueueEvent'];
  onOpenLotEditor?: ChartWindowTradeRowProps['onOpenLotEditor'];
  onDecreaseLot?: ChartWindowTradeRowProps['onDecreaseLot'];
  onIncreaseLot?: ChartWindowTradeRowProps['onIncreaseLot'];
}>;

// "vertical" tiling puts the panes side by side (a row); "horizontal" puts them one above the
// other (a column).
const renderDirection = (state: ChartWindowState): 'row' | 'column' => (
  state.layout === 'vertical' ? 'row' : 'column'
);

// The main chart is always drawn first in the code. When the active pane is the second one, the
// direction is reversed so the main chart still shows in the second place on screen.
const resolveDirection = (
  state: ChartWindowState,
  activeIndex: number,
): 'row' | 'row-reverse' | 'column' | 'column-reverse' => {
  const direction = renderDirection(state);
  if (activeIndex === 0) return direction;
  return direction === 'row' ? 'row-reverse' : 'column-reverse';
};

// The layout component. memo = skip redrawing when the props did not change.
/**
 * Keeps the full ChartScreen WebView under one stable key while only the
 * lightweight auxiliary pane changes identity. Selecting/reordering a pane
 * therefore moves the existing native chart instead of remounting it.
 */
export const ChartWindowsLayout = memo(function ChartWindowsLayout({
  state,
  visualPreferencesByPane,
  drawingsByPane,
  viewportCommandsByPane,
  overlayPriceLinesByPane,
  positions,
  children,
  isScreenFocused,
  isDark,
  lotSize,
  showTradeRow,
  executionDisabled = false,
  lotInvalid = false,
  invalidLotDisplay = '',
  isTradeExecutionFocused,
  radialMenuOpen = false,
  showOnlyActivePane = false,
  onClaimPane,
  onSelectPane,
  onOpenPaneRadialMenu,
  onOpenPaneSymbolPicker,
  onAuxiliaryPaneFrameChange,
  onTradeResult,
  onTradeQueueEvent,
  onOpenLotEditor,
  onDecreaseLot,
  onIncreaseLot,
}: ChartWindowsLayoutProps) {
  // Two panes are open. The light pane is drawn only in split view and when the screen does not
  // ask to show only the active pane (for example in full screen with a chosen pane).
  const isSplit = state.panes.length > 1;
  const rendersAuxiliaryPane = isSplit && !showOnlyActivePane;

  // useRef = a box that keeps a value between redraws without causing a redraw. Keep the newest
  // state and focus values in boxes, so the callbacks below always read fresh values without being
  // rebuilt.
  const stateRef = useRef(state);
  const screenFocusedRef = useRef(isScreenFocused);
  const tradeExecutionFocusResolverRef = useRef(isTradeExecutionFocused);
  stateRef.current = state;
  screenFocusedRef.current = isScreenFocused;
  tradeExecutionFocusResolverRef.current = isTradeExecutionFocused;

  // Position of the active pane in the list (0 or 1).
  const activeIndex = Math.max(
    0,
    state.panes.findIndex((pane) => pane.id === state.activePaneId),
  );

  // In the stacked layout, when the light pane is on top it touches the toolbar, so a thin line is
  // drawn between them.
  const auxiliaryPaneTouchesToolbar =
    rendersAuxiliaryPane
    && state.layout === 'horizontal'
    && activeIndex > 0;

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // The light pane is the pane that is not active.
  const auxiliaryPane = useMemo<ChartWindowPane | null>(() => (
    state.panes.find((pane) => pane.id !== state.activePaneId) ?? null
  ), [state.activePaneId, state.panes]);

  // Id of the light pane really on screen now (null when none), kept in boxes to spot changes.
  const renderedAuxiliaryPaneId = rendersAuxiliaryPane ? auxiliaryPane?.id ?? null : null;
  const renderedAuxiliaryPaneIdRef = useRef(renderedAuxiliaryPaneId);
  const lastRenderedAuxiliaryPaneIdRef = useRef<string | null | undefined>(undefined);
  renderedAuxiliaryPaneIdRef.current = renderedAuxiliaryPaneId;

  // The light pane's own look settings (chart type, trade buttons...).
  // Read the auxiliary pane's own snapshot so its Area/Renko selection is not
  // overwritten by whichever visual type the active full WebView is using.
  const auxiliaryVisualPreferences = auxiliaryPane
    ? visualPreferencesByPane?.[auxiliaryPane.id]
    : undefined;

  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  // Safety check run before a trade from the light pane's row: may this row trade right now?
  const resolveAuxiliaryExecutionOwnership = useCallback((
    context: AuxiliaryChartTradeRowRenderContext,
  ) => {
    // The chart screen must really be the screen in front. Use the instant focus check when given.
    const focusResolver = tradeExecutionFocusResolverRef.current;
    const routeFocused = focusResolver
      ? focusResolver() === true
      : screenFocusedRef.current;

    // Another screen is in front, or the row has no pane id: block the trade.
    if (!routeFocused || !context.paneId) return false;

    // Allow it only if split view is still on and the pane still shows the same symbol and
    // timeframe the row was built for. This stops a trade on a symbol the user no longer sees.
    const current = stateRef.current;

    return current.panes.length > 1 && current.panes.some((pane) => (
      pane.id === context.paneId
      && pane.symbol === context.symbol
      && pane.timeframe === context.timeframe
    ));
  }, []);

  // Builds the Sell / Lot / Buy row for the light pane. The light pane calls this with its symbol.
  const renderAuxiliaryTradeRow = useCallback((
    context: AuxiliaryChartTradeRowRenderContext,
  ) => (
    <ChartWindowTradeRow
      context={context}

      // The row follows live prices only while the screen is in front and split view is on.
      active={isScreenFocused && isSplit}
      executionDisabled={executionDisabled}
      isDark={isDark}
      lotSize={lotSize}
      lotInvalid={lotInvalid}
      invalidLotDisplay={invalidLotDisplay}

      // The safety check above, run by the buttons at the moment of a tap.
      resolveExecutionOwnership={resolveAuxiliaryExecutionOwnership}
      onTradeResult={onTradeResult}
      onTradeQueueEvent={onTradeQueueEvent}
      onOpenLotEditor={onOpenLotEditor}
      onDecreaseLot={onDecreaseLot}
      onIncreaseLot={onIncreaseLot}
    />

  // Rebuild the row only when one of these values changes.
  ), [
    executionDisabled,
    invalidLotDisplay,
    isDark,
    isScreenFocused,
    isSplit,
    lotInvalid,
    lotSize,
    onDecreaseLot,
    onIncreaseLot,
    onOpenLotEditor,
    onTradeQueueEvent,
    onTradeResult,
    resolveAuxiliaryExecutionOwnership,
  ]);

  // Double tap on the light pane: open the round tap menu for that pane at the tap point.
  const handleAuxiliaryDoubleTap = useCallback((gesture: ChartWindowPaneGesture) => {
    if (!auxiliaryPane || !onOpenPaneRadialMenu) return;
    const current = stateRef.current;
    const currentPane = current.panes.find((pane) => pane.id === auxiliaryPane.id);

    // Skip it if split view ended, or the pane changed its symbol or timeframe since the tap.
    if (
      current.panes.length <= 1
      || !currentPane
      || currentPane.symbol !== auxiliaryPane.symbol
      || currentPane.timeframe !== auxiliaryPane.timeframe
    ) {
      return;
    }

    // Preserve the exact pane identity and tap coordinates. ChartScreen
    // revalidates this request after the selected pane/context has committed.
    onOpenPaneRadialMenu(createChartWindowRadialMenuRequest(currentPane, gesture));
  }, [auxiliaryPane, onOpenPaneRadialMenu]);

  // A finger touched the main chart: tell the screen this pane now owns the toolbar.
  const handleActivePaneTouchStart = useCallback(() => {
    onClaimPane(stateRef.current.activePaneId);
  }, [onClaimPane]);

  const auxiliaryPaneId = auxiliaryPane?.id ?? null;

  // A finger touched the light pane: tell the screen that pane now owns the toolbar.
  const handleAuxiliaryPaneTouchStart = useCallback(() => {
    if (!auxiliaryPaneId) return;
    onClaimPane(auxiliaryPaneId);
  }, [auxiliaryPaneId, onClaimPane]);

  const handleAuxiliarySelectPane = useCallback(() => {
    if (!auxiliaryPaneId) return;
    onSelectPane(auxiliaryPaneId);
  }, [auxiliaryPaneId, onSelectPane]);

  const handleAuxiliarySymbolPress = useCallback(() => {
    if (!auxiliaryPaneId) return;
    onOpenPaneSymbolPicker?.(auxiliaryPaneId);
  }, [auxiliaryPaneId, onOpenPaneSymbolPicker]);

  // The light pane measured where its chart sits. Pass it on, but only when that pane is still the
  // one on screen (an old measure from a pane that just left is ignored).
  const handleAuxiliaryChartSurfaceFrameChange = useCallback((
    frame: AuxiliaryChartSurfaceFrame,
  ) => {
    const measuredPaneId = auxiliaryPane?.id ?? null;
    if (
      !measuredPaneId
      || renderedAuxiliaryPaneIdRef.current !== measuredPaneId
    ) {
      return;
    }

    onAuxiliaryPaneFrameChange?.({ paneId: measuredPaneId, ...frame });
  }, [auxiliaryPane?.id, onAuxiliaryPaneFrameChange]);

  // useEffect = runs after the screen is drawn and again when the listed values change. When the
  // light pane appears, disappears or changes, clear the old position first.
  useEffect(() => {
    if (lastRenderedAuxiliaryPaneIdRef.current !== renderedAuxiliaryPaneId) {
      lastRenderedAuxiliaryPaneIdRef.current = renderedAuxiliaryPaneId;
      onAuxiliaryPaneFrameChange?.(null);
    }
  }, [onAuxiliaryPaneFrameChange, renderedAuxiliaryPaneId]);

  // Box for the main chart. Its key never changes, so React keeps the same native chart.
  const activeChart = (
    <View
      key="chart-window-active-engine"
      testID="chart-window-active-pane"

      // Claim the toolbar on the first touch, before React knows if it is a tap or a drag.
      onTouchStart={handleActivePaneTouchStart}

      // In split view the box gets a thin see-through border, so both panes line up.
      style={[
        styles.pane,
        rendersAuxiliaryPane && styles.paneOverflowHidden,
        rendersAuxiliaryPane && styles.splitPane,
        rendersAuxiliaryPane && styles.transparentSplitFrame,

        // Split panes normally clip their chart. Lift only the active pane while
        // the radial is visible so a menu near an edge can cross the divider.
        rendersAuxiliaryPane && radialMenuOpen && styles.radialMenuPane,
      ]}
    >
      {children}
    </View>
  );

  // The light chart for the other pane.
  const auxiliaryChart = auxiliaryPane ? (
    <AuxiliaryChartPane
      key="chart-window-auxiliary-engine"
      paneId={auxiliaryPane.id}
      symbol={auxiliaryPane.symbol}
      timeframe={auxiliaryPane.timeframe}

      // It only runs while the screen is in front and the pane is really shown.
      isScreenFocused={isScreenFocused && rendersAuxiliaryPane}
      isDark={isDark}
      layout={state.layout}
      lotSize={lotSize}

      // Show its trade row if its own settings say so, else follow the main setting.
      showTradeRow={
        auxiliaryVisualPreferences?.chartDisplay.showQuickTradingButtons
        ?? showTradeRow
      }
      visualPreferences={auxiliaryVisualPreferences}

      // This pane's own drawings, view command and price lines.
      drawings={drawingsByPane?.[auxiliaryPane.id] ?? EMPTY_AUXILIARY_DRAWINGS}
      viewportCommand={viewportCommandsByPane?.[auxiliaryPane.id]}
      overlayPriceLines={overlayPriceLinesByPane?.[auxiliaryPane.id] ?? EMPTY_AUXILIARY_OVERLAY_PRICE_LINES}
      positions={positions}

      // Touch and tap handlers: claim on first touch, select on tap, tap menu on double tap,
      // symbol picker on the symbol name.
      onChartSurfaceFrameChange={handleAuxiliaryChartSurfaceFrameChange}
      onPaneTouchStart={handleAuxiliaryPaneTouchStart}
      onTapIntent={handleAuxiliaryPaneTouchStart}
      onPress={handleAuxiliarySelectPane}
      onDoublePress={handleAuxiliaryDoubleTap}
      onSymbolPress={handleAuxiliarySymbolPress}
      renderTradeRow={renderAuxiliaryTradeRow}
      testID={`chart-window-pane-${auxiliaryPane.id}`}
    />
  ) : null;

  // Single-pane chart (the common case): skip the redundant outer wrapper
  // ViewGroup so Android's HWUI/ViewGroup display-list chain stays shallower
  // above the live Chart WebView (`RTX5-MOBILE-E` / `RTX5-MOBILE-2G`).
  if (!rendersAuxiliaryPane && !auxiliaryPaneTouchesToolbar) {
    return activeChart;
  }

  return (
    // Outer box. In split view its direction puts the panes side by side or stacked, in the right
    // order.
    <View
      testID="chart-windows-layout"
      style={[
        styles.root,
        { flexDirection: rendersAuxiliaryPane ? resolveDirection(state, activeIndex) : 'column' },
      ]}
    >
      {activeChart}
      {rendersAuxiliaryPane ? auxiliaryChart : null}

      {/* Thin line between the toolbar and the light pane when the light pane is on top. */}
      {auxiliaryPaneTouchesToolbar ? (
        <View
          pointerEvents="none"
          testID="chart-window-toolbar-separator"
          style={[
            styles.toolbarBoundarySeparator,
            { backgroundColor: isDark ? GDark.borderMedium : GLight.borderMedium },
          ]}
        />
      ) : null}
    </View>
  );
});

// Styles of the layout.
const styles = StyleSheet.create({
  // Outer box that fills the space. The zero minimum sizes let the panes shrink as needed.
  root: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    position: 'relative',
  },

  // Each pane takes an equal share; split panes clip their chart via `paneOverflowHidden`.
  pane: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },

  paneOverflowHidden: {
    overflow: 'hidden',
  },

  // Border width for split panes, and a see-through border color.
  splitPane: {
    borderWidth: 1.5,
  },

  transparentSplitFrame: {
    borderColor: 'transparent',
  },

  // While the round tap menu is open, let the main pane draw outside its box and above the other
  // pane, so a menu near the edge is not cut off.
  radialMenuPane: {
    overflow: 'visible',
    zIndex: 80,
    elevation: 80,
  },

  // The thin line at the top edge.
  toolbarBoundarySeparator: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    zIndex: 20,
  },
});
