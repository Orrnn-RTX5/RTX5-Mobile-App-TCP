/**
 * ============================================================================
 * FILE: tradeSocketProtocol.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   The trade WebSocket is the live line between the app and the broker
 *   server for the user's account. On it the server sends changes of open
 *   positions, new account numbers (balance, equity, margin) and changes of
 *   pending orders. A "protocol" is the agreed shape of the messages on that
 *   line. This file knows that shape. It has helpers that:
 *     1. build the messages that ask the server to start sending the data of
 *        one account (the subscribe messages),
 *     2. read one incoming message and say what kind it is: a keep-alive
 *        answer, a subscription confirmation, an error, or a real event,
 *     3. sort position events into groups, so the service knows what it must
 *        refresh (history, account summary, positions),
 *     4. read why a position was closed (stop loss, take profit, stop out,
 *        netting),
 *     5. decide when the socket must be closed and opened again because the
 *        login token was replaced.
 *
 * WHY WE NEED IT
 *   The server changed its message shapes over time (older "flat" shapes and
 *   the newer "nested" shape of contract v3). All that shape knowledge sits
 *   here in one place, so the socket service does not need to know it. The
 *   file has no React Native imports, so the tests can run it in plain Node.
 *
 * WHO USES THIS FILE
 *   - BrokerRealtimeService (the trading socket). It builds the subscribe
 *     messages when the socket opens, reads every incoming message with the
 *     frame reader, uses the event groups to decide which saved data must be
 *     loaded again, and reads the close reason when a position closes.
 *   - The pending order integration test uses the frame reader.
 *   - IMPORTANT: the account metrics source test reads this file as plain
 *     text and checks that the list of channel kinds and the line that builds
 *     a channel name are written in an exact way. Do not reformat those two
 *     lines.
 *
 * HOW IT WORKS (step by step)
 *   1. When the socket opens, the service sends one subscribe message for
 *      each channel kind: positions, metrics and orders. Each channel name
 *      is the kind, a dot, and the account login.
 *   2. At a fixed interval the service sends a ping. The server answers with
 *      a pong. That proves the line is still alive.
 *   3. Every incoming message goes through the frame reader. It answers with
 *      one of five kinds: pong, ack, error, event, unknown.
 *   4. For an event the reader finds the event name and the data, for the
 *      new nested shape and for the older flat shapes.
 *   5. The service then asks the small helpers: which group is this position
 *      event in, does it change the history, does it change the account, is
 *      it a metrics event, and why was the position closed.
 *
 * WORDS YOU WILL SEE
 *   - channel     : a named stream of messages on the socket.
 *   - subscribe   : ask the server to start sending the messages of a channel.
 *   - ack         : short for acknowledgement. The server's reply that says
 *                   "you are subscribed now".
 *   - ping / pong : the keep-alive pair. The app sends ping, the server
 *                   answers pong.
 *   - frame       : one message received on the socket, after its JSON text
 *                   was turned into an object.
 *   - envelope    : the object that carries the event name. The data of the
 *                   event sits inside it.
 *   - payload     : the real data of an event: one row, or a list of rows.
 *   - nested      : the newer shape. The outer object holds the channel and a
 *                   data object; that data object holds the event name and
 *                   another data object with the rows.
 *   - flat / legacy : the older shapes, with the event name and the data at
 *                   the top level of the message.
 *   - contract v3 : version 3 of the agreed message shapes (from 2026-09-24).
 *   - login       : the account number at the broker.
 *   - metrics     : the account numbers: balance, equity, margin, free
 *                   margin and floating profit.
 *   - SL / TP     : stop loss / take profit. Prices at which the server closes
 *                   a position by itself.
 *   - stop out    : the server closes positions because the account has too
 *                   little money (margin) to keep them open.
 *   - netting     : an account mode with only one position per symbol. A trade
 *                   in the other direction makes it smaller or flips it.
 *   - token       : a secret text that proves who the user is. The socket
 *                   sends it only when it opens.
 *   - normalize   : clean a text so that all spellings of it look the same.
 */

