/**
 * ============================================================================
 * FILE: payloadHelpers.ts
 * ============================================================================
 *
 * Generic helpers for picking values out of inconsistent backend payloads.
 * Today they are used by the closed-history loader (closedHistory.ts).
 *
 * WHAT THIS FILE DOES (in simple words)
 * -------------------------------------
 * Different broker servers do not always send data in the same shape:
 *   - one server sends the list directly:        [ {...}, {...} ]
 *   - another wraps the list in an object:       { "data": [ {...} ] }
 *   - one calls the open price "price_open", another "openPrice" or "open"
 *   - one sends the number 1.25, another sends the text "1.25"
 *
 * The small functions in this file "pick" the value we want out of such messy
 * data. They never crash when something is missing; they just say "not found"
 * (by returning `null` or `undefined`).
 *
 * ("Payload" = the data inside a server answer.)
 *
 * LIST OF HELPERS
 * ---------------
 *  - isJsonRecord         : is this value a plain object?
 *  - pickArrayPayload     : find the list (array) inside a server answer.
 *  - toFiniteNumber       : turn a value into a real number, if possible.
 *  - pickNumber           : first usable number found under several names.
 *  - pickString           : first usable text found under several names.
 *  - pickTimestamp        : first usable time value found under several names.
 *  - assignNumberAlias    : copy a number to its standard field name.
 *  - assignTimestampAlias : copy a time value to its standard field name.
 */

// `JsonRecord` = "a plain object with text keys and values of any kind".
// `import type` loads only the type, no code.
import type { JsonRecord } from './types';

// ---------------------------------------------------------------------------
// isJsonRecord
// ---------------------------------------------------------------------------

/**
 * Answers the question: "Is this value a plain object like { a: 1 }?"
 * It says NO for null, for lists (arrays), for text, numbers and so on.
 *
 * The `value is JsonRecord` part is a hint for TypeScript: when this function
 * returns true, the code may safely treat `value` as an object with text keys.
 */
