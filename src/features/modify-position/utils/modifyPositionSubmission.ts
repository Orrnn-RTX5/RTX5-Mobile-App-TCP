// Deterministic submit orchestrators for the Modify Position dialog.
// Every network call, local store update, refresh, and feedback sound goes
// through injected deps, so this file stays pure and Node-testable: no React
// Native imports, no stores, no sound or touch feedback of its own.

import type {
  ModifyPositionTarget,
  PendingExpiryMode,
  SavedPositionLevels,
  TradeValidationQuote,
} from '../types';
import {
  parseProtectionInput,
  pendingOrderPriceViolation,
  pendingProtectionViolation,
  protectionLevelViolation,
  roundLevelToTickGrid,
} from './protectionMath';
import {
  round8,
  validateCloseVolume,
  validateMarketOrderVolume,
  validateModifyVolume,
  type TradeVolumeConstraints,
} from './tradeVolume';
import { extractErrorCode, extractErrorStatus, formatOrderError, resolveProtectionRefusalMessage } from './orderError';
import { applyStalePositionRefusal, parseStalePositionRefusal } from './stalePositionRefusal';

// Shown when the account or broker session changed while the dialog was open.
export const SESSION_CHANGED_ERROR =
  'Trading session changed. Reopen the position and try again.';

// Answers whether the session captured when the dialog opened is still current.
export type SessionGuard = () => boolean;

// Only the protection fields that changed are sent; 0 explicitly removes a level.
export interface ModifyPositionWritePayload {
  price_sl?: number;
  price_tp?: number;
  comment?: string;
}

// One market order used to grow a position or from the market-order dialog.
export interface PlaceMarketOrderWritePayload {
  symbol: string;
  side: 'BUY' | 'SELL';
  volume: number;
  price_sl?: number;
  price_tp?: number;
  comment?: string;
}

// The editable fields of a pending order modification.
// `price` is optional so single-field SL/TP cancellations send only the cleared
// protection level without resending or re-validating trigger price.
export interface ModifyPendingOrderWritePayload {
  price?: number;
  price_limit?: number;
  price_sl?: number;
  price_tp?: number;
  time_in_force?: PendingExpiryMode;
  expiry?: number;
}

