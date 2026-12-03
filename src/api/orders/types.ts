// =================================================================================================
// FILE: types.ts
//
// WHAT THIS FILE DOES (in simple words)
// This file has no logic. It only describes the SHAPE of the data that the orders code sends to the
// server and gets back from the server. TypeScript uses these descriptions to catch mistakes while
// the code is being written (for example a wrong field name).
//
// WORDS USED IN THIS FILE
//   - market order: buy or sell right now at the current price.
//   - pending order: an order that waits until the market reaches a chosen price.
//   - ticket: the ID number the broker gives to an order or to a position.
//   - position: an open trade.
//   - lot / volume: the size of a trade (0.01 = micro lot).
//   - SL (Stop Loss): a price where the trade is closed automatically to limit the loss.
//   - TP (Take Profit): a price where the trade is closed automatically to keep the profit.
//   - Unix seconds: a time written as the number of seconds since 1 January 1970.
//   - a "?" after a field name means the field is optional (it may be missing).
// =================================================================================================

/**
 * Types for the Market Order Execution API (V2).
 *
 * Field names reflect the actual server response (verified against live data),
 * which differs from the Swagger schema in several places.
 */
// TradeSide is the direction of a trade: "buy" or "sell".
import type { TradeSide } from '../../domain/tradeSide';
import type { SymbolExecutionMode } from '../instrumentMeta';

// -------------------------------------------------------------------------------------------------
// 1. AccountOrder - one row of the order history (account endpoint)
// -------------------------------------------------------------------------------------------------
/**
 * A single historical order record returned by GET /api/v2/account/orders.
 *
 * `type`   — execution type: "market" | "limit" | "stop" | etc.
 * `side`   — direction: "buy" | "sell"
 * `status` — lifecycle state: "filled" | "canceled" | "rejected" | "partial" | etc.
 * `magic`  — EA identifier (0 for manual orders)
 */
export interface AccountOrder {
  // The order ID given by the broker.
  ticket: number;

  // The trading account number this order belongs to.
  account_login: number;

  // The instrument name, for example "EURUSD".
  symbol: string;

  // How the order is executed: "market", "limit", "stop" and so on.
  type: string;

  // The direction: "buy" or "sell".
  side: TradeSide;

  // The size of the trade in lots.
  volume: number;

  // The price of the order.
  price: number;

  // Where the order is in its life: "filled", "canceled", "rejected" and so on.
  status: string;

  // Free text attached to the order.
  comment: string;

  /** Unix timestamp (seconds) of order creation */
  time_create: number;

  // A number that identifies a trading robot (EA). 0 means the order was placed by hand.
  magic: number;
}

// -------------------------------------------------------------------------------------------------
// 2. LoginOrder - one row of the order history (login endpoint)
// -------------------------------------------------------------------------------------------------
// This is the shape the History and Chart screens work with.
/**
 * A single order record returned by GET /api/v2/orders/{login}.
 *
 * Field names reflect the actual server response (verified against live data),
 * which differs from the Swagger schema in several places:
 *   price_open  (not "price")
 *   time_setup  — order creation time (not "time_create")
 *   time_done   — order completion time (fill, cancel, close)
 *
 * `status` — "filled" (open) | "closed" | "canceled" | "rejected"
 * `type`   — "market" | "limit" | "stop" | etc.
 * `side`   — "buy" | "sell"
 */
export interface LoginOrder {
  // The order ID given by the broker.
  ticket: number;

  // The trading account number this order belongs to.
  account_login: number;

  // The instrument name, for example "EURUSD".
  symbol: string;

  // How the order is executed: "market", "limit", "stop" and so on.
  type: string;

  // The direction: "buy" or "sell".
  side: TradeSide;

  // The size of the trade in lots.
  volume: number;

  /** Execution price — sent as `price_open` in the real response (not `price`) */
  price_open: number;

  // Where the order is in its life: "filled", "closed", "canceled", "rejected".
  status: string;

  // Free text attached to the order.
  comment: string;

  /** Unix timestamp (seconds) when the order was submitted */
  time_setup: number;

  /** Unix timestamp (seconds) when the order was filled, closed, or canceled */
  time_done: number;

  /** Optional stop-loss price (0 or absent means no SL) */
  price_sl?: number;

  /** Optional take-profit price (0 or absent means no TP) */
  price_tp?: number;

  /** Optional stop-limit execution price for buy/sell stop-limit pending orders */
  stopLimitPrice?: number | null;

  // Snake-case alias for the stop-limit execution price on older server payloads.
  stop_limit_price?: number | null;

  // Alternate snake-case alias for the stop-limit price on legacy responses.
  price_stop_limit?: number | null;

  // Canonical v3 field name for the stop-limit execution price.
  price_limit?: number | null;

  // How long a pending order stays active: GTC = until it is cancelled, DAY = until the end of
  // today, GTD = until a chosen date, SPECIFIED_DAY = end of a chosen calendar day.
  time_in_force?: 'GTC' | 'DAY' | 'GTD' | 'SPECIFIED_DAY';

  // When the pending order expires, in Unix seconds. null means it never expires.
  expiry?: number | null;
}