export function isJsonRecord(value: unknown): value is JsonRecord {
  // Three checks, and all of them must pass:
  //  1. `value` is not empty (null, undefined, 0 and "" all fail here);
  //  2. its type is "object";
  //  3. it is not an array (in JavaScript an array also has the type "object").
  // `Boolean(...)` turns the result into a clean true / false.
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

// ---------------------------------------------------------------------------
// pickArrayPayload
// ---------------------------------------------------------------------------

/**
 * Finds the LIST (array) of rows inside a server answer, wherever it is.
 *
 * All of these give back the same list:
 *   [ row1, row2 ]                        -> the answer itself is the list
 *   { "data": [ row1, row2 ] }            -> the list sits under a known name
 *   { "result": { "items": [ row1 ] } }   -> the list sits one level deeper
 *
 * Returns the list, or `null` when no list can be found.
 */
export function pickArrayPayload(payload: unknown): unknown[] | null {
  // Case 1: the answer itself is already a list. Use it as it is.
  if (Array.isArray(payload)) {
    return payload;
  }

  // Case 2: the answer is not an object at all (a text, a number, null ...).
  // There is nothing to search in, so give up.
  if (!isJsonRecord(payload)) {
    return null;
  }

  // The names under which servers usually put the list. They are tried from
  // top to bottom, so a name higher in this list wins when several exist.
  const preferredKeys = [
    'data',
    'positions',
    'closed_positions',
    'closedPositions',
    'closed_trades',
    'closedTrades',
    'items',
    'result',
    'history',
    'records',
    'rows',
    'trades',
  ];

  // Step A: look under each well-known name.
  for (const key of preferredKeys) {
    // Read what is stored under this name (undefined when the name is absent).
    const value = payload[key];
    // It is a list -> this is what we are looking for.
    if (Array.isArray(value)) {
      return value;
    }
    // It is another object -> search inside it in the same way. A function
    // that calls itself like this is called "recursion".
    if (isJsonRecord(value)) {
      const nested = pickArrayPayload(value);
      // Stop only when the inner search really found a list.
      if (nested) {
        return nested;
      }
    }
  }

  // Step B: no well-known name helped. As a last try, take the first list that
  // is stored under ANY name of the object.
  for (const value of Object.values(payload)) {
    if (Array.isArray(value)) {
      return value;
    }
  }

  // Nothing found.
  return null;
}

// ---------------------------------------------------------------------------
// toFiniteNumber
// ---------------------------------------------------------------------------

/**
 * Turns a value into a real, usable number.
 *
 *   5         -> 5
 *   "1.25"    -> 1.25        (a text that holds a number)
 *   ""        -> undefined   (an empty text is NOT treated as 0)
 *   "abc"     -> undefined
 *   NaN, Infinity, null, true, {}  -> undefined
 *
 * "Finite" means a normal number: not NaN ("not a number") and not Infinity.
 */
export function toFiniteNumber(value: unknown): number | undefined {
  // Already a normal number -> return it unchanged.
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  // A text that is not empty (a text of only spaces also counts as empty) ...
  if (typeof value === 'string' && value.trim() !== '') {
    // ... try to read it as a number.
    const parsed = Number(value);
    // Keep the result only when the text really was a number.
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  // Everything else cannot be used as a number.
  return undefined;
}

// ---------------------------------------------------------------------------
// pickNumber
// ---------------------------------------------------------------------------

/**
 * Reads a NUMBER that may be stored under different names.
 *
 * Example: pickNumber(row, ['price_open', 'openPrice', 'open'])
 * tries "price_open" first, then "openPrice", then "open", and returns the
 * first one that holds a usable number. Returns undefined when none does.
 */
export function pickNumber(source: JsonRecord, keys: string[]): number | undefined {
  // Go through the possible names in the given order.
  for (const key of keys) {
    // Read the value under this name and try to make a number out of it.
    const value = toFiniteNumber(source[key]);
    // A usable number was found -> stop searching and return it.
    if (value !== undefined) {
      return value;
    }
  }

  // No name held a usable number.
  return undefined;
}

// ---------------------------------------------------------------------------
// pickString
// ---------------------------------------------------------------------------

/**
 * Reads a TEXT that may be stored under different names.
 *
 *  - A non-empty text is returned without the spaces at its start and end.
 *  - A normal number is accepted too and is returned as text (5 -> "5").
 *  - Returns undefined when no name holds a usable value.
 */
export function pickString(source: JsonRecord, keys: string[]): string | undefined {
  // Go through the possible names in the given order.
  for (const key of keys) {
    // Read what is stored under this name.
    const value = source[key];
    // A text that is not empty -> return it, with outer spaces removed.
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
    // A normal number -> return it as text.
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }

  // No name held a usable text.
  return undefined;
}

// ---------------------------------------------------------------------------
// pickTimestamp
// ---------------------------------------------------------------------------

/**
 * Reads a TIME value ("timestamp") that may be stored under different names.
 *
 * Servers send time in two styles, and both are accepted:
 *  - as a number, for example 1790241600 (also when it arrives as the text
 *    "1790241600")                          -> returned as a number;
 *  - as a date text, for example "2026-09-24T09:20:00Z"
 *                                           -> returned as text.
 *
 * Returns undefined when no name holds a usable value.
 */
export function pickTimestamp(source: JsonRecord, keys: string[]): number | string | undefined {
  // Go through the possible names in the given order.
  for (const key of keys) {
    // Read what is stored under this name.
    const value = source[key];
    // First choice: can the value be read as a number?
    const numeric = toFiniteNumber(value);
    if (numeric !== undefined) {
      return numeric;
    }
    // Second choice: a non-empty text that is not a number (a date text).
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }

  // No name held a usable time value.
  return undefined;
}

// ---------------------------------------------------------------------------
// assignNumberAlias / assignTimestampAlias
// ---------------------------------------------------------------------------

/**
 * Copies a NUMBER into `target` under its STANDARD name.
 *
 *   target  : the clean object we are building.
 *   source  : the raw object that came from the server.
 *   key     : the standard name we want to use (for example "price_open").
 *   aliases : every name the server might have used ("openPrice", "open" ...).
 *             An "alias" is simply another name for the same thing.
 *
 * If none of the names holds a usable number, `target` is left untouched.
 */
export function assignNumberAlias(target: JsonRecord, source: JsonRecord, key: string, aliases: string[]) {
  // Find the first usable number under any of the possible names.
  const value = pickNumber(source, aliases);
  // Save it under the standard name, but only when something was found.
  if (value !== undefined) {
    target[key] = value;
  }
}

/**
 * Same idea as `assignNumberAlias`, but for TIME values.
 * The saved value can be a number or a date text (see `pickTimestamp`).
 */
export function assignTimestampAlias(target: JsonRecord, source: JsonRecord, key: string, aliases: string[]) {
  // Find the first usable time value under any of the possible names.
  const value = pickTimestamp(source, aliases);
  // Save it under the standard name, but only when something was found.
  if (value !== undefined) {
    target[key] = value;
  }
}
