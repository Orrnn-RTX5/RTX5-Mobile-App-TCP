/**
 * ============================================================================
 * FILE: realtimePositionPolicy.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   The trade WebSocket sends "rows" about open positions (the trades the
 *   user holds right now). This file holds the rules (the "policy") that
 *   decide how far the app may trust such a row. It answers four questions:
 *     1. Which socket rows may go into the app's list of open positions, and
 *        which rows must be thrown away?
 *     2. Which positions seem to have a new stop loss or take profit, so the
 *        app should ask the server to confirm it?
 *     3. Does a row show that part of a known position was closed (the size
 *        went down, or the direction flipped)?
 *     4. Is a batch of rows the FULL list of all positions, or only a part?
 *
 * WHY WE NEED IT
 *   Socket rows are only hints. They have no version number, they can arrive
 *   late, they can be partial, and some carry a general event id instead of
 *   the real position number. Once, rows with such event ids were added as new
 *   positions, and the app showed 808 positions when the user had only 8.
 *   So the rules here are strict:
 *     - a socket row may ADD a new position only when it carries a real broker
 *       position ticket (digits only, not zero);
 *     - other rows may only UPDATE a position the app already knows;
 *     - stop loss and take profit from the socket are never trusted directly;
 *       they only start a check against the server.
 *
 * WHO USES THIS FILE
 *   - BrokerRealtimeService (the trading socket). When position rows arrive it
 *     uses the first three helpers: the row filter, the stop loss / take profit
 *     change finder, and the "did volume leave" check.
 *   - The fourth helper (the full-list check) is not used by the service today.
 *     The service never replaces the whole list from a socket batch. Only the
 *     tests use it (the test file with the same name, and the web terminal
 *     parity test in the trade feature folder).
 *
 * HOW IT WORKS (step by step)
 *   1. A message with position rows arrives on the trade socket.
 *   2. The filter keeps a row when it has a real broker ticket, or when it
 *      updates a position the app already holds. Every other row is counted
 *      as rejected. When some rows were rejected, the service asks the server
 *      (a normal REST request) for the true list.
 *   3. For the kept rows, the change finder lists the tickets whose stop loss
 *      or take profit looks different from what the app has confirmed. The
 *      service passes these tickets to the "modify position" logic as a hint.
 *   4. The volume check tells if some volume left a known position. Then the
 *      service refreshes the closed-position history.
 *
 * IMPORTANT
 *   These are pure functions. They do not open a socket, change any state or
 *   show anything. Data goes in, an answer comes out.
 *
 * WORDS YOU WILL SEE
 *   - position      : an open trade the user holds now.
 *   - row           : one position record as the server sends it (an object
 *                     with fields such as ticket, symbol, volume, side, ...).
 *   - ledger        : the app's own list of open positions.
 *   - ticket        : the number the broker gives to one position.
 *   - MT5           : MetaTrader 5, the trading server software of the broker.
 *   - REST          : a normal one-time web request. Its answer is the
 *                     confirmed truth; socket rows are only hints.
 *   - hint          : a message that says "something may have changed, please
 *                     check", not a proven fact.
 *   - SL / TP       : stop loss / take profit. Prices at which the server closes
 *                     the position by itself. Together they are called
 *                     "protection".
 *   - volume / lots : the size of a position.
 *   - side          : the direction of a position: buy or sell.
 *   - netting       : an account mode with only one position per symbol. A
 *                     trade in the other direction makes it smaller or flips it.
 *   - snapshot      : a full list of all positions at one moment.
 *   - delta / incremental / partial / scoped : only some rows, not the full list.
 *   - authoritative : trusted as the whole truth, so it may replace the list.
 *   - pnl           : profit and loss.
 *   - epsilon       : a very small number used to ignore tiny rounding errors.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS AND SHARED TYPES
// These only describe the shape of the data. "Readonly" means nobody may
// change the values after they were created.
// ----------------------------------------------------------------------------

// The type of one position as the app stores it (id, symbol, volume, side,
// stop loss, take profit, ...). Only the type is imported, no code runs from it.
import type { PositionItem } from '../../domain/tradingModels';

// One raw row from the socket: an object whose fields are not known in advance.
type PositionRecord = Record<string, unknown>;

// The answer of the row filter (SECTION 3).
export type RealtimePositionFilterResult = Readonly<{
  // The rows that may be applied to the list of open positions.
  acceptedRows: PositionRecord[];

  // How many rows were thrown away. When this is above zero, the caller asks
  // the server for the true list, because something unexpected arrived.
  rejectedRows: number;
}>;

// The part of a stored position that is needed to compare protection:
// its id, its stop loss and its take profit.
type PositionProtectionSnapshot = Pick<PositionItem, 'id' | 'sl' | 'tp'>;

// ----------------------------------------------------------------------------
// SECTION 2: SMALL HELPERS FOR THE IDENTITY (THE ID) OF A ROW
// ----------------------------------------------------------------------------

// Turns any id value into a clean text, or null when it cannot be an id.
const normalizeIdentity = (value: unknown): string | null => {
  // Only texts and numbers can be ids. Objects, true/false, null and missing
  // values cannot.
  if (typeof value !== 'string' && typeof value !== 'number') {
    // Not a usable id.
    return null;
  }

  // Make it a text and remove the spaces at the start and at the end.
  const normalized = String(value).trim();

  // An empty text is not an id either, so it becomes null.
  return normalized ? normalized : null;
};

// Answers: does this value look like a real position ticket from the broker?
const isCredibleBrokerPositionTicket = (value: unknown): boolean => {
  // First make it a clean text (or null).
  const normalized = normalizeIdentity(value);

  // The answer is true only when there is a text, the text has digits only
  // (no letters, no dot, no minus sign), and at least one digit is not zero
  // (so a ticket made only of zeros is rejected).
  // MT5 position tickets are positive integer identifiers. Keep them as
  // strings so tickets larger than Number.MAX_SAFE_INTEGER are not rounded.
  return Boolean(normalized && /^\d+$/.test(normalized) && /[1-9]/.test(normalized));
};

// Finds which field of a row holds its id. It looks at four fields in the
// same order as the positions mapper of the app: ticket, position ticket,
// order ticket, and last a plain id. It answers with the field name and its
// value, or with null when the row has none of the four.
// The field name matters: only some fields are allowed to add a new position.
const resolveMapperIdentity = (
  // The row to read.
  row: PositionRecord,
): Readonly<{ key: 'ticket' | 'position_ticket' | 'position_id' | 'order_ticket' | 'id'; value: unknown }> | null => {
  // Try the five id fields one by one, in this fixed order.
  for (const key of ['ticket', 'position_ticket', 'position_id', 'order_ticket', 'id'] as const) {
    // The first field that has a real value (not missing and not null) wins.
    if (row[key] !== undefined && row[key] !== null) {
      // Report which field it was and what it holds.
      return { key, value: row[key] };
    }
  }

  // The row has no id at all.
  return null;
};

// ----------------------------------------------------------------------------
// SECTION 3: FILTER SOCKET ROWS BEFORE THEY TOUCH THE LIST OF POSITIONS
// Input: the raw rows of one socket message, and the positions the app holds.
// Output: the rows that may be applied, and how many rows were thrown away.
// A row is kept when it may ADD a position (it has a real broker ticket) or
// when it may UPDATE a position (its id is already in the app's list).
// ----------------------------------------------------------------------------

/**
 * Filters only the realtime ingress path. REST snapshots intentionally keep
 * using the permissive positions mapper because some valid deployments return
 * an `id` alias instead of `ticket`.
 *
 * A previously unseen realtime row may enter the ledger only with a credible
 * broker position ticket. Generic event ids (and order tickets, which are not
 * position identity) may update a row that REST/optimistic execution already
 * established, but cannot create hundreds of phantom positions.
 */
