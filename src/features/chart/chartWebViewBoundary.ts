// =============================================================================
// FILE: chartWebViewBoundary.ts
//
// Safety checks for the chart WebView. The chart is drawn inside a WebView (a small built-in
// browser) using the Lightweight Charts library. The app and the WebView talk by sending text
// messages to each other (the "bridge"). This file guards the app side of that bridge:
// - allowLocalChartNavigation: the WebView may only show our own local page, never open a website.
// - parseChartBridgeMessage: turns a message from the WebView into an object, but only if it has a
//   known type and every known field has the right kind of value. Anything else is dropped.
// This protects the app from broken or unexpected messages (for example a very large message, or a
// number where text is expected). Used by the main chart screen and the small preview charts.
// =============================================================================

// Every message type the WebView is allowed to send. Messages with other types are ignored.
// Examples: the chart is ready, candles were painted, drawings changed, the user tapped the chart,
// dragged a trade line, or asked for older history (paginate).
/** Shared boundary for the local chart and preview HTML documents. */
const MAX_MOBILE_INDICATOR_BRIDGE_BARS = 2500;

const MESSAGE_TYPES = new Set([
  'CHART_CONTEXT_ACTIVATED','READY','CHART_READY','CHART_DATA_PAINTED','PREVIEW_VISIBLE_CANDLES',
  'DRAWING_TEXT_EDIT_REQUEST','DRAWING_QUICK_ACTIONS_REQUEST','DRAWING_ACTION_MENU_REQUEST',
  'DRAWING_SELECTION_CHANGED',
  'DRAWINGS_CHANGED','DRAWINGS_SYNCED_FOR_OBJECTS','CHART_TOUCH_STATE','TOOL_ACTIVE_CHANGED',
  'CHART_CROSSHAIR_CANDLE',
  'CHART_TRADE_LINE_DRAG','CHART_POSITION_ACTION','CHART_PENDING_ORDER_ACTION','ON_PAGINATE_HISTORY','CHART_TAP','CHART_DOUBLE_TAP',
  'CHART_GEOMETRY','ERROR','PANE_TAP','PANE_DOUBLE_TAP',
  'SET_SYNCED_INDICATORS','INDICATOR_SERIES_RENDERED','INDICATOR_HEAVY_PRIMITIVES_BADGED','INDICATOR_REMOVED','INDICATOR_ERROR',
]);

// A from / to range of numbers, for example the visible price range.
type NumericRange = { from?: number; to?: number; referenceSpan?: number };

/**
 * A checked message from the chart WebView. It always has a type; the range and plot area fields
 * are typed because the app reads them often.
 */
export type ChartBridgeMessage = Record<string,unknown> & {
  type: string;
  priceRange?: NumericRange | null;
  manualPriceScale?: NumericRange | null;
  plotArea?: { left?: number; top?: number; width?: number; height?: number } | null;
};

/**
 * Decides if the WebView may load a page. Only the empty local page (where our chart HTML lives)
 * is allowed, so a link or script can never take the WebView to an outside website.
 */
export function allowLocalChartNavigation(request: { url: string }): boolean {
  return request.url === 'about:blank' || request.url.startsWith('about:blank#');
}

/**
 * Reads one message text from the WebView. Returns the message object, or null when the message is
 * not safe or not known.
 */
export function parseChartBridgeMessage(raw: string): ChartBridgeMessage | null {
  // Not text, or larger than about 2 MB: refuse it without reading.
  if (typeof raw !== 'string' || raw.length > 2_000_000) return null;
  try {
    // Turn the text into an object. It must be a plain object (not a list, not empty).
    const message: unknown = JSON.parse(raw);
    if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
    const row = message as Record<string,unknown>;

    // Unknown or missing type: drop it.
    if (typeof row.type !== 'string' || !MESSAGE_TYPES.has(row.type)) return null;

    // Fields that must be text when present (ids, names, labels). Very long text is refused.
    for (const key of ['dataContextSig','dataContextKey','configSig','initSignature','paintToken','recordId','text','label','tool','message','positionId','positionKey','symbol','sessionScope','action','levelRole','instanceId','paneId','badgeText','scriptId','builtinId']) {
      if (row[key] !== undefined && (typeof row[key] !== 'string' || (row[key] as string).length > 32_000)) return null;
    }

    // Fields that must be real numbers when present (screen position, price, counters, ticket).
    for (const key of ['x','y','price','requestId','dataGeneration','chartGeneration','ticket','count','indicatorCount','paneCount','omittedPrimitiveCount','maxBars','truncatedBarsFrom']) {
      if (row[key] !== undefined && (typeof row[key] !== 'number' || !Number.isFinite(row[key]))) return null;
    }

    // Fields that must be true / false when present.
    for (const key of ['active','canRedo','canUndo','drawingActive','locked','truncatedBars','heavyPrimitivesBadged','payloadTruncated']) {
      if (row[key] !== undefined && typeof row[key] !== 'boolean') return null;
    }

    // Enforce Mobile RAM budget (2,500 bars max per indicator plot) on indicator bridge frames.
    if (row.type === 'SET_SYNCED_INDICATORS') {
      if (!Array.isArray(row.items)) return null;
      if (typeof row.maxBars === 'number' && row.maxBars > MAX_MOBILE_INDICATOR_BRIDGE_BARS) return null;
      for (const item of row.items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
        const itemRow = item as Record<string, unknown>;
        if (typeof itemRow.instanceId !== 'string' || !itemRow.instanceId) return null;
        if (itemRow.plots !== undefined) {
          if (!Array.isArray(itemRow.plots)) return null;
          for (const plot of itemRow.plots) {
            if (!plot || typeof plot !== 'object' || Array.isArray(plot)) return null;
            const plotRow = plot as Record<string, unknown>;
            if (Array.isArray(plotRow.data) && plotRow.data.length > MAX_MOBILE_INDICATOR_BRIDGE_BARS) {
              return null;
            }
          }
        }
      }
    }

    // A drawings list must be a real list and not unreasonably long.
    if (row.drawings !== undefined && (!Array.isArray(row.drawings) || row.drawings.length > 5000)) return null;

    // Nullable selectedDrawingId and optional selected drawing snapshot.
    if (
      row.selectedDrawingId !== undefined
      && row.selectedDrawingId !== null
      && (typeof row.selectedDrawingId !== 'string' || row.selectedDrawingId.length > 512)
    ) return null;
    if (
      row.drawing !== undefined
      && row.drawing !== null
      && (typeof row.drawing !== 'object' || Array.isArray(row.drawing))
    ) return null;

    // Range and area fields must be objects that hold only real numbers.
    for (const key of ['priceRange','manualPriceScale','plotArea']) {
      const value = row[key];
      if (value != null && (typeof value !== 'object' || Array.isArray(value)
        || Object.values(value).some(item => typeof item !== 'number' || !Number.isFinite(item)))) return null;
    }

    // A "finger is on the chart" message is useless without its on / off value.
    if (row.type === 'CHART_TOUCH_STATE' && typeof row.active !== 'boolean') return null;

    return row as ChartBridgeMessage;

  // The text was not valid JSON: drop it.
  } catch { return null; }
}
