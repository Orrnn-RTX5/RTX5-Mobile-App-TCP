// =============================================================================
// FILE: ChartWindowTradeRow.tsx
//
// The small Sell / Lot / Buy row shown under the second chart in split view (two charts on
// screen). It reuses the same trade buttons as the main chart (ChartTradeButtons), in their
// compact form. The pane only tells it which symbol, decimals and lot limits to use. The buttons
// themselves still handle live prices, locks against double taps, and sending the order to the
// broker. Before a trade is sent, the buttons ask "is this row still allowed to trade?" through
// the ownership check that the layout (ChartWindowsLayout.tsx) passes in. Trading words: symbol
// (EURUSD, XAUUSD...), lot (trade size), Sell / Buy (open a trade now).
// =============================================================================

// Imports: React, the lot size check, the theme, the trade event type, the shared trade buttons,
// the trade result type, and the pane context type.
import React, { memo, useCallback } from 'react';

import { isValidTradeVolume } from '../../../utils/tradeVolume';
import { useTheme } from '../../../ui/theme/useTheme';
import type { ChartTradeQueueEvent } from './ChartTradeReceiptStack';
import { ChartTradeButtons } from './ChartTradeButtonsFeature';
import type { TradeFeedback } from './ChartTradeButtonsFeature/useTradeHandler';
import type { AuxiliaryChartTradeRowRenderContext } from './AuxiliaryChartPane';

// How the lot picker opens: to choose a size directly, or ready to add positive increments.
type FooterLotPickerMode = 'absolute' | 'increase';

/**
 * Props: the pane's symbol data ("context"), whether the row follows live prices ("active"), a
 * flag to block trading, theme, the shared lot size and its error state, the ownership check, and
 * callbacks for trade results and for the lot controls.
 */
export type ChartWindowTradeRowProps = Readonly<{
  context: AuxiliaryChartTradeRowRenderContext;
  active: boolean;
  executionDisabled?: boolean;
  isDark: boolean;
  lotSize: number;
  lotInvalid?: boolean;
  invalidLotDisplay?: string;
  resolveExecutionOwnership: (context: AuxiliaryChartTradeRowRenderContext) => boolean;
  onTradeResult?: (feedback: TradeFeedback) => void;
  onTradeQueueEvent?: (event: ChartTradeQueueEvent) => void;
  onOpenLotEditor?: (mode?: FooterLotPickerMode) => void;
  onDecreaseLot?: () => void;
  onIncreaseLot?: () => void;
}>;

// Sell / Lot / Buy row for the second chart window. memo = skip redrawing when the props did not
// change.
/**
 * Reuses the production chart order controls for a secondary chart window.
 * The pane supplies only presentation context; quote freshness, order locks,
 * broker execution, and tap-time ownership remain inside ChartTradeButtons.
 */
export const ChartWindowTradeRow = memo(function ChartWindowTradeRow({
  context,
  active,
  executionDisabled = false,
  isDark,
  lotSize,
  lotInvalid = false,
  invalidLotDisplay = '',
  resolveExecutionOwnership,
  onTradeResult,
  onTradeQueueEvent,
  onOpenLotEditor,
  onDecreaseLot,
  onIncreaseLot,
}: ChartWindowTradeRowProps) {
  // Theme colors, used for the buy and sell button colors.
  const theme = useTheme();

  // useCallback = keeps the same function between redraws. A ready-made check for this pane: may
  // it trade right now?
  const isExecutionOwner = useCallback(
    () => resolveExecutionOwnership(context),
    [context, resolveExecutionOwnership],
  );

  // The lot size is shown as invalid if the main screen says so, or if it does not fit this pane's
  // own symbol limits (the two charts can have different symbols with different limits).
  const paneLotInvalid = lotInvalid
    || !isValidTradeVolume(lotSize, context.volumeBounds);

  return (
    // The shared Sell / Lot / Buy buttons, set up for this pane's symbol.
    <ChartTradeButtons
      symbol={context.symbol}
      displayDecimals={context.displayDecimals}
      lotSize={lotSize}
      volumeBounds={context.volumeBounds}

      // Marks trades with this pane's id, so the receipt cards show under the right chart.
      chartWindowPaneId={context.paneId}
      onTradeResult={onTradeResult}
      onTradeQueueEvent={onTradeQueueEvent}
      onOpenLotEditor={onOpenLotEditor}
      onDecreaseLot={onDecreaseLot}
      onIncreaseLot={onIncreaseLot}

      // Smaller layout that fits under a half-size chart.
      variant="compact"
      active={active}
      executionDisabled={executionDisabled}

      // Checked at the moment of the tap, just before the order is sent.
      isSymbolExecutionOwner={isExecutionOwner}
      isDark={isDark}
      buyColor={theme.trading.buy.primary}
      sellColor={theme.trading.sell.primary}
      lotInvalid={paneLotInvalid}
      invalidLotDisplay={invalidLotDisplay}

      // Even smaller layout when the pane is narrow (for example when the charts sit side by
      // side).
      compactPane={context.compactPane}
    />
  );
});