/**
 * Pure protocol helpers for the trade WebSocket (`wss://<host>/ws/v2?token=`).
 *
 * Contract v3 (2026-09-24):
 *  - Send one channel per message: `{"action":"subscribe","channel":"positions.<login>"}`
 *    and `metrics.<login>`. `deals.<login>` is dropped (nothing is ever sent on it).
 *  - Keepalive: `{"action":"ping"}` -> `{"action":"pong","success":true,"data":{"time":<ms>}}`.
 *  - Ack: `{"type":"subscribed","channel":"..."}`; error: `{"type":"error","channel","message"}`.
 *  - Events are nested: `{"channel":"positions.200074","data":{"event_id","client_order_id",
 *    "type":"position_opened","data":{...row}}}`. The event name is `data.type`, the
 *    payload is `data.data`. The older flat shapes remain tolerated.
 *  - SL/TP hits arrive as `position_closed` with `data.data.close_reason`.
 *
 * Kept free of React Native imports so it can be unit tested under node.
 */

import {
  normalizeServerDrawingSymbol,
  parseServerChartDrawingsEnvelope,
} from '../../features/chart/chartDrawingWireFormat';
import type { PersistedChartDrawing } from '../../features/chart/drawingPersistence';

// ----------------------------------------------------------------------------
// SECTION 1: SUBSCRIBE MESSAGES (WHICH CHANNELS THE APP LISTENS TO)
// ----------------------------------------------------------------------------

// The four kinds of channels the app subscribes to for one account:
//   positions : the open positions of the account,
//   metrics   : balance, equity, margin and other account numbers,
//   orders    : pending orders (orders that wait for their price),
//   drawings  : cross-device chart drawings sync updates and clears.
// The deals channel is left out on purpose: the server never sends anything on it.
// A test reads this line as plain text, so keep it written exactly like this.
export const TRADE_SOCKET_CHANNEL_PREFIXES = ['positions', 'metrics', 'orders', 'drawings'] as const;

// The shape of one subscribe message: the subscribe action and one channel name.
export type TradeSocketSubscribeMessage = Readonly<{ action: 'subscribe'; channel: string }>;

// Builds the subscribe messages for one account: one message for each channel kind.
// Input: the account login (a text or a number).
// Output: the list of messages. The list is empty when there is no login.
export const buildTradeSocketSubscriptionMessages = (
  // The account number at the broker.
  accountLogin: string | number,
): ReadonlyArray<TradeSocketSubscribeMessage> => {
  // Turn the login into a clean text. A missing login becomes an empty text.
  const login = String(accountLogin ?? '').trim();

  // Without a login there is nothing to subscribe to, so send no messages.
  if (!login) return [];

  // For each channel kind build one frozen (unchangeable) message.
  return TRADE_SOCKET_CHANNEL_PREFIXES.map((prefix) => Object.freeze({
    // The action word the server expects for a subscription.
    action: 'subscribe' as const,

    // The channel name: the channel kind, a dot, and the login.
    // A test reads this line as plain text, so keep it written exactly like this.
    channel: `${prefix}.${login}`,
  }));
};

// ----------------------------------------------------------------------------
// SECTION 2: SMALL TEXT AND OBJECT HELPERS
// ----------------------------------------------------------------------------

// Any object whose fields are not known in advance.
type UnknownRecord = Record<string, unknown>;

// Gives back the value as an object when it is a plain object, otherwise null.
// A list is also an object in JavaScript, so lists are left out on purpose.
const asRecord = (value: unknown): UnknownRecord | null =>
  // It must be present, of type object, and not a list.
  value && typeof value === 'object' && !Array.isArray(value)

    // Yes: use it as an object.
    ? (value as UnknownRecord)

    // No: answer null.
    : null;

// Turns a text or a number into a clean text without outer spaces.
// Anything else (an object, null, a missing value) becomes an empty text.
const cleanString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

