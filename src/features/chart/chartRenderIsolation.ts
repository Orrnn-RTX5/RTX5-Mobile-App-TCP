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

// Types for a position and for a candle used by the chart overlays.
import type { PositionItem } from '../../domain/tradingModels';
import type { ChartOverlayCandle } from './chartOverlays';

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
