/*
 * ============================================================================
 * FILE: marketSymbols.ts
 * FOLDER: src/domain
 * ============================================================================
 *
 * WHAT THIS FILE DOES
 * The server sends the list of tradable instruments (EURUSD, XAUUSD, ...) in
 * many different shapes. Sometimes it is a plain list of names, sometimes a
 * list of objects, and sometimes the list is hidden a few levels deep inside
 * the reply (for example reply.data.symbols). This file digs through whatever
 * was sent and gives back one clean list of symbol names.
 *
 * WHAT COMES OUT
 * A list of symbol names (text), in the order they were found, with:
 *   - no duplicates,
 *   - no empty names,
 *   - no instruments the broker has switched off (enabled = false).
 * The names are kept exactly as the server wrote them (only spaces at the two
 * ends are removed), so "EURUSD" and "EURUSD.pro" stay two different symbols.
 *
 * HOW IT WORKS (short version)
 * 1. collectSymbolLists walks through the reply and gathers every list it can
 *    find under well-known field names (instruments, symbols, data, ...).
 * 2. pickSymbol looks at one item of a list and pulls the symbol name out.
 * 3. extractMarketSymbols (the only function other files can call) runs
 *    steps 1 and 2 and removes duplicates.
 */

// ----------------------------------------------------------------------------
// asRecord
// Small safety helper. Answers: "Is this value a plain object with named
// fields, like { symbol: 'EURUSD' }?"
// Input:  any value.
// Output: the same value, marked as an object whose fields can be read,
//         or null when it is not a plain object (text, number, list, nothing).
// ----------------------------------------------------------------------------
const asRecord = (value: unknown): Record<string, unknown> | null =>
  // It must exist, be an object, and NOT be a list (in JavaScript a list also
  // counts as an object, so that case is ruled out on purpose).
  value && typeof value === 'object' && !Array.isArray(value)

    // Yes: give it back so its fields can be read by name.
    ? (value as Record<string, unknown>)

    // No: give back null.
    : null;

// ----------------------------------------------------------------------------
// SYMBOL_LIST_KEYS
// Field names under which servers usually put a list of instruments.
// Example: for { data: { symbols: [...] } } the code looks inside "data" and
// then inside "symbols".
// "as const" locks the list so it cannot be changed by mistake.
// ----------------------------------------------------------------------------
const SYMBOL_LIST_KEYS = [
  'instruments',
  'symbols',
  'data',
  'items',
  'results',
  'result',
  'records',
] as const;

// ----------------------------------------------------------------------------
// SYMBOL_FIELD_KEYS
// Field names under which ONE item usually keeps its symbol name.
// Example: { symbol: 'EURUSD' } or { ticker: 'EURUSD' }.
// They are tried in this order, and the first one that holds text wins.
// ----------------------------------------------------------------------------
const SYMBOL_FIELD_KEYS = [
  'symbol',
  'Symbol',
  'SYMBOL',
  'instrument',
  'instrumentSymbol',
  'code',
  'ticker',
] as const;