// Cleans an event name so all spellings look the same: lower case letters, and
// every run of underscores or dashes becomes one dot. The note below shows three
// spellings that all end up as the same name.
/** `position_closed` / `position.closed` / `Position-Closed` -> `position.closed`. */
export const normalizeTradeSocketEventName = (value: unknown): string =>
  // Start from a clean text (empty when the value is not a text or a number).
  cleanString(value)

    // Make every letter lower case.
    .toLowerCase()

    // Turn every run of underscores or dashes into one dot.
    .replace(/[_-]+/g, '.');

// ----------------------------------------------------------------------------
// SECTION 3: THE FIVE KINDS OF INCOMING MESSAGES (FRAMES)
// ----------------------------------------------------------------------------

// The answer of the frame reader (SECTION 4). A frame is exactly one of five kinds:
export type TradeSocketFrame =
  // pong: the server answered our keep-alive ping, so the line is alive.
  | Readonly<{ kind: 'pong' }>

  // ack: the server confirmed the subscription to the named channel.
  | Readonly<{ kind: 'ack'; channel: string }>

  // error: the server reported a problem on the named channel, with a message.
  | Readonly<{ kind: 'error'; channel: string; message: string }>

  // event: real data (a position change, new account numbers, an order change).
  | Readonly<{
      // Marks this shape as an event.
      kind: 'event';

      // The channel the event came on (for example the positions channel).
      channel: string;

      // The cleaned event name, with dots between the words.
      /** Normalized dotted event name, e.g. `position.closed`, `metrics.update`. */
      eventName: string;

      // The object that holds the event name (see the note below for both shapes).
      /**
       * The record that carries the event name. For the nested contract this is
       * `frame.data` (`{event_id, type, data}`); for flat legacy frames it is the
       * outer data object or the frame itself.
       */
      envelope: UnknownRecord | null;

      // The data of the event: one row (an object) or many rows (a list).
      /** The event payload: `data.data` (object or array) for the nested contract. */
      payload: unknown;

      // True when the message used the newer nested shape.
      /** True when the frame used the nested `{channel, data:{type, data}}` envelope. */
      nested: boolean;

      // Optional: the server's own id for this event, when it sent one.
      eventId?: string;

      // Optional: the id this phone gave to its own order when it sent it. When
      // it is present, the event is the server's answer to a command from this phone.
      clientOrderId?: string;
    }>

  // unknown: the message is not a plain object, so it cannot be read.
  | Readonly<{ kind: 'unknown' }>;

// The type words that mean "you are subscribed now". Three spellings are accepted.
const CONTROL_ACK_TYPES = new Set(['subscribed', 'subscribe.ack', 'subscribed.ack']);

// ----------------------------------------------------------------------------
// SECTION 4: READ ONE INCOMING MESSAGE
// Input: one message from the socket, already turned from JSON text into an
// object. Output: one of the five frame kinds above.
// The checks run in this order: not an object (unknown), pong, ack, error.
// Everything else is an event. For an event the reader tries the newer nested
// shape first and the older flat shapes after that.
// ----------------------------------------------------------------------------

/**
 * Classifies one parsed trade-socket JSON frame.
 */
