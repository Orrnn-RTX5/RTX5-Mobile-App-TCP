/**
 * ============================================================================
 * FILE: types.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   It gives short names to the kinds of "listener" functions that the live
 *   price socket can call. There is no logic here, only type names.
 *
 * WHY WE NEED IT
 *   A screen can say to the live price socket: "call me when a new price
 *   arrives". The function the screen hands over is called a listener.
 *   Writing the full shape of that function in many places is long and easy
 *   to get wrong, so the shape is named once in this file.
 *
 * WHO USES THIS FILE
 *   - QuotesWebSocketService (the live price socket in this folder). It keeps
 *     lists of these listeners and calls them for every new price.
 *
 * HOW IT WORKS (step by step)
 *   1. The shape of one price update is imported from the tick normalizer.
 *   2. Two listener names are declared. Today both have the same shape; the
 *      two names only say how the listener is used.
 *   3. The price update shape is exported again, so other files in this
 *      folder can import everything they need from one place.
 *
 * WORDS YOU WILL SEE
 *   - symbol   : the name of something you can trade, like EURUSD or XAUUSD.
 *   - tick     : one new price update for one symbol.
 *   - listener : a function that someone gives us so that we can call it
 *                later, when something happens.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The shape of one price update (symbol, bid price, ask price, time, ...).
// "import type" brings in only the type; no code is loaded at run time.
import type { QuoteTickEvent } from '../quoteTickNormalizer';

// ----------------------------------------------------------------------------
// SECTION 2: LISTENER TYPES
// A listener receives one price update and returns nothing.
// ----------------------------------------------------------------------------

// A listener that wants the updates of ONE symbol only.
// Example: a row on the Quotes screen that shows EURUSD.
export type SymbolTickListener = (tick: QuoteTickEvent) => void;

// A listener that wants the updates of EVERY symbol.
// Example: code that watches the whole feed.
export type GlobalTickListener = (tick: QuoteTickEvent) => void;

// ----------------------------------------------------------------------------
// SECTION 3: RE-EXPORT
// ----------------------------------------------------------------------------

// Pass the price update shape on, so users of this file do not need a
// second import from the tick normalizer.
export type { QuoteTickEvent };
