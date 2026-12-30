// =============================================================================
// FILE: buildPayload.ts
//
// What this file does:
// The main builder for chart overlays. It takes the user's open trades, pending orders, trade
// history and settings, and returns one payload (all price lines, markers and history segments)
// that the chart screen sends to the chart WebView to draw over the candles.
//
// Trading words: a position is an open trade; a pending order waits for a price; SL/TP are stop
// loss and take profit prices; P/L is profit/loss; a deal is one executed buy or sell; lots
// (volume) is the trade size; MT5 is the MetaTrader 5 trading server the app talks to.
//
// What is drawn:
// - One dashed line per open trade on this symbol, at its open price, labelled "BUY 0.10" plus the
//   live P/L. "Show buy trade" / "Show sell trade" settings decide which sides show.
// - Its SL and TP lines when the "SL/TP levels" setting is on. They can be draggable.
// - Pending order lines (from lineBuilders).
// - Entry/exit arrows and joining lines of finished trades (from tradeHistory). They have their
//   own setting.
// - Candle pattern arrows when the patterns drawing tool is active.
//
// Main pieces, in order:
// 1. Input types and small "is this side shown" helpers.
// 2. buildChartOverlayMarkers: only the candle markers (cached separately by the chart screen).
// 3. Open trade label patches: a fast path that updates only the P/L text on each price tick.
// 4. buildChartOverlayPayload: builds the full payload.
// =============================================================================

/**
 * Top-level overlay-payload builder. Composes per-feature builders into a
 * single deduplicated, sorted `ChartOverlayPayload` for the chart's WebView
 * to render.
 *
 * The chart only draws the trader's own open positions, gated by side: the
 * "Show buy trade" / "Show sell trade" preferences. A shown position is drawn
 * with its open line, while the MT5-style "SL/TP levels" preference controls
 * its protective Stop Loss / Take Profit lines. Completed trade history is a
 * separate preference: exact entry/exit arrows and their finite solid path
 * stay independent from open-position visibility. Pattern markers from the
 * drawing tools are independent too and still render when active.
 */
import type { PriceAlert } from '../../../api/alerts';
import type { Deal } from '../../../api/deals';
import type { LoginOrder } from '../../../api/orders';
import type { ClosedPosition } from '../../../api/positions';
import type { PositionItem, QuoteItem } from '../../../domain/tradingModels';
import type { ChartColorsConfig } from '../../../state/userPreferences';
import { formatLivePositionPnl, resolveLivePositionEquityPnl } from '../../trade/livePositionMetrics';
import { formatPositionLots, positionProfitDisplay, positionControlKey, type ChartPositionScope } from '../chartPositionControls';
import type { ChartShowOnChartSettings } from '../chartShowOnChart';
import { MARKET_QUOTE_FUTURE_SKEW_MS, MARKET_QUOTE_STALE_AFTER_MS } from '../../../market/quotePolicy';
import {
  addUniqueMarker,
  addUniquePriceLine,
  buildPatternMarkers,
  sanitizeCandles,
} from './markerCollections';
import { buildChartTradeHistoryOverlay } from './tradeHistory';
import {
  calculatePositionTargetPnlDetails,
  formatTpSlOverlayLabel,
  formatTpSlOverlayValueLabel,
  type TpSlProjectionOptions,
} from './orderHelpers';
import {
  inferSymbolBaseCurrency,
  inferSymbolProfitCurrency,
  normalizeCurrencyCode,
  resolvePositionPriceToAccountPnlFactor,
  resolveSymbolPointSize,
  type ConversionQuotesMap,
} from '../../../utils/currencyConversion';
import { buildChartPositionStopDragKey } from './positionStopDragKeys';
import {
  buildPendingOrderLines,
  buildPotentialStopOutLine,
  buildPriceAlertLines,
} from './lineBuilders';
import {
  isLightChartCanvasColor,
  resolveChartTradeLevelColors,
} from '../chartTradeOrderUtils';
import {
  resolveLiveChartPnlColor,
  resolveOpenPositionTradeColors,
} from './livePnlColors';
import { normalizeChartOverlaySymbol } from './symbolUtils';

// Line style codes, shared empty values and overlay types.
import {
  CHART_LINE_STYLE,
  EMPTY_CHART_OVERLAY_PAYLOAD,
  EMPTY_OVERLAY_MARKERS,
  type ChartOverlayCandle,
  type ChartOverlayLiveAccount,
  type ChartOverlayMarker,
  type ChartOverlayPayload,
  type ChartOverlayPriceLine,
} from './types';

