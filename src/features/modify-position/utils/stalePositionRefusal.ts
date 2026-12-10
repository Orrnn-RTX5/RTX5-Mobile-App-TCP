// Pure helpers for spotting "this position is already gone" broker refusals.
// A position can close on the server (stop loss, take profit, another device)
// while the user is editing it; these helpers classify that refusal and apply
// the matching local cleanup without needing any UI or network access.

import { extractErrorCode, extractErrorStatus } from './orderError';

// Short labels for the server close reasons, shown inside refusal messages.
export const CLOSE_REASON_LABELS: Record<string, string> = {
  sl: 'SL',
  tp: 'TP',
  manual: 'closed manually',
  stop_out: 'stop out',
  close_by: 'close by',
  close_all: 'close all',
  admin: 'by the broker',
};

/**
 * A classified stale-position refusal: what happened, what cleanup to run,
 * and the exact message to show the user.
 */
export interface StalePositionRefusal {
  kind: 'already_closed' | 'not_found';
  ticketId: number;
  shouldTombstone: boolean;
  message: string;
  closeReason?: string;
  closePrice?: string;
}

type UnknownRecord = Record<string, unknown>;

// Returns the value only when it is a plain object we can read fields from.
function asRecord(value: unknown): UnknownRecord | null {
  if (value !== null && typeof value === 'object') {
    return value as UnknownRecord;
  }
  return null;
}

// Reads a non-empty string field from a record, trimming outer whitespace.
function readTrimmedString(record: UnknownRecord | null, key: string): string | null {
  if (record === null) {
    return null;
  }
  const value = record[key];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

// Finds the error body object from either the direct data field or response data.
function findErrorBody(error: unknown): UnknownRecord | null {
  const root = asRecord(error);
  if (root === null) {
    return null;
  }
  const data = asRecord(root.data);
  if (data !== null) {
    return data;
  }
  const response = asRecord(root.response);
  if (response !== null) {
    const responseData = asRecord(response.data);
    if (responseData !== null) {
      return responseData;
    }
  }
  return null;
}

/**
 * Classifies an unknown failure as a stale-position refusal, or returns null
 * when the failure means something else. Already-closed refusals carry the
 * close reason and price from the server body when the server sent them.
 */
export function parseStalePositionRefusal(
  error: unknown,
  ticketId: number,
): StalePositionRefusal | null {
  const code = extractErrorCode(error);
  const status = extractErrorStatus(error);

  const isAlreadyClosed =
    code === 'POSITION_ALREADY_CLOSED' || (status === 409 && code === 'POSITION_ALREADY_CLOSED');
  if (isAlreadyClosed) {
    const body = findErrorBody(error);
    const rawReason =
      readTrimmedString(body, 'close_reason') ?? readTrimmedString(body, 'closeReason');
    const rawPrice =
      readTrimmedString(body, 'close_price') ?? readTrimmedString(body, 'closePrice');

    const reasonKey = rawReason !== null ? rawReason.toLowerCase() : null;
    const label =
      reasonKey !== null ? (CLOSE_REASON_LABELS[reasonKey] ?? rawReason ?? reasonKey) : null;

    let message: string;
    if (label !== null && rawPrice !== null) {
      message = `Position ${ticketId} already closed (${label}) at ${rawPrice}`;
    } else if (label !== null) {
      message = `Position ${ticketId} already closed (${label})`;
    } else if (rawPrice !== null) {
      message = `Position ${ticketId} already closed at ${rawPrice}`;
    } else {
      message = `Position ${ticketId} is already closed`;
    }

    const refusal: StalePositionRefusal = {
      kind: 'already_closed',
      ticketId,
      shouldTombstone: true,
      message,
    };
    if (rawReason !== null) {
      refusal.closeReason = rawReason;
    }
    if (rawPrice !== null) {
      refusal.closePrice = rawPrice;
    }
    return refusal;
  }

  const isNotFound =
    status === 404 || code === 'NOT_FOUND' || code === 'POSITION_NOT_FOUND';
  if (isNotFound) {
    return {
      kind: 'not_found',
      ticketId,
      shouldTombstone: false,
      message: `Position ${ticketId} is no longer open`,
    };
  }

  return null;
}

/**
 * Runs the local cleanup for a stale-position refusal (tombstone-and-remove
 * for already-closed positions, remove-only otherwise), fires a background
 * position refresh whose failures are swallowed, and returns the message.
 */
export function applyStalePositionRefusal(
  refusal: StalePositionRefusal,
  deps: {
    tombstoneAndRemove: (ticketId: number) => void;
    removeOnly: (ticketId: number) => void;
    refreshPositions: () => void | Promise<void>;
  },
): string {
  try {
    if (refusal.shouldTombstone) {
      deps.tombstoneAndRemove(refusal.ticketId);
    } else {
      deps.removeOnly(refusal.ticketId);
    }
  } finally {
    try {
      const refreshResult = deps.refreshPositions();
      if (
        refreshResult !== null &&
        refreshResult !== undefined &&
        typeof (refreshResult as PromiseLike<void>).then === 'function'
      ) {
        void Promise.resolve(refreshResult as Promise<void>).catch(() => undefined);
      }
    } catch {
      // A failed background refresh must never mask the refusal message.
    }
  }
  return refusal.message;
}
