// =============================================================================
// FILE: drawingObjectActions.ts
//
// What this file does:
// Actions the user can run on one chart drawing from the Objects screen. Each one takes the list
// of saved drawings and returns a new list (the old list is never changed in place).
//
// Main pieces, in order:
// 1. sanitizeDrawingObjectLabel: cleans a name typed by the user.
// 2. Price alert helpers: drawings that sit at one price (horizontal line, horizontal ray, text
//    level) can become a price alert. A price alert tells the user when the market price reaches a
//    level. getDrawingObjectPriceAlertDraft fills in the alert form from the drawing.
// 3. Copy helpers: make a new unique id and a name such as "Trend line Copy 2".
// 4. renameDrawingObjectRecord, toggleDrawingObjectLock, cloneDrawingObjectRecord.
//
// Used by ObjectsScreen.
// =============================================================================

import type { PersistedChartDrawing } from '../drawingPersistence';

// Longest allowed drawing name.
const MAX_DRAWING_LABEL_LENGTH = 64;

// Drawing kinds that mark one price and can therefore become a price alert.
type PriceAlertDrawingKind = 'horizontalLine' | 'horizontalRay' | 'textLevel';

type PriceAlertDrawing = PersistedChartDrawing & { kind: PriceAlertDrawingKind };

const PRICE_ALERT_DRAWING_KINDS = new Set<PriceAlertDrawingKind>([
  'horizontalLine',
  'horizontalRay',
  'textLevel',
]);

/**
 * The values used to open the price alert form already filled in: condition, which drawing it came
 * from, a message, the price as text and the symbol (the traded market, for example EURUSD).
 */
export type DrawingPriceAlertDraft = {
  condition: 'above' | 'below';
  drawingId: string;
  drawingKind: PriceAlertDrawingKind;
  message: string;
  price: string;
  symbol: string;
};

// Makes a full deep copy of a plain data object (by turning it into text and back).
function cloneSerializable<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Cleans a typed name: control characters become spaces, angle brackets are removed, many spaces
 * become one, and it is cut to 64 characters. When nothing is left, the fallback name is used.
 */
export function sanitizeDrawingObjectLabel(value: string, fallback: string) {
  const sanitized = value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DRAWING_LABEL_LENGTH);

  return sanitized.length > 0 ? sanitized : fallback;
}