export function filterRealtimePositionRows(
  // The raw rows of one socket message. They can be anything, so the type is
  // "unknown" and every row is checked below.
  rows: unknown[],

  // The positions the app already holds. Only their ids are needed here.
  currentPositions: ReadonlyArray<Pick<PositionItem, 'id'>>,
): RealtimePositionFilterResult {
  // Build a set with the ids the app already knows, as clean texts.
  // A set answers "is this id inside?" very fast.
  const knownIds = new Set(
    currentPositions

      // Clean the id of each stored position (this gives a text or null).
      .map((position) => normalizeIdentity(position.id))

      // Drop the nulls and keep only the real text ids.
      .filter((id): id is string => id !== null),
  );

  // The rows that pass the checks are collected here.
  const acceptedRows: PositionRecord[] = [];

  // The counter of rows that were thrown away.
  let rejectedRows = 0;

  // Check every row on its own.
  for (const value of rows) {
    // A row must be a plain object. Empty values, numbers, texts and lists
    // are not rows.
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      // Count it as thrown away ...
      rejectedRows += 1;

      // ... and go on with the next row.
      continue;
    }

    // Now we know it is an object, so treat it as a position row.
    const row = value as PositionRecord;

    // Find which field holds the id of the row, and the value of that field.
    const identity = resolveMapperIdentity(row);

    // Clean that id into a text (null when the row has no usable id).
    const normalizedId = normalizeIdentity(identity?.value);

    // Read the kind of update. Servers use two field names for it. Make it a
    // clean lower case text; a missing kind becomes an empty text.
    const updateKind = String(row.update_kind ?? row.updateKind ?? '').trim().toLowerCase();

    // When the kind is pnl, the row only carries new profit numbers. It does
    // not hold enough data to describe a whole position.
    const isPnlOnlyPatch = updateKind === 'pnl';

    // May this row ADD a position that the list does not have yet?
    // Only when every check below is true.
    const canCreate = Boolean(
      // It is not a profit-only row,
      !isPnlOnlyPatch &&
      // and the row has an id at all,
      identity &&
      // and the id came from the ticket, position_ticket, or position_id field
      // (an order ticket or a general id is not the number of a position),
      (identity.key === 'ticket' || identity.key === 'position_ticket' || identity.key === 'position_id') &&
      // and the value looks like a real broker ticket (digits only, not zero).
      isCredibleBrokerPositionTicket(identity.value),
    );

    // May this row UPDATE a position? Only when its id is already known.
    const canUpdateKnown = Boolean(normalizedId && knownIds.has(normalizedId));

    // Throw the row away when it has no usable id, or when it may neither add
    // a position nor update a known one.
    if (!normalizedId || (!canCreate && !canUpdateKnown)) {
      // Count it as thrown away ...
      rejectedRows += 1;

      // ... and go on with the next row.
      continue;
    }

    // The row passed every check: keep it.
    acceptedRows.push(row);

    // When this row is allowed to add a position ...
    if (canCreate) {
      // ... remember its id as known from now on.
      // A later generic-id row in the same broker batch may safely update the
      // canonical row that appeared earlier in that batch.
      knownIds.add(normalizedId);
    }
  }

  // Give back the kept rows and the number of rows that were thrown away.
  return { acceptedRows, rejectedRows };
}