export const parseTradeSocketFrame = (payload: unknown): TradeSocketFrame => {
  // Use the message only when it is a plain object.
  const record = asRecord(payload);

  // Not an object (null, a list, a number, ...): the kind is unknown.
  if (!record) return Object.freeze({ kind: 'unknown' as const });

  // Read the cleaned action word of the message (the pong reply uses it).
  const action = normalizeTradeSocketEventName(record.action);

  // Read the cleaned type word of the message (acks and errors use it).
  const type = normalizeTradeSocketEventName(record.type);

  // Read the channel name. Some servers call this field topic instead.
  const channel = cleanString(record.channel ?? record.topic);

  // The server answered our ping (in the action field or in the type field).
  if (action === 'pong' || type === 'pong') {
    // Report a pong. The service only uses it as proof that the line is alive.
    return Object.freeze({ kind: 'pong' as const });
  }

  // The type word says "you are subscribed".
  if (CONTROL_ACK_TYPES.has(type)) {
    // Report an ack together with the channel it is about.
    return Object.freeze({ kind: 'ack' as const, channel });
  }

  // The server reported an error.
  if (type === 'error') {
    // Report the error kind and the channel it is about ...
    return Object.freeze({
      kind: 'error' as const,
      channel,

      // ... and a readable message: the message field, else the error field,
      // else a default text when both are empty.
      message: cleanString(record.message ?? record.error) || 'Trade socket error',
    });
  }

  // From here on the message is an event. First find the outer data. Servers
  // have used three field names for it: data, payload and result.
  const outerData = record.data ?? record.payload ?? record.result;

  // The outer data as an object (null when it is a list or missing).
  const outerRecord = asRecord(outerData);

  // The event name inside the outer data: its type, event or action field,
  // cleaned. In the newer nested shape the event name lives here.
  const outerEventName = normalizeTradeSocketEventName(
    outerRecord?.type ?? outerRecord?.event ?? outerRecord?.action,
  );

  // Is this the newer nested shape? Yes when all three checks are true:
  const nested = Boolean(
    // there is an outer data object,
    outerRecord &&
    // it carries an event name,
    outerEventName &&
    // and it has its own inner data field (the rows live there).
    Object.prototype.hasOwnProperty.call(outerRecord, 'data'),
  );

  // THE NEWER NESTED SHAPE (contract v3).
  if (nested && outerRecord) {
    // Report an event that is built from the outer data object.
    return Object.freeze({
      // It is an event.
      kind: 'event' as const,

      // The channel from the top level of the message.
      channel,

      // The event name that was found inside the outer data.
      eventName: outerEventName,

      // The outer data is the envelope: it holds the event id, the type and the rows.
      envelope: outerRecord,

      // The rows are the inner data (one object, or a list of objects).
      payload: outerRecord.data,

      // Mark that the nested shape was used.
      nested: true,

      // Add the event id only when the server sent a non-empty one.
      ...(cleanString(outerRecord.event_id) ? { eventId: cleanString(outerRecord.event_id) } : {}),

      // Add the client order id only when the server sent a non-empty one.
      ...(cleanString(outerRecord.client_order_id)
        ? { clientOrderId: cleanString(outerRecord.client_order_id) }
        : {}),
    });
  }

  // THE OLDER FLAT SHAPES. First read the event name from the top level of the
  // message (its event, type or action field).
  // Legacy flat shapes: `{channel, event, data:[rows]}`, `{channel, data:{...row}}`,
  // `{type:'position.update', data:{...}}`, or a bare record.
  const explicitEventName = normalizeTradeSocketEventName(record.event ?? record.type ?? record.action);

  // Choose the event name. Use the top-level name when it is not empty and not
  // just a general word (event, message, update) that says nothing. Otherwise
  // use the name from the outer data, and when that is empty too, keep the
  // top-level name. The top level wins on purpose, as the note below explains.
  // A pending row has its own order `type` (buy_limit, sell_stop, ...).
  // That field must not hide an ORDER_PLACED / ORDER_MODIFIED envelope.
  const eventName = explicitEventName && !['event', 'message', 'update'].includes(explicitEventName)
    ? explicitEventName : outerEventName || explicitEventName;

  // Report an event in the flat shape.
  return Object.freeze({
    // It is an event.
    kind: 'event' as const,

    // The channel from the top level of the message.
    channel,

    // The chosen event name. It can be empty when the message has none.
    eventName,

    // The envelope is the outer data object, or the whole message when there is none.
    envelope: outerRecord ?? record,

    // The data is the outer data (an object or a list), or the whole message.
    payload: outerData ?? record,

    // Mark that the nested shape was not used.
    nested: false,
  });
};

// ----------------------------------------------------------------------------
// SECTION 5: SORT POSITION EVENTS INTO GROUPS
// The service looks at the group, not at the exact event name, to decide what
// it must do: store the row, ask the server for the true list, or load the
// saved history and account summary again.
// ----------------------------------------------------------------------------

