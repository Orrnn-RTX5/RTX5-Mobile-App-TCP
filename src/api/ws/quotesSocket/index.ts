/**
 * ============================================================================
 * FILE: index.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   It is the front door of this folder. When other code imports the folder
 *   "quotesSocket", it gets this file. It hands out:
 *     - the one live price socket that the whole app shares,
 *     - the class of that socket,
 *     - the shape of one price update (a "tick").
 *
 * WHY WE NEED IT
 *   1. The socket code was once one big file. It was split into several
 *      smaller files (see the map below). This file keeps the old import path
 *      working, so no other part of the app had to change.
 *   2. The app must have exactly ONE live price socket. Two sockets would
 *      double the network traffic and could show two different prices. This
 *      file makes sure that the same socket is reused, even after a hot
 *      reload in development.
 *
 * WHO USES THIS FILE
 *   About ten files import the shared socket from here, for example:
 *   the Quotes screen, the Chart screen, the Trade screen, the live quotes
 *   hook, the live candles hook, the market data queries, the app start-up
 *   code, the broker session coordinator, the Settings screen, the side menu
 *   and the feed health banner.
 *
 * HOW IT WORKS (step by step)
 *   1. Pass the socket class and the price update type on to the importers.
 *   2. Look in a slot on the global object for a socket made earlier.
 *   3. If the slot is empty, ask the class for its one shared socket and put
 *      it in the slot.
 *   4. Export that socket. Every importer gets the very same object.
 *
 * MAP OF THIS FOLDER (what each file is for)
 *   Source files:
 *   - index.ts                    : this file, the front door of the folder.
 *   - QuotesWebSocketService.ts   : the live price socket itself. It opens the
 *                                   connection to the price feed, asks for the
 *                                   symbols and candles that screens need,
 *                                   retries when the line drops, watches for
 *                                   silence, and gives every new price to the
 *                                   screens that listen.
 *   - tickProcessor.ts            : reads each message from the feed, finds
 *                                   the prices and candles inside, cleans them
 *                                   and sends them on (to listeners, to the
 *                                   chart and to the waiting list).
 *   - flushPipeline.ts            : writes the waiting prices into the app's
 *                                   price store about once per screen frame,
 *                                   instead of once per message.
 *   - candleSubscriptions.ts      : builds the "send me live candles" and
 *                                   "stop sending candles" requests.
 *   - quoteSocketFailurePolicy.ts : the rules for a closed socket, for a
 *                                   silent socket, and the market open check.
 *   - quoteSocketDiagnostics.ts   : removes secrets from the socket address
 *                                   before the address is written to a log.
 *   - types.ts                    : short names for the listener functions.
 *   Test files (each one checks the file with the same name, or the feed):
 *   - candleSubscriptions.test.ts      : checks the candle request messages.
 *   - feedContractFrames.test.ts       : checks real example messages from
 *                                        the server go the right way.
 *   - flushPipeline.test.ts            : checks how prices are written to
 *                                        the store.
 *   - quoteSocketDiagnostics.test.ts   : checks that secrets are removed from
 *                                        the address.
 *   - quoteSocketFailurePolicy.test.ts : checks the close, silence and
 *                                        market rules.
 *   - tickProcessor.test.ts            : checks how messages are read and
 *                                        turned into prices and candles.
 *
 * WORDS YOU WILL SEE
 *   - singleton    : a class of which only one object is ever made.
 *   - global object: an object that every file of the app can reach. It
 *                    lives as long as the app runs.
 *   - hot reload   : in development, saving a file makes the app run that file
 *                    again without a full restart.
 *   - re-export    : pass on something that was imported, so users can get it
 *                    from this file.
 */
/**
 * Public entry for the quote WebSocket service.
 *
 * The original `quotesSocket.ts` was split for the 500-line ceiling:
 *   - `types.ts`                    — listener type aliases
 *   - `tickProcessor.ts`            — payload demux + per-tick normalization
 *   - `flushPipeline.ts`            — rAF/setTimeout flush into Zustand
 *   - `QuotesWebSocketService.ts`   — connection/subscription state machine
 *
 * Imports of `../api/ws/quotesSocket` resolve here, preserving the existing
 * `quotesWsService` singleton and `QuoteTickEvent` re-export.
 */

// ----------------------------------------------------------------------------
// SECTION 1: RE-EXPORTS
// Things this file only passes on.
// ----------------------------------------------------------------------------

// Pass the socket class on, so other code can use its type from this folder.
export { QuotesWebSocketService } from './QuotesWebSocketService';

// Pass on the shape of one price update. Screens use it for the ticks they get.
export type { QuoteTickEvent } from '../quoteTickNormalizer';

// ----------------------------------------------------------------------------
// SECTION 2: IMPORT FOR USE IN THIS FILE
// ----------------------------------------------------------------------------

// Bring the class in once more, this time to use it below. The export line
// above only passes it on; it does not make the name usable in this file.
import { QuotesWebSocketService } from './QuotesWebSocketService';

// ----------------------------------------------------------------------------
// SECTION 3: ONE SHARED SOCKET FOR THE WHOLE APP
// ----------------------------------------------------------------------------

// The type of the global object plus one extra, optional slot. The slot holds
// the one live price socket.
type GlobalQuotesWebSocketRegistry = typeof globalThis & {
  // The slot. The long, unusual name makes a clash with other code very
  // unlikely. It is empty until this file runs for the first time.
  __RTX5_QUOTES_WS_SERVICE__?: QuotesWebSocketService;
};

// The global object, seen through the type above, so we may read and write
// the slot without type errors.
const quotesWebSocketRegistry = globalThis as GlobalQuotesWebSocketRegistry;

// THE live price socket that the whole app uses.
// Why the global slot: in development a hot reload can run this file and the
// class file again. The class would then forget its one object and build a
// new one, with a second socket. The global object survives the reload, so
// the socket that already exists is found and used again.
export const quotesWsService =
  // If the slot already holds a socket, use that one.
  quotesWebSocketRegistry.__RTX5_QUOTES_WS_SERVICE__ ??
  // Otherwise ask the class for its one shared socket, and store it in the
  // slot so the next run of this file finds it.
  (quotesWebSocketRegistry.__RTX5_QUOTES_WS_SERVICE__ = QuotesWebSocketService.getInstance());
