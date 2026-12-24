// =================================================================================================
// FILE: marketOrderInFlight.ts
//
// WHAT THIS FILE DOES (in simple words)
// It keeps track of orders that were sent and are still waiting for the server's answer. Such
// orders are called "in flight".
//
// WHY IT IS NEEDED
//   1. Sometimes the phone delivers the same button tap twice. That must send only ONE order, not
//      two.
//   2. Two real, different taps must send TWO orders, even when both ask for the same trade.
//   3. A screen wants to know "is a buy or sell for this symbol still running?" so it can show a
//      loading state.
//
// HOW IT WORKS
// Every request gets a text key. Requests with the same key share one network call and one result.
// Requests with different keys are fully independent of each other.
// =================================================================================================

// Tells us who is logged in right now. Keys are tied to one account session.
import { captureActiveBrokerSessionOwnerStamp } from '../../state/activeBrokerSession';

// Creates a new unique order ID.
import { createMarketOrderClientOrderId } from '../tradeIdempotency';

// The types of the order request and of the order answer.
import type { PlaceOrderPayload, PlaceOrderResponse } from './types';

// -------------------------------------------------------------------------------------------------
// The registry - remembers running requests by their key
// -------------------------------------------------------------------------------------------------
// Creates a small registry that lives in memory. "T" is the type of the result, for example the
// order answer.
/** Shares callbacks for the same request identity, never distinct click IDs. */
type OrderRequestRegistryCallbacks = {
  onStart?: () => void;
  onEmpty?: () => void;
};

let activeOrderRegistryCount = 0;

/** True while any market or pending order request across all order registries is still in flight. */
export function hasAnyInFlightOrderRequest(): boolean {
  return activeOrderRegistryCount > 0;
}

export function createOrderRequestRegistry<T>(callbacks?: OrderRequestRegistryCallbacks) {
  // Map: key -> the promise of the request that is still running.
  const pending = new Map<string, Promise<T>>();

  // Functions to call every time a request starts or ends. Screens use them to update their loading
  // state.
  const listeners = new Set<() => void>();

  // Call every listener. If one listener throws an error, ignore it, so the other listeners still
  // run and the order is not affected.
  const notify = () => listeners.forEach(listener => { try { listener(); } catch {} });
  let finishNotifyTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleFinishNotify = () => {
    if (finishNotifyTimer || listeners.size === 0) return;
    finishNotifyTimer = setTimeout(() => {
      finishNotifyTimer = null;
      notify();
    }, 0);

    (finishNotifyTimer as { unref?: () => void }).unref?.();
  };

  // Return the public registry interface.
  return {
    // Add a listener. The function that is returned removes the listener again.
    subscribe(listener: () => void) {
      // Register the listener in the active set.
      listeners.add(listener);

      // Return an unsubscribe function that deletes this listener.
      return () => { listeners.delete(listener); };
    },

    // Is any running request key starting with this text? It is used to ask "is something running
    // for this account + symbol + side?".
    hasPrefix(prefix: string) {
      // Check every active key in the map and return true as soon as one starts with `prefix`.
      for (const key of pending.keys()) if (key.startsWith(prefix)) return true;

      // Return false when no running request matches the prefix.
      return false;
    },

    /** Returns true while any order request is still in flight in this registry. */
    hasAny() {
      return pending.size > 0;
    },

    // Start a request, or join a request with the same key that is already running. "start" is the
    // function that really sends the request.
    run(key: string, start: () => Promise<T>): Promise<T> {
      // Look for a running request with the same key.
      const existing = pending.get(key);

      // Found one: return the same promise. No second network call is made.
      if (existing) return existing;

      // Hold the resolve callback of our shared promise.
      let resolve!: (value: T) => void;

      // Hold the reject callback of our shared promise.
      let reject!: (error: unknown) => void;

      // Create the shared promise and capture its resolve and reject controls.
      const request = new Promise<T>((yes, no) => { resolve = yes; reject = no; });

      // Save the promise under the key BEFORE sending. A duplicate tap that arrives while sending
      // will then find it.
      // Reserve before transport starts, including reentrant native callbacks.
      pending.set(key, request);
      activeOrderRegistryCount += 1;
      callbacks?.onStart?.();

      // Remove the finished key synchronously so in-flight checks see completion immediately,
      // and defer subscriber UI notifications past settlement microtasks so receipts commit first.
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        pending.delete(key);
        activeOrderRegistryCount = Math.max(0, activeOrderRegistryCount - 1);
        if (pending.size === 0) {
          callbacks?.onEmpty?.();
        }

        scheduleFinishNotify();
      };

      // Start the underlying transport operation inside a try block.
      try {
        // Send the request now.
        const operation = start();

        // Tell the listeners that a request is running. The send above has already started, so
        // showing "loading" cannot delay it.
        // Transport starts before subscribers can render busy feedback.
        notify();

        // When the answer arrives: clean up, then pass the value on. When it fails: clean up, then
        // pass the error on.
        operation.then(value => { finish(); resolve(value); }, error => { finish(); reject(error); });

      // If starting the request throws an error at once, also clean up and pass the error on.
      } catch (error) { finish(); reject(error); }

      // Give the caller the promise to wait on.
      return request;
    },
  };
}

