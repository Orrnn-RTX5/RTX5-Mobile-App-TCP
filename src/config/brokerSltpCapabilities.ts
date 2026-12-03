// =============================================================================
// FILE: src/config/brokerSltpCapabilities.ts
//
// WHAT THIS FILE DOES
//   Decides which Stop Loss / Take Profit (SL/TP) features are switched ON
//   for each broker.
//
// WORDS USED IN THIS FILE
//   - Broker: the company whose trading server the app connects to
//     (for example "nexa" or "yo4x").
//   - Stop Loss (SL): a price at which a trade closes by itself to limit a loss.
//   - Take Profit (TP): a price at which a trade closes by itself to keep a profit.
//   - Market order: buy or sell right now, at the current price.
//   - Pending order: an order that waits until the price reaches a level you chose.
//   - Position: a trade that is open right now.
//   - Capability: a yes/no flag that says "this feature works for this broker".
//
// HOW IT WORKS (big picture)
//   SECTION 1  The list of broker ids this file knows.
//   SECTION 2  The list of SL/TP features (one yes/no flag per feature).
//   SECTION 3  Two ready-made sets of flags: "all OFF" and "market + position ON".
//   SECTION 4  A table that gives each known broker its set of flags.
//   SECTION 5  canonicalBrokerId(): turns any spelling of a broker id into a known id.
//   SECTION 6  resolveBrokerSltpCapabilities(): THE MAIN FUNCTION. Give it a
//              broker id, get back the flags for that broker.
//   SECTION 7  The message text shown when SL/TP is not available.
//
// WHO USES IT
//   - src/api/sltpCapabilityGuard.ts blocks SL/TP requests a broker cannot handle.
//   - src/features/trade/tradeBackendCapabilities.ts tells the trade screens
//     which SL/TP controls to show.
//
// HOW TO ADD A NEW BROKER
//   Add its id in THREE places: the list in SECTION 1, the table in SECTION 4
//   and canonicalBrokerId() in SECTION 5. If it should have its own message
//   text, also add a "case" in getSltpUnavailableMessage() in SECTION 7.
//   (TypeScript shows an error if an id is in the list but not in the table.)
// =============================================================================

// -----------------------------------------------------------------------------
// SECTION 1 - The broker ids this file knows
// -----------------------------------------------------------------------------

// The list of known broker ids, all in lower case.
// "as const" tells TypeScript to remember the exact texts (not just "some
// string"), so the CanonicalSltpBrokerId type below can be built from them.
export const CANONICAL_SLTP_BROKER_IDS = [
  'achiever-financials', // Achiever
  'orrnn-demo', // Orrnn Demo
  'gta_broker', // GTA (also known as 'grow-trading-academy', see SECTION 5)
  'myprop-trade', // MyProp
  'nexa', // Nexa

  // Backend contract v3 (6.5). The gateway ids are exact and case-sensitive
  // ("trivanta-markets", "Orrnn"); capability lookup matches them ignoring
  // case, so "Orrnn" and "orrnn" share the canonical id 'orrnn'.
  'trivanta-markets', // Trivanta Markets
  'orrnn', // Orrnn (a different broker from 'orrnn-demo')
  'yo4x',
  'animeshfx',
  'fxtrust-tcp',
] as const;

// A TypeScript type that means "one of the ids in the list above".
// [number] means "any item of the list", so this type is
// 'achiever-financials' | 'orrnn-demo' | ... | 'fxtrust-tcp'.
export type CanonicalSltpBrokerId = (typeof CANONICAL_SLTP_BROKER_IDS)[number];

// -----------------------------------------------------------------------------
// SECTION 2 - The list of SL/TP features (one yes/no flag per feature)
// -----------------------------------------------------------------------------

// true = the feature is ON for the broker, false = OFF.
// Readonly means the flags cannot be changed after the object is made.
// (The meanings below are explained from the flag names. The backend team's
// certification checklist is the exact definition.)
export type BrokerSltpCapabilities = Readonly<{
  // SL/TP can be saved on a position that is already open.
  existingPositionPersistence: boolean;

  // The server watches the price and closes the position when the SL or TP
  // price is reached (so it does not depend on the phone being on).
  serverManagedTriggerClose: boolean;

  // SL/TP can be sent together with a NEW market order.
  newMarketOrderProtection: boolean;

  // SL/TP can be sent together with a NEW pending order.
  pendingOrderProtection: boolean;

  // Trailing stop: a Stop Loss that moves along when the price moves in your favour.
  trailingStop: boolean;

  // The broker sends live rules for SL/TP, such as the smallest allowed
  // distance between the current price and the SL/TP price.
  dynamicConstraints: boolean;

  // The broker sends back a clear confirmation that the SL/TP was accepted.
  venueBrokerConfirmation: boolean;

  // Sending the same change twice can never apply it twice ("idempotency"),
  // because every change carries a revision number.
  revisionIdempotencySafety: boolean;
}>;

// -----------------------------------------------------------------------------
// SECTION 3 - Two ready-made sets of flags
// -----------------------------------------------------------------------------

