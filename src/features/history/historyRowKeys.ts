// =============================================================================
// FILE: historyRowKeys.ts
//
// What this file does:
// Gives every row of the History list a unique "list key". React Native uses this key to know
// which row is which when the list changes, so it can move existing rows instead of rebuilding
// them.
//
// Why: brokers sometimes send the same ticket number twice. The key is the id plus how many times
// that id appeared before, counted in the order the server sent the rows. Keys are given before
// the user's sort is applied, so changing the sort only moves rows and never changes their keys.
//
// Used by: the History screen.
// =============================================================================

// Collision-free listKey formatter without per-row JSON.stringify overhead.
// Length-prefixing `id` guarantees two distinct `(id, occurrence)` pairs never collide
// regardless of punctuation (`-`, `#`, `:`, `[...]`) inside broker-supplied IDs.
export const formatHistoryListKey = (id: string, occurrence = 0): string =>
  `${id.length}:${id}#${occurrence}`;

// Returns a copy of each row with an extra "listKey" field.
/** Assign identities before sorting so a sort moves existing native rows. */
export const keyHistoryRows = <Row extends { id: string }>(
  rows: readonly Row[],
): Array<Row & { listKey: string }> => {
  // Counts how many times each id has been seen so far.
  const occurrences = new Map<string, number>();

  return rows.map((row) => {
    // How many earlier rows had this same id (0 for the first one), then count this row too.
    const occurrence = occurrences.get(row.id) ?? 0;
    occurrences.set(row.id, occurrence + 1);

    // The key joins the length-prefixed id and that count, so two rows with the same id still get
    // different keys and opaque broker punctuation can never collide.
    return { ...row, listKey: formatHistoryListKey(row.id, occurrence) };
  });
};