const DEFAULT_MARKET_ORDER_BURST_COOLDOWN_MS = 260;
let marketOrderBurstUntilMs = 0;
let marketOrderBurstTimer: ReturnType<typeof setTimeout> | null = null;
const marketOrderBurstListeners = new Set<() => void>();

const clearMarketOrderBurstTimer = () => {
  if (marketOrderBurstTimer) {
    clearTimeout(marketOrderBurstTimer);
    marketOrderBurstTimer = null;
  }
};

const notifyMarketOrderBurstListeners = () => {
  marketOrderBurstListeners.forEach((listener) => {
    try {
      listener();
    } catch {}
  });
};

const scheduleMarketOrderBurstCheck = () => {
  clearMarketOrderBurstTimer();
  if (marketOrderRequests.hasAny()) {
    return;
  }

  const delayMs = Math.max(0, marketOrderBurstUntilMs - Date.now());
  marketOrderBurstTimer = setTimeout(() => {
    marketOrderBurstTimer = null;
    if (!isMarketOrderBurstActive()) {
      notifyMarketOrderBurstListeners();
    }
  }, delayMs);

  (marketOrderBurstTimer as { unref?: () => void }).unref?.();
};

/** Marks active market-order tap/burst activity so heavy UI redraws wait briefly for rapid consecutive taps. */
export function noteMarketOrderBurstActivity(windowMs = DEFAULT_MARKET_ORDER_BURST_COOLDOWN_MS): void {
  const safeWindowMs = Number.isFinite(windowMs) ? Math.max(0, Math.floor(windowMs)) : DEFAULT_MARKET_ORDER_BURST_COOLDOWN_MS;
  const nextUntilMs = Date.now() + safeWindowMs;
  if (nextUntilMs > marketOrderBurstUntilMs) {
    marketOrderBurstUntilMs = nextUntilMs;
  }

  scheduleMarketOrderBurstCheck();
}

/** The one shared registry for market orders, used by the whole app. */
export const marketOrderRequests = createOrderRequestRegistry<PlaceOrderResponse>({
  onStart: () => noteMarketOrderBurstActivity(),
  onEmpty: () => scheduleMarketOrderBurstCheck(),
});

// Creates the unique ID for one tap on a trade button. Call it once per tap and put the result into
// the payload field "frontendIntentId".
/** Allocate once per physical click, before starting that click's request. */
export const createMarketOrderIntentId = (): string => createMarketOrderClientOrderId();

// Builds the first part of a request key: session label + symbol in upper-case + side in
// lower-case, followed by ":". All keys of the same account, symbol and side start with this text.
const prefix = (scope: string, symbol: string, side: string) =>
  // Serialize `[scope, SYMBOL, side]` as JSON and append a colon separator.
  JSON.stringify([scope, symbol.trim().toUpperCase(), side.toLowerCase()]) + ':';

