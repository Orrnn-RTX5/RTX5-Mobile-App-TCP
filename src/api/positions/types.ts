/**
 * ============================================================================
 * FILE: types.ts
 * ============================================================================
 *
 * Types for the Trading Positions & History API (V2).
 *
 * WHAT THIS FILE DOES (in simple words)
 * -------------------------------------
 * This file has NO running code. It only describes the SHAPE of the data that
 * travels between the app and the trading server for "positions".
 *
 *  - A "position" is one open trade on the trading account,
 *    for example "Buy 0.10 lot EURUSD".
 *  - A "closed position" is a trade that is already finished (history).
 *
 * TypeScript uses these descriptions (called "types" / "interfaces") to warn
 * us while we write code, for example when we misspell a field name or put a
 * text where a number is expected.
 *
 * HOW TO READ A FIELD
 * -------------------
 *  - `name: number`    -> the field is always there and it is a number.
 *  - `name?: number`   -> the "?" means the field is OPTIONAL (may be missing).
 *  - `number | null`   -> a number, or `null` which means "empty / not set".
 *
 * The field names look like `price_open` (words joined by "_") because these
 * are exactly the names the server sends. Do not rename them.
 *
 * WHAT IS INSIDE
 * --------------
 *  1. Position              - one OPEN trade.
 *  2. ClosedPosition        - one FINISHED trade (history).
 *  3. ClosePositionResponse - the server's answer after we close a trade.
 *  4. ModifyPositionPayload - what we send to change Stop Loss / Take Profit.
 *  5. JsonRecord            - helper type meaning "any plain object".
 *
 * SHORT WORD LIST
 * ---------------
 *  - ticket : the unique id number the broker gives to a trade.
 *  - lot    : the unit used for trade size (volume).
 *  - SL     : Stop Loss   - price where the trade closes itself to stop a loss.
 *  - TP     : Take Profit - price where the trade closes itself to keep a profit.
 *  - Unix time : a moment in time written as one number (counted from 1970).
 */

// Bring in the shape of a "change SL/TP" request from the file that owns it.
// `import type` means: only the type is imported. No code is loaded when the
// app runs, so this line costs nothing at runtime.
import type { ModifyPositionRequest } from './modifyPositionWire';

// ---------------------------------------------------------------------------
// 1. Position - one OPEN trade
// ---------------------------------------------------------------------------

/**
 * Raw position object returned by GET /api/v2/positions/{login}.
 * Represents a single open position on the trading account.
 *
 * "Raw" means: exactly as the server sends it, before the app changes anything.
 */
// Shape of a single open position returned by the gateway.
export interface Position {
  // Unique id number of this trade, given by the broker.
  ticket: number;

  // Trading account number that owns this trade.
  account_login: number;

  // What is traded, for example "EURUSD" or "XAUUSD".
  symbol: string;

  // Direction of the trade: bought (`'buy'`) or sold (`'sell'`).
  side: 'buy' | 'sell';

  // Size of the trade in lots (for example 0.10).
  volume: number;

  // Price at which the trade was opened.
  price_open: number;

  // Latest market price for this trade.
  price_current: number;

  // Stop Loss price. Missing or null = no Stop Loss.
  price_sl?: number | null;

  // Take Profit price. Missing or null = no Take Profit.
  price_tp?: number | null;

  // Profit (plus) or loss (minus) right now, in account money.
  profit: number;

  // Overnight interest charged or paid for holding the trade.
  swap: number;

  /** Broker fee for this trade. Not sent by the v3 gateway; a missing value means 0. */
  // Optional broker commission charged on the trade.
  commission?: number;

  // Free text note attached to the trade.
  comment?: string;

  // When the trade was opened (Unix time from the server).
  time_create: number;

  // When the trade was last changed (Unix time from the server).
  time_update: number;

  // Trailing stop value (a Stop Loss that follows the price), if set.
  trailing_stop?: number;

  // Step used when the trailing stop moves, if set.
  trailing_step?: number;

  // "Magic number": an id a trading robot puts on its own trades.
  magic?: number;