// Everything the full builder needs: chart symbol and candles, trades, orders, history, colours,
// live prices, account currency, login session data for the line controls, display settings and
// the active drawing tool.
type BuildChartOverlayPayloadInput = {
  chartSymbol: string;
  candles: ChartOverlayCandle[];
  positions: PositionItem[];
  orders?: LoginOrder[];
  closedPositions?: ClosedPosition[];
  deals?: Deal[];
  alerts?: PriceAlert[];
  colors: ChartColorsConfig;
  sellColor: string;

  // Latest prices: either separate bid/ask numbers or a full quote.
  liveBid?: number | null;
  liveAsk?: number | null;
  liveQuote?: Partial<QuoteItem>;
  conversionQuotes?: ConversionQuotesMap;
  liveAccount?: ChartOverlayLiveAccount | null;
  accountCurrency?: string;

  // Login session data and reasons why trading or modifying is blocked, for the line controls.
  positionControlScope?: ChartPositionScope;
  positionModifyDisabledReason?: string;
  positionTradingDisabledReason?: string;

  // Text size and number formats for labels.
  fontScale?: number;
  priceDigits?: number;
  volumeStep?: number;

  // User display settings, timeframe and the active drawing tool.
  showOnChart: ChartShowOnChartSettings;

  /** Independent from open-position Buy/Sell visibility. */
  showTradeHistory?: boolean;
  chartTimeframe?: string;
  activeTool?: string;

  /**
   * Existing-position protection remains visible while backend modification is
   * locked, but it must not expose a drag entry point. Callers must opt in
   * only after the active broker's existing-position capability is enabled.
   */
  allowPositionStopDragging?: boolean;
};

// True when the user wants to see buy trades, sell trades, or both.
const hasEnabledTradeSides = (showOnChart: ChartShowOnChartSettings): boolean =>
  showOnChart.buyTrade || showOnChart.sellTrade;

// True when trades of this side (buy or sell) should show.
const isTradeSideEnabled = (
  side: 'buy' | 'sell',
  showOnChart: ChartShowOnChartSettings,
): boolean => (side === 'buy' ? showOnChart.buyTrade : showOnChart.sellTrade);

// What the marker builder needs: a subset of the full input plus the trade colours.
type BuildChartOverlayMarkersInput = Pick<
  BuildChartOverlayPayloadInput,
  'chartSymbol' | 'candles' | 'closedPositions' | 'deals' | 'showOnChart' | 'activeTool'
> & {
  positions?: PositionItem[];
  chartTimeframe?: string;
  showTradeHistory?: boolean;
  buyColor?: string;
  sellColor?: string;
};

// Builds only the candle markers: pattern arrows (when the patterns tool is on) and trade history
// arrows (when trade history is on). Returns markers sorted by time.
/**
 * Build candle-anchored markers independently from quote-driven price lines.
 *
 * The native Chart host memoizes this result from candle-time/history inputs,
 * so a bid/ask or open-position P/L tick cannot repeatedly scan closed history
 * or normalize every historical symbol.
 */
export const buildChartOverlayMarkers = ({
  chartSymbol,
  candles,
  positions = [],
  closedPositions = [],
  deals = [],
  activeTool,
  chartTimeframe = 'M1',
  showTradeHistory = true,
  buyColor = '#2962FF',
  sellColor = '#F23645',
}: BuildChartOverlayMarkersInput): ChartOverlayMarker[] => {
  // Decide which kinds of markers are needed at all.
  const needsPatternMarkers = activeTool === 'patterns';

  // Execution arrows have their own toggle. Open-position Buy/Sell filters
  // must never hide either a still-open entry or completed trade history.
  const needsClosedTradeMarkers =
    showTradeHistory && (positions.length > 0 || closedPositions.length > 0 || deals.length > 0);

  // Nothing to mark: return the shared empty list so the screen sees "no change".
  if (!needsPatternMarkers && !needsClosedTradeMarkers) {
    return EMPTY_OVERLAY_MARKERS;
  }

  // Clean and sort the candles. No usable candles means nothing to mark.
  const sanitizedCandles = sanitizeCandles(candles);
  if (sanitizedCandles.length === 0) {
    return EMPTY_OVERLAY_MARKERS;
  }

  // Collect markers by id so the same marker is never added twice.
  const markers = new Map<string, ChartOverlayMarker>();
  if (needsPatternMarkers) {
    buildPatternMarkers(sanitizedCandles, activeTool).forEach((marker) => addUniqueMarker(markers, marker));
  }

  // Add the entry and exit arrows of trades on this symbol.
  if (needsClosedTradeMarkers) {
    buildChartTradeHistoryOverlay({
      chartSymbol,
      chartTimeframe,
      candles: sanitizedCandles,
      openPositions: positions,
      deals,
      closedPositions,
      buyColor,
      sellColor,

      // Only the markers are used here; the segments are built elsewhere.
    }).markers.forEach((marker) =>
      addUniqueMarker(markers, marker),
    );
  }

  // No markers made: return the shared empty list. Otherwise return them sorted by time.
  if (markers.size === 0) {
    return EMPTY_OVERLAY_MARKERS;
  }

  return Array.from(markers.values()).sort((left, right) => left.time - right.time);
};

