// =============================================================================
// FILE: chartRenderIsolation.ts
//
// What this file does:
// Helps the chart screen avoid redrawing for nothing. Live data changes many times per second, but
// most of those changes do not move anything the chart draws. These helpers turn the data into a
// short "signature" text. The chart screen compares signatures and only rebuilds its lines and
// markers when the signature changes.
//
// Main pieces:
// 1. buildChartPositionStructuralSignature: a signature of the open positions (open trades) that
//    leaves out the live price and P/L (profit/loss), which change on every tick.
// 2. buildChartMarkerCandleTimeSignature: a signature of the candle times only, for the markers of
//    closed trades. The prices of the newest candle can change without changing it.
//
// Used by the chart screen on the phone.
// =============================================================================

// Types for a position and for chart overlay structures.
import type { PositionItem } from '../../domain/tradingModels';
import type {
  ChartOverlayCandle,
  ChartOverlayMarker,
  ChartOverlayPriceLine,
  ChartOverlayTradeHistorySegment,
} from './chartOverlays';
import { normalizeChartOverlaySymbol } from './chartOverlays/symbolUtils';

// Compact streaming dual FNV-1a hasher (forward + backward lanes, zero
// intermediate array/JSON allocations) used across chart render-isolation
// signatures so 100+ open trades and 600+ history markers never allocate
// megabytes of temporary JSON.stringify comparison blobs.
function createDualFnv1aHasher() {
  let h1 = 2_166_136_261;
  let h2 = (2_166_136_261 ^ 0x9e3779b9) >>> 0;

  const mix = (text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      h1 = Math.imul(h1 ^ text.charCodeAt(index), 16_777_619) >>> 0;
    }
    for (let index = text.length - 1; index >= 0; index -= 1) {
      h2 = Math.imul(h2 ^ text.charCodeAt(index), 16_777_619) >>> 0;
    }
  };

  const mixField = (value: unknown): void => {
    if (value === undefined) {
      mix('\u0000');
    } else if (value === null) {
      mix('\u0001');
    } else if (typeof value === 'boolean') {
      mix(value ? 'T' : 'F');
    } else {
      mix(String(value));
    }
    mix('\u001f');
  };

  const mixRecordEnd = (): void => {
    mix('\u001e');
  };

  const digest = (count: number): string =>
    `${count}:${h1.toString(16)}:${h2.toString(16)}`;

  return { mix, mixField, mixRecordEnd, digest };
}

/**
 * Live position pushes replace currentPrice/P&L on every tick. Those fields (and
 * internal convergence timestamps) do not change chart-line geometry, so they
 * must not wake the full Chart screen.
 */
// Cache by array reference: the store re-runs this selector on every publication,
// and the same array reference is often presented again. A hit returns the
// remembered signature in O(1) without building any new text.
const chartPositionStructuralSignatureCache = new WeakMap<readonly PositionItem[], string>();

export const buildChartPositionStructuralSignature = (
  positions: readonly PositionItem[],
): string => {
  const cached = chartPositionStructuralSignatureCache.get(positions);
  if (cached !== undefined) return cached;

  // Streaming dual FNV-1a hash over the same ten structural fields as the old
  // joined signature (id, symbol, side, volume, open price, swap, commission,
  // open time, stop loss, take profit). Price, profit/loss and local timestamps
  // are left out on purpose. Field separators are mixed in so field boundaries
  // can never be confused. The first hash reads forward, the second backward.
  let h1 = 2_166_136_261;
  let h2 = (2_166_136_261 ^ 0x9e3779b9) >>> 0;
  const mix = (text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      h1 = Math.imul(h1 ^ text.charCodeAt(index), 16_777_619) >>> 0;
    }
    for (let index = text.length - 1; index >= 0; index -= 1) {
      h2 = Math.imul(h2 ^ text.charCodeAt(index), 16_777_619) >>> 0;
    }
  };

  for (let index = 0; index < positions.length; index += 1) {
    const position = positions[index];
    mix(String(position.id));
    mix('\u001f');
    mix(String(position.symbol));
    mix('\u001f');
    mix(String(position.side));
    mix('\u001f');
    mix(String(position.volume));
    mix('\u001f');
    mix(String(position.openPrice));
    mix('\u001f');
    mix(String(position.swap));
    mix('\u001f');
    mix(String(position.commission ?? 'n'));
    mix('\u001f');
    mix(String(position.openTime));
    mix('\u001f');
    mix(String(position.sl ?? 'n'));
    mix('\u001f');
    mix(String(position.tp ?? 'n'));
    mix('\u001e');
  }

  const signature = `${positions.length}:${h1.toString(16)}:${h2.toString(16)}`;
  chartPositionStructuralSignatureCache.set(positions, signature);
  return signature;
};

