// =============================================================================
// FILE: chartProtectionDraftLifecycle.ts
//
// What this file does:
// Tracks "protection drafts" on the chart. Before placing a trade from the chart, the user can set
// SL and TP lines (stop loss / take profit) right on the chart. These lines are a draft. After the
// order is sent, the draft lines must stay on screen until it is sure that the new position (open
// trade) carries them. Otherwise the lines would vanish and come back, which looks broken.
//
// A draft is removed when the broker confirms the execution, or when the position with the
// returned ticket (trade number) is seen with changed values compared with the moment the order
// was sent.
//
// Main pieces, in order:
// 1. Types for an execution event and for the position fields that are compared.
// 2. buildChartProtectionPositionSignature: a text fingerprint of a position's main fields.
// 3. hasChartProtectionDraftReconciled: tells whether the draft can be removed.
// 4. Draft ids and a guard against sending the same draft twice.
// 5. Two small message channels (publish / subscribe): "a draft was sent" and "a draft's order was
//    executed".
//
// The trade buttons code publishes these events; the chart screen listens and clears the draft.
// =============================================================================

/**
 * Result of sending a draft's order: the draft id, whether the broker confirmed the execution, and
 * the position ticket when known.
 */
export type ChartProtectionDraftExecutionEvent = Readonly<{
  draftId: string;
  executionConfirmed: boolean;
  ticket?: string;
}>;

/**
 * The position fields compared to see if the position changed: symbol, side (buy/sell), size, open
 * price, SL, TP and open time.
 */
export type ChartProtectionPositionSnapshot = Readonly<{
  symbol?: unknown;
  side?: unknown;
  volume?: unknown;
  openPrice?: unknown;
  sl?: unknown;
  tp?: unknown;
  openTime?: unknown;
}>;

/**
 * Turns a position's main fields into one JSON text, so two moments can be compared easily.
 * Missing values become empty text or 0.
 */
export function buildChartProtectionPositionSignature(
  position: ChartProtectionPositionSnapshot,
): string {
  return JSON.stringify([
    String(position.symbol ?? ''),
    String(position.side ?? ''),
    Number(position.volume ?? 0),
    Number(position.openPrice ?? 0),
    Number(position.sl ?? 0),
    Number(position.tp ?? 0),
    String(position.openTime ?? ''),
  ]);
}

/**
 * True when the draft lines can be removed because the real position now shows the result.
 */
export function hasChartProtectionDraftReconciled({
  baselineSignature,
  currentPosition,
  terminalTicketObserved,
}: Readonly<{
  baselineSignature?: string;
  currentPosition?: ChartProtectionPositionSnapshot | null;
  terminalTicketObserved: boolean;
}>): boolean {
  // The ticket already shows up among the closed trades: the draft is done.
  if (terminalTicketObserved) {
    return true;
  }

  // The position is not in the list yet: keep the draft.
  if (!currentPosition) {
    return false;
  }

  // Done when there was no earlier snapshot to compare with, or the position has changed since the
  // order was sent.
  return (
    baselineSignature === undefined ||
    buildChartProtectionPositionSignature(currentPosition) !== baselineSignature
  );
}

// Listener types for the two channels.
type ChartProtectionDraftExecutionListener = (
  event: ChartProtectionDraftExecutionEvent,
) => void;

type ChartProtectionDraftSubmissionListener = (draftId: string) => void;

// Listeners of each channel, the drafts being sent right now, and a counter for new draft ids.
const executionListeners = new Set<ChartProtectionDraftExecutionListener>();
const submissionListeners = new Set<ChartProtectionDraftSubmissionListener>();
const activeSubmissionDraftIds = new Set<string>();
let draftSequence = 0;

/**
 * Makes a new unique draft id from a scope text, the current time and a counter (in base 36).
 */
export function createChartProtectionDraftId(scopeKey: string): string {
  draftSequence = (draftSequence + 1) % Number.MAX_SAFE_INTEGER;
  return `${scopeKey}:${Date.now().toString(36)}:${draftSequence.toString(36)}`;
}

/**
 * Marks a draft as being sent. Returns false when the id is empty or the draft is already being
 * sent, so a double tap cannot send it twice.
 */
export function tryBeginChartProtectionDraftSubmission(draftId: string): boolean {
  const normalizedDraftId = draftId.trim();
  if (!normalizedDraftId || activeSubmissionDraftIds.has(normalizedDraftId)) {
    return false;
  }

  activeSubmissionDraftIds.add(normalizedDraftId);

  return true;
}

/**
 * Clears the "being sent" mark of a draft.
 */
export function releaseChartProtectionDraftSubmission(draftId: string): void {
  const normalizedDraftId = draftId.trim();
  if (normalizedDraftId) {
    activeSubmissionDraftIds.delete(normalizedDraftId);
  }
}

/**
 * Tells all listeners the result of a draft's order. Empty ids are ignored.
 */
export function publishChartProtectionDraftExecution(
  event: ChartProtectionDraftExecutionEvent,
): void {
  const draftId = event.draftId.trim();
  if (!draftId) {
    return;
  }

  // Clean the event: trimmed id, a strict true/false for the confirmation, and the ticket only
  // when it is not empty. The event is frozen so listeners cannot change it.
  const ticket = event.ticket?.trim();
  const normalizedEvent: ChartProtectionDraftExecutionEvent = Object.freeze({
    draftId,
    executionConfirmed: event.executionConfirmed === true,
    ...(ticket ? { ticket } : {}),
  });

  executionListeners.forEach((listener) => listener(normalizedEvent));
}

/**
 * Listen to draft order results. Returns a function that stops listening.
 */
export function subscribeChartProtectionDraftExecution(
  listener: ChartProtectionDraftExecutionListener,
): () => void {
  executionListeners.add(listener);

  return () => {
    executionListeners.delete(listener);
  };
}

/**
 * Tells all listeners that a draft's order was sent, so they can take the "before" snapshot of the
 * positions.
 */
export function publishChartProtectionDraftSubmission(draftId: string): void {
  const normalizedDraftId = draftId.trim();
  if (!normalizedDraftId) {
    return;
  }

  submissionListeners.forEach((listener) => listener(normalizedDraftId));
}

/**
 * Listen to "draft sent" events. Returns a function that stops listening.
 */
export function subscribeChartProtectionDraftSubmission(
  listener: ChartProtectionDraftSubmissionListener,
): () => void {
  submissionListeners.add(listener);

  return () => {
    submissionListeners.delete(listener);
  };
}
