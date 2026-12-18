// =================================================================================================
// FILE: marketPositionReconciliation.ts
//
// WHAT THIS FILE DOES (in simple words)
// After a market order, the list of open positions on the screen must match the broker's real list.
// The broker's real list is called the "ledger". Making the screen agree with the ledger is called
// "reconciliation".
//
// THE PROBLEM
// The first read right after an order can be too early. The server may still send the OLD list (for
// example the new position is not in it yet). If the app trusted that list, a new trade would
// disappear from the screen, or a closed trade would come back.
//
// THE SOLUTION IN THIS FILE
// Read the positions list again and again (up to 10 times, 400 ms apart). Accept a list only when
// it agrees with what the order answers said. If no list ever agrees, the screen is left as it is.
//
// WORDS USED IN THIS FILE
//   - evidence: the server answers of the orders. null means the result of an order is unknown.
//   - converged: the list that was read agrees with the evidence.
//   - commit: save the list into the app, so the screens show it.
//   - stale: the user left this account session; nothing may be saved.
//   - netting: the broker merges the trades of one symbol into one position. A trade can then make
//     a position bigger, smaller, or turn it around, instead of opening a new one.
//
// USED BY: placeMarketOrder.ts (through the reconciliation coordinator).
// =================================================================================================

// The type of one open position.
import type { Position } from '../positions';

// The type of the server answer after a market order.
import type { PlaceOrderResponse } from './types';

// How many times the positions list is read at most.
export const MARKET_POSITION_RECONCILIATION_ATTEMPTS = 10;

// How long to wait between two reads, in milliseconds.
export const MARKET_POSITION_RECONCILIATION_DELAY_MS = 400;

// The three possible results:
//   - "committed": a list was accepted and saved.
//   - "stale": the user left this account session, nothing was saved.
//   - "unresolved": no list ever agreed with the evidence, nothing was saved.
type ReconciliationResult = 'committed' | 'stale' | 'unresolved';

// The evidence can be: one order answer, null (result unknown), or a list of answers (many orders
// at once).
type MarketPositionReconciliationEvidence =
  | PlaceOrderResponse
  | null
  | readonly (PlaceOrderResponse | null)[];

// Helper: is the evidence a list of answers?
const isReconciliationEvidenceBatch = (
  evidence: MarketPositionReconciliationEvidence,
): evidence is readonly (PlaceOrderResponse | null)[] => Array.isArray(evidence);

// The helpers the caller must give. They are passed in, so tests can use fake ones.
type MarketPositionReconciliationDependencies = {
  // Reads the positions list from the server.
  readPositions: () => Promise<Position[]>;

  // Saves an accepted list into the app.
  commitPositions: (positions: Position[]) => void;

  // Returns true while the account session is still the active one.
  isOwnerCurrent: () => boolean;

  // Optional: a custom "wait" function (tests use one that does not really wait).
  wait?: (delayMs: number) => Promise<void>;

  // Optional: a different number of reads.
  maxAttempts?: number;

  // Optional: a different waiting time.
  retryDelayMs?: number;
};

// The default "wait": a promise that finishes after the given number of milliseconds.
const waitFor = (delayMs: number) => new Promise<void>((resolve) => {
  setTimeout(resolve, delayMs);
});

// Turns a ticket into clean text, or into null when it is not valid.
const toTicketKey = (value: unknown): string | null => {
  // Text is valid when it is digits only and not all zeros (spaces around it are removed).
  if (typeof value === 'string' && /^\d+$/.test(value.trim()) && !/^0+$/.test(value.trim())) return value.trim();

  // A number is valid when it is a safe whole number above 0.
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : null;
};

// Reads the position ticket from an order answer: "position_ticket" first, then the older "ticket"
// field.
const getResponseTicket = (response: PlaceOrderResponse | null): string | null =>
  toTicketKey(response?.position_ticket ?? response?.ticket);

// Reads the ticket from a position row. Different servers call it "ticket", "position_ticket" or
// "id".
const getPositionRecordTicket = (position: Position): string | null => {
  const raw = position as unknown as Record<string, unknown>;
  return toTicketKey(position.ticket ?? raw.position_ticket ?? raw.id);
};