/**
 * Closed-trade marker placement uses candle times only. Hashing that structure
 * lets the host retain one marker-input array while the forming candle's OHLC
 * body changes tick by tick.
 */
const chartMarkerCandleTimeSignatureCache = new WeakMap<readonly ChartOverlayCandle[], string>();

export const buildChartMarkerCandleTimeSignature = (
  candles: readonly ChartOverlayCandle[],
): string => {
  const cached = chartMarkerCandleTimeSignatureCache.get(candles);
  if (cached !== undefined) return cached;

  // A quick fingerprint of all candle times (a well-known simple hash called FNV-1a). Each time is
  // split into its low and high 32-bit parts, and both parts are mixed into the hash.
  let hash = 2_166_136_261;
  for (let index = 0; index < candles.length; index += 1) {
    // Read the time; a broken time counts as 0.
    const time = Number(candles[index].time);
    const low = Number.isFinite(time) ? time >>> 0 : 0;
    const high = Number.isFinite(time) ? Math.floor(time / 0x1_0000_0000) >>> 0 : 0;
    hash = Math.imul(hash ^ low, 16_777_619) >>> 0;
    hash = Math.imul(hash ^ high, 16_777_619) >>> 0;
  }

  // The signature: number of candles, first time, last time, and the fingerprint.
  const signature = `${candles.length}:${candles[0]?.time ?? ''}:${candles[candles.length - 1]?.time ?? ''}:${hash}`;
  chartMarkerCandleTimeSignatureCache.set(candles, signature);
  return signature;
};

const chartOverlayLabelSignatureCache = new WeakMap<readonly ChartOverlayPriceLine[], string>();

/**
 * Compact dual-FNV-1a fingerprint of non-tick overlay label fields (matching the exact
 * field set previously JSON-stringified in `ChartScreen.native.tsx`). Open-position
 * lines exclude live `labelValueText` / `title` because quote ticks patch those separately.
 */
export const buildChartOverlayLabelSignature = (
  priceLines: readonly ChartOverlayPriceLine[],
): string => {
  const cached = chartOverlayLabelSignatureCache.get(priceLines);
  if (cached !== undefined) return cached;

  const hasher = createDualFnv1aHasher();
  for (let i = 0; i < priceLines.length; i += 1) {
    const line = priceLines[i];
    const isOpen = typeof line.id === 'string' && line.id.startsWith('open-');
    hasher.mixField(line.id);
    if (!isOpen) {
      hasher.mixField(line.title);
      hasher.mixField(line.labelValueText);
      hasher.mixField(line.labelValueColor);
    }
    hasher.mixField(line.labelSideText);
    hasher.mixField(line.labelSideColor);
    hasher.mixField(line.dragPnlFactor);
    hasher.mixField(line.dragCurrency);
    hasher.mixField(line.dragSelfConverted);
    hasher.mixRecordEnd();
  }

  const signature = hasher.digest(priceLines.length);
  chartOverlayLabelSignatureCache.set(priceLines, signature);
  return signature;
};

const chartOverlayPriceLineGeometrySignatureCache = new WeakMap<readonly ChartOverlayPriceLine[], string>();

/**
 * Compact dual-FNV-1a fingerprint of price-line geometry and control metadata
 * (zero intermediate array or `JSON.stringify` allocations).
 */
export const buildChartOverlayPriceLineGeometrySignature = (
  priceLines: readonly ChartOverlayPriceLine[],
): string => {
  const cached = chartOverlayPriceLineGeometrySignatureCache.get(priceLines);
  if (cached !== undefined) return cached;

  const hasher = createDualFnv1aHasher();
  for (let i = 0; i < priceLines.length; i += 1) {
    const line = priceLines[i];
    const isOpen = typeof line.id === 'string' && line.id.startsWith('open-');
    hasher.mixField(line.id);
    hasher.mixField(line.price);
    hasher.mixField(isOpen ? '' : line.color);
    hasher.mixField(line.lineWidth);
    hasher.mixField(line.lineStyle);
    hasher.mixField(line.labelPlacement);
    hasher.mixField(line.labelMinTop);
    hasher.mixField(line.dragKey);
    const pc = line.positionControl;
    if (pc) {
      hasher.mixField('pc');
      hasher.mixField(pc.positionId);
      hasher.mixField(pc.symbol);
      hasher.mixField(pc.positionKey);
      hasher.mixField(pc.sessionScope);
      hasher.mixField(pc.dataContextSig);
      hasher.mixField(pc.chartGeneration);
      hasher.mixField(pc.fontScale);
      hasher.mixField(pc.modifyDisabledReason);
      hasher.mixField(pc.tradingDisabledReason);
    } else {
      hasher.mixField('npc');
    }
    const poc = line.pendingOrderControl;
    if (poc) {
      hasher.mixField('poc');
      hasher.mixField(poc.ticket);
      hasher.mixField(poc.sessionScope);
      hasher.mixField(poc.dataContextSig);
      hasher.mixField(poc.chartGeneration);
      hasher.mixField(poc.symbol);
    } else {
      hasher.mixField('npoc');
    }
    hasher.mixRecordEnd();
  }

  const signature = hasher.digest(priceLines.length);
  chartOverlayPriceLineGeometrySignatureCache.set(priceLines, signature);
  return signature;
};

