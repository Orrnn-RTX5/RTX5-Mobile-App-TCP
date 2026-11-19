// ============================================================================
// FILE: src/api/sltpCapabilityGuard.ts
// PURPOSE: Client-side pre-transport capability guard that blocks Stop Loss,
//          Take Profit, and Trailing Stop mutations when the active broker
//          session does not support them, throwing a structured `503 SLTP_UNAVAILABLE`
//          `TradingApiError` before any network request is sent.
//
// WHAT IT DOES IN THE UI:
//   - Guards Market Order submission (`assertActiveMarketProtectionAllowed`),
//     Pending Order placement (`assertActivePendingProtectionAllowed`), and
//     Existing Position SL/TP modification (`assertActiveExistingPositionSltpAllowed`).
//   - When a user attempts to submit or modify SL/TP or Trailing Stop on a
//     broker where that capability is disabled/locked, this guard throws a
//     `TradingApiError` with code `'SLTP_UNAVAILABLE'` and a broker-specific
//     explanation so the Order Ticket, Chart one-click trade bar, and Modify
//     Position sheet immediately display a clear warning banner.
// ============================================================================

// Import broker SL/TP capability resolvers and user-facing unavailable message helper.
import {
  getSltpUnavailableMessage,
  isExistingPositionSltpEnabled,
  resolveBrokerSltpCapabilities,
  type BrokerSltpCapabilities,
} from '../config/brokerSltpCapabilities';

// Import active broker session reader to resolve capabilities for the currently logged-in broker.
import { captureActiveBrokerSession } from '../state/activeBrokerSession';

// Import StaleBrokerSessionError thrown when no active broker session exists.
import { StaleBrokerSessionError } from './brokerApi';

// Import TradingApiError factory so capability rejections integrate with `classifyTradingError`.
import { createTradingApiError } from './tradingErrors';

// Import pending order placement feature availability flag.
import { PENDING_ORDER_PLACEMENT_AVAILABLE } from '../config/pendingOrderAvailability';

// Readonly dictionary representing an outgoing order or position-modification payload.
type ProtectionPayload = Readonly<Record<string, unknown>>;

// Check whether `value` has `key` as an own property.
const hasOwn = (value: ProtectionPayload, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

// Return true if any of `keys` is present on `payload` with a non-undefined, non-null value.
const hasSubmittedStopValue = (
  payload: ProtectionPayload,
  keys: readonly string[],
): boolean => keys.some((key) => (
  hasOwn(payload, key) &&
  payload[key] !== undefined &&
  payload[key] !== null
));

// Return true if any of `keys` is present on `payload` with a finite numeric value > 0.
const hasPositiveValue = (
  payload: ProtectionPayload,
  keys: readonly string[],
): boolean => keys.some((key) => {
  if (!hasOwn(payload, key)) return false;
  const value = Number(payload[key]);
  return Number.isFinite(value) && value > 0;
});

/**
 * Detects whether a Market Order payload (`POST /orders`) attempts to set Stop Loss or Take Profit.
 * Canonical `sl`/`tp` fields count whenever non-null/defined; legacy `price_sl`/`price_tp` aliases
 * treat literal `0` as "unset".
 */
export const hasMarketOrderProtectionIntent = (
  payload: ProtectionPayload,
): boolean => (
  hasSubmittedStopValue(payload, ['sl', 'tp']) ||
  ['price_sl', 'price_tp'].some((key) => {
    if (!hasOwn(payload, key) || payload[key] === undefined || payload[key] === null) {
      return false;
    }

    const numeric = Number(payload[key]);

    // The market endpoint's legacy aliases historically use literal zero as
    // "unset". Canonical `sl`/`tp` zero remains a submitted (invalid) value.
    return !Number.isFinite(numeric) || numeric !== 0;
  })
);

/**
 * Detects whether a Pending Order payload (`POST /orders/pending` or `PUT /orders/pending/{ticket}`)
 * includes SL/TP protection fields (including explicit `null` clears).
 */
export const hasPendingOrderProtectionIntent = (
  payload: ProtectionPayload,
): boolean => ['sl', 'tp', 'price_sl', 'price_tp'].some((key) => (
  // Check own property presence and defined state (explicit null clears are also gated as mutations).
  hasOwn(payload, key) &&
  payload[key] !== undefined
));

/**
 * Detects whether an order payload requests a positive trailing stop or trailing step distance.
 */
export const hasTrailingStopIntent = (
  payload: ProtectionPayload,
): boolean => hasPositiveValue(payload, [
  'trailing_stop',
  'trailing_step',
  'trailingStop',
  'trailingStep',
]);

// Construct a 503 TradingApiError with code `SLTP_UNAVAILABLE` and the broker-specific explanation message.
const unavailable = (brokerId: string | null | undefined) =>
  createTradingApiError(503, {
    error: 'SLTP_UNAVAILABLE',
    message: getSltpUnavailableMessage(brokerId),
  });

// Resolve the active broker ID and its SL/TP capability matrix, or throw StaleBrokerSessionError if logged out.
const getActiveCapabilities = (): Readonly<{
  brokerId: string;
  capabilities: BrokerSltpCapabilities;
}> => {
  const capture = captureActiveBrokerSession();
  if (!capture) throw new StaleBrokerSessionError();

  return Object.freeze({
    brokerId: capture.session.brokerId,
    capabilities: resolveBrokerSltpCapabilities(capture.session.brokerId),
  });
};

/**
 * Asserts that modifying SL/TP on an existing open position (`PUT /positions/{ticket}`) is enabled
 * for the active broker session, throwing `503 SLTP_UNAVAILABLE` before transport if locked.
 */
export function assertActiveExistingPositionSltpAllowed(): void {
  const active = getActiveCapabilities();
  if (!isExistingPositionSltpEnabled(active.capabilities)) {
    throw unavailable(active.brokerId);
  }
}

/**
 * Asserts that any SL/TP or trailing-stop protection attached to a new Market Order (`POST /orders`)
 * is supported by the active broker session, throwing `503 SLTP_UNAVAILABLE` before transport if locked.
 */
export function assertActiveMarketProtectionAllowed(
  payload: ProtectionPayload,
): void {
  const protectionIntent = hasMarketOrderProtectionIntent(payload);
  const trailingIntent = hasTrailingStopIntent(payload);

  // Allow plain market orders without SL/TP or trailing stop to proceed immediately.
  if (!protectionIntent && !trailingIntent) return;

  const active = getActiveCapabilities();
  if (
    (protectionIntent && !active.capabilities.newMarketOrderProtection) ||
    (trailingIntent && !active.capabilities.trailingStop)
  ) {
    throw unavailable(active.brokerId);
  }
}

/**
 * Asserts that any SL/TP or trailing-stop protection attached to a Pending Order
 * is supported by the active broker session, throwing `503 SLTP_UNAVAILABLE` before transport if locked.
 */
export function assertActivePendingProtectionAllowed(
  payload: ProtectionPayload,
): void {
  const protectionIntent = hasPendingOrderProtectionIntent(payload);
  const trailingIntent = hasTrailingStopIntent(payload);

  // Allow pending orders without SL/TP or trailing stop to proceed past this guard.
  if (!protectionIntent && !trailingIntent) return;

  const active = getActiveCapabilities();
  if (
    (protectionIntent && !PENDING_ORDER_PLACEMENT_AVAILABLE) ||
    (trailingIntent && !active.capabilities.trailingStop)
  ) {
    throw unavailable(active.brokerId);
  }
}