// Is there a position with this ticket in the list?
const candidateContainsTicket = (positions: Position[], ticket: string): boolean =>
  positions.some((position) => getPositionRecordTicket(position) === ticket);

// Reads the action of an order answer in lower-case ("opened", "closed", "increased" and so on). A
// missing action is empty text.
const getResponseAction = (response: PlaceOrderResponse | null): string =>
  typeof response?.action === 'string' ? response.action.trim().toLowerCase() : '';

// Did the server say that the order failed?
const responseWasRejected = (response: PlaceOrderResponse | null): boolean => {
  const status = typeof response?.status === 'string' ? response.status.trim().toLowerCase() : '';
  return ['rejected', 'failed', 'error'].includes(status);
};

// Decides if extra care is needed. It returns true when the evidence is not fully clear. In that
// case one matching list is not enough: two reads in a row must show the same list (see the
// "fingerprint" below).
const requiresStableLedgerEvidence = (
  evidence: MarketPositionReconciliationEvidence,
): boolean => {
  // Always work with a list of answers.
  const responses = isReconciliationEvidenceBatch(evidence) ? evidence : [evidence];

  // The tickets already seen in this list.
  const seenTickets = new Set<string>();

  // The evidence is "not fully clear" when ANY answer has one of these three problems:
  return responses.some((response) => {
    const ticket = getResponseTicket(response);

    // Problem 1: the answer is missing, has no valid ticket, or was rejected.
    if (!response || !ticket || responseWasRejected(response)) return true;

    const action = getResponseAction(response);

    // Problem 2: the action is not a simple open or close (for example a netting change).
    if (!['opened', 'open', 'closed'].includes(action)) return true;

    // Problem 3: the same ticket appears twice.
    if (seenTickets.has(ticket)) return true;
    seenTickets.add(ticket);

    // This answer is clear.
    return false;
  });
};

// Builds a "fingerprint" text of the positions list. Two lists with the same positions give the
// same fingerprint. Prices and profit are left out on purpose, because they change with every
// market tick.
/**
 * Ignore tick-driven price/P&L fields. This key tracks only the broker ledger
 * shape that market mutations can change, so consecutive reads can prove a
 * rapid netting burst has stopped changing before it replaces visible state.
 */
const createPositionLedgerStabilityKey = (positions: Position[]): string =>
  // Precompute each row's serialized tuple once in O(N) before sorting so the comparator
  // never calls `JSON.stringify` or `localeCompare` O(N log N) times.
  JSON.stringify(
    positions
      .map((position) => JSON.stringify([
        // Canonical position ticket key.
        getPositionRecordTicket(position),

        // Trading account login number.
        position.account_login,

        // Uppercase trimmed symbol name.
        String(position.symbol ?? '').trim().toUpperCase(),

        // Trade direction ("buy" or "sell").
        position.side,

        // Open volume in lots.
        position.volume,

        // Entry open price.
        position.price_open,

        // Stop Loss price (or null when unset).
        position.price_sl ?? null,

        // Take Profit price (or null when unset).
        position.price_tp ?? null,

        // Position creation timestamp.
        position.time_create,
      ]))
      .sort(),
  );