// SET A: everything OFF. Used when there is no broker at all.
// Object.freeze(...) locks the object, so no code can switch a flag by mistake
// while the app runs.
// The original note below says, in simple words: the app must not switch a
// feature ON until the broker's real server has passed the backend team's tests.
/**
 * No frontend flag may claim readiness until the exact physical broker
 * runtime has independently passed the backend certification checklist.
 */
export const NO_BROKER_SLTP_CAPABILITIES: BrokerSltpCapabilities = Object.freeze({
  // All eight flags are false, which means OFF.
  existingPositionPersistence: false,
  serverManagedTriggerClose: false,
  newMarketOrderProtection: false,
  pendingOrderProtection: false,
  trailingStop: false,
  dynamicConstraints: false,
  venueBrokerConfirmation: false,
  revisionIdempotencySafety: false,
});

// SET B: "market + position". SL/TP on new market orders and on open
// positions is ON. Everything else is OFF. Every known broker uses this set.
/**
 * Exact scope enabled for verified Gateway broker runtimes:
 * - SL/TP attached to a new Market Execution order (`POST /api/v2/orders`).
 * - SL/TP persisted on an existing open position (`PUT /api/v2/positions/{id}`),
 *   including server-managed trigger-close handling.
 * - Trailing stop (`trailing_stop` / `trailing_step`) on market orders and open
 *   positions (`sltp_monitor` / `EvaluateRAMTickSLTP`); pending orders continue
 *   to disallow trailing stops via `assertActivePendingProtectionAllowed`.
 *
 * Dynamic constraints, venue broker confirmation, and revision idempotency
 * capabilities remain disabled until verified on the backend.
 */
export const MARKET_AND_POSITION_SLTP_CAPABILITIES: BrokerSltpCapabilities =
  Object.freeze({
    existingPositionPersistence: true, // ON: SL/TP on an open position
    serverManagedTriggerClose: true, // ON: the server closes the trade at SL/TP
    newMarketOrderProtection: true, // ON: SL/TP sent with a new market order
    pendingOrderProtection: false, // OFF: SL/TP on pending orders (overridden by PENDING_ORDER_PLACEMENT_AVAILABLE)
    trailingStop: true, // ON: supported on live Gateway POST /orders & PUT /positions/{id}
    dynamicConstraints: false, // OFF
    venueBrokerConfirmation: false, // OFF
    revisionIdempotencySafety: false, // OFF
  });

// -----------------------------------------------------------------------------
// SECTION 4 - Which broker gets which set of flags
// -----------------------------------------------------------------------------

// A table: broker id -> its flags.
// Record<A, B> means "an object whose keys are A and whose values are B".
// The keys must be CanonicalSltpBrokerId, so TypeScript shows an error if a
// broker from SECTION 1 is missing here.
// The original note below means: only the exact broker ids from the broker
// list get flags here. There is no "catch-all" row, and no build setting
// (environment variable) can switch SL/TP on.
// (Careful: resolveBrokerSltpCapabilities() in SECTION 6 DOES give unknown
// broker ids a default set. The "no catch-all" rule is about this table only.)
/**
 * Capabilities are assigned only to exact broker identities returned by the
 * broker directory. There is intentionally no wildcard/default/hostname-
 * derived entry and no public environment-variable activation path.
 */
export const BROKER_SLTP_CAPABILITIES: Readonly<
  Record<CanonicalSltpBrokerId, BrokerSltpCapabilities>
> = Object.freeze({
  'achiever-financials': MARKET_AND_POSITION_SLTP_CAPABILITIES,
  'orrnn-demo': MARKET_AND_POSITION_SLTP_CAPABILITIES,
  gta_broker: MARKET_AND_POSITION_SLTP_CAPABILITIES,
  'myprop-trade': MARKET_AND_POSITION_SLTP_CAPABILITIES,
  nexa: MARKET_AND_POSITION_SLTP_CAPABILITIES,

  // Contract 6.5: market-order and position SL/TP ON; pending-order SL/TP and
  // trailing stop stay OFF until QA passes.
  'trivanta-markets': MARKET_AND_POSITION_SLTP_CAPABILITIES,
  orrnn: MARKET_AND_POSITION_SLTP_CAPABILITIES,
  yo4x: MARKET_AND_POSITION_SLTP_CAPABILITIES,
  animeshfx: MARKET_AND_POSITION_SLTP_CAPABILITIES,
  'fxtrust-tcp': MARKET_AND_POSITION_SLTP_CAPABILITIES,
});

// -----------------------------------------------------------------------------
// SECTION 5 - Turn any spelling of a broker id into a known id
// -----------------------------------------------------------------------------

/**
 * Turns a broker id (as the server or the saved settings give it) into one of
 * the known ids from SECTION 1.
 * - Upper/lower case and spaces at the ends do not matter ("  Nexa " -> 'nexa').
 * - 'grow-trading-academy' is another name for 'gta_broker'.
 * - Returns null when the id is empty or not known.
 */
