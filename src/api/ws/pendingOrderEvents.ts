/**
 * ============================================================================
 * FILE: pendingOrderEvents.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   A "pending order" is an order that waits until the market reaches a
 *   chosen price (for example a buy limit or a sell stop). While it waits,
 *   the server tells the app through the trade WebSocket what happens to it:
 *   it was placed, changed, cancelled, expired, or filled (executed).
 *
 *   This file has two small helpers:
 *     1. The first reads the event name (and the status text) of a message
 *        and answers with one of five clear words:
 *        placed, modified, cancelled, expired, filled.
 *     2. The second builds the short text that the user sees as a
 *        notification when a pending order was filled or has expired.
 *
 * WHY WE NEED IT
 *   Servers do not always use the same words. The same event can arrive in
 *   upper case or lower case, with underscores or with dots, with the word
 *   "pending" in front or not, and with British or American spelling of
 *   cancelled. The rest of the app should not care about that. It only wants
 *   one clear answer.
 *
 * WHO USES THIS FILE
 *   - BrokerRealtimeService (the trading socket). For every order message it
 *     calls the first helper, then updates the list of pending orders, and
 *     uses the second helper to show the notification.
 *
 * HOW IT WORKS (step by step)
 *   1. Clean the event name: lower case, underscores and dashes become dots.
 *   2. If the name says directly what happened, use that.
 *   3. If the name only says "something was updated", read the status text.
 *   4. If nothing fits, answer null. That means: not a pending order event.
 *
 * IMPORTANT
 *   These are pure functions. They do not touch the socket, the screen or
 *   any saved state. Text goes in, an answer comes out.
 *
 * WORDS YOU WILL SEE
 *   - pending order : an order that waits for its price; not yet a position.
 *   - filled        : the order was executed and became a real position.
 *   - triggered     : another word the server uses for filled.
 *   - expired       : the time of the order ran out before the price came.
 *   - ticket        : the number that identifies one order.
 *   - status        : a text inside the order data that says its state.
 *   - pattern       : a text rule used to test if a text has a certain shape
 *                     (the code between two slashes is such a pattern).
 */

// ----------------------------------------------------------------------------
// SECTION 1: THE FIVE POSSIBLE ANSWERS
// ----------------------------------------------------------------------------

// Everything that can happen to a pending order, as five fixed words.
export type PendingOrderEventKind = 'placed' | 'modified' | 'cancelled' | 'expired' | 'filled';

// ----------------------------------------------------------------------------
// SECTION 2: WORK OUT WHAT HAPPENED TO THE ORDER
// Input 1: the event name taken from the socket message.
// Input 2 (optional): the status text found inside the order data. The
//          caller passes it only for messages that are about orders.
// Output: one of the five words above, or null when the message is not a
//         pending order event.
// ----------------------------------------------------------------------------

export function pendingOrderEventKind(value: string, statusValue?: unknown): PendingOrderEventKind | null {
  // Clean the event name: make it lower case and turn every run of
  // underscores or dashes into one dot. Now all spellings look the same.
  const event = value.toLowerCase().replace(/[_-]+/g, '.');

  // Test the clean name against both legacy `order.<state>` / `pending.order.<state>`
  // and live gateway `pending.<state>` (`pending_created`, `pending_placed`, `pending_modified`,
  // `pending_cancelled`, `pending_filled`, `pending_expired`, `pending_cancel_already_executed`).
  const match = /^(?:pending\.(?:order\.)?|order\.)(created|placed|modified|cancelled|canceled|triggered|expired|filled|cancel\.already\.executed)$/.exec(event);

  // The name told us directly what happened.
  if (match) {
    const verb = match[1];
    // `pending_created` maps to `'placed'`.
    if (verb === 'created') return 'placed';

    // The American spelling with one L becomes our spelling with two L.
    if (verb === 'canceled') return 'cancelled';

    // `triggered` and `cancel.already.executed` mean the pending order filled before cancel.
    if (verb === 'triggered' || verb === 'cancel.already.executed') return 'filled';

    // Every other word is already one of our five answers. Return it as it is.
    return verb as PendingOrderEventKind;
  }

  // The name did not say it directly. Go on only when the name is a general
  // "updated" event, or when the caller gave a status text that we can read.
  if (/^(?:pending\.updated|order\.updated|orders\.updated)$/.test(event) || typeof statusValue === 'string') {
    // Clean the status the same way as the event name. A missing status
    // becomes an empty text, which matches none of the checks below.
    const status = String(statusValue ?? '').trim().toLowerCase().replace(/[_-]+/g, '.');

    // Cancelled (both spellings) or deleted: the order was taken away.
    if (status === 'cancelled' || status === 'canceled' || status === 'deleted') return 'cancelled';

    // Triggered or filled: the order was executed.
    if (status === 'triggered' || status === 'filled') return 'filled';

    // Expired: the time of the order ran out.
    if (status === 'expired') return 'expired';

    // Modified: the price, stop loss, take profit or expiry was changed.
    if (status === 'modified') return 'modified';

    // Placed or still pending: the order exists and is waiting.
    if (status === 'placed' || status === 'pending') return 'placed';
  }

  // Nothing matched. This message is not about a pending order.
  return null;
}

// ----------------------------------------------------------------------------
// SECTION 3: BUILD THE NOTIFICATION TEXT FOR THE USER
// Only two things produce a notification: the order expired, or the order
// was filled. For placed, modified and cancelled the answer is null, which
// means "show nothing".
// Inputs: what happened, the ticket number of the order, and the order data.
// ----------------------------------------------------------------------------

export function pendingEventNotification(
  kind: PendingOrderEventKind, ticket: number, order: Record<string, unknown>,
): string | null {
  // An expired order gets a short fixed text with its ticket number.
  if (kind === 'expired') return `Pending order #${ticket} expired`;

  // Everything else that is not a fill gets no notification.
  if (kind !== 'filled') return null;

  // From here on the order was filled. Work out the direction to show:
  // read the side (or the order type when there is no side) in upper case.
  // When that text starts with SELL it is a sell. Otherwise it is shown as a buy.
  const side = String(order.side ?? order.type ?? '').toUpperCase().startsWith('SELL') ? 'SELL' : 'BUY';

  // Choose the price to show: the real fill price when the server sent one
  // (two possible field names), otherwise the price of the order itself.
  const price = order.fill_price ?? order.price_fill ?? order.price;

  // Build the final text: ticket, direction, volume and symbol. A missing
  // volume or symbol is left empty. The price part at the end is added only
  // when a price is known.
  return `Order #${ticket} filled: ${side} ${order.volume ?? ''} ${order.symbol ?? ''}${price != null ? ` @ ${price}` : ''}`;
}