// Formats a canonical backend pending order type slug into a clean trader-facing label.
export function formatPendingOrderTypeLabel(orderType?: string | null): string {
  const normalized = String(orderType ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  switch (normalized) {
    case 'buy_limit':
      return 'Buy Limit';
    case 'sell_limit':
      return 'Sell Limit';
    case 'buy_stop':
      return 'Buy Stop';
    case 'sell_stop':
      return 'Sell Stop';
    case 'buy_stop_limit':
      return 'Buy Stop Limit';
    case 'sell_stop_limit':
      return 'Sell Stop Limit';
    default:
      return 'Pending Order';
  }
}

// Everything the orchestrators need from the outside world, injected by callers.
export interface ModifyPositionSubmissionDeps {
  isSessionCurrent: SessionGuard;
  getFreshValidationQuote: (symbol: string) => TradeValidationQuote | null;
  modifyPosition: (
    ticketId: number,
    payload: ModifyPositionWritePayload,
    symbol: string,
  ) => Promise<unknown>;
  closePosition: (ticketId: number, partialVolume?: number) => Promise<unknown>;
  placeMarketOrder: (payload: PlaceMarketOrderWritePayload) => Promise<unknown>;
  modifyPendingOrder: (
    ticketId: number,
    payload: ModifyPendingOrderWritePayload,
  ) => Promise<unknown>;
  cancelPendingOrder?: (ticketId: number) => Promise<unknown>;
  onPatchPositionLocal: (
    ticketId: number,
    patch: { sl?: number; tp?: number; comment?: string },
  ) => void;
  onCommitPartialCloseLocal: (
    ticketId: number,
    remainingVolume: number,
    closeResponse?: unknown,
  ) => void;
  onTombstoneFullCloseLocal: (ticketId: number, closeResponse?: unknown) => void;
  onRemovePositionLocal: (ticketId: number) => void;
  onRemovePendingOrderLocal?: (ticketId: number) => void;
  onRefreshPositions: () => void | Promise<void>;
  onRefreshPendingOrders: () => void | Promise<void>;
  onRefreshHistory: () => void | Promise<void>;
  onFeedbackSuccess?: (side: 'BUY' | 'SELL') => void;
  onFeedbackWarning?: () => void;
}

// The single result shape every submit path returns to the dialog.
export interface SubmissionOutcome {
  ok: boolean;
  message?: string;
  error?: string;
  ignoredStaleSession?: boolean;
  savedLevels?: SavedPositionLevels;
  closedTicket?: boolean;
}

// Shared stale-session result: the dialog must silently drop this outcome.
function staleSessionOutcome(): SubmissionOutcome {
  return { ok: false, ignoredStaleSession: true };
}

// Plain-English error for a negative or non-numeric protection input, if any.
function protectionInputError(role: 'SL' | 'TP', rawInput: string): string | null {
  const parsed = parseProtectionInput(rawInput);
  if (parsed.isNegative) {
    return role === 'SL' ? 'Stop Loss cannot be negative' : 'Take Profit cannot be negative';
  }
  if (parsed.isInvalidNumber) {
    return role === 'SL' ? 'Stop Loss must be a valid price' : 'Take Profit must be a valid price';
  }
  return null;
}

// When the broker says the position is already gone, run the matching local
// cleanup (tombstone or plain removal) and return its message; else null.
function applyStaleRefusalIfPresent(
  error: unknown,
  ticketId: number,
  deps: ModifyPositionSubmissionDeps,
): string | null {
  const refusal = parseStalePositionRefusal(error, ticketId);
  if (refusal === null) {
    return null;
  }
  return applyStalePositionRefusal(refusal, {
    tombstoneAndRemove: deps.onTombstoneFullCloseLocal,
    removeOnly: deps.onRemovePositionLocal,
    refreshPositions: deps.onRefreshPositions,
  });
}

/**
 * Submits the Modify Position dialog in a fixed safe order:
 *   1. protection levels and comment first (only changed fields are sent),
 *   2. then the volume change (partial close to shrink, market order to grow).
 * A protection failure aborts before any volume change is attempted, and a
 * volume failure after a successful protection change reports both facts.
 */
export async function executeModifyPositionSubmit(
  params: {
    position: ModifyPositionTarget;
    initialLevels: SavedPositionLevels;
    volumeInput: string;
    slInput: string;
    tpInput: string;
    commentInput: string;
    digits: number | null;
    tickSize: number | null;
    volumeConstraints: TradeVolumeConstraints;
    hasProtectionReference: boolean;
  },
  deps: ModifyPositionSubmissionDeps,
): Promise<SubmissionOutcome> {
  const {
    position,
    initialLevels,
    volumeInput,
    slInput,
    tpInput,
    commentInput,
    digits,
    tickSize,
    volumeConstraints,
    hasProtectionReference,
  } = params;

  if (!deps.isSessionCurrent()) {
    return { ok: false, error: SESSION_CHANGED_ERROR };
  }

  const slInputError = protectionInputError('SL', slInput);
  if (slInputError !== null) {
    return { ok: false, error: slInputError };
  }
  const tpInputError = protectionInputError('TP', tpInput);
  if (tpInputError !== null) {
    return { ok: false, error: tpInputError };
  }

  const volumeError = validateModifyVolume(volumeInput, position.volume, volumeConstraints);
  if (volumeError !== null) {
    return { ok: false, error: volumeError };
  }

  const parsedVolume = Number(volumeInput.trim().replace(/,/g, '.'));
  const slVal = parseProtectionInput(slInput).value;
  const tpVal = parseProtectionInput(tpInput).value;

  const freshQuote = deps.getFreshValidationQuote(position.symbol);

  const slChanged = Math.abs(slVal - initialLevels.sl) > 1e-10;
  const tpChanged = Math.abs(tpVal - initialLevels.tp) > 1e-10;
  const nextComment = commentInput.trim().slice(0, 31);
  const commentChanged = nextComment !== initialLevels.comment;
  const volumeDiff = round8(parsedVolume - position.volume);
  const isVolumeIncrease = volumeDiff > 1e-8;
  const isVolumeDecrease = volumeDiff < -1e-8;

  // A live price reference is required only to place/move protection levels
  // or to grow the position. A risk-reducing partial close (Step 2A below)
  // executes on the broker's authoritative price and must never be blocked
  // by a stale local feed — the same rule as resolveClosePositionQuoteAvailability.
  if (!hasProtectionReference && (slChanged || tpChanged || commentChanged || isVolumeIncrease)) {
    return {
      ok: false,
      error: 'No live price is available to place Stop Loss or Take Profit levels',
    };
  }

  // Active levels are carried into a growing market order too, so they must
  // still be valid against the fresh quote in that case.
  if (slChanged || tpChanged || isVolumeIncrease) {
    const slViolation = protectionLevelViolation({
      side: position.side,
      role: 'SL',
      price: roundLevelToTickGrid(slVal, digits, tickSize),
      liveQuote: freshQuote,
      digits,
      tickSize,
    });
    if (slViolation !== null) {
      return { ok: false, error: slViolation };
    }
    const tpViolation = protectionLevelViolation({
      side: position.side,
      role: 'TP',
      price: roundLevelToTickGrid(tpVal, digits, tickSize),
      liveQuote: freshQuote,
      digits,
      tickSize,
    });
    if (tpViolation !== null) {
      return { ok: false, error: tpViolation };
    }
  }

  const slRounded = roundLevelToTickGrid(slVal, digits, tickSize);
  const tpRounded = roundLevelToTickGrid(tpVal, digits, tickSize);

  let appliedProtectionModify = false;
  let savedLevels: SavedPositionLevels | undefined;

  // Step 1 - protection levels and comment first, changed fields only.
  if (slChanged || tpChanged || commentChanged) {
    const payload: ModifyPositionWritePayload = {
      ...(slChanged ? { price_sl: slRounded } : {}),
      ...(tpChanged ? { price_tp: tpRounded } : {}),
      ...(commentChanged ? { comment: nextComment } : {}),
    };

    try {
      await deps.modifyPosition(position.id, payload, position.symbol);
    } catch (err) {
      if (!deps.isSessionCurrent()) {
        return staleSessionOutcome();
      }
      const staleMessage = applyStaleRefusalIfPresent(err, position.id, deps);
      if (staleMessage !== null) {
        return { ok: false, error: staleMessage };
      }
      const error = resolveProtectionRefusalMessage({
        error: err,
        slVal: slRounded,
        tpVal: tpRounded,
        hasFreshQuote: freshQuote !== null,
        checkViolation: (role, price) =>
          protectionLevelViolation({
            side: position.side,
            role,
            price,
            liveQuote: freshQuote,
            digits,
            tickSize,
          }),
      });
      // Abort immediately: never touch volume when protection failed.
      return { ok: false, error };
    }

    if (!deps.isSessionCurrent()) {
      return staleSessionOutcome();
    }

    appliedProtectionModify = true;
    savedLevels = { sl: slRounded, tp: tpRounded, comment: nextComment };
    deps.onPatchPositionLocal(position.id, {
      ...(slChanged ? { sl: slRounded } : {}),
      ...(tpChanged ? { tp: tpRounded } : {}),
      ...(commentChanged ? { comment: nextComment } : {}),
    });
  }

  // Step 2A - shrink the position by closing the difference.
  if (isVolumeDecrease) {
    const closeDelta = round8(position.volume - parsedVolume);
    const remainingVol = round8(parsedVolume);
    try {
      const closeResponse = await deps.closePosition(position.id, closeDelta);
      if (!deps.isSessionCurrent()) {
        return staleSessionOutcome();
      }
      deps.onCommitPartialCloseLocal(position.id, remainingVol, closeResponse);
      deps.onFeedbackSuccess?.(position.side);
      void deps.onRefreshPositions();
      void deps.onRefreshHistory();
    } catch (err) {
      if (!deps.isSessionCurrent()) {
        return staleSessionOutcome();
      }
      const staleMessage = applyStaleRefusalIfPresent(err, position.id, deps);
      const reason = staleMessage ?? formatOrderError(err);
      return {
        ok: false,
        error: appliedProtectionModify
          ? `SL/TP updated, but failed to reduce position volume: ${reason}`
          : reason,
        savedLevels: appliedProtectionModify ? savedLevels : undefined,
      };
    }
  }

  // Step 2B - grow the position with a market order for the difference,
  // carrying the (already saved) protection levels and comment along.
  if (isVolumeIncrease) {
    const addDelta = round8(parsedVolume - position.volume);
    try {
      await deps.placeMarketOrder({
        symbol: position.symbol,
        side: position.side,
        volume: addDelta,
        price_sl: slRounded > 0 ? slRounded : undefined,
        price_tp: tpRounded > 0 ? tpRounded : undefined,
        comment: nextComment || undefined,
      });
      if (!deps.isSessionCurrent()) {
        return staleSessionOutcome();
      }
      deps.onFeedbackSuccess?.(position.side);
      void deps.onRefreshPositions();
      void deps.onRefreshHistory();
    } catch (err) {
      if (!deps.isSessionCurrent()) {
        return staleSessionOutcome();
      }
      const reason = formatOrderError(err);
      return {
        ok: false,
        error: appliedProtectionModify
          ? `SL/TP updated, but failed to increase position volume: ${reason}`
          : reason,
        savedLevels: appliedProtectionModify ? savedLevels : undefined,
      };
    }
  }

  // Protection-only submit (no volume change ran): refresh and confirm.
  if (!isVolumeDecrease && !isVolumeIncrease) {
    void deps.onRefreshPositions();
    deps.onFeedbackSuccess?.(position.side);
  }

  return { ok: true, message: 'Position modified successfully', savedLevels };
}

/**
 * Submits a fresh market order from the dialog's market-order mode:
 * validates volume and protection levels, then places the order.
 */
export async function executeMarketOrderFromDialog(
  params: {
    symbol: string;
    clickedSide: 'BUY' | 'SELL';
    volumeInput: string;
    slInput: string;
    tpInput: string;
    commentInput: string;
    digits: number | null;
    tickSize: number | null;
    volumeConstraints: TradeVolumeConstraints;
  },
  deps: ModifyPositionSubmissionDeps,
): Promise<SubmissionOutcome> {
  const {
    symbol,
    clickedSide,
    volumeInput,
    slInput,
    tpInput,
    commentInput,
    digits,
    tickSize,
    volumeConstraints,
  } = params;

  if (!deps.isSessionCurrent()) {
    return { ok: false, error: SESSION_CHANGED_ERROR };
  }

  const parsedVolume = Number(volumeInput.trim().replace(/,/g, '.'));
  const volumeError = validateMarketOrderVolume(parsedVolume, volumeConstraints);
  if (volumeError !== null) {
    return { ok: false, error: volumeError };
  }

  const slInputError = protectionInputError('SL', slInput);
  if (slInputError !== null) {
    return { ok: false, error: slInputError };
  }
  const tpInputError = protectionInputError('TP', tpInput);
  if (tpInputError !== null) {
    return { ok: false, error: tpInputError };
  }

  const slVal = parseProtectionInput(slInput).value;
  const tpVal = parseProtectionInput(tpInput).value;
  const slRounded = roundLevelToTickGrid(slVal, digits, tickSize);
  const tpRounded = roundLevelToTickGrid(tpVal, digits, tickSize);

  const freshQuote = deps.getFreshValidationQuote(symbol);
  const slViolation = protectionLevelViolation({
    side: clickedSide,
    role: 'SL',
    price: slRounded,
    liveQuote: freshQuote,
    digits,
    tickSize,
  });
  if (slViolation !== null) {
    return { ok: false, error: slViolation };
  }
  const tpViolation = protectionLevelViolation({
    side: clickedSide,
    role: 'TP',
    price: tpRounded,
    liveQuote: freshQuote,
    digits,
    tickSize,
  });
  if (tpViolation !== null) {
    return { ok: false, error: tpViolation };
  }

  const nextComment = commentInput.trim().slice(0, 31);

  try {
    await deps.placeMarketOrder({
      symbol,
      side: clickedSide,
      volume: parsedVolume,
      price_sl: slRounded > 0 ? slRounded : undefined,
      price_tp: tpRounded > 0 ? tpRounded : undefined,
      comment: nextComment || undefined,
    });
  } catch (err) {
    if (!deps.isSessionCurrent()) {
      return staleSessionOutcome();
    }
    return { ok: false, error: formatOrderError(err) };
  }

  if (!deps.isSessionCurrent()) {
    return staleSessionOutcome();
  }

  deps.onFeedbackSuccess?.(clickedSide);
  void deps.onRefreshPositions();
  void deps.onRefreshHistory();

  return {
    ok: true,
    message:
      clickedSide === 'BUY'
        ? 'Buy market order placed successfully'
        : 'Sell market order placed successfully',
  };
}

/**
 * Submits the Close dialog. The local store is only updated after the broker
 * confirms the close; a position is never removed optimistically here.
 */
export async function executeClosePositionSubmit(
  params: {
    position: ModifyPositionTarget;
    volumeInput: string;
    volumeConstraints: TradeVolumeConstraints;
    onClosePositionOverride?: (
      ticketId: number,
      partialVolume?: number,
    ) => Promise<boolean> | boolean | void;
  },
  deps: ModifyPositionSubmissionDeps,
): Promise<SubmissionOutcome> {
  const { position, volumeInput, volumeConstraints, onClosePositionOverride } = params;

  if (!deps.isSessionCurrent()) {
    return { ok: false, error: SESSION_CHANGED_ERROR };
  }

  const volumeError = validateCloseVolume(volumeInput, position.volume, volumeConstraints);
  if (volumeError !== null) {
    return { ok: false, error: volumeError };
  }

  const parsedVolume = Number(volumeInput.trim().replace(/,/g, '.'));
  const isPartial = parsedVolume < position.volume - 1e-8;
  const partialVolume = isPartial ? round8(parsedVolume) : undefined;
  const remainingVol = isPartial ? round8(position.volume - parsedVolume) : 0;

  let closeResponse: unknown;
  try {
    const result =
      onClosePositionOverride !== undefined
        ? await onClosePositionOverride(position.id, partialVolume)
        : await deps.closePosition(position.id, partialVolume);
    if (result === false) {
      throw new Error('Failed to close position');
    }
    closeResponse = result;
  } catch (err) {
    if (!deps.isSessionCurrent()) {
      return staleSessionOutcome();
    }
    const staleMessage = applyStaleRefusalIfPresent(err, position.id, deps);
    if (staleMessage !== null) {
      return { ok: false, error: staleMessage };
    }
    return { ok: false, error: formatOrderError(err) };
  }

  if (!deps.isSessionCurrent()) {
    return staleSessionOutcome();
  }

  if (isPartial) {
    deps.onCommitPartialCloseLocal(position.id, remainingVol, closeResponse);
  } else {
    deps.onTombstoneFullCloseLocal(position.id, closeResponse);
  }

  void deps.onRefreshPositions();
  void deps.onRefreshHistory();
  deps.onFeedbackSuccess?.(position.side);

  return {
    ok: true,
    message: isPartial ? 'Position partially closed' : 'Position closed successfully',
    closedTicket: !isPartial,
  };
}

/**
 * Submits the pending-order modify dialog: validates the trigger price and
 * protection levels, resolves the expiry mode, then saves the order.
 */
export async function executeModifyPendingOrderSubmit(
  params: {
    position: ModifyPositionTarget;
    priceInput: string;
    limitPriceInput: string;
    slInput: string;
    tpInput: string;
    expiryMode: PendingExpiryMode;
    expiryDateMs: number | null;
    initialExpiryMode: PendingExpiryMode;
    initialExpirySeconds: number | null;
    digits: number | null;
    tickSize: number | null;
    stopsLevel: number | null;
    nowMs?: number;
  },
  deps: ModifyPositionSubmissionDeps,
): Promise<SubmissionOutcome> {
  const {
    position,
    priceInput,
    limitPriceInput,
    slInput,
    tpInput,
    expiryMode,
    expiryDateMs,
    initialExpiryMode,
    initialExpirySeconds,
    digits,
    tickSize,
    stopsLevel,
  } = params;

  if (!deps.isSessionCurrent()) {
    return { ok: false, error: SESSION_CHANGED_ERROR };
  }

  const nowMs = params.nowMs ?? Date.now();
  const isStopLimit = (position.orderType ?? '').toLowerCase().includes('stop_limit');

  const price = Number(priceInput.trim());
  const limitPrice = Number(limitPriceInput.trim());
  const priceRounded = roundLevelToTickGrid(price, digits, tickSize);
  const limitRounded = roundLevelToTickGrid(limitPrice, digits, tickSize);
  const slRounded = roundLevelToTickGrid(parseProtectionInput(slInput).value, digits, tickSize);
  const tpRounded = roundLevelToTickGrid(parseProtectionInput(tpInput).value, digits, tickSize);

  const freshQuote = deps.getFreshValidationQuote(position.symbol);

  const priceViolation = pendingOrderPriceViolation({
    orderType: position.orderType ?? '',
    side: position.side,
    price: priceRounded,
    limitPrice: limitRounded,
    liveQuote: freshQuote,
    digits,
    tickSize,
    stopsLevel,
  });
  if (priceViolation !== null) {
    return { ok: false, error: priceViolation };
  }

  const slViolation = pendingProtectionViolation({
    side: position.side,
    role: 'SL',
    rawInput: slInput,
    price: slRounded,
    orderPrice: priceRounded,
    limitPrice: limitRounded,
    isStopLimit,
    digits,
    tickSize,
  });
  if (slViolation !== null) {
    return { ok: false, error: slViolation };
  }

  const tpViolation = pendingProtectionViolation({
    side: position.side,
    role: 'TP',
    rawInput: tpInput,
    price: tpRounded,
    orderPrice: priceRounded,
    limitPrice: limitRounded,
    isStopLimit,
    digits,
    tickSize,
  });
  if (tpViolation !== null) {
    return { ok: false, error: tpViolation };
  }

  const payload: ModifyPendingOrderWritePayload = {
    price: priceRounded,
    ...(isStopLimit ? { price_limit: limitRounded } : {}),
    price_sl: slRounded,
    price_tp: tpRounded,
  };

  if (expiryMode === 'GTC') {
    // Only send the clear when the order previously carried an expiry, so an
    // unchanged GTC order does not gain a spurious expiry change.
    if (initialExpiryMode !== 'GTC' || (initialExpirySeconds !== null && initialExpirySeconds > 0)) {
      payload.time_in_force = 'GTC';
      payload.expiry = 0;
    }
  } else if (expiryMode === 'DAY') {
    const now = new Date(nowMs);
    const utcEndSec = Math.floor(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59) / 1000,
    );
    payload.time_in_force = 'DAY';
    payload.expiry = utcEndSec;
  } else {
    // GTD needs an explicit future expiration picked by the user.
    if (expiryDateMs === null || !(expiryDateMs > nowMs)) {
      return { ok: false, error: 'Expiration must be in the future' };
    }
    payload.time_in_force = 'GTD';
    payload.expiry = Math.floor(expiryDateMs / 1000);
  }

  try {
    await deps.modifyPendingOrder(position.id, payload);
  } catch (err) {
    if (!deps.isSessionCurrent()) {
      return staleSessionOutcome();
    }
    return { ok: false, error: formatOrderError(err) };
  }

  if (!deps.isSessionCurrent()) {
    return staleSessionOutcome();
  }

  void deps.onRefreshPendingOrders();
  deps.onFeedbackSuccess?.(position.side);

  return {
    ok: true,
    message: 'Pending order modified successfully',
    savedLevels: { sl: slRounded, tp: tpRounded, comment: position.comment ?? '' },
  };
}