  /**
   * v3 optimistic-concurrency counter (string). Informational only.
   *
   * Simple words: a counter the server raises each time the trade changes.
   * The app only keeps it; it does not make any decision with it.
   */
  // Optional version counter updated by the server whenever the position changes.
  state_version?: string | number;

  // Money the broker keeps locked to hold this trade open.
  margin?: number;

  // How many units are in 1 lot (for example 100000).
  contract_size?: number;

  // Current price at which the symbol can be SOLD.
  bid?: number;

  // Current price at which the symbol can be BOUGHT.
  ask?: number;

// End of `Position` interface.
}

// ---------------------------------------------------------------------------
// 2. ClosedPosition - one FINISHED trade (history)
// ---------------------------------------------------------------------------

/**
 * Raw closed-position object returned by GET /api/v2/positions/{login}/history.
 * Contains the same fields as an open position plus close-specific metadata.
 *
 * Simple words: almost the same as `Position`, plus the fields that only make
 * sense after a trade is finished (`price_close`, `time_close`).
 */
// Shape of a single closed trade returned by the position history endpoint.
export interface ClosedPosition {
  // Unique id number of the finished trade.
  ticket: number;

  // Trading account number that owned the trade.
  account_login: number;

  // What was traded, for example "EURUSD".
  symbol: string;

  // Direction of the trade: bought (`'buy'`) or sold (`'sell'`).
  side: 'buy' | 'sell';

  // Size of the trade in lots.
  volume: number;

  // Price at which the trade was opened.
  price_open: number;

  // Price at which the trade was closed.
  price_close?: number;

  // Market price stored with the record, when the server sends it.
  price_current?: number;

  // Stop Loss price the trade had. Missing or null = none.
  price_sl?: number | null;

  // Take Profit price the trade had. Missing or null = none.
  price_tp?: number | null;

  // Final profit (plus) or loss (minus) of the trade.
  profit: number;

  // Overnight interest charged or paid while the trade was open.
  swap: number;

  // Broker fee for the trade.
  commission?: number;

  // Free text note attached to the trade.
  comment?: string;

  // When the trade was opened (Unix time).
  time_create: number;

  // When the trade was last changed (Unix time).
  time_update: number;

  // When the trade was closed (Unix time).
  time_close?: number;

  // Trailing stop value the trade had, if any.
  trailing_stop?: number;

  // Trailing stop step the trade had, if any.
  trailing_step?: number;

  // "Magic number": an id a trading robot puts on its own trades.
  magic?: number;

// End of `ClosedPosition` interface.
}

// ---------------------------------------------------------------------------
// 3. ClosePositionResponse - the server's answer after closing a trade
// ---------------------------------------------------------------------------

/**
 * Response payload from POST /api/v2/positions/{id}/close.
 * The server returns the resulting deal record for the closed position.
 * The position is closed using its **ticket ID** (not account login).
 *
 * Simple words: this is the "receipt" we get back after asking the server to
 * close a trade. Almost every field is optional, because different server
 * versions send different sets of fields.
 */
// Shape of the normalized response returned after closing (or partially closing) a position.
export interface ClosePositionResponse {
  // `true` = only a PART of the trade was closed; `false` = full close.
  partial?: boolean;

  // Price at which the trade was closed.
  price_close?: number;

  // Price at which the trade had been opened.
  price_open?: number;

  // Profit or loss made by this close.
  profit?: number;

  // Direction of the trade ("buy" or "sell").
  side?: string;

  // Result text, normally "closed" or "partial_closed".
  status?: string;

  // Overnight interest of the trade.
  swap?: number;

  // What was traded, for example "EURUSD".
  symbol?: string;

  // Id number of the trade that was closed.
  ticket?: number;

  // When the close happened (Unix time).
  time?: number;

  // How many lots were closed by this action.
  volume_closed?: number;

  // Total size of the trade in lots, as reported by the server.
  volume_total?: number;

  /**
   * v3 sends these tickets as STRINGS ("1003"); legacy builds used numbers.
   *
   * order_ticket = id of the order that did the closing.
   * deal_ticket  = id of the deal (the actual execution of that order).
   */
  // Ticket ID of the closing order (string in v3, number in legacy gateways).
  order_ticket?: number | string;