// ----------------------------------------------------------------------------
// SECTION 4: FIND POSITIONS WHOSE STOP LOSS OR TAKE PROFIT MAY HAVE CHANGED
// After the user changes a stop loss or take profit, the app waits for proof
// from the server. A socket row is only a hint for that. This part picks only
// the rows that really suggest a change, so the app does not send a request
// to the server for every small price or profit update.
// ----------------------------------------------------------------------------

// Reads the stop loss (or the take profit) values that a row carries.
// The caller passes the field names to look at (a long and a short name).
// The answer has one entry for each of those fields that the row really has:
//   - a number 0 or above : the price the row says. 0 means "nothing is set".
//   - null                : the field is there, but its value cannot be read.
const readProtectionCandidates = (
  // The row to read.
  row: PositionRecord,

  // The field names to look at.
  keys: ReadonlyArray<'price_sl' | 'sl' | 'price_tp' | 'tp'>,
): ReadonlyArray<number | null> => keys

  // Keep only the fields that the row itself really has. A field that is not
  // there at all brings no news, so it is skipped.
  .filter((key) => Object.prototype.hasOwnProperty.call(row, key))

  // Turn the value of each field into a number, a 0, or a null.
  .map((key) => {
    // The raw value of this field.
    const value = row[key];

    // An empty value (null or undefined) means the protection was removed.
    // The app stores "no protection" as 0, so answer 0.
    if (value === null || value === undefined) return 0;

    // A blank text cannot be read as a price, so mark it as unreadable.
    if (typeof value === 'string' && value.trim() === '') return null;

    // Try to turn the value into a number.
    const numeric = Number(value);

    // A real number that is not negative is a valid price. Anything else
    // (letters, NaN, a negative number) is unreadable.
    return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
  });

