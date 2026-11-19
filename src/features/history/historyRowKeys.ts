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

    // The key joins the id and that count, so two rows with the same id still get different keys.
    // Brokers can return repeated ticket IDs. Keep every row and disambiguate
    // against source order rather than the user-selected display order.
    return { ...row, listKey: JSON.stringify([row.id, occurrence]) };
  });
};