  // Ticket ID of the resulting closing deal (string in v3, number in legacy gateways).
  deal_ticket?: number | string;

  // Change counter of the trade after the close.
  state_version?: string;

  // The unique id the app sent with the close request.
  client_order_id?: string;

  // The server's own id for this close command.
  command_id?: string;

  /**
   * App-local: 409 POSITION_ALREADY_CLOSED was treated as a completed close.
   *
   * "App-local" = this field is filled in by the app itself, the server never
   * sends it. It is true when the server said "this trade is already closed"
   * and the app counted that as a successful close.
   */
  // `true` when the close succeeded because the position was already closed on the server.
  already_closed?: boolean;

  /**
   * App-local: a 202 close was confirmed by the positions reconciliation read.
   *
   * Simple words: the server said "accepted" but never sent a final result,
   * so the app loaded the list of open trades again ("reconciliation") and
   * saw that this trade was gone. That is how the close was confirmed.
   */
  // Set to `'reconciliation'` when a 202 close was confirmed by seeing the ticket absent from `GET /positions`.
  confirmed_by?: 'reconciliation';

  // Alternate documented properties
  // (other field names that some server versions use for the same facts)
  // Id of the trade (another name for "ticket").
  position_ticket?: number;

  // Trading account number.
  account_login?: number;

  // Action text, as sent by the server.
  action?: string;

  // Deal entry type, as sent by the server (a closing deal is an "out" entry).
  entry?: string;

  // Size in lots (another name used for the closed size).
  volume?: number;

  // Price (another name used for the close price).
  price?: number;

  // Broker fee.
  commission?: number;

  // Extra fee, if any.
  fee?: number;

  // "Magic number" of the trade.
  magic?: number;

  // Free text note.
  comment?: string;

// End of `ClosePositionResponse` interface.
}

// ---------------------------------------------------------------------------
// 4. ModifyPositionPayload - what we send to change SL / TP
// ---------------------------------------------------------------------------

/**
 * Payload for PUT /api/v2/positions/{id} to modify SL/TP on an open position.
 *
 * "Payload" = the data we send. This is only a second name for
 * `ModifyPositionRequest` (see modifyPositionWire.ts), which looks like:
 *   { price_sl?: number | null, price_tp?: number | null }
 */
// Alias for `ModifyPositionRequest` used by callers of `positionsApi.modifyPosition`.
export type ModifyPositionPayload = ModifyPositionRequest;

// ---------------------------------------------------------------------------
// 5. JsonRecord - "any plain object"
// ---------------------------------------------------------------------------

/**
 * A plain object with text keys and values of ANY kind, for example
 * `{ "ticket": 5, "symbol": "EURUSD" }`.
 *
 * It is used when we read server data whose exact fields we do not know yet.
 * The word `unknown` forces the code to check each value before using it,
 * which protects the app from crashing on unexpected data.
 */
// Generic key-value object type used when inspecting untrusted JSON payloads.
export type JsonRecord = Record<string, unknown>;

// Request body for POST /api/v2/positions/close-by.
export interface CloseByPayload {
  client_order_id?: string;
  account_login: number;
  ticket: number;
  other_ticket: number;
}

// Normalized response for POST /api/v2/positions/close-by.
export interface CloseByResponse extends ClosePositionResponse {
  ticket?: number;
  other_ticket?: number;
  closed_tickets?: number[];
  remaining_ticket?: number;
  remaining_volume?: number;
  message?: string;
}

// Client-side opposite ticket pair for sequential close-by fallback when batch route returns 404/501.
export interface CloseByPair {
  ticket: number;
  other_ticket: number;
}

// Request body for POST /api/v2/positions/close-by-multiple.
export interface CloseByMultiplePayload {
  client_order_id?: string;
  account_login: number;
  symbol: string;
  tickets?: number[];
  pairs?: CloseByPair[];
}

// Normalized response for POST /api/v2/positions/close-by-multiple.
export interface CloseByMultipleResponse {
  status?: string;
  symbol?: string;
  closed_count?: number;
  closed_pairs?: number;
  closed_tickets?: number[];
  remaining_tickets?: number[];
  total_profit?: number;
  message?: string;
}