// Builds the full key of one order request. Two requests get the same key only when everything that
// matters is the same.
export function marketOrderRequestKey(scope: string, payload: PlaceOrderPayload): string {
  // Helper: turn the Stop Loss or Take Profit input into one simple value for the key. "canonical"
  // is the new field name (sl or tp), "legacy" is the old field name (price_sl or price_tp).
  const protection = (canonical: 'sl' | 'tp', legacy: 'price_sl' | 'price_tp') => {
    // Was the new field given at all?
    const hasCanonical = Object.prototype.hasOwnProperty.call(payload, canonical);

    // Was the old field given at all?
    const hasLegacy = Object.prototype.hasOwnProperty.call(payload, legacy);

    // Both were given. That is a mistake in the request. Both values go into the key, so this
    // request can never merge with a valid one.
    if (hasCanonical && hasLegacy) return ['conflicting-fields', payload[canonical], payload[legacy]];

    // Use the field that was given.
    const value = hasCanonical ? payload[canonical] : payload[legacy];

    // Not set (null or missing) counts as 0, which means "no protection".
    if (value == null) return 0;

    // Turn the value into a number.
    const number = Number(value);

    // Not a real number, or a zero in the new field (which is not allowed): mark it as invalid, so
    // it can never merge with a valid order.
    if (!Number.isFinite(number) || (hasCanonical && number === 0)) return ['invalid', String(value)];

    // A normal price.
    return number;
  };

  // Build the full request key: prefix + serialized array of all order parameters:
  return prefix(scope, payload.symbol, payload.side) + JSON.stringify([
    // Account login and order volume as numbers.
    Number(payload.account_login), Number(payload.volume),

    // Normalized Stop Loss and Take Profit values.
    protection('sl', 'price_sl'), protection('tp', 'price_tp'),

    // Optional comment, trailing stop distance, and trailing step.
    payload.comment ?? '', payload.trailing_stop ?? 0, payload.trailing_step ?? 0,

    // With a tap ID: every tap has its own key, so different taps never merge. Without a tap ID
    // (old callers): equal requests share one key, so duplicates are merged.
    payload.frontendIntentId === undefined ? ['legacy'] : ['intent', payload.frontendIntentId],
  ]);
}

// Asks: is a market order for this symbol and side still running? "scope" is the session label. By
// default it is the session that is active right now.
export function isMarketOrderPending(symbol: string, side: 'buy' | 'sell', scope = captureActiveBrokerSessionOwnerStamp()?.cacheNamespace): boolean {
  // True only when there is a session and the registry holds a running key that starts with the
  // matching prefix.
  return Boolean(scope && marketOrderRequests.hasPrefix(prefix(scope, symbol, side)));
}

/** True while any market order request across any symbol is still awaiting settlement. */
export function hasPendingMarketOrders(): boolean {
  return marketOrderRequests.hasAny();
}

/** True while a market order is in flight or within the post-tap burst cooldown window. */
export function isMarketOrderBurstActive(): boolean {
  return marketOrderRequests.hasAny() || Date.now() < marketOrderBurstUntilMs;
}

/** Remaining burst cooldown milliseconds (`> 0` while in flight or cooling down). */
export function getMarketOrderBurstRemainingMs(): number {
  const cooldownRemainingMs = Math.max(0, marketOrderBurstUntilMs - Date.now());
  return marketOrderRequests.hasAny() ? Math.max(100, cooldownRemainingMs) : cooldownRemainingMs;
}

/** Subscribes to trailing end-of-burst notifications fired when `isMarketOrderBurstActive()` clears. */
export function subscribeMarketOrderBurst(listener: () => void): () => void {
  marketOrderBurstListeners.add(listener);

  return () => {
    marketOrderBurstListeners.delete(listener);
  };
}