// The groups a position event can belong to:
export type PositionEventKind =
  // upsert: the row describes a whole position, so add it or replace the stored one.
  /** A full row for one position (opened/increased/decreased/reversed/modified/swap). */
  | 'upsert'

  // partial_close: part of a position was closed. The row may not tell the size
  // that is left, so the service asks the server for the true list instead.
  /** A partial close: history changes; the row's volume semantics are not guaranteed. */
  | 'partial_close'

  // closed: the whole position is gone.
  /** The position is gone (`position_closed`). */
  | 'closed'

  // bulk_closed: multiple positions were closed together (e.g. Close All / Profitable / Losing from WebTerminal).
  /** Multiple positions were closed in a single bulk-close event (`positions_bulk_closed`). */
  | 'bulk_closed'

  // batch: the data is a list of rows (price and profit updates for many positions).
  /** `position_update`: `data.data` is an array of rows (unversioned hints). */
  | 'batch'

  // snapshot: authoritative full open-positions snapshot (`positions_snapshot`).
  /** Authoritative full open-positions snapshot for the account. */
  | 'snapshot'

  // account: the event is about the whole account, not one position (for example
  // a margin call: a warning that the account has too little money left).
  /** Account-level risk event (e.g. `margin_call`). */
  | 'account'

  // unknown: an event name that is not in the table below.
  | 'unknown';

// A table from each cleaned event name to its group. Frozen, so nobody can change it.
const POSITION_EVENT_KINDS: Readonly<Record<string, PositionEventKind>> = Object.freeze({
  // A new position was opened.
  'position.opened': 'upsert',

  // A position was made bigger.
  'position.increased': 'upsert',

  // A position was made smaller.
  'position.decreased': 'upsert',

  // A position flipped its direction (buy became sell, or sell became buy).
  'position.reversed': 'upsert',

  // The stop loss or the take profit of a position was changed.
  'position.modified': 'upsert',

  // A position was updated (e.g. SL/TP/trailing/swap update on RAM engine).
  'position.updated': 'upsert',

  // A swap (the overnight fee) was charged or paid on a position.
  'swap.applied': 'upsert',

  // Part of a position was closed.
  'position.partial.close': 'partial_close',

  // A whole position was closed (all gateway & binary event aliases).
  'position.closed': 'closed',
  'position.close': 'closed',
  'closed': 'closed',
  'close': 'closed',
  'sl.hit': 'closed',
  'tp.hit': 'closed',
  'sl.triggered': 'closed',
  'tp.triggered': 'closed',
  'stop.out': 'closed',

  // Multiple positions closed in one bulk operation (Close All / Profit / Loss / Symbol).
  'positions.bulk.closed': 'bulk_closed',
  'bulk.closed': 'bulk_closed',

  // Price and profit updates for a list of positions.
  'position.update': 'batch',

  // Authoritative full open-positions snapshot for the account.
  'positions.snapshot': 'snapshot',
  'position.snapshot': 'snapshot',

  // A margin call for the whole account.
  'margin.call': 'account',
});

// Finds the group of one event name. The name is cleaned first, so any
// spelling works. A name that is not in the table answers unknown.
export const classifyPositionEvent = (eventName: string): PositionEventKind =>
  POSITION_EVENT_KINDS[normalizeTradeSocketEventName(eventName)] ?? 'unknown';

// The events after which the trade history (deals and closed positions) is
// different, so the saved history must be loaded again.
/** Events that change the deal/position history and must refresh history caches. */
const HISTORY_CHANGING_EVENTS = new Set([
  // A whole position was closed, or a part of it.
  'position.closed',
  'position.close',
  'closed',
  'close',
  'sl.hit',
  'tp.hit',
  'sl.triggered',
  'tp.triggered',
  'stop.out',
  'positions.bulk.closed',
  'bulk.closed',
  'position.partial.close',

  // A position was made smaller, or it flipped direction (both close some volume).
  'position.decreased',
  'position.reversed',

  // A position was made bigger, or a new one was opened (both add an entry deal).
  'position.increased',
  'position.opened',
]);

// Answers: does this event change the trade history? The name is cleaned first.
export const isHistoryChangingPositionEvent = (eventName: string): boolean =>
  HISTORY_CHANGING_EVENTS.has(normalizeTradeSocketEventName(eventName));