// -------------------------------------------------------------------------------------------------
// 3. PlaceOrderPayload - what a screen gives us to place a MARKET order
// -------------------------------------------------------------------------------------------------
/**
 * Payload for POST /api/v2/orders — place a market order.
 *
 * The `account_login` field is the MT5 account login (integer), NOT a string ID.
 * The `volume` field is in standard lots (e.g. 0.01 = micro lot).
 */
export interface PlaceOrderPayload {
  // A unique ID made once for one tap on a trade button. It lets the app tell two different taps
  // apart, even when both taps ask for the same trade. It stays inside the app.
  /**
   * Local identity allocated once for one deliberate click. Distinct clicks
   * remain independent even while an identical order is still in flight.
   * Generate with createMarketOrderIntentId; never copied as a wire field.
   */
  frontendIntentId?: string;

  // The trading account number (as a number or as text).
  account_login: number | string;

  // Which broker. Used only inside the app; it is not sent to the server.
  broker_id?: string;

  // The instrument to trade.
  symbol: string;

  // "buy" or "sell".
  side: TradeSide;

  // The size in lots.
  volume: number;

  // sl = Stop Loss price.
  /** Canonical market-order protection input. Null/omission means unset. */
  sl?: number | string | null;

  // tp = Take Profit price.
  /** Canonical market-order protection input. Null/omission means unset. */
  tp?: number | string | null;

  // Older name for the Stop Loss price (translated to `sl` by the wire builder).
  /** Local compatibility aliases; the wire builder translates to `sl`/`tp`. */
  price_sl?: number;

  // Older name for the Take Profit price (translated to `tp` by the wire builder).
  price_tp?: number;

  // Execution / Fill Policy requested by the trader ('FOK', 'IOC', 'RETURN', 'BOC').
  execution_policy?: 'FOK' | 'IOC' | 'RETURN' | 'BOC';
  fill_policy?: 'FOK' | 'IOC' | 'RETURN' | 'BOC';

  // How a partly available order should be filled. Kept for old code; the server ignores it.
  fill_mode?: 'return' | 'fok';

  // Free text attached to the order.
  comment?: string;

  // Trailing stop distance: the Stop Loss follows the price at this distance.
  trailing_stop?: number;

  // Trailing step: how far the price must move before the Stop Loss is moved again.
  trailing_step?: number;

  // Optional reference execution price for Instant Execution fast-lane requests.
  price?: number | string;

  // Optional maximum price deviation in points (0..10000) for Instant Execution fast-lane requests.
  deviation?: number;

  // Optional normalized symbol execution mode from instrument metadata.
  executionMode?: SymbolExecutionMode;

  // The robot (EA) number. Old input only.
  /** @deprecated Local legacy input only. It is never sent to the strict trader gateway. */
  magic?: number;
}

// -------------------------------------------------------------------------------------------------
// 4. PendingOrderType - the six kinds of pending order
// -------------------------------------------------------------------------------------------------
// A pending order waits until the market reaches a chosen price.
export type PendingOrderType =
  // Buy when the price falls DOWN to the chosen price.
  | 'buy_limit'

  // Sell when the price rises UP to the chosen price.
  | 'sell_limit'

  // Buy when the price rises UP to the chosen price.
  | 'buy_stop'

  // Sell when the price falls DOWN to the chosen price.
  | 'sell_stop'

  // When the price rises to the stop price, a Buy Limit order is placed at the limit price.
  | 'buy_stop_limit'

  // When the price falls to the stop price, a Sell Limit order is placed at the limit price.
  | 'sell_stop_limit';

// -------------------------------------------------------------------------------------------------
// 5. PlacePendingOrderPayload - what a screen gives us to place a PENDING order
// -------------------------------------------------------------------------------------------------
// It has everything a market order has (section 3) plus the fields below.
/**
 * Payload for POST /api/v2/orders/pending.
 *
 * The pending endpoint uses `price` for the trigger price. `price_open` is
 * accepted as a local legacy alias so older screen code can be migrated safely.
 */
export interface PlacePendingOrderPayload extends PlaceOrderPayload {
  // Which of the six pending kinds.
  type: PendingOrderType | string;

  // The trigger price: the order becomes active when the market reaches it.
  price?: number | string;

  // An older name for the same trigger price.
  price_open?: number | string;

  // Camel-case legacy alias for the limit price of a stop-limit order.
  stopLimitPrice?: number;

  // Snake-case legacy alias for the limit price of a stop-limit order.
  stop_limit_price?: number;

  // The limit price of a stop-limit order (current name).
  price_limit?: number | string;

  // How long the order stays active: GTC, DAY, GTD, or SPECIFIED_DAY.
  time_in_force?: 'GTC' | 'DAY' | 'GTD' | 'SPECIFIED_DAY';

  // Numeric MT5 time_type (0=GTC, 1=DAY, 2=SPECIFIED, 3=SPECIFIED_DAY).
  time_type?: number;

  // Number of decimal places for this symbol's price (used locally for rounding).
  /** Local symbol precision; never copied to the gateway request. */
  digits?: number;