// Turns off the library's own price-axis label on every line (the chart draws its own boxes).
// Open-position entry lines stay individually anchored to their broker prices.
// Both sides use the blue entry guide; side and P/L retain their own text colors.
// Overlay axis labels stay disabled here because the WebView draws custom
// outlined price boxes for position/order levels.
//
// Multiple positions at the same price level (within 100 ppm — covers
// float-noise from tick-by-tick drift between trades opened in quick
// succession) remain visible, producing the dense clustered look MT5 shows.
// The WebView still handles right-axis boxes separately.
const applyRightAxisLabelVisibility = (lines: ChartOverlayPriceLine[]): ChartOverlayPriceLine[] => {
  return lines.map((line) => ({ ...line, axisLabelVisible: false }));
};

/**
 * The parts of an open trade line that update on every price tick: the live P/L text
 * and its profit (blue) / loss (red) color, while the trade line itself keeps its
 * side-owned color (BUY = blue, SELL = red). The line's price never changes here.
 */
export type ChartOpenPositionLabelPatch = Pick<
  ChartOverlayPriceLine,
  'id' | 'title' | 'color' | 'labelSideColor' | 'labelValueText' | 'labelValueColor'
>;

// What the fast label update needs.
type BuildChartOpenPositionLabelPatchesInput = Pick<
  BuildChartOverlayPayloadInput,
  'chartSymbol' | 'positions' | 'colors' | 'sellColor' | 'liveBid' | 'liveAsk' | 'showOnChart' | 'accountCurrency'
> & {
  liveQuote?: Partial<QuoteItem>;
  conversionQuotes?: ConversionQuotesMap;
};

// Builds the changing label of one open trade, for example "BUY 0.10, +12.50 USD". Returns null
// when the trade has no id, no volume or no open price.
const buildOpenPositionLabelPatch = (
  position: PositionItem,
  colors: ChartColorsConfig,
  sellColor: string,
  liveQuote?: Partial<QuoteItem>,
  accountCurrency?: string,
  conversionQuotes?: ConversionQuotesMap,
): ChartOpenPositionLabelPatch | null => {
  const parsedPrice = Number(position.openPrice);
  if (!position.id || !Number.isFinite(position.volume) || position.volume <= 0 || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
    return null;
  }

  // Live tick-by-tick canonical floating P/L for the chart trade line: uses broker-calibrated
  // live Bid/Ask streaming when available (matching the Trade tab, Equity, and Bottom Tab Badge)
  // and falls back to `resolveLivePositionEquityPnl` when a newly opened fill has not yet received
  // a server P/L snapshot (only when conversion to `accountCurrency` is genuinely available).
  const nowMs = Date.now();
  const currency = normalizeCurrencyCode(accountCurrency) || 'USD';
  const profit = positionProfitDisplay(position, liveQuote, nowMs, currency, conversionQuotes);
  let livePnl: number | null = profit.value;
  const currentPrice = Number(position.currentPrice);
  const hasCurrentPrice = Number.isFinite(currentPrice) && currentPrice > 0;
  const hasOpenPrice = Number.isFinite(parsedPrice) && parsedPrice > 0;
  const needsAccountCurrencyFallback =
    profit.value === null
    || (
      profit.estimated
      && (!hasCurrentPrice || !hasOpenPrice || Math.abs(currentPrice - parsedPrice) <= 1e-10)
    );
  if (needsAccountCurrencyFallback) {
    const liquidationPrice = position.side === 'sell' ? liveQuote?.ask : liveQuote?.bid;
    const hasLiquidationPrice =
      typeof liquidationPrice === 'number' && Number.isFinite(liquidationPrice) && liquidationPrice > 0;
    const quoteStamp = liveQuote?.lastReceivedAt ?? liveQuote?.lastTickAt;
    const hasFreshLiveQuote =
      liveQuote?.stale !== true
      && liveQuote?.tradable !== false
      && (quoteStamp === undefined || (
        typeof quoteStamp === 'number'
        && Number.isFinite(quoteStamp)
        && quoteStamp > 0
        && nowMs - quoteStamp >= -MARKET_QUOTE_FUTURE_SKEW_MS
        && nowMs - quoteStamp <= MARKET_QUOTE_STALE_AFTER_MS
      ));
    if (hasFreshLiveQuote && hasLiquidationPrice) {
      const fallbackFactor = resolvePositionPriceToAccountPnlFactor({
        symbol: position.symbol,
        volume: Number(position.volume),
        accountCurrency: currency,
        position,
        quote: liveQuote,
        entryPrice: parsedPrice,
        targetPrice: liquidationPrice,
        conversionQuotes,
      });
      if (fallbackFactor?.converted) {
        livePnl = resolveLivePositionEquityPnl(position, liveQuote, nowMs, currency, conversionQuotes);
      } else if (livePnl !== null) {
        const reported = Number(position.pnl);
        const commission = Number.isFinite(Number(position.commission)) ? Number(position.commission) : 0;
        livePnl = Number.isFinite(reported) ? reported - commission : null;
      }
    } else if (position.pnlReported === false || profit.value === null) {
      livePnl = null;
    }
  }
  const safeLivePnl = typeof livePnl === 'number' && Number.isFinite(livePnl) ? livePnl : null;
  const labelValueText = `${safeLivePnl !== null ? formatLivePositionPnl(safeLivePnl, 2) : '—'} ${currency}`;

  // Trade line & side tag stay side-owned while stepping away from active candle colors
  // so BUY/SELL, lot size, and live P/L + currency remain clearly legible over candles.
  const { profitColor, lossColor } = resolveOpenPositionTradeColors(
    colors.background,
    colors.tradeOpen,
    sellColor,
    { up: colors.candlesUptrend, down: colors.candlesDowntrend },
  );
  const sideColor = position.side === 'sell' ? lossColor : profitColor;
  const pnlColor = safeLivePnl !== null && safeLivePnl < 0 ? lossColor : profitColor;

  return {
    id: `open-${position.id}`,
    title: `${position.side === 'sell' ? 'SELL' : 'BUY'} ${formatPositionLots(position.volume, liveQuote?.stepVolume)}, ${labelValueText}`,
    color: sideColor,
    labelSideColor: sideColor,
    labelValueText,
    labelValueColor: pnlColor,
  };
};