// The history events that only ADD volume. Nothing was closed, so only the
// list of deals needs a refresh, not the list of closed positions. That second
// list is expensive: the server loads it with many requests and writes a line
// in the account journal for each request.
/**
 * History-changing events that only add an entry deal. No volume leaves a
 * position, so the closed-position history cannot have changed and only the
 * deal caches need a refresh. Every other event keeps the full refresh.
 */
const ENTRY_ONLY_POSITION_EVENTS = new Set([
  // A new position was opened, or an existing one was made bigger.
  'position.opened',
  'position.increased',
]);

// Answers: does this event only add volume? The name is cleaned first.
export const isEntryOnlyPositionEvent = (eventName: string): boolean =>
  ENTRY_ONLY_POSITION_EVENTS.has(normalizeTradeSocketEventName(eventName));

// The events after which the account summary (balance, margin, orders) is
// different, so the saved summary must be loaded again.
/** Events that change balance/margin/order state and must refresh account summaries. */
const ACCOUNT_CHANGING_EVENTS = new Set([
  // Every history event above also changes the account.
  ...HISTORY_CHANGING_EVENTS,

  // A swap (the overnight fee) changes the balance.
  'swap.applied',

  // A margin call is about the money of the account.
  'margin.call',
]);

// Answers: does this event change the account summary? The name is cleaned first.
export const isAccountChangingPositionEvent = (eventName: string): boolean =>
  ACCOUNT_CHANGING_EVENTS.has(normalizeTradeSocketEventName(eventName));

// ----------------------------------------------------------------------------
// SECTION 6: WHY WAS A POSITION CLOSED? AND IS IT A METRICS EVENT?
// ----------------------------------------------------------------------------

// The reasons the server can give when a position closes:
export const POSITION_CLOSE_REASONS = [
  // the stop loss price was reached,
  'sl',

  // the take profit price was reached,
  'tp',

  // stop out: the server closed it because the account had too little margin,
  'stop_out',

  // netting close: a trade in the other direction closed it (netting accounts),
  'netting_close',

  // netting reverse: a bigger trade in the other direction closed it and
  // opened a position in the other direction.
  'netting_reverse',
] as const;

// One of the five reasons above, as a type.
export type PositionCloseReason = (typeof POSITION_CLOSE_REASONS)[number];

// Reads why a position was closed, from the row of a closed position.
/** Reads `close_reason` from a `position_closed` row; unknown values return null. */
export const readPositionCloseReason = (row: unknown): PositionCloseReason | null => {
  // Use the row only when it is a plain object.
  const record = asRecord(row);

  // Not an object: there is no reason to read.
  if (!record) return null;

  // Read the reason (servers use two field names for it) as a clean text ...
  const raw = cleanString(record.close_reason ?? record.closeReason)

    // ... make every letter lower case ...
    .toLowerCase()

    // ... and turn every run of dots, spaces or dashes into one underscore, so
    // all spellings of "stop out" end up the same.
    .replace(/[.\s-]+/g, '_');

  // Answer the reason only when it is one of the five known reasons.
  return (POSITION_CLOSE_REASONS as readonly string[]).includes(raw)

    // Known: answer it.
    ? (raw as PositionCloseReason)

    // Unknown (for example a manual close): answer null.
    : null;
};

// Answers: is this an event with new account numbers (a metrics event)?
export const isMetricsEventName = (eventName: string): boolean => {
  // Clean the name first.
  const normalized = normalizeTradeSocketEventName(eventName);

  // Yes for the metrics update event, and for every name that starts with
  // the word metrics.
  return normalized === 'metrics.update' || normalized.startsWith('metrics');
};

// ----------------------------------------------------------------------------
// SECTION 7: WHEN MUST THE SOCKET BE CLOSED AND OPENED AGAIN?
// The server checks the login token only once, when the socket opens. So
// after every token refresh the socket must be reopened with the new token.
// ----------------------------------------------------------------------------

