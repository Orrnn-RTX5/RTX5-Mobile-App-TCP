/**
 * ============================================================================
 * FILE: candlesSocket/index.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   This is the "front door" of the candlesSocket folder. When another file
 *   imports from the candlesSocket folder, it really gets what this file
 *   hands out:
 *     - the candle socket service class,
 *     - the listener and record shapes from the types file,
 *     - and the ONE shared, ready-made service object for the whole app.
 *
 * WHY WE NEED IT
 *   The service used to live in one big file. It was split into smaller files
 *   (see the older note below). This file keeps the old import path working,
 *   so no other file had to change.
 *
 * WHO USES THIS FILE
 *   - app/_layout.tsx : pauses the candle socket when the app goes to the
 *     background and wakes it up when the app comes back to the screen.
 *   - src/services/brokerSessionCoordinator.ts : fully disconnects the candle
 *     socket on logout and when the user switches broker or account.
 *
 * HOW IT WORKS
 *   1. It passes the class and the shapes on to the importer unchanged.
 *   2. It asks the class for its single shared object once, when this file
 *      is first loaded, and hands that object out under a short name.
 *
 * MAP OF THIS FOLDER (src/domain/candles/ws)
 *   - candlesSocketProtocol.ts       : rules for talking to the server about
 *                                      candles: the allowed socket address,
 *                                      channel names, and how to unpack the
 *                                      candles inside a server message.
 *   - candlesSocket.test.ts          : tests for the protocol rules above.
 *   - liveCandlesEnginePolicy.ts     : small yes/no rules: where live candles
 *                                      come from (quote prices or server
 *                                      candles) and which candle list the
 *                                      chart should show.
 *   - liveCandlesEnginePolicy.test.ts: tests for those yes/no rules.
 *   - candlesSocket/                 : the candle socket service itself:
 *       - index.ts                   : this file, the front door.
 *       - CandlesWebSocketService.ts : the class that opens the socket, asks
 *                                      for candle channels, reconnects, and
 *                                      passes candles to the live candle engine.
 *       - types.ts                   : shapes of listeners and stream records.
 *       - authToken.ts               : reads the login token of the active
 *                                      session; builds the key of one stream.
 *       - authToken.test.ts          : tests that the token comes only from
 *                                      the active session.
 *
 * WORDS YOU WILL SEE
 *   - singleton : a class that has only ONE object for the whole app.
 *   - export    : make something usable by other files.
 *   - re-export : hand on something that was made in another file.
 */

/**
 * Public entry point for the candle WebSocket service.
 *
 * The original `candlesSocket.ts` was split for the 500-line ceiling:
 *   - `types.ts`                     — listener / subscription type aliases
 *   - `authToken.ts`                 — token reader + subscription key helper
 *   - `CandlesWebSocketService.ts`   — service class
 *
 * Imports of `../ws/candlesSocket` resolve to this file, preserving the
 * existing public surface (`candlesWsService`, `CandlesWebSocketService`).
 */
// ----------------------------------------------------------------------------
// SECTION 1: HAND ON THE CLASS AND THE SHAPES
// ----------------------------------------------------------------------------

// Hand on the service class, so other files can reach it through this folder.
export { CandlesWebSocketService } from './CandlesWebSocketService';

// Hand on the listener shapes and the stream record shape (types only, they
// disappear when the app is built).
export type { TickListener, ArrayListener, StreamListener, SubscriptionState } from './types';

// ----------------------------------------------------------------------------
// SECTION 2: THE ONE SHARED SERVICE OBJECT
// ----------------------------------------------------------------------------

// Bring the class in again, this time to use it inside this file.
import { CandlesWebSocketService } from './CandlesWebSocketService';

// The single shared candle socket service of the whole app. It is created
// once, when this file is first loaded. Everybody who imports it gets the
// same object, so there is never more than one candle socket.
export const candlesWsService = CandlesWebSocketService.getInstance();