// Returns true when the broker reports that a pending order is already gone (filled, cancelled, or not found).
function isStalePendingOrderError(error: unknown): boolean {
  const status = extractErrorStatus(error);
  const code = (extractErrorCode(error) ?? '').toUpperCase();
  if (status === 404) return true;
  return [
    'NOT_FOUND',
    'ORDER_NOT_FOUND',
    'ORDER_ALREADY_PROCESSED',
    'ORDER_ALREADY_CANCELLED',
    'ORDER_ALREADY_CANCELED',
    'ORDER_ALREADY_FILLED',
    'ORDER_ALREADY_CLOSED',
  ].includes(code);
}

/**
 * Cancels (deletes) an active pending order (Buy Limit, Sell Limit, Buy Stop,
 * Sell Stop, Buy Stop Limit, or Sell Stop Limit), removes it locally once
 * confirmed, and refreshes pending orders & history.
 */
export async function executeCancelPendingOrderSubmit(
  params: {
    position: ModifyPositionTarget;
  },
  deps: ModifyPositionSubmissionDeps,
): Promise<SubmissionOutcome> {
  const { position } = params;

  if (!deps.isSessionCurrent()) {
    return { ok: false, error: SESSION_CHANGED_ERROR };
  }

  if (!Number.isSafeInteger(position.id) || position.id <= 0) {
    return { ok: false, error: 'Invalid pending order ticket' };
  }

  if (typeof deps.cancelPendingOrder !== 'function') {
    return { ok: false, error: 'Pending order cancellation is unavailable' };
  }

  const orderLabel = formatPendingOrderTypeLabel(position.orderType);

  try {
    await deps.cancelPendingOrder(position.id);
  } catch (err) {
    if (!deps.isSessionCurrent()) {
      return staleSessionOutcome();
    }
    if (isStalePendingOrderError(err)) {
      deps.onRemovePendingOrderLocal?.(position.id);
      void deps.onRefreshPendingOrders();
      return { ok: false, error: `${orderLabel} #${position.id} is no longer pending` };
    }
    return { ok: false, error: formatOrderError(err) };
  }

  if (!deps.isSessionCurrent()) {
    return staleSessionOutcome();
  }

  deps.onRemovePendingOrderLocal?.(position.id);
  void deps.onRefreshPendingOrders();
  void deps.onRefreshHistory();
  deps.onFeedbackSuccess?.(position.side);

  return {
    ok: true,
    message: `${orderLabel} #${position.id} cancelled`,
    closedTicket: true,
  };
}