// Builds only the changing labels of the open trades shown on this chart. The chart screen calls
// this on every price tick and sends just these small updates, instead of rebuilding and resending
// all lines.
/**
 * Builds only the quote-driven fields of open-position labels. This is the
 * per-tick path used by the native Chart bridge; line geometry stays untouched.
 */
export const buildChartOpenPositionLabelPatches = ({
  chartSymbol,
  positions,
  colors,
  sellColor,
  liveBid,
  liveAsk,
  liveQuote,
  showOnChart,
  accountCurrency,
  conversionQuotes,
}: BuildChartOpenPositionLabelPatchesInput): ChartOpenPositionLabelPatch[] => {
  // The user hid both buy and sell trades: no labels to update.
  if (!hasEnabledTradeSides(showOnChart)) {
    return [];
  }

  // Use the full live quote when given; otherwise build a small one from the live bid and ask
  // prices (only when at least one of them is a positive number).
  const resolvedLiveQuote = liveQuote ?? (
    (typeof liveBid === 'number' && Number.isFinite(liveBid) && liveBid > 0) ||
      (typeof liveAsk === 'number' && Number.isFinite(liveAsk) && liveAsk > 0)
      ? {
        bid: typeof liveBid === 'number' ? liveBid : undefined,
        ask: typeof liveAsk === 'number' ? liveAsk : undefined,
      }
      : undefined
  );

  const normalizedChartSymbol = normalizeChartOverlaySymbol(chartSymbol);

  // One patch per trade that is on this symbol and on a side the user wants to see.
  return positions.flatMap((position) => {
    if (
      normalizeChartOverlaySymbol(position.symbol) !== normalizedChartSymbol ||
      !isTradeSideEnabled(position.side, showOnChart)
    ) {
      return [];
    }

    // Build the label; trades that cannot get one are left out.
    const patch = buildOpenPositionLabelPatch(
      position,
      colors,
      sellColor,
      resolvedLiveQuote,
      accountCurrency,
      conversionQuotes,
    );

    return patch ? [patch] : [];
  });
};