/**
 * Decides whether an active-session event must cycle the trade socket. The
 * server authenticates `/ws/v2` only at upgrade time and never re-checks the
 * token, so every credential rotation (token refresh) must close and reopen
 * the socket with the new access token.
 */
export const shouldCycleTradeSocketForSessionEvent = (
  // The event from the active session store: its type, and the session it is about.
  event: Readonly<{ type: string; activeSession?: unknown }>,

  // True while the app wants the trade socket to be open (its data is needed).
  socketDemandActive: boolean,
): boolean => Boolean(
  // The answer is yes only when all three checks are true:
  // the app wants the socket to be open,
  socketDemandActive &&
  // the event says that the login token was just replaced by a new one,
  event.type === 'credentials_updated' &&
  // and there is an active session to open the socket for.
  event.activeSession,
);

// ----------------------------------------------------------------------------
// SECTION 8: CLOSE & BULK-CLOSE PAYLOAD EXTRACTORS (CROSS-DEVICE SYNC)
// Matches the gateway / WebTerminal close frame shapes (NATS, /ws/v2, and
// binary 0x3A trade events) so closes from WebTerminal remove mobile rows in 0ms.
// ----------------------------------------------------------------------------

const normalizePositiveTicketDigits = (value: unknown): string | null => {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }

  const trimmed = String(value).trim();
  if (!/^\d+$/.test(trimmed) || !/[1-9]/.test(trimmed)) {
    return null;
  }

  return trimmed;
};

/**
 * Extracts a canonical positive numeric ticket string from any gateway close
 * payload shape (`ticket`, `position_ticket`, `position_id`, `closed_ticket`,
 * `id`, or `*_text` string variants).
 */
export const extractPositionCloseTicket = (row: unknown): string | null => {
  const record = asRecord(row);
  if (!record) return null;

  const candidates = [
    record.ticket,
    record.position_ticket,
    record.position_id,
    record.closed_ticket,
    record.ticket_text,
    record.position_ticket_text,
    record.position_id_text,
    record.id,
  ];

  for (const candidate of candidates) {
    const normalized = normalizePositiveTicketDigits(candidate);
    if (normalized) return normalized;
  }

  return null;
};

export interface ExtractedBulkClosedEvent {
  readonly closedTickets: readonly string[];
  readonly filterType: string;
  readonly symbol: string;
}

/**
 * Extracts a `positions_bulk_closed` / `bulk_closed` payload emitted when a
 * trader runs Close All / Close Profitable / Close Losing / Close Symbol on
 * WebTerminal or another device.
 */
export const extractBulkClosedEvent = (
  record: Record<string, unknown>,
  eventName: string,
): ExtractedBulkClosedEvent | null => {
  const inner = asRecord(record.data) ?? asRecord(record.payload) ?? record;
  const normalizedEvent = normalizeTradeSocketEventName(
    eventName ||
      inner.event ||
      inner.type ||
      inner.action ||
      record.event ||
      record.type ||
      record.action,
  );
  const hasExplicitBulkField =
    Array.isArray(inner.closed_tickets) ||
    Array.isArray(inner.closedTickets) ||
    Array.isArray(record.closed_tickets) ||
    Array.isArray(record.closedTickets);

  if (classifyPositionEvent(normalizedEvent) !== 'bulk_closed' && !hasExplicitBulkField) {
    return null;
  }

  const rawTickets = Array.isArray(inner.closed_tickets)
    ? inner.closed_tickets
    : Array.isArray(inner.closedTickets)
      ? inner.closedTickets
      : Array.isArray(record.closed_tickets)
        ? record.closed_tickets
        : Array.isArray(record.closedTickets)
          ? record.closedTickets
          : [];

  const seen = new Set<string>();
  const closedTickets: string[] = [];
  for (const raw of rawTickets) {
    const normalized = normalizePositiveTicketDigits(raw);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      closedTickets.push(normalized);
    }
  }

  const filterType = cleanString(
    inner.filter_type ?? inner.filterType ?? record.filter_type ?? record.filterType,
  ).toLowerCase();
  const symbol = cleanString(inner.symbol ?? record.symbol).toUpperCase();

  return Object.freeze({
    closedTickets,
    filterType,
    symbol,
  });
};