// Shrinks many answers to what really must be checked: only the newest answer per ticket, plus one
// null when something is unknown.
const compactMarketPositionReconciliationEvidence = (
  evidence: readonly (PlaceOrderResponse | null)[],
): readonly (PlaceOrderResponse | null)[] => {
  // Map: ticket -> the newest answer for that ticket.
  const latestByTicket = new Map<string, PlaceOrderResponse>();

  // Map: ticket -> should the position be in the list (true) or be gone (false)?
  const expectedPresenceByTicket = new Map<string, boolean>();

  // The tickets whose answers disagree with each other.
  const conflictingTickets = new Set<string>();

  // Becomes true when at least one result is unknown.
  let hasUnknownOutcome = false;

  // Look at every answer.
  evidence.forEach((response) => {
    const ticket = getResponseTicket(response);

    // A missing answer, no ticket, or a rejected order: the result is unknown.
    if (!response || !ticket || responseWasRejected(response)) {
      hasUnknownOutcome = true;
      return;
    }

    // After "closed" the position should be gone. After any other action it should be in the list.
    const expectedPresence = getResponseAction(response) !== 'closed';

    // What an earlier answer said about this same ticket.
    const previousExpectedPresence = expectedPresenceByTicket.get(ticket);

    // Two answers disagree about the same ticket: one says it exists, the other says it is gone.
    if (
      previousExpectedPresence !== undefined &&
      previousExpectedPresence !== expectedPresence
    ) {
      // Concurrent opposite-side netting requests have no guaranteed broker
      // completion order. Fall back to the conservative second-read backstop
      // instead of guessing final presence from frontend dispatch order.
      // Remember the conflict, take the ticket off the check list and treat the result as unknown.
      conflictingTickets.add(ticket);
      latestByTicket.delete(ticket);
      hasUnknownOutcome = true;

      return;
    }

    // A ticket with a conflict stays ignored.
    if (conflictingTickets.has(ticket)) return;

    // Save what is expected for this ticket...
    expectedPresenceByTicket.set(ticket, expectedPresence);

    // ...and keep this answer as the newest one.
    latestByTicket.set(ticket, response);
  });

  // The result: the newest answer of every ticket, plus one null when anything was unknown. The
  // list is frozen, so nobody can change it.
  return Object.freeze([
    ...latestByTicket.values(),
    ...(hasUnknownOutcome ? [null] : []),
  ]);
};

// -------------------------------------------------------------------------------------------------
// Does one list agree with ONE order answer?
// -------------------------------------------------------------------------------------------------
// Returns true when the positions list that was just read agrees with the order answer. "attempt"
// is the number of the read; the first read is 0.
/**
 * A broker's first ledger read can arrive before its accepted market mutation.
 * Keep that candidate off-screen until it agrees with the execution ticket.
 */
export function hasMarketPositionReconciliationConverged(
  response: PlaceOrderResponse | null,
  positions: Position[],
  attempt: number,
): boolean {
  // The position ticket named in the answer.
  const ticket = getResponseTicket(response);

  // No ticket, or a rejected order: there is nothing to compare with. Accept only from the second
  // read on.
  if (!ticket || responseWasRejected(response)) {
    // For an unknown transport outcome there is no safe ticket assertion. A
    // second full read is the minimum backstop before replacing the ledger.
    return attempt >= 1;
  }

  // What the order did.
  const action = getResponseAction(response);

  // Is that ticket in the list that was read?
  const ticketPresent = candidateContainsTicket(positions, ticket);

  // Position closed: the list agrees when the ticket is gone.
  if (action === 'closed') {
    return !ticketPresent;
  }

  // Position opened: the list agrees when the ticket is there.
  if (action === 'opened' || action === 'open') {
    return ticketPresent;
  }

  // Position made bigger, smaller or turned around (netting): the ticket must be there AND it must
  // be at least the second read, because the ticket was already there before the order.
  if (['increased', 'decreased', 'reversed'].includes(action)) {
    return ticketPresent && attempt >= 1;
  }

  // Unknown action: use the same careful rule.
  // An empty/unknown action can represent netting on older gateways. Require
  // both ticket presence and a second read so an already-open ticket does not
  // make the pre-commit candidate look converged.
  return ticketPresent && attempt >= 1;
}

// -------------------------------------------------------------------------------------------------
// Does one list agree with MANY order answers?
// -------------------------------------------------------------------------------------------------
// Returns true only when the list agrees with every answer that must be checked.
export function hasMarketPositionReconciliationBatchConverged(
  evidence: readonly (PlaceOrderResponse | null)[],
  positions: Position[],
  attempt: number,
): boolean {
  // Shrink the answers to the ones that must be checked.
  const compacted = compactMarketPositionReconciliationEvidence(evidence);

  // If nothing is left to check, check one "unknown" result. That asks for a second read.
  const requiredEvidence = compacted.length > 0 ? compacted : [null];

  // Every one of them must agree.
  return requiredEvidence.every((response) => (
    hasMarketPositionReconciliationConverged(response, positions, attempt)
  ));
}