// Puts the new labels into an existing payload. Returns the same payload object when nothing
// changed, so the screen can skip sending it to the chart again.
/** Applies live text/color patches without changing any overlay line geometry. */
export const applyChartOpenPositionLabelPatches = (
  payload: ChartOverlayPayload,
  patches: readonly ChartOpenPositionLabelPatch[],
): ChartOverlayPayload => {
  // No updates or no lines: keep the payload as it is.
  if (patches.length === 0 || payload.priceLines.length === 0) {
    return payload;
  }

  // Look up patches by line id.
  const patchById = new Map(patches.map((patch) => [patch.id, patch]));
  let changed = false;
  const priceLines = payload.priceLines.map((line) => {
    const patch = patchById.get(line.id);

    // No patch for this line, or the text and colour are already the same: keep the line as it is.
    const nextColor = patch?.color ?? line.color;
    const nextLabelSideColor = patch?.labelSideColor ?? line.labelSideColor;
    if (
      !patch ||
      (
        line.title === patch.title &&
        line.color === nextColor &&
        line.labelSideColor === nextLabelSideColor &&
        line.labelValueText === patch.labelValueText &&
        line.labelValueColor === patch.labelValueColor
      )
    ) {
      return line;
    }

    // Copy the line with the new label text and P/L-driven profit/loss colour.
    changed = true;

    return {
      ...line,
      title: patch.title,
      color: nextColor,
      labelSideColor: nextLabelSideColor,
      labelValueText: patch.labelValueText,
      labelValueColor: patch.labelValueColor,
    };
  });

  // A new payload object only when at least one line changed.
  return changed ? { ...payload, priceLines } : payload;
};

/**
 * Builds the full overlay payload for the chart: open trade lines with SL/TP, pending order lines,
 * trade history markers and segments, and pattern markers. Lines are sorted by price and markers
 * by time. Returns the shared empty payload when there is nothing to draw.
 */