// ----------------------------------------------------------------------------
// collectSymbolLists
// Walks through the server reply and collects every list that might hold
// instruments. For values nested inside other values it calls itself again
// (this is called "recursion"), so it reaches lists several levels deep.
// Inputs:
//   value   - the piece of the reply being looked at right now.
//   lists   - the basket where every list that is found gets added.
//   visited - values already looked at, so the same one is never walked twice
//             (this also protects against going round in circles forever).
// Output: nothing is returned. The result is what was added to "lists".
// ----------------------------------------------------------------------------
const collectSymbolLists = (value: unknown, lists: unknown[][], visited: Set<unknown>): void => {
  // Nothing here (null, undefined, empty text, 0), or already looked at: stop.
  if (!value || visited.has(value)) {
    return;
  }

  // CASE 1: the value is a list.
  if (Array.isArray(value)) {
    // Remember that this list has been looked at.
    visited.add(value);

    // Keep the list - its items may be symbols.
    lists.push(value);

    // Look at each item, because an item can itself hold another list
    // (for example a group like { name: 'Forex', symbols: [...] }).
    for (const item of value) {
      // Only a plain object can hold a nested list.
      const itemRecord = asRecord(item);

      // Plain text, numbers and so on have nothing inside: go to the next item.
      if (!itemRecord) {
        continue;
      }

      // Check each well-known field name on the item and walk into what is there.
      for (const key of SYMBOL_LIST_KEYS) {
        collectSymbolLists(itemRecord[key], lists, visited);
      }
    }

    // This list is fully handled.
    return;
  }

  // CASE 2: the value is not a list. It is only useful if it is a plain object.
  const record = asRecord(value);

  // Text, numbers and so on: nothing to search in, stop.
  if (!record) {
    return;
  }

  // Remember that this object has been looked at.
  visited.add(value);

  // Check each well-known field name on the object and walk into what is there.
  for (const key of SYMBOL_LIST_KEYS) {
    collectSymbolLists(record[key], lists, visited);
  }
};

// ----------------------------------------------------------------------------
// pickSymbol
// Pulls the symbol name out of ONE list item.
// Input:  one item - either plain text ('EURUSD') or an object
//         ({ symbol: 'EURUSD', enabled: true }).
// Output: the symbol name as text, or null when the item has no usable name
//         or the broker has switched the instrument off.
// ----------------------------------------------------------------------------
const pickSymbol = (item: unknown): string | null => {
  // The item is already plain text: that text is the symbol name.
  if (typeof item === 'string') {
    return item;
  }

  // Otherwise it has to be a plain object to be useful.
  const itemRecord = asRecord(item);

  // A number, a list, nothing...: there is no symbol here.
  if (!itemRecord) {
    return null;
  }

  // The broker marked this instrument as switched off. Servers write "off" in
  // different ways (false, 0 or the text 'false'), so all three are checked.
  // An item with no "enabled" field at all counts as switched on.
  if (itemRecord.enabled === false || itemRecord.enabled === 0 || itemRecord.enabled === 'false') {
    return null;
  }

  // Try each well-known field name, in order.
  for (const key of SYMBOL_FIELD_KEYS) {
    // Read the field.
    const value = itemRecord[key];

    // The first field that holds text is the symbol name.
    if (typeof value === 'string') {
      return value;
    }
  }

  // None of the fields held text: this item has no symbol.
  return null;
};

// ----------------------------------------------------------------------------
// extractMarketSymbols   (the function other files call)
// Turns any server reply into one clean list of symbol names.
// Input:  payload - the raw reply from the server, in any shape.
// Output: a list of symbol names with no duplicates, no empty names and no
//         switched-off instruments, in the order they were found.
// Example:
//   { data: { symbols: ['EURUSD', 'EURUSD.pro', 'EURUSD'] } }
//   gives ['EURUSD', 'EURUSD.pro']
// ----------------------------------------------------------------------------
export function extractMarketSymbols(payload: unknown): string[] {
  // Basket for every list found inside the reply.
  const lists: unknown[][] = [];

  // Fill the basket. The new empty Set is the "already looked at" memory.
  collectSymbolLists(payload, lists, new Set());

  // Symbol names already put in the result (used to skip duplicates).
  const seen = new Set<string>();

  // The final result, built up below.
  const symbols: string[] = [];

  // Go through every list that was found...
  for (const list of lists) {
    // ...and through every item inside that list.
    for (const item of list) {
      // Get the name out of the item (this can be null).
      const rawSymbol = pickSymbol(item);

      // Remove spaces at both ends. "?." means: skip this when there is no name.
      const symbol = rawSymbol?.trim();

      // Skip when there is no name, the name is empty, or it was added before.
      if (!symbol || seen.has(symbol)) {
        continue;
      }

      // Remember the name so that a later copy is skipped.
      seen.add(symbol);

      // Add the name to the result.
      symbols.push(symbol);
    }
  }

  // Hand back the clean list.
  return symbols;
}
