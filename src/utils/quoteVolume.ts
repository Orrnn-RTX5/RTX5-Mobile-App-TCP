/**
 * ============================================================================
 * FILE: src/utils/quoteVolume.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file normalizes and resolves tick/session volume for live quotes:
 *   - `normalizeQuoteVolume(value)`: Parses a non-negative finite number (`>= 0`)
 *     from a number or numeric string, returning `undefined` otherwise.
 *   - `resolveBackendQuoteVolume({ incoming, previous })`: Uses the incoming
 *     backend volume if present, or carries forward `previous.volume` ONLY if
 *     `previous.volumeSource === 'backend'`. Volume is never synthesized from
 *     bid/ask changes.
 *
 * UI NOTE:
 * Indirectly feeds volume readouts on Quote Details / Statistics screens when
 * the broker feed provides tick volume.
 * ============================================================================
 */

// Minimal shape of a previous quote object holding optional volume and its provenance tag.
export type QuoteWithVolume = {
  volume?: unknown;
  volumeSource?: unknown;
};

// Converts a number or non-empty numeric string into a finite number, or returns `undefined`.
const toFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const cleaned = value.trim().replace(/,/g, '');
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
};

// Validates that `value` is a finite non-negative number (`>= 0`).
export const normalizeQuoteVolume = (value: unknown): number | undefined => {
  const parsed = toFiniteNumber(value);
  if (parsed === undefined || parsed < 0) {
    return undefined;
  }

  return parsed;
};

// Resolves the current backend quote volume, carrying forward `previous.volume` only if backend-sourced.
export const resolveBackendQuoteVolume = ({
  incoming,
  previous,
}: {
  incoming?: unknown;
  previous?: QuoteWithVolume;
}): number | undefined => {
  // Volume is not derived from bid/ask. Use only backend tick/session volume,
  // and carry it forward only if the previous value also came from backend data.
  const incomingVolume = normalizeQuoteVolume(incoming);
  if (incomingVolume !== undefined) {
    return incomingVolume;
  }

  // Do not carry forward a previous volume unless it was explicitly tagged as `'backend'`.
  if (previous?.volumeSource !== 'backend') {
    return undefined;
  }

  return normalizeQuoteVolume(previous.volume);
};