// Cleans a stop loss or take profit value that the app has already confirmed.
// A real number above 0 stays as it is. Anything else (missing, 0, negative,
// broken) becomes 0, which means "no protection". This way both sides of the
// comparison below use the same meaning for 0.
const normalizeConfirmedProtection = (value: unknown): number => {
  // Try to turn the value into a number.
  const numeric = Number(value);

  // Keep a real number above 0, otherwise answer 0.
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
};

/**
 * Returns only tickets whose unversioned websocket row carries meaningful
 * protection evidence. Ordinary price/profit ticks and unchanged full rows do
 * not justify an authoritative positions GET.
 */
export function resolveProtectionChangeHintTickets(
  // The position rows that came from the socket.
  rows: ReadonlyArray<PositionRecord>,

  // The positions the app holds, with their confirmed stop loss and take profit.
  currentPositions: ReadonlyArray<PositionProtectionSnapshot>,
): Array<string | number> {
  // A lookup table from position id (as text) to the stored position, so each
  // search below is fast.
  const confirmedByTicket = new Map(
    // One pair for each stored position: its id as text, and the position.
    currentPositions.map((position) => [String(position.id), position] as const),
  );

  // The answer is collected here: ticket as text -> the ticket exactly as the
  // row sent it (text or number). A map keeps every ticket only once, even when
  // many rows name the same ticket.
  const tickets = new Map<string, string | number>();

  // Look at every row.
  for (const row of rows) {
    // Take the ticket of the row from the first id field that has a value.
    const rawTicket = row.ticket ?? row.position_ticket ?? row.id;

    // Skip the row when that ticket is not a text or a number.
    if (typeof rawTicket !== 'string' && typeof rawTicket !== 'number') continue;

    // Clean the ticket into a text without outer spaces.
    const ticket = String(rawTicket).trim();

    // Skip the row when the ticket is empty.
    if (!ticket) continue;

    // Read the stop loss values of the row (the long and the short field name).
    const slCandidates = readProtectionCandidates(row, ['price_sl', 'sl']);

    // Read the take profit values of the row (the long and the short field name).
    const tpCandidates = readProtectionCandidates(row, ['price_tp', 'tp']);

    // A row without any stop loss or take profit field is an ordinary price or
    // profit update. It says nothing about protection, so skip it.
    if (slCandidates.length === 0 && tpCandidates.length === 0) continue;

    // Find the confirmed position with the same ticket (it may not exist).
    const confirmed = confirmedByTicket.get(ticket);

    // The stop loss counts as changed when any stop loss value of the row ...
    const slChanged = slCandidates.some((candidate) => (
      // ... cannot be read,
      candidate === null ||
      // ... or belongs to a position the app does not hold yet,
      !confirmed ||
      // ... or is different from the confirmed stop loss.
      candidate !== normalizeConfirmedProtection(confirmed.sl)
    ));

    // The take profit uses the same three checks: unreadable, unknown
    // position, or different from the confirmed take profit.
    const tpChanged = tpCandidates.some((candidate) => (
      candidate === null ||
      !confirmed ||
      candidate !== normalizeConfirmedProtection(confirmed.tp)
    ));

    // When either one changed, add the ticket to the answer, in the same form
    // (text or number) that the row used.
    if (slChanged || tpChanged) tickets.set(ticket, rawTicket);
  }

  // Return the tickets as a plain list.
  return [...tickets.values()];
}

// ----------------------------------------------------------------------------
// SECTION 5: DID SOME VOLUME LEAVE A POSITION THE APP ALREADY HOLDS?
// The server reports a partial close with the same event name as an ordinary
// price update. So only the row itself can tell what happened: the size went
// down, or the direction flipped. When that happens a closed-position record
// was added, and the service refreshes the closed-position history.
// ----------------------------------------------------------------------------

