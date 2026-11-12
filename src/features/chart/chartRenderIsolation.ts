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
 * Live position pushes replace currentPrice/P&L on every tick. Those fields do
 * not change chart-line geometry, so they must not wake the full Chart screen.
 */
export const buildChartPositionStructuralSignature = (
  positions: readonly PositionItem[],
// One small list per position with the fields that change how its lines look: id, symbol, side
// (buy/sell), size, open price, swap (overnight fee), commission, open time, SL and TP (stop loss
// and take profit), and the app's own create/change times. Written as JSON text.
): string => JSON.stringify(
  positions.map((position) => [
    position.id,
    position.symbol,
    position.side,
    position.volume,
    position.openPrice,
    position.swap,
    position.commission ?? null,
    position.openTime,
    position.sl ?? null,
    position.tp ?? null,
    position.clientCreatedAt ?? null,
    position.clientModifiedAt ?? null,
  ]),
);

/**
 * Closed-trade marker placement uses candle times only. Hashing that structure
 * lets the host retain one marker-input array while the forming candle's OHLC
 * body changes tick by tick.
 */
export const buildChartMarkerCandleTimeSignature = (
  candles: readonly ChartOverlayCandle[],
): string => {
  // A quick fingerprint of all candle times (a well-known simple hash called FNV-1a). Each time is
  // split into its low and high 32-bit parts, and both parts are mixed into the hash.
  let hash = 2_166_136_261;
  for (const candle of candles) {
    // Read the time; a broken time counts as 0.
    const time = Number(candle.time);
    const low = Number.isFinite(time) ? time >>> 0 : 0;
    const high = Number.isFinite(time) ? Math.floor(time / 0x1_0000_0000) >>> 0 : 0;
    hash = Math.imul(hash ^ low, 16_777_619) >>> 0;
    hash = Math.imul(hash ^ high, 16_777_619) >>> 0;
  }

  // The signature: number of candles, first time, last time, and the fingerprint.
  return `${candles.length}:${candles[0]?.time ?? ''}:${candles[candles.length - 1]?.time ?? ''}:${hash}`;
};