  // Smallest price increment for this symbol (used locally for tick rounding).
  tickSize?: number;

  // Canonical Stop Loss price of the pending order (null or omitted means unset).
  /** Canonical pending-order protection inputs. */
  sl?: number | string | null;

  // Canonical Take Profit price of the pending order (null or omitted means unset).
  tp?: number | string | null;

  // The expiry time in Unix seconds (used with GTD).
  expiry?: number | null;

  // Execution / Fill Policy requested by the trader ('FOK', 'IOC', 'RETURN', 'BOC').
  execution_policy?: 'FOK' | 'IOC' | 'RETURN' | 'BOC';
  fill_policy?: 'FOK' | 'IOC' | 'RETURN' | 'BOC';

  // Kept for old code; the server does not use it.
  fill_mode?: 'return' | 'fok';

  // An older name for the expiry time.
  /** @deprecated Local compatibility input; the wire uses `expiry`. */
  expiration?: number;
}

// -------------------------------------------------------------------------------------------------
// 6. PlaceOrderResponse - what the server answers after a MARKET order
// -------------------------------------------------------------------------------------------------
/**
 * Response from POST /api/v2/orders on successful execution.
 *
 * Matches the gateway handler's canonical ExecutionResult. The OpenAPI
 * Position schema is stale for this endpoint: market execution identity is
 * `order_ticket` plus `position_ticket`, and the fill is `price`.
 */
export interface PlaceOrderResponse {
  // The ID of the order itself.
  order_ticket: number;

  // The ID of the position (the open trade) that the order created or changed.
  position_ticket: number;

  // The real price the trade was executed at (the fill price).
  price: number;

  // The result text, for example "filled".
  status: string;

  // The time of execution in Unix seconds.
  time: number;

  // What happened to the position: "opened", "closed", "increased", "decreased" or "reversed".
  action: string;

  // An older name for the position ticket (old servers).
  ticket?: number;

  // The trading account number.
  account_login?: number;

  // The instrument that was traded.
  symbol: string;

  // "buy" or "sell".
  side: TradeSide;

  // The size in lots.
  volume: number;

  // The open price of the position (old servers).
  price_open?: number;

  // The current market price.
  price_current?: number;

  // The Stop Loss price on the position (null = none).
  price_sl?: number | null;

  // The Take Profit price on the position (null = none).
  price_tp?: number | null;

  // The current profit or loss.
  profit?: number;

  // When the position was opened, in Unix seconds.
  open_time?: number;

  // Free text attached to the order.
  comment?: string;

  // The robot (EA) number.
  magic?: number;

  // The fee charged by the broker.
  commission?: number;

  // The volume that was asked for.
  requested_volume?: number;

  // The volume that this order closed.
  closed_volume?: number;

  // The volume that this order newly opened.
  opened_volume?: number;

  // The volume the broker refused.
  rejected_volume?: number;

  // Extra text from the server.
  message?: string;
}

// -------------------------------------------------------------------------------------------------
// 7. PlacePendingOrderResponse - what the server answers after a PENDING order
// -------------------------------------------------------------------------------------------------
// Most fields are optional, because different server versions send different field names.
export interface PlacePendingOrderResponse {
  // The ID of the pending order.
  ticket?: number;

  // The same ID under another name.
  order_ticket?: number;

  // The position ID (only when the order was filled at once).
  position_ticket?: number;

  // The trading account number.
  account_login?: number;

  // The instrument.
  symbol: string;

  // Which of the six pending kinds.
  type?: PendingOrderType | string;

  // "buy" or "sell".
  side: TradeSide;

  // The size in lots.
  volume: number;

  // The trigger price.
  price?: number;

  // An older name for the trigger price.
  price_open?: number;

  // Camel-case stop-limit price field returned by some server versions.
  stopLimitPrice?: number | null;

  // Snake-case stop-limit price field returned by some server versions.
  stop_limit_price?: number | null;

  // Alternate snake-case stop-limit price field returned by legacy server versions.
  price_stop_limit?: number | null;

  // The Stop Loss price (older name).
  price_sl?: number | null;

  // The Take Profit price (older name).
  price_tp?: number | null;

  // The result text.
  status?: string;

  // Free text attached to the order.
  comment?: string;

  // When the order was created, in Unix seconds.
  time_create?: number;

  // The robot (EA) number.
  magic?: number;

  // Extra text from the server.
  message?: string;

  // The stop-limit price (current name).
  price_limit?: number | null;

  // The Stop Loss price (current name).
  sl?: number | null;

  // The Take Profit price (current name).
  tp?: number | null;

  // How long the order stays active: GTC, DAY or GTD.
  time_in_force?: 'GTC' | 'DAY' | 'GTD';

  // The expiry time in Unix seconds. null means it never expires.
  expiry?: number | null;
}

// -------------------------------------------------------------------------------------------------
// 8. OrderErrorResponse - the shape of an error answer
// -------------------------------------------------------------------------------------------------
/** Standard error response from the orders endpoint. */
export interface OrderErrorResponse {
  // A short error code for programs, for example "INSUFFICIENT_MARGIN".
  error: string;

  // The explanation for people.
  message: string;
}