const chartOverlayMarkerGeometrySignatureCache = new WeakMap<readonly ChartOverlayMarker[], string>();

/** Compact dual-FNV-1a fingerprint of chart overlay markers. */
export const buildChartOverlayMarkerGeometrySignature = (
  markers: readonly ChartOverlayMarker[],
): string => {
  const cached = chartOverlayMarkerGeometrySignatureCache.get(markers);
  if (cached !== undefined) return cached;

  const hasher = createDualFnv1aHasher();
  for (let i = 0; i < markers.length; i += 1) {
    const marker = markers[i];
    hasher.mixField(marker.id);
    hasher.mixField(marker.time);
    hasher.mixField(marker.position);
    hasher.mixField(marker.price);
    hasher.mixField(marker.color);
    hasher.mixField(marker.shape);
    hasher.mixField(marker.text);
    hasher.mixField(marker.size);
    hasher.mixRecordEnd();
  }

  const signature = hasher.digest(markers.length);
  chartOverlayMarkerGeometrySignatureCache.set(markers, signature);
  return signature;
};

const chartOverlayTradeHistoryGeometrySignatureCache = new WeakMap<
  readonly ChartOverlayTradeHistorySegment[],
  string
>();

/** Compact dual-FNV-1a fingerprint of trade-history connector segments. */
export const buildChartOverlayTradeHistoryGeometrySignature = (
  segments: readonly ChartOverlayTradeHistorySegment[],
): string => {
  const cached = chartOverlayTradeHistoryGeometrySignatureCache.get(segments);
  if (cached !== undefined) return cached;

  const hasher = createDualFnv1aHasher();
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    hasher.mixField(segment.id);
    hasher.mixField(segment.fromTime);
    hasher.mixField(segment.fromPrice);
    hasher.mixField(segment.toTime);
    hasher.mixField(segment.toPrice);
    hasher.mixField(segment.color);
    hasher.mixField(segment.lineWidth);
    hasher.mixRecordEnd();
  }

  const signature = hasher.digest(segments.length);
  chartOverlayTradeHistoryGeometrySignatureCache.set(segments, signature);
  return signature;
};

/**
 * Compact dual-FNV-1a fingerprint of live backend P/L fields for positions matching
 * `normalizedSymbol`. Returns `''` when no open position matches the symbol, or
 * `"<count>:<h1Hex>:<h2Hex>"` (< 32 chars) — eliminating O(N^2) string concatenation
 * in `ChartTradeOverlayLiveBridge` on every WebSocket position publication.
 */
export const buildChartOverlayLiveSymbolPnlSignature = (
  positions: readonly PositionItem[],
  normalizedSymbol: string,
): string => {
  if (!normalizedSymbol || positions.length === 0) {
    return '';
  }

  let matchedCount = 0;
  let h1 = 2_166_136_261;
  let h2 = (2_166_136_261 ^ 0x9e3779b9) >>> 0;
  const mix = (text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      h1 = Math.imul(h1 ^ text.charCodeAt(index), 16_777_619) >>> 0;
    }
    for (let index = text.length - 1; index >= 0; index -= 1) {
      h2 = Math.imul(h2 ^ text.charCodeAt(index), 16_777_619) >>> 0;
    }
  };

  for (let i = 0; i < positions.length; i += 1) {
    const pos = positions[i];
    if (normalizeChartOverlaySymbol(pos.symbol) !== normalizedSymbol) {
      continue;
    }
    matchedCount += 1;
    mix(String(pos.id));
    mix('\u001f');
    mix(String(pos.pnl));
    mix('\u001f');
    mix(String(pos.currentPrice));
    mix('\u001f');
    mix(String(pos.volume));
    mix('\u001f');
    mix(String(pos.swap ?? 0));
    mix('\u001f');
    mix(String(pos.commission ?? 0));
    mix('\u001e');
  }

  return matchedCount > 0 ? `${matchedCount}:${h1.toString(16)}:${h2.toString(16)}` : '';
};