// -------------------------------------------------------------------------------------------------
// The main loop: read, compare, then save or try again
// -------------------------------------------------------------------------------------------------
// Reads the positions list until it agrees with the evidence, then saves it. Returns "committed",
// "stale" or "unresolved".
export async function reconcileMarketOrderPositions(
  evidence: MarketPositionReconciliationEvidence,
  dependencies: MarketPositionReconciliationDependencies,
): Promise<ReconciliationResult> {
  // Use the caller's wait function, or the default one.
  const wait = dependencies.wait ?? waitFor;

  // The number of reads: the caller's value or the default, but at least 1.
  const maxAttempts = Math.max(
    1,
    dependencies.maxAttempts ?? MARKET_POSITION_RECONCILIATION_ATTEMPTS,
  );

  // The waiting time: the caller's value or the default, but not below 0.
  const retryDelayMs = Math.max(
    0,
    dependencies.retryDelayMs ?? MARKET_POSITION_RECONCILIATION_DELAY_MS,
  );
  const useAdaptiveBackoff =
    dependencies.retryDelayMs === undefined && !dependencies.wait;
  const computeAttemptDelayMs = (attempt: number): number => {
    if (!useAdaptiveBackoff) return retryDelayMs;
    const base = Math.min(2_000, 250 * (2 ** Math.min(attempt, 4)));
    return Math.max(250, Math.min(2_000, Math.round(base * (0.75 + Math.random() * 0.5))));
  };

  // Is the evidence unclear, so that two equal reads in a row are needed?
  const requiresStableLedger = requiresStableLedgerEvidence(evidence);

  // The fingerprint of the list from the read before this one.
  let previousLedgerStabilityKey: string | null = null;

  // Try up to "maxAttempts" times.
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    // Stop at once when the user left this account session.
    if (!dependencies.isOwnerCurrent()) return 'stale';

    try {
      // Read the positions list from the server.
      const positions = await dependencies.readPositions();

      // Check again: the user may have left while the read was running.
      if (!dependencies.isOwnerCurrent()) return 'stale';

      // Does the list agree with the evidence? Use the "many answers" check for a list of answers,
      // and the single check otherwise.
      const converged = isReconciliationEvidenceBatch(evidence)
        ? hasMarketPositionReconciliationBatchConverged(evidence, positions, attempt)
        : hasMarketPositionReconciliationConverged(evidence, positions, attempt);

      // Make the fingerprint of this list (only when two equal reads are needed).
      const ledgerStabilityKey = requiresStableLedger
        ? createPositionLedgerStabilityKey(positions)
        : null;

      // The list is "stable" when no extra care is needed, or when it has the same fingerprint as
      // the read before.
      const stable = !requiresStableLedger
        || previousLedgerStabilityKey === ledgerStabilityKey;

      // Remember this fingerprint for the next round.
      previousLedgerStabilityKey = ledgerStabilityKey;

      // The list agrees and is stable: save it into the app and finish.
      if (converged && stable) {
        dependencies.commitPositions(positions);
        return 'committed';
      }
    } catch {
      // A failed read is ignored here. The next round simply tries again.
      // A later strict read can still converge. Invalid response shapes are
      // never reinterpreted as an empty authoritative ledger.
    }

    // Wait before the next read, but not after the last one.
    if (attempt + 1 < maxAttempts) {
      await wait(computeAttemptDelayMs(attempt));
    }
  }

  // No list ever agreed. Nothing is saved, so the screen keeps what it shows now. Report
  // "unresolved", or "stale" when the user left in the meantime.
  // A candidate that contradicts confirmed execution evidence must not erase
  // the current UI. Normal polling resumes after the mutation barrier releases.
  return dependencies.isOwnerCurrent() ? 'unresolved' : 'stale';
}