/**
 * Cancels (clears to 0 / null) Stop Loss, Take Profit, or both on an open
 * position or an active pending order without modifying the untouched level or
 * order entry price.
 */
export async function executeCancelProtectionLevelSubmit(
  params: {
    kind: 'position' | 'pending-order';
    position: ModifyPositionTarget;
    initialLevels: SavedPositionLevels;
    role: 'SL' | 'TP' | 'BOTH';
  },
  deps: ModifyPositionSubmissionDeps,
): Promise<SubmissionOutcome> {
  const { kind, position, initialLevels, role } = params;

  if (!deps.isSessionCurrent()) {
    return { ok: false, error: SESSION_CHANGED_ERROR };
  }

  if (!Number.isSafeInteger(position.id) || position.id <= 0) {
    return { ok: false, error: 'Invalid ticket identifier' };
  }

  const clearSl = role === 'SL' || role === 'BOTH';
  const clearTp = role === 'TP' || role === 'BOTH';
  const nextSl = clearSl ? 0 : initialLevels.sl;
  const nextTp = clearTp ? 0 : initialLevels.tp;
  const nextSavedLevels: SavedPositionLevels = {
    sl: nextSl,
    tp: nextTp,
    comment: initialLevels.comment,
  };

  const successMessage =
    role === 'BOTH'
      ? 'Stop Loss & Take Profit cancelled'
      : role === 'SL'
        ? 'Stop Loss cancelled'
        : 'Take Profit cancelled';

  if (kind === 'pending-order') {
    const payload: ModifyPendingOrderWritePayload = {
      ...(clearSl ? { price_sl: 0 } : {}),
      ...(clearTp ? { price_tp: 0 } : {}),
    };
    try {
      await deps.modifyPendingOrder(position.id, payload);
    } catch (err) {
      if (!deps.isSessionCurrent()) {
        return staleSessionOutcome();
      }
      if (isStalePendingOrderError(err)) {
        deps.onRemovePendingOrderLocal?.(position.id);
        void deps.onRefreshPendingOrders();
        return {
          ok: false,
          error: `${formatPendingOrderTypeLabel(position.orderType)} #${position.id} is no longer pending`,
        };
      }
      return { ok: false, error: formatOrderError(err) };
    }

    if (!deps.isSessionCurrent()) {
      return staleSessionOutcome();
    }

    void deps.onRefreshPendingOrders();
    deps.onFeedbackSuccess?.(position.side);
    return {
      ok: true,
      message: successMessage,
      savedLevels: nextSavedLevels,
    };
  }

  // Open position: clear only the requested level(s) with 0 so the untouched level stays intact.
  const payload: ModifyPositionWritePayload = {
    ...(clearSl ? { price_sl: 0 } : {}),
    ...(clearTp ? { price_tp: 0 } : {}),
  };

  try {
    await deps.modifyPosition(position.id, payload, position.symbol);
  } catch (err) {
    if (!deps.isSessionCurrent()) {
      return staleSessionOutcome();
    }
    const staleMessage = applyStaleRefusalIfPresent(err, position.id, deps);
    if (staleMessage !== null) {
      return { ok: false, error: staleMessage };
    }
    return { ok: false, error: formatOrderError(err) };
  }

  if (!deps.isSessionCurrent()) {
    return staleSessionOutcome();
  }

  deps.onPatchPositionLocal(position.id, {
    ...(clearSl ? { sl: 0 } : {}),
    ...(clearTp ? { tp: 0 } : {}),
  });
  void deps.onRefreshPositions();
  deps.onFeedbackSuccess?.(position.side);

  return {
    ok: true,
    message: successMessage,
    savedLevels: nextSavedLevels,
  };
}