export const buildChartOverlayPayload = ({
  chartSymbol,
  candles,
  positions,
  orders = [],
  closedPositions = [],
  deals = [],
  alerts = [],
  colors,
  sellColor,
  liveBid,
  liveAsk,
  liveQuote,
  conversionQuotes,
  liveAccount,
  showOnChart,
  showTradeHistory = true,
  chartTimeframe = 'M1',
  activeTool,
  allowPositionStopDragging = false,
  accountCurrency,
  positionControlScope,
  positionModifyDisabledReason,
  positionTradingDisabledReason,
  fontScale = 1,
  priceDigits,
  volumeStep,
}: BuildChartOverlayPayloadInput): ChartOverlayPayload => {
  // Decide what is needed: trade sides, pattern markers, trade history, alerts.
  const needsPatternMarkers = activeTool === 'patterns';
  const showTradeSides = hasEnabledTradeSides(showOnChart);
  const needsTradeHistory =
    showTradeHistory && (positions.length > 0 || closedPositions.length > 0 || deals.length > 0);
  const hasAlerts = alerts.length > 0;

  // Nothing at all to draw: return the shared empty payload.
  if (!showTradeSides && !needsPatternMarkers && !needsTradeHistory && orders.length === 0 && !hasAlerts) {
    return EMPTY_CHART_OVERLAY_PAYLOAD;
  }

  // Clean the chart symbol once, and build a small live quote from bid/ask when no full quote
  // came.
  const normalizedChartSymbol = normalizeChartOverlaySymbol(chartSymbol);
  const resolvedLiveQuote = liveQuote ?? (
    (typeof liveBid === 'number' && Number.isFinite(liveBid) && liveBid > 0) ||
      (typeof liveAsk === 'number' && Number.isFinite(liveAsk) && liveAsk > 0)
      ? {
        bid: typeof liveBid === 'number' ? liveBid : undefined,
        ask: typeof liveAsk === 'number' ? liveAsk : undefined,
      }
      : undefined
  );

  // Show the trader's open positions for this symbol, filtered to the sides the
  // "Show buy trade" / "Show sell trade" preferences enable.
  const symbolPositions = showTradeSides
    ? positions.filter(
      (position) =>
        normalizeChartOverlaySymbol(position.symbol) === normalizedChartSymbol &&
        isTradeSideEnabled(position.side, showOnChart),
    )
    : [];

  // Collect lines by id so no line is added twice. First add pending order lines for this symbol.
  const priceLines = new Map<string, ChartOverlayPriceLine>();
  buildPendingOrderLines(
    orders.filter(order => normalizeChartOverlaySymbol(order.symbol) === normalizedChartSymbol),
    colors,
    sellColor,
    positionControlScope,
    {
      accountCurrency,
      liveQuote: resolvedLiveQuote,
      priceDigits,
      conversionQuotes,
    },
  ).forEach(line => addUniquePriceLine(priceLines, line));

  if (hasAlerts) {
    buildPriceAlertLines(alerts, chartSymbol).forEach(line => addUniquePriceLine(priceLines, line));
  }

  if (showTradeSides && liveAccount && symbolPositions.length > 0) {
    const potentialStopOutLine = buildPotentialStopOutLine(
      symbolPositions,
      candles,
      liveAccount,
      colors,
      { accountCurrency, conversionQuotes },
    );
    if (potentialStopOutLine) {
      addUniquePriceLine(priceLines, potentialStopOutLine);
    }
  }

  // Lines for each open trade that is shown.
  symbolPositions.forEach((position) => {
    const parsedPrice = Number(position.openPrice);

    // A trade without an open price cannot be drawn.
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) return;

    // The label with live P/L. Skip the trade when no label can be built.
    const labelPatch = buildOpenPositionLabelPatch(
      position,
      colors,
      sellColor,
      resolvedLiveQuote,
      accountCurrency,
      conversionQuotes,
    );

    if (!labelPatch) return;

    // Trade line & side tag stay side-owned while stepping away from active candle colors,
    // and the live P/L value flips between high-contrast profit (>= 0) and loss (< 0) tones.
    const { profitColor, lossColor } = resolveOpenPositionTradeColors(
      colors.background,
      colors.tradeOpen,
      sellColor,
      { up: colors.candlesUptrend, down: colors.candlesDowntrend },
    );
    const sideColor = position.side === 'sell' ? lossColor : profitColor;
    const sideLabel = `${position.side === 'sell' ? 'SELL' : 'BUY'} ${formatPositionLots(position.volume, volumeStep ?? resolvedLiveQuote?.stepVolume)}`;
    const tpColor = colors.tradeTpSl || resolveLiveChartPnlColor(1, colors.background, '#4597FF');
    const slColor = colors.tradeStopOut || '#F23645';
    const openLineLiveBid =
      typeof resolvedLiveQuote?.bid === 'number' && Number.isFinite(resolvedLiveQuote.bid) && resolvedLiveQuote.bid > 0
        ? resolvedLiveQuote.bid
        : (typeof liveBid === 'number' && Number.isFinite(liveBid) && liveBid > 0 ? liveBid : undefined);
    const openLineLiveAsk =
      typeof resolvedLiveQuote?.ask === 'number' && Number.isFinite(resolvedLiveQuote.ask) && resolvedLiveQuote.ask > 0
        ? resolvedLiveQuote.ask
        : (typeof liveAsk === 'number' && Number.isFinite(liveAsk) && liveAsk > 0 ? liveAsk : undefined);

    // Shows an SL/TP price with the symbol's exact broker decimals when known.
    const digits = priceDigits ?? resolvedLiveQuote?.digits;
    const formatLevel = (price: number) =>
      Number.isInteger(digits) && digits! >= 0 && digits! <= 10 ? price.toFixed(digits) : String(price);

    // Projection options shared by the open-position hold-drag metadata and its SL/TP lines
    // so every line converts from symbol.profitCurrency -> accountCurrency consistently.
    const positionProjectionOptions: TpSlProjectionOptions = {
      accountCurrency,
      position,
      quote: resolvedLiveQuote,
      digits,
      point: resolvedLiveQuote?.point,
      conversionQuotes,
    };
    const openPointSize = resolveSymbolPointSize(
      position.symbol,
      digits,
      resolvedLiveQuote?.point,
    );
    const normalizedAccountCurrency = normalizeCurrencyCode(accountCurrency) || 'USD';
    const openReferencePrice = position.side === 'sell'
      ? (openLineLiveAsk ?? openLineLiveBid ?? parsedPrice)
      : (openLineLiveBid ?? openLineLiveAsk ?? parsedPrice);
    const openDragProjection = resolvePositionPriceToAccountPnlFactor({
      symbol: position.symbol,
      volume: Number(position.volume),
      accountCurrency,
      position,
      quote: resolvedLiveQuote,
      entryPrice: parsedPrice,
      targetPrice: openReferencePrice,
      conversionQuotes,
    });
    const openBaseCurrency = inferSymbolBaseCurrency(position.symbol, resolvedLiveQuote?.baseCurrency);
    const openProfitCurrency = inferSymbolProfitCurrency(position.symbol, resolvedLiveQuote?.profitCurrency);
    const openDragSelfConverted = Boolean(
      openDragProjection?.converted
      && openBaseCurrency
      && openProfitCurrency
      && openBaseCurrency === normalizedAccountCurrency
      && openProfitCurrency !== normalizedAccountCurrency,
    );
    const canExposeOpenDragMeta = Boolean(
      openDragProjection
      && openDragProjection.currency
      && (openDragProjection.converted || openDragProjection.currency !== normalizedAccountCurrency),
    );
    const openDragMeta = canExposeOpenDragMeta && openDragProjection
      ? {
          dragPnlFactor: openDragProjection.factor,
          dragEntryPrice: parsedPrice,
          dragPositionSide: position.side,
          dragPointSize: openPointSize,
          dragCurrency: openDragProjection.currency,
          dragReferencePrice: openReferencePrice,
          dragSelfConverted: openDragSelfConverted,
        }
      : {};

    // Data for the close/modify control on the line. Only when the chart knows the login session.
    // Modifying is turned off with a reason when the server forbids it, or when the trade id
    // cannot be sent safely as a whole number to the modify API.
    const positionControl = positionControlScope?.sessionScope ? {
      ...positionControlScope, symbol: position.symbol, positionId: position.id,
      positionKey: positionControlKey(positionControlScope.sessionScope, position.id, position.symbol),
      modifyDisabledReason: positionModifyDisabledReason || (!Number.isSafeInteger(Number(position.id)) || Number(position.id) <= 0
        ? 'The modification API requires a safe integer ticket; this broker identifier cannot be converted safely.' : undefined),
      tradingDisabledReason: positionTradingDisabledReason,
      fontScale,
    } : undefined;
    const allowHoldStopDrag = Boolean(
      allowPositionStopDragging &&
      !positionControl?.modifyDisabledReason &&
      !positionControl?.tradingDisabledReason,
    );

    // The dashed open trade line at the open price, with the two-part label.
    addUniquePriceLine(priceLines, {
      id: `open-${position.id}`,
      price: parsedPrice,
      color: sideColor,
      lineWidth: 1,
      lineStyle: CHART_LINE_STYLE.Dashed,
      axisLabelVisible: true,
      title: labelPatch.title,

      // Two-part label: "BUY 0.10" (blue) / "SELL 0.10" (red) and live P/L (blue in profit, red in loss).
      labelSideText: sideLabel,
      labelValueText: labelPatch.labelValueText,
      labelSideColor: labelPatch.labelSideColor ?? sideColor,
      labelValueColor: labelPatch.labelValueColor ?? sideColor,
      labelPlacement: 'line',
      positionSide: position.side,
      positionVolume: position.volume,
      positionProfitColor: profitColor,
      positionLossColor: lossColor,
      positionTpColor: tpColor,
      positionSlColor: slColor,
      ...(openLineLiveBid !== undefined ? { positionLiveBid: openLineLiveBid } : {}),
      ...(openLineLiveAsk !== undefined ? { positionLiveAsk: openLineLiveAsk } : {}),
      allowHoldStopDrag,
      ...openDragMeta,
      positionControl,
    });

    // The user wants to see SL/TP levels.
    if (showOnChart.slTpLevels) {
      const tpValue = Number(position.tp);
      const positionStopPalette = resolveChartTradeLevelColors({
        isDark: !isLightChartCanvasColor(colors.background),
        tradeTpSl: colors.tradeTpSl,
        tradeStopOut: colors.tradeStopOut,
      });

      // The trade has a take profit: dashed TP line. Its label shows the projected profit and
      // points, or just the TP price when that cannot be calculated.
      if (Number.isFinite(tpValue) && tpValue > 0) {
        const tpColor = positionStopPalette.tpColor || resolveLiveChartPnlColor(1, colors.background, '#36B34B');

        // Projected profit (converted to account currency) and points at the TP price.
        const tpProjectionDetails = calculatePositionTargetPnlDetails({
          symbol: position.symbol,
          side: position.side,
          volume: Number(position.volume),
          entryPrice: parsedPrice,
          targetPrice: tpValue,
          ...positionProjectionOptions,
        });
        const tpPointsValueLabel = formatTpSlOverlayValueLabel(
          position.symbol,
          position.side,
          parsedPrice,
          tpValue,
          Number(position.volume),
          positionProjectionOptions,
        );

        const canExposeTpDragMeta = Boolean(
          tpProjectionDetails
          && tpProjectionDetails.currency
          && (tpProjectionDetails.converted || tpProjectionDetails.currency !== normalizedAccountCurrency),
        );
        const tpDragMeta = tpProjectionDetails
          ? (canExposeTpDragMeta ? {
              dragPnlFactor: tpProjectionDetails.factor,
              dragEntryPrice: parsedPrice,
              dragPositionSide: position.side,
              dragPointSize: tpProjectionDetails.pointSize,
              dragCurrency: tpProjectionDetails.currency,
              dragReferencePrice: tpProjectionDetails.referencePrice,
              dragSelfConverted: tpProjectionDetails.selfConverted,
            } : {})
          : openDragMeta;

        addUniquePriceLine(priceLines, {
          id: `tp-${position.id}`,
          price: tpValue,
          color: tpColor,
          lineWidth: 1,
          lineStyle: CHART_LINE_STYLE.Dashed,
          axisLabelVisible: false,

          // Full label with the projection, or "TP" plus the price as a fallback.
          title: tpPointsValueLabel
            ? formatTpSlOverlayLabel(
              'tp',
              position.symbol,
              position.side,
              parsedPrice,
              tpValue,
              Number(position.volume),
              positionProjectionOptions,
            )
            : `TP ${formatLevel(tpValue)}`,

          // Two-part label: "TP" and the projection (or the price).
          labelSideText: 'TP',
          labelValueText: tpPointsValueLabel || formatLevel(tpValue),
          labelSideColor: tpColor,
          labelValueColor: tpColor,
          labelPlacement: 'line',
          ...tpDragMeta,
          positionControl,

          // The line is draggable only when the caller allows it and trading and modifying are not
          // blocked.
          ...(allowPositionStopDragging && !positionControl?.modifyDisabledReason && !positionControl?.tradingDisabledReason
            ? { dragKey: buildChartPositionStopDragKey(position.id, 'tp') }
            : {}),
        });
      }

      const slValue = Number(position.sl);

      // The trade has a stop loss: dashed SL line, built the same way as the TP line.
      if (Number.isFinite(slValue) && slValue > 0) {
        const slColor = positionStopPalette.slColor;

        // Projected loss/profit (converted to account currency) and points at the SL price.
        const slProjectionDetails = calculatePositionTargetPnlDetails({
          symbol: position.symbol,
          side: position.side,
          volume: Number(position.volume),
          entryPrice: parsedPrice,
          targetPrice: slValue,
          ...positionProjectionOptions,
        });
        const slPointsValueLabel = formatTpSlOverlayValueLabel(
          position.symbol,
          position.side,
          parsedPrice,
          slValue,
          Number(position.volume),
          positionProjectionOptions,
        );

        const canExposeSlDragMeta = Boolean(
          slProjectionDetails
          && slProjectionDetails.currency
          && (slProjectionDetails.converted || slProjectionDetails.currency !== normalizedAccountCurrency),
        );
        const slDragMeta = slProjectionDetails
          ? (canExposeSlDragMeta ? {
              dragPnlFactor: slProjectionDetails.factor,
              dragEntryPrice: parsedPrice,
              dragPositionSide: position.side,
              dragPointSize: slProjectionDetails.pointSize,
              dragCurrency: slProjectionDetails.currency,
              dragReferencePrice: slProjectionDetails.referencePrice,
              dragSelfConverted: slProjectionDetails.selfConverted,
            } : {})
          : openDragMeta;

        addUniquePriceLine(priceLines, {
          id: `sl-${position.id}`,
          price: slValue,
          color: slColor,
          lineWidth: 1,
          lineStyle: CHART_LINE_STYLE.Dashed,
          axisLabelVisible: false,

          // Full label with the projection, or "SL" plus the price as a fallback.
          title: slPointsValueLabel
            ? formatTpSlOverlayLabel(
              'sl',
              position.symbol,
              position.side,
              parsedPrice,
              slValue,
              Number(position.volume),
              positionProjectionOptions,
            )
            : `SL ${formatLevel(slValue)}`,

          // Two-part label: "SL" and the projection (or the price).
          labelSideText: 'SL',
          labelValueText: slPointsValueLabel || formatLevel(slValue),
          labelSideColor: slColor,
          labelValueColor: slColor,
          labelPlacement: 'line',
          ...slDragMeta,
          positionControl,

          // Draggable only when allowed and not blocked, same rule as the TP line.
          ...(allowPositionStopDragging && !positionControl?.modifyDisabledReason && !positionControl?.tradingDisabledReason
            ? { dragKey: buildChartPositionStopDragKey(position.id, 'sl') }
            : {}),
        });
      }
    }
  });

  // Entry/exit arrows and joining lines of trades on this symbol, when trade history is on.
  const historyOverlay = needsTradeHistory
    ? buildChartTradeHistoryOverlay({
      chartSymbol,
      chartTimeframe,
      candles,
      openPositions: positions,
      deals,
      closedPositions,
      buyColor: colors.tradeOpen || '#2962FF',
      sellColor: sellColor || '#F23645',
    })
    : { markers: [], tradeHistorySegments: [] };

  // Pattern markers only (trade history is turned off here because it was built just above).
  const patternMarkers = buildChartOverlayMarkers({
    chartSymbol,
    candles,
    closedPositions: [],
    showOnChart,
    activeTool,
    showTradeHistory: false,
  });

  // Join pattern and history markers, sorted by time (then by id so the order is stable).
  const markers = patternMarkers.length === 0
    ? historyOverlay.markers
    : [...patternMarkers, ...historyOverlay.markers]
      .sort((left, right) => left.time - right.time || left.id.localeCompare(right.id));

  // Lines sorted by price, without library axis labels.
  const result = {
    priceLines: applyRightAxisLabelVisibility(
      Array.from(priceLines.values()).sort((left, right) => left.price - right.price),
    ),
    markers,
    tradeHistorySegments: historyOverlay.tradeHistorySegments,
  };

  // Everything turned out empty: return the shared empty payload.
  if (
    result.priceLines.length === 0
    && result.markers.length === 0
    && result.tradeHistorySegments.length === 0
  ) {
    return EMPTY_CHART_OVERLAY_PAYLOAD;
  }

  return result;
};
