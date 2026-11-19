// =================================================================================================
// FILE: executionEvidence.ts
//
// WHAT THIS FILE DOES (in simple words)
// It decides if a server answer is real proof ("evidence") that a market order was executed.
//
// WHY IT IS NEEDED
// A successful request only means "the server received the order". It does NOT mean the trade
// happened. The app must never show "trade confirmed" too early. A trade is confirmed only when the
// answer has BOTH:
//   1. the broker's position ticket (the ID of the open trade), and
//   2. the real fill price (the price the trade was executed at),
// and the status does not say "rejected" or "still waiting".
//
// USED BY: the screens that show the trade result (confirmed, or "confirmation pending").
// =================================================================================================

// The result shape returned by this file.
export type BrokerExecutionEvidence = Readonly<{
  // The broker's position ticket (ID). Present only when the answer had a valid one.
  ticket?: number | string;

  // The real price the trade was filled at. Present only when the answer had one.
  executionPrice?: number;

  // true only when there is enough proof that the trade really happened.
  confirmed: boolean;
}>;

// Small helper: turn any value into a number, but accept only a real number above 0. Otherwise
// return undefined, which means "no value".
const toPositiveFiniteNumber = (value: unknown): number | undefined => {
  // If the value is already a number, use it. If not (for example the text "1.25"), try to convert
  // it.
  const numeric = typeof value === 'number' ? value : Number(value);

  // Reject "not a number", infinity, zero and negative numbers.
  return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined;
};

// MAIN FUNCTION
// Input: the raw server answer (type not known yet).
// Output: the ticket and fill price that were found, plus the yes/no "confirmed" flag.
/**
 * A successful HTTP response only proves that the request was accepted by the
 * API. Market execution is confirmed only when the broker returns both its
 * ticket and the actual fill price.
 */
export function resolveBrokerExecutionEvidence(response: unknown): BrokerExecutionEvidence {
  // Make sure there is a plain object to read from:
  const data = response && typeof response === 'object' && !Array.isArray(response)

    // When the answer is a real non-array object, read its fields as a record.
    ? response as Record<string, unknown>

    // Otherwise use an empty object so the field reads below are safe.
    : {};

  // Read the position ticket. Use "position_ticket" first, then the older "ticket" field. The
  // order's own ticket is never used here, because an order ID is not a position ID.
  const rawTicket = data.position_ticket ?? data.ticket;

  // Clean the ticket:
  const ticket =
    // Case 1: text is accepted only when it is digits only and not all zeros (after trimming spaces).
    typeof rawTicket === 'string' && /^\d+$/.test(rawTicket.trim()) && !/^0+$/.test(rawTicket.trim())

      // Keep the trimmed digit string so large 64-bit tickets never lose precision.
      ? rawTicket.trim()

      // Case 2: a number is accepted only when it is a safe whole number above 0.
      : typeof rawTicket === 'number' && Number.isSafeInteger(rawTicket) && rawTicket > 0

        // Keep the valid integer ticket; anything else becomes undefined ("no ticket").
        ? rawTicket
        : undefined;

  // Read the fill price. Use "price" first, then "price_open". It must be a real number above 0.
  const executionPrice = toPositiveFiniteNumber(data.price ?? data.price_open);

  // Read the status text in lower-case letters without extra spaces. A missing status becomes empty
  // text.
  const status = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';

  // true when the server clearly says the order failed.
  const explicitlyRejected = ['rejected', 'failed', 'error'].includes(status);

  // true when the server only says the order was received and is still waiting (not executed yet).
  const awaitingExecution = ['accepted', 'pending', 'queued', 'submitted', 'new', 'placed'].includes(status);

  // Build the result.
  return {
    // Add the ticket only when there is one.
    ...(ticket !== undefined ? { ticket } : {}),

    // Add the price only when there is one.
    ...(executionPrice !== undefined ? { executionPrice } : {}),

    // Confirmed needs ALL of these: not rejected, not still waiting, a valid ticket, and a valid
    // fill price.
    confirmed: !explicitlyRejected && !awaitingExecution && ticket !== undefined && executionPrice !== undefined,
  };
}