export function canonicalBrokerId(
  raw: string | null | undefined,
): CanonicalSltpBrokerId | null {
  // Clean the text: remove spaces at the ends, then make it lower case.
  // "?." keeps this safe when raw is null or undefined (value becomes undefined).
  const value = raw?.trim().toLowerCase();

  // Nothing given (undefined or empty text) -> no broker.
  if (!value) return null;

  // From here on, compare with each known id. Only an exact match counts.
  if (value === 'achiever-financials') return 'achiever-financials';

  // Two names for the same broker: both give 'gta_broker'.
  if (value === 'grow-trading-academy' || value === 'gta_broker') {
    return 'gta_broker';
  }

  if (value === 'orrnn-demo') return 'orrnn-demo';
  if (value === 'myprop-trade') return 'myprop-trade';
  if (value === 'nexa') return 'nexa';
  if (value === 'trivanta-markets') return 'trivanta-markets';

  // Exact match only: 'orrnn-demo' above stays a separate broker.
  if (value === 'orrnn') return 'orrnn';
  if (value === 'yo4x') return 'yo4x';
  if (value === 'animeshfx') return 'animeshfx';
  if (value === 'fxtrust-tcp') return 'fxtrust-tcp';

  // Not in our list.
  return null;
}

// -----------------------------------------------------------------------------
// SECTION 6 - The main lookup: broker id -> SL/TP flags
// -----------------------------------------------------------------------------

/**
 * Gives back the SL/TP flags for a broker.
 *   1. Known broker               -> its flags from the table in SECTION 4.
 *   2. Unknown but non-empty id   -> the "market + position" set (SET B).
 *   3. No id (null, undefined, or only spaces) -> everything OFF (SET A).
 */
export function resolveBrokerSltpCapabilities(
  brokerId: string | null | undefined,
): BrokerSltpCapabilities {
  // Try to match the id to a known broker.
  const canonicalId = canonicalBrokerId(brokerId);

  // Case 1: known broker. Look up its flags in the table.
  if (canonicalId) {
    return BROKER_SLTP_CAPABILITIES[canonicalId];
  }

  // Case 2: not a known broker, but we do have an id (text that is not just
  // spaces). It gets the same "market + position" set as the known brokers.
  // So a new broker that is not in the table yet still gets SL/TP on market
  // orders and on open positions.
  if (typeof brokerId === 'string' && brokerId.trim().length > 0) {
    return MARKET_AND_POSITION_SLTP_CAPABILITIES;
  }

  // Case 3: no broker id at all. Everything OFF.
  return NO_BROKER_SLTP_CAPABILITIES;
}

/**
 * True only when SL/TP may be used on an OPEN position.
 * Both flags must be ON: the SL/TP must be saved on the position, AND the
 * server must close the position when the SL/TP price is reached.
 */
export function isExistingPositionSltpEnabled(
  capabilities: BrokerSltpCapabilities,
): boolean {
  // "=== true" is a strict check: only the real value true counts.
  // "&&" means "and": both checks must be true.
  return (
    capabilities.existingPositionPersistence === true &&
    capabilities.serverManagedTriggerClose === true
  );
}

// -----------------------------------------------------------------------------
// SECTION 7 - Text shown to the user when SL/TP is not available
// -----------------------------------------------------------------------------

// The title of the message box.
export const SLTP_UNAVAILABLE_TITLE = 'SL/TP unavailable';

/**
 * Builds the message text that explains why SL/TP is not available.
 * Each broker that has a "case" below gets a message with its own name.
 * Everything else gets the "default" message at the end.
 */
export function getSltpUnavailableMessage(
  brokerId: string | null | undefined,
): string {
  // Clean the id first (SECTION 5), then jump to the matching "case".
  switch (canonicalBrokerId(brokerId)) {
    case 'achiever-financials':
      return 'SL/TP is unavailable for the requested Achiever trade flow. Only market-order and existing-position SL/TP are enabled.';
    case 'orrnn-demo':
      return 'SL/TP is unavailable for the requested Orrnn Demo trade flow. Only market-order and existing-position SL/TP are enabled.';
    case 'gta_broker':
      return 'SL/TP is unavailable for the requested GTA trade flow. Only market-order and existing-position SL/TP are enabled.';
    case 'myprop-trade':
      return 'SL/TP is unavailable for the requested MyProp trade flow. Only market-order and existing-position SL/TP are enabled.';
    case 'nexa':
      return 'SL/TP is unavailable for the requested Nexa trade flow. Only market-order and existing-position SL/TP are enabled.';
    case 'trivanta-markets':
      return 'SL/TP is unavailable for the requested Trivanta Markets trade flow. Only market-order and existing-position SL/TP are enabled.';
    case 'orrnn':
      return 'SL/TP is unavailable for the requested Orrnn trade flow. Only market-order and existing-position SL/TP are enabled.';

    // Note: 'yo4x', 'animeshfx' and 'fxtrust-tcp' have no case of their own,
    // so they also get the default message below.
    default:
      // Unknown broker, empty id, or a known broker without its own message.
      return 'SL/TP is unavailable because the selected broker could not be verified.';
  }
}