// Symbol for the alert in capitals without slashes, for example "xau/usd" becomes "XAUUSD".
function normalizeAlertSymbol(symbol: string | undefined) {
  return (symbol ?? '')
    .replace(/\//g, '')
    .trim()
    .toUpperCase();
}

// Price as text: whole numbers as they are, others with up to 8 decimals and no trailing zeros.
function formatDrawingAlertPrice(price: number) {
  if (Number.isInteger(price)) {
    return String(price);
  }

  return price
    .toFixed(8)
    .replace(/0+$/g, '')
    .replace(/\.$/g, '');
}

/**
 * True when the drawing is a horizontal line, horizontal ray or text level with a real price above
 * zero.
 */
export function drawingSupportsPriceAlert(drawing: PersistedChartDrawing | null | undefined): drawing is PriceAlertDrawing {
  // No drawing, or a kind that does not mark one price.
  if (!drawing || !PRICE_ALERT_DRAWING_KINDS.has(drawing.kind as PriceAlertDrawingKind)) {
    return false;
  }

  // The price of the drawing's first point must be a number above zero.
  const price = drawing.points[0]?.price;
  return typeof price === 'number' && Number.isFinite(price) && price > 0;
}

/**
 * Builds the pre-filled price alert values for a drawing, or null when the drawing cannot be an
 * alert. The alert starts as "price goes above" with a message such as "Line 1 price alert".
 */
export function getDrawingObjectPriceAlertDraft(
  drawing: PersistedChartDrawing,
  chartSymbol: string,
): DrawingPriceAlertDraft | null {
  // Not a single-price drawing.
  if (!drawingSupportsPriceAlert(drawing)) {
    return null;
  }

  // Use the drawing's own symbol, or the chart's symbol when the drawing has none.
  const symbol = normalizeAlertSymbol(drawing.symbol || chartSymbol);
  const price = drawing.points[0]?.price;

  // No symbol or no usable price: no alert.
  if (!symbol || typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return null;
  }

  return {
    condition: 'above',
    drawingId: drawing.id,
    drawingKind: drawing.kind,
    message: `${drawing.label} price alert`,
    price: formatDrawingAlertPrice(price),
    symbol,
  };
}

// A new id for a copy: the original id plus "_clone_" and the time. A number is added at the end
// when that id is already taken.
function getUniqueCloneId(
  source: PersistedChartDrawing,
  drawings: readonly PersistedChartDrawing[],
  now: number,
) {
  const existingIds = new Set(drawings.map((drawing) => drawing.id));
  const baseId = `${source.id}_clone_${Math.max(0, Math.floor(now))}`;
  let candidateId = baseId;
  let suffix = 2;

  // Count up until the id is free.
  while (existingIds.has(candidateId)) {
    candidateId = `${baseId}_${suffix}`;
    suffix += 1;
  }

  return candidateId;
}

// A name for a copy: "<name> Copy", or "<name> Copy 2", "Copy 3"... when that name is already used
// (case does not matter).
function getUniqueCloneLabel(
  source: PersistedChartDrawing,
  drawings: readonly PersistedChartDrawing[],
) {
  const existingLabels = new Set(drawings.map((drawing) => drawing.label.trim().toLowerCase()));
  const baseLabel = sanitizeDrawingObjectLabel(`${source.label} Copy`, `${source.label} Copy`);

  // The plain "Copy" name is free: use it.
  if (!existingLabels.has(baseLabel.toLowerCase())) {
    return baseLabel;
  }

  // Otherwise count up from 2 until the name is free.
  let suffix = 2;
  let candidateLabel = `${baseLabel} ${suffix}`;
  while (existingLabels.has(candidateLabel.toLowerCase())) {
    suffix += 1;
    candidateLabel = `${baseLabel} ${suffix}`;
  }

  return candidateLabel;
}

/**
 * Gives one drawing a new (cleaned) name and updates its "last changed" time. When the new name is
 * empty after cleaning, the old name stays.
 */
export function renameDrawingObjectRecord(
  drawings: readonly PersistedChartDrawing[],
  drawingId: string,
  label: string,
  now = Date.now(),
) {
  // Only the chosen drawing changes; all others are returned as they are.
  return drawings.map((drawing) =>
    drawing.id === drawingId
      ? {
          ...drawing,
          label: sanitizeDrawingObjectLabel(label, drawing.label),
          updatedAt: now,
        }
      : drawing,
  );
}

/**
 * Locks or unlocks one drawing. A locked drawing cannot be moved or changed on the chart. It is
 * also deselected, and its "last changed" time is updated.
 */
export function toggleDrawingObjectLock(
  drawings: readonly PersistedChartDrawing[],
  drawingId: string,
  now = Date.now(),
) {
  // Only the chosen drawing changes; all others are returned as they are.
  return drawings.map((drawing) =>
    drawing.id === drawingId
      ? {
          ...drawing,
          locked: !drawing.locked,
          selected: false,
          updatedAt: now,
        }
      : drawing,
  );
}

/**
 * Makes a copy of one drawing and puts it right after the original in the list. The copy gets a
 * new id, a "Copy" name, is not selected, and gets new created/changed times.
 */
export function cloneDrawingObjectRecord(
  drawings: readonly PersistedChartDrawing[],
  drawingId: string,
  now = Date.now(),
) {
  const sourceIndex = drawings.findIndex((drawing) => drawing.id === drawingId);

  // The drawing was not found: return an unchanged copy of the list.
  if (sourceIndex < 0) {
    return [...drawings];
  }

  const source = drawings[sourceIndex];

  // Deep copy so the copy shares no data with the original.
  const clone = cloneSerializable(source);
  clone.id = getUniqueCloneId(source, drawings, now);
  clone.label = getUniqueCloneLabel(source, drawings);
  clone.selected = false;
  clone.createdAt = now;
  clone.updatedAt = now;

  // Insert the copy directly after the original.
  return [
    ...drawings.slice(0, sourceIndex + 1),
    clone,
    ...drawings.slice(sourceIndex + 1),
  ];
}