// ----------------------------------------------------------------------------
// SECTION 9: CROSS-DEVICE CHART DRAWINGS EVENT EXTRACTOR (`drawings.<login>`)
// ----------------------------------------------------------------------------

export type ExtractedChartDrawingRealtimeEvent = Readonly<{
  kind: 'updated' | 'cleared';
  symbol: string;
  revision?: number;
  originClientId?: string;
  refetchRequired: boolean;
  hasDrawings: boolean;
  drawings: PersistedChartDrawing[];
  hasDrawingsHidden: boolean;
  drawingsHidden?: boolean;
}>;

const DRAWING_UPDATED_EVENT_NAMES = new Set([
  'drawing.updated',
  'drawings.updated',
  'chart.drawing.updated',
  'chart.drawings.updated',
]);

const DRAWING_CLEARED_EVENT_NAMES = new Set([
  'drawings.cleared',
  'drawing.cleared',
  'chart.drawings.cleared',
  'chart.drawing.cleared',
]);

/**
 * Extracts a cross-device chart drawing realtime event from a parsed `/ws/v2`
 * `drawings.<account_login>` frame (supporting both nested contract v3 and flat shapes).
 */
export const extractChartDrawingRealtimeEvent = (
  frame: Extract<TradeSocketFrame, { kind: 'event' }>,
): ExtractedChartDrawingRealtimeEvent | null => {
  const normalizedChannel = cleanString(frame.channel).toLowerCase();
  const normalizedEvent = normalizeTradeSocketEventName(frame.eventName);
  const isDrawingChannel = normalizedChannel.startsWith('drawings.');

  let kind: 'updated' | 'cleared' | null = null;
  if (DRAWING_CLEARED_EVENT_NAMES.has(normalizedEvent)) {
    kind = 'cleared';
  } else if (DRAWING_UPDATED_EVENT_NAMES.has(normalizedEvent)) {
    kind = 'updated';
  } else if (isDrawingChannel) {
    if (normalizedEvent.includes('clear')) {
      kind = 'cleared';
    } else if (
      normalizedEvent === '' ||
      normalizedEvent === 'update' ||
      normalizedEvent === 'changed' ||
      normalizedEvent.includes('drawing')
    ) {
      kind = 'updated';
    }
  }

  if (!kind) {
    return null;
  }

  const payloadRecord = asRecord(frame.payload);
  const envelopeRecord = asRecord(frame.envelope);
  const primary = payloadRecord ?? envelopeRecord ?? {};

  const symbol = normalizeServerDrawingSymbol(
    cleanString(primary.symbol ?? envelopeRecord?.symbol),
  );
  if (!symbol) {
    return null;
  }

  const parsedEnvelope = parseServerChartDrawingsEnvelope(
    payloadRecord ? { ...envelopeRecord, ...payloadRecord } : (envelopeRecord ?? {}),
    symbol,
  );

  const originClientId = cleanString(
    primary.origin_client_id ??
      primary.originClientId ??
      primary.client_id ??
      primary.clientId ??
      envelopeRecord?.origin_client_id ??
      envelopeRecord?.originClientId ??
      envelopeRecord?.client_id ??
      envelopeRecord?.clientId,
  );

  const refetchRequired =
    primary.refetch_required === true ||
    primary.refetchRequired === true ||
    envelopeRecord?.refetch_required === true ||
    envelopeRecord?.refetchRequired === true;

  return Object.freeze({
    kind,
    symbol,
    ...(parsedEnvelope.hasRevision ? { revision: parsedEnvelope.revision } : {}),
    ...(originClientId ? { originClientId } : {}),
    refetchRequired,
    hasDrawings: parsedEnvelope.hasDrawings,
    drawings: parsedEnvelope.drawings,
    hasDrawingsHidden: parsedEnvelope.hasDrawingsHidden,
    ...(parsedEnvelope.hasDrawingsHidden ? { drawingsHidden: parsedEnvelope.drawingsHidden } : {}),
  });
};
