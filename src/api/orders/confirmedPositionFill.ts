// =================================================================================================
// FILE: confirmedPositionFill.ts
//
// WHAT THIS FILE DOES (in simple words)
// When the app sends a market order, the server answers with a "fill receipt". This file checks
// that receipt. If the receipt clearly says "a NEW position was opened" and it has every important
// value (ticket, price, volume, side, symbol), the receipt is turned into a position row that the
// app can show on the screen at once.
//
// If anything is missing or looks wrong, the function returns null. Null means: "do not show
// anything yet, wait for the real positions list from the server".
//
// WORDS USED IN THIS FILE
//   - ticket: the ID number the broker gives to a position.
//   - fill: the order was executed (the trade really happened).
//   - netting account: an account where a new trade is merged into an existing position, so one
//     fill does not describe the whole position.
//
// USED BY: placeMarketOrder.ts (right after a successful order).
// =================================================================================================

// Input "response": the raw answer from the server (its type is not known yet, so it is checked
// step by step).
// Input "now": the current time in milliseconds. Tests can pass a fixed time here.
// Output: a position row (a plain object) when the fill is confirmed, otherwise null.
/** A fill receipt is not always a complete position (especially on netting accounts). */
export function confirmedPositionFill(response: unknown, now = Date.now()): Record<string, unknown> | null {
  // Safety check: the answer must be a real object. If it is empty, not an object, or a list, stop
  // and return null.
  if (!response || typeof response !== 'object' || Array.isArray(response)) return null;
  // Treat the answer as a simple "field name -> value" object so its fields can be read.
  const row = response as Record<string, unknown>;
  // Read the position ticket. Use "position_ticket" first. If it is missing, use the older field
  // "ticket".
  const rawTicket = row.position_ticket ?? row.ticket;
  // Clean the ticket. A text ticket is accepted only when it has digits only and is not all zeros.
  // A number ticket is accepted only when it is a safe whole number above 0 (it is then turned into
  // text). Anything else becomes null.
  const ticket = typeof rawTicket === 'string' && /^\d+$/.test(rawTicket) && !/^0+$/.test(rawTicket)
    ? rawTicket : typeof rawTicket === 'number' && Number.isSafeInteger(rawTicket) && rawTicket > 0 ? String(rawTicket) : null;
  // Read the status (for example "filled") in lower-case letters. A missing status becomes empty
  // text.
  const status = String(row.status ?? '').toLowerCase();
  // Read the action (for example "opened") in lower-case letters. A missing action becomes empty
  // text.
  const action = String(row.action ?? '').toLowerCase();
  // Find the open price. Use "price_open" first. The plain "price" field is trusted only when the
  // action says the position was opened.
  const price = Number(row.price_open ?? (['opened', 'open'].includes(action) ? row.price : undefined));
  // Read the traded volume (the size in lots). Use "opened_volume" first, then "volume".
  // Never infer the weighted entry or remaining netted volume from a last fill.
  const volume = Number(row.opened_volume ?? row.volume);
  // Final check. Return null (show nothing) when ANY of these is true:
  //   - there is no valid ticket
  //   - the status is not "filled" or "partial"
  //   - the action is not "opened" or "open"
  //   - the price is not a real number above 0
  //   - the volume is not a real number above 0
  //   - the side is not "buy" or "sell"
  //   - the symbol is missing or empty
  if (!ticket || !['filled', 'partial'].includes(status) || !['opened', 'open'].includes(action)
    || !Number.isFinite(price) || price <= 0 || !Number.isFinite(volume) || volume <= 0
    || (row.side !== 'buy' && row.side !== 'sell') || typeof row.symbol !== 'string' || !row.symbol.trim()) return null;
  // Everything is valid, so build the position row:
  //   - keep all fields of the receipt
  //   - use the cleaned ticket, volume and open price
  //   - if there is no current price yet, use the open price
  //   - "clientCreatedAt" = when the app made this row (milliseconds)
  //   - "time_create" = the open time in seconds, taken from the first time field that exists
  return { ...row, ticket, volume, price_open: price, price_current: row.price_current ?? price,
    clientCreatedAt: now, time_create: row.time_create ?? row.open_time ?? row.time ?? Math.floor(now / 1000) };
}
