// =============================================================================
// FILE: positionStopDragKeys.ts
//
// What this file does:
// Makes and reads "drag keys" for the SL and TP lines of open trades. SL is stop loss (the price
// that closes a losing trade), TP is take profit (the price that closes a winning trade).
//
// When the user drags an SL or TP line on the chart, the chart sends back the key of the line. The
// key holds the kind of line and the position id (a position is an open trade), so the app knows
// which trade to change. Example key: "position-stop:sl:12345".
//
// Used by the overlay builder (to put the key on the line) and by the chart screen (to read it
// back when a drag ends).
// =============================================================================

/**
 * Which line: stop loss or take profit.
 */
export type ChartPositionStopKind = 'sl' | 'tp';

// The fixed first word of every key, so these keys are not mixed up with other draggable lines.
const POSITION_STOP_DRAG_KEY_PREFIX = 'position-stop';

/**
 * What a key tells us: the kind of line and the id of the open trade.
 */
export type ChartPositionStopDragTarget = {
  kind: ChartPositionStopKind;
  positionId: string;
};

/**
 * Builds the key for one SL or TP line. The id is encoded so special characters cannot break the
 * format.
 */
export const buildChartPositionStopDragKey = (
  positionId: string | number,
  kind: ChartPositionStopKind,
): string => `${POSITION_STOP_DRAG_KEY_PREFIX}:${kind}:${encodeURIComponent(String(positionId))}`;

/**
 * Reads a key sent back by the chart. Returns null when it is not an SL/TP key of an open trade.
 */
export const parseChartPositionStopDragKey = (
  dragKey: unknown,
): ChartPositionStopDragTarget | null => {
  // The chart sent no key, or something that is not text.
  if (typeof dragKey !== 'string') {
    return null;
  }

  // Split the key into kind and id. A key of another draggable line does not match.
  const match = dragKey.match(/^position-stop:(sl|tp):(.+)$/);
  if (!match) {
    return null;
  }

  // Decode the id back to its original text.
  try {
    return {
      kind: match[1] as ChartPositionStopKind,
      positionId: decodeURIComponent(match[2]),
    };

  // The id was not encoded correctly: use it as it is.
  } catch {
    return {
      kind: match[1] as ChartPositionStopKind,
      positionId: match[2],
    };
  }
};