// The part of a stored position that is needed here: its id, its size
// (volume) and its direction (side).
type PositionExposureSnapshot = Pick<PositionItem, 'id' | 'volume' | 'side'>;

// Reads a value as a real number. Answers null when it is not one.
const readFiniteNumber = (value: unknown): number | null => {
  // A number: keep it only when it is real (not NaN and not Infinity).
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;

  // A text that is not blank: try to read a number from it.
  if (typeof value === 'string' && value.trim() !== '') {
    // The text turned into a number.
    const numeric = Number(value);

    // Keep it only when it is a real number.
    return Number.isFinite(numeric) ? numeric : null;
  }

  // Anything else (a blank text, an object, a missing value) is not a number.
  return null;
};

// Reads the direction of a position: buy or sell. Anything else answers null.
const readSide = (value: unknown): 'buy' | 'sell' | null => {
  // Clean the text: no outer spaces and lower case. A value that is not a
  // text becomes an empty text.
  const side = typeof value === 'string' ? value.trim().toLowerCase() : '';

  // Only the two exact words count. Other words (for example a deal type)
  // answer null, which means "no evidence".
  return side === 'buy' || side === 'sell' ? side : null;
};

// The size must drop by more than this tiny amount to count as a real drop.
// Computers store decimal numbers with tiny errors: for example 0.02 can come
// back as 0.020000000000000004. Such noise must not look like a change.
/** Smaller than any lot step, larger than float noise. */
const VOLUME_EPSILON = 1e-9;

/**
 * True when a realtime row shows volume leaving a position the ledger already
 * holds: its volume is lower, or its side flipped.
 *
 * The gateway reports a partial close and a netting reduction as a plain
 * `position_updated` row, the same event name it uses for routine reprice
 * pushes, so the event name cannot tell them apart. A reduction adds a
 * closed-position record; a reprice or an increase does not.
 */
export function rowsReduceKnownPositions(
  // The position rows that came from the socket.
  rows: ReadonlyArray<PositionRecord>,

  // The positions the app holds, with their size and direction.
  currentPositions: ReadonlyArray<PositionExposureSnapshot>,
): boolean {
  // No rows, or no known positions: nothing can have become smaller.
  if (rows.length === 0 || currentPositions.length === 0) return false;

  // A lookup table from position id (as text) to the stored position.
  const knownByTicket = new Map(
    // One pair for each stored position: its id as text, and the position.
    currentPositions.map((position) => [String(position.id), position] as const),
  );

  // The answer is true when at least one row shows a reduction.
  return rows.some((row) => {
    // Clean the ticket of the row, taken from the first id field that has a value.
    const ticket = normalizeIdentity(row.ticket ?? row.position_ticket ?? row.id);

    // Find the stored position with that ticket. No ticket means no position.
    const known = ticket === null ? undefined : knownByTicket.get(ticket);

    // A position the app never had cannot have become smaller.
    if (!known) return false;

    // Read the new size from the first size field that has a value.
    // Same field order as the positions mapper.
    const volume = readFiniteNumber(row.volume ?? row.volume_lots ?? row.quantity);

    // The size went down by more than the tiny allowed error: some volume
    // left the position (a partial close or a netting reduction).
    if (volume !== null && known.volume - volume > VOLUME_EPSILON) return true;

    // Read the new direction of the row.
    const side = readSide(row.side);

    // The direction flipped (buy became sell, or sell became buy): the old
    // position was closed and one in the other direction took its place (a
    // netting reversal). A missing or unreadable side is no evidence.
    return side !== null && side !== known.side;
  });
}

// ----------------------------------------------------------------------------
// SECTION 6: IS A BATCH OF ROWS THE FULL LIST OF ALL POSITIONS?
// Only a full list may replace the app's whole list. A partial batch that
// replaced the list would wrongly delete every position that is not inside it.
// So the answer is "full" only when the message says so clearly. Any sign of
// a partial batch wins over a sign of a full one.
// ----------------------------------------------------------------------------

// Cleans a label (an event name, a type, a mode, ...) so that different
// spellings look the same: a text, no outer spaces, lower case, and every run
// of underscores or dashes becomes one dot.
const normalizeHint = (value: unknown): string =>
  // A missing value becomes an empty text first.
  String(value ?? '')

    // Remove the spaces at the start and at the end.
    .trim()

    // Make every letter lower case.
    .toLowerCase()

    // Turn every run of underscores or dashes into one dot.
    .replace(/[_-]+/g, '.');

// Answers: does this flag value say "yes, this is the full list"?
const isTruthySnapshotFlag = (value: unknown): boolean => {
  // The real true value is a clear yes.
  if (value === true) return true;

  // Otherwise clean the value like a label.
  const normalized = normalizeHint(value);

  // These words also mean yes: true, full, complete, snapshot, authoritative.
  // Every other value means no.
  return (
    normalized === 'true' ||
    normalized === 'full' ||
    normalized === 'complete' ||
    normalized === 'snapshot' ||
    normalized === 'authoritative'
  );
};

/** Only an explicit full/snapshot contract may replace the shared ledger. */
export function isAuthoritativeRealtimePositionsBatch(
  // The event name of the message.
  eventName: unknown,

  // Optional: the outer object of the message, which can hold extra labels
  // and flags about the batch.
  envelope?: unknown,
): boolean {
  // Use the outer object only when it is a plain object. Otherwise use null.
  const record = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
    ? (envelope as PositionRecord)
    : null;

  // Collect every label that can describe the batch: the event name and six
  // fields of the outer object. Each label is cleaned (see the label cleaner
  // above), and empty labels are dropped.
  const hints = [
    // The event name that the caller passed.
    eventName,

    // The fields that servers use for the event name, its type, its mode or
    // its scope.
    record?.event,
    record?.type,
    record?.action,
    record?.mode,
    record?.scope,
    record?.kind,
  ].map(normalizeHint).filter(Boolean);

  // FIRST CHECK: signs that the batch is only a PART of the list. Any one of
  // them means "not full", even when another label says full.
  // Scoped/delta arrays are partial even if a parent payload uses a broader
  // lifecycle label.
  if (
    // The outer object says directly that it is partial,
    record?.partial === true ||
    // or one of the three spellings of the snapshot flag is clearly false,
    record?.snapshot === false ||
    record?.is_snapshot === false ||
    record?.isSnapshot === false ||
    // or the batch is limited to one symbol (only that symbol's positions),
    (typeof record?.symbol === 'string' && record.symbol.trim() !== '') ||
    // or one of the labels names an update or a partial kind of message:
    hints.some((hint) =>
      // the plain update event names (one position, many positions, profit only),
      hint === 'position.update' ||
      hint === 'positions.update' ||
      hint === 'pnl.update' ||
      // or a label that has one of these words as a whole part between dots:
      // incremental, delta, partial, scoped, pnl.
      /(^|\.)(incremental|delta|partial|scoped|pnl)(\.|$)/.test(hint),
    )
  ) {
    // A partial batch must never replace the whole list.
    return false;
  }

  // SECOND CHECK: a label says clearly that this is the full list.
  if (
    // Look at every label:
    hints.some((hint) =>
      // the account snapshot event name,
      hint === 'account.snapshot' ||
      // or a label that has the word snapshot or full as a whole part.
      /(^|\.)(snapshot|full)(\.|$)/.test(hint),
    )
  ) {
    // A full list: it may replace the whole list.
    return true;
  }

  // LAST CHECK: no label decided it, so look at the yes/no flags of the outer
  // object. Any one flag that says yes makes the batch a full list. Without an
  // outer object every flag is missing, so the answer is no.
  return Boolean(
    // The three spellings of the snapshot flag,
    isTruthySnapshotFlag(record?.snapshot) ||
    isTruthySnapshotFlag(record?.is_snapshot) ||
    isTruthySnapshotFlag(record?.isSnapshot) ||
    // and the full, the complete and the authoritative flags.
    isTruthySnapshotFlag(record?.full) ||
    isTruthySnapshotFlag(record?.complete) ||
    isTruthySnapshotFlag(record?.authoritative),
  );
}
