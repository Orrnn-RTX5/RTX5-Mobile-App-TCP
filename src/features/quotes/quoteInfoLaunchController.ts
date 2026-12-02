// =============================================================================
// FILE: quoteInfoLaunchController.ts
//
// What this file does:
// Makes opening "Properties" (Quote Details) and "Market Statistics" from the Quotes screen feel
// instant.
//
// When the user taps a symbol on the Quotes screen, an options sheet opens. If they pick
// Properties or Market Statistics, the real screen is heavy and takes time to build. So the app
// first shows a light copy of the screen (the "launch shell", drawn by QuoteInfoLaunchHost and
// QuoteInfoLaunchShell), and builds the real screen behind it. When the real screen has painted,
// the light copy is removed. The same trick is used when going back.
//
// The steps ("phases"):
// 1. prepared: while the options sheet is open, the tapped symbol is stored, so the shell already
//    shows the right symbol.
// 2. launching: the user picked an option. The shell is shown at once, and one frame later the
//    real screen is opened behind it.
// 3. covered: the real screen has painted on top, so the shell is hidden.
// 4. hidden: the handoff is finished.
//
// Safety: if the real screen never opens, a 5-second timer hides the shell. Every launch gets a
// new "revision" number, so a late action from an older tap can be recognised and ignored.
//
// Like the Add Symbol controller, one controller is shared by the app and kept on the global
// object, so a development hot reload reuses it.
//
// Used by: the Quotes screen (prepare, show, open), QuoteInfoLaunchHost (draws the shell), and the
// Symbol Details and Market Statistics screens (mark covered, finish, back cover).
// =============================================================================

// Imports: helpers that run a function after the next painted frame (or two), with a short
// fallback timer in case a frame is dropped, and the symbol name cleaner.
import { scheduleAfterVisualFrame, scheduleAfterVisualFrames } from '../../utils/afterVisualFrame';

/**
 * Controls the short handoff from a symbol option to Properties or Market
 * Statistics: prepare the symbol, show a lightweight screen, then open the real route.
 */
import { normalizeSymbol } from '../../domain/symbols';

// Which screen is being opened: Quote Details, Properties (Contract Specification), or Market Statistics.
export type QuoteInfoLaunchDestination = 'details' | 'properties' | 'market-statistics';

// The four steps of a launch, explained in the comment above.
// prepared: symbol is ready; launching: preview is visible; covered: the real
// screen has painted; hidden: the handoff has finished.
export type QuoteInfoLaunchPhase =
  | 'prepared'
  | 'launching'
  | 'covered'
  | 'hidden';

/**
 * The current launch state:
 * - destination: which screen.
 * - navigationStarted: true once the real screen has been asked to open.
 * - phase: the current step.
 * - revision: changes on every launch.
 * - symbol: the symbol being shown.
 * - visible: true only while the shell is on screen (phase "launching").
 */
export type QuoteInfoLaunchSnapshot = Readonly<{
  destination: QuoteInfoLaunchDestination;
  navigationStarted: boolean;
  phase: QuoteInfoLaunchPhase;

  /** Changes on every launch so delayed work from an older tap can be ignored. */
  revision: number;
  symbol: string;
  visible: boolean;
}>;

/**
 * A function (given by the host) that shows the shell for a destination at once, or hides it with
 * null.
 */
export type QuoteInfoLaunchVisualApplier = (
  destination: QuoteInfoLaunchDestination | null,
) => void;

/**
 * Everything the controller can do. Each action is explained where it is built below.
 */
export type QuoteInfoLaunchController = Readonly<{
  complete: (destination: QuoteInfoLaunchDestination) => boolean;
  getSnapshot: () => QuoteInfoLaunchSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  markCovered: (destination: QuoteInfoLaunchDestination) => boolean;
  prepare: (symbol: string) => void;
  registerVisualApplier: (applier: QuoteInfoLaunchVisualApplier) => () => void;
  show: (destination: QuoteInfoLaunchDestination, symbol: string) => number;
  startNavigation: (revision: number) => boolean;
  subscribe: (listener: () => void) => () => void;
}>;

// If the real screen has not taken over after 5 seconds, hide the shell anyway.
const QUOTE_INFO_LAUNCH_FALLBACK_MS = 5_000;

// Builds a new read-only state object. An empty symbol falls back to EURUSD. "visible" is worked
// out from the phase.
const createSnapshot = (
  phase: QuoteInfoLaunchPhase,
  destination: QuoteInfoLaunchDestination,
  symbol: string,
  navigationStarted: boolean,
  revision: number,
): QuoteInfoLaunchSnapshot => Object.freeze({
  destination,
  navigationStarted,
  phase,
  revision,

  // Clean symbol name, EURUSD when empty.
  symbol: normalizeSymbol(symbol || 'EURUSD'),

  // The shell is only on screen during the "launching" step.
  visible: phase === 'launching',
});

/**
 * Creates a new controller. It starts hidden, on Properties, with the given symbol (EURUSD by
 * default).
 */
export function createQuoteInfoLaunchController(
  initialSymbol = 'EURUSD',
): QuoteInfoLaunchController {
  // Who to tell when the state changes.
  const listeners = new Set<() => void>();

  // The 5-second safety timer, the current state, and the host's show/hide function.
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let snapshot = createSnapshot('hidden', 'properties', initialSymbol, false, 0);
  let visualApplier: QuoteInfoLaunchVisualApplier | null = null;

  // Stops the safety timer if it is running.
  const clearFallbackTimer = () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  // Saves a new state and tells every subscriber.
  const publish = (nextSnapshot: QuoteInfoLaunchSnapshot) => {
    snapshot = nextSnapshot;
    listeners.forEach((listener) => listener());
  };

  // Ends the current launch: hides the shell and moves to "hidden" with a new revision. Returns
  // false if it was already hidden.
  const reset = () => {
    // Remember whether there is anything to end, and stop the safety timer.
    const alreadyHidden = snapshot.phase === 'hidden';
    clearFallbackTimer();

    // Only hide the shell on screen if it is really showing. Doing it again when the real screen
    // already covers it would only slow down the Back tap.
    // Once the real route has covered the retained shell, its UI-thread value
    // is already zero. Repeating the synchronous visual write during Back can
    // wait behind Android/WebView rendering and starve the press frame.
    if (snapshot.visible) {
      visualApplier?.(null);
    }

    // Nothing to end.
    if (alreadyHidden) {
      return false;
    }

    // Move to "hidden", keep the screen and symbol, and bump the revision.
    publish(createSnapshot(
      'hidden',
      snapshot.destination,
      snapshot.symbol,
      false,
      snapshot.revision + 1,
    ));

    return true;
  };

  return Object.freeze({
    // Called when the real screen is left (it lost focus without a Back tap). Ends the launch, but
    // only if it is for this screen and not already finished.
    complete: (destination) => {
      if (snapshot.destination !== destination || snapshot.phase === 'hidden') {
        return false;
      }

      return reset();
    },

    // Returns the current state.
    getSnapshot: () => snapshot,

    // Ends the launch. With a revision, only if no newer launch has started since.
    hide: (revision?: number) => {
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      return reset();
    },

    // True while the shell is on screen.
    isVisible: () => snapshot.visible,

    // Called by the real screen once it has painted. Returns true when the shell was handed over.
    // The real screen has painted, so it can safely replace the preview.
    markCovered: (destination) => {
      // Ignore the call if it is for another screen, or if no launch is running.
      if (
        snapshot.destination !== destination
        || (snapshot.phase !== 'launching' && snapshot.phase !== 'covered')
      ) {
        return false;
      }

      // Stop the safety timer and hide the shell, because the real screen now shows.
      clearFallbackTimer();
      visualApplier?.(null);

      // Move to "covered" (only once; repeated calls change nothing).
      if (snapshot.phase !== 'covered') {
        publish(createSnapshot(
          'covered',
          snapshot.destination,
          snapshot.symbol,
          true,
          snapshot.revision,
        ));
      }

      return true;
    },

    // Stores the tapped symbol early, so the hidden shell already shows the right data when it is
    // revealed.
    prepare: (symbol) => {
      // Clean the symbol name (EURUSD when empty).
      // Remember the tapped symbol while the options sheet is still visible.
      const normalizedSymbol = normalizeSymbol(symbol || 'EURUSD');

      // Already prepared for this symbol: nothing to do.
      if (snapshot.symbol === normalizedSymbol && snapshot.phase !== 'launching') {
        return;
      }

      // Cancel any running launch: stop its timer and hide its shell.
      clearFallbackTimer();
      if (snapshot.visible) {
        visualApplier?.(null);
      }

      // Move to "prepared" with the new symbol and a new revision.
      publish(createSnapshot(
        'prepared',
        snapshot.destination,
        normalizedSymbol,
        false,
        snapshot.revision + 1,
      ));
    },

    // The host gives its show/hide function. It is applied right away so the screen matches the
    // current state. Returns a function that removes it (only if it is still the registered one).
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible ? snapshot.destination : null);

      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    // Starts a launch: shows the shell for the chosen screen and returns the new revision.
    show: (destination, symbol) => {
      // Stop an older safety timer, pick the next revision, and clean the symbol (falling back to
      // the prepared symbol, then EURUSD).
      clearFallbackTimer();
      const revision = snapshot.revision + 1;
      const normalizedSymbol = normalizeSymbol(symbol || snapshot.symbol || 'EURUSD');

      // Reveal the selected ready screen before starting route construction.
      visualApplier?.(destination);
      publish(createSnapshot(
        'launching',
        destination,
        normalizedSymbol,
        false,
        revision,
      ));

      // If this same launch is still "launching" after 5 seconds, hide the shell and end it.
      // Safety: hide the preview if the real route never finishes opening.
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;

        // Still stuck on this same launch: the real screen never took over.
        if (snapshot.phase === 'launching' && snapshot.revision === revision) {
          visualApplier?.(null);
          publish(createSnapshot(
            'hidden',
            snapshot.destination,
            snapshot.symbol,
            false,
            revision + 1,
          ));
        }
      }, QUOTE_INFO_LAUNCH_FALLBACK_MS);

      // The caller uses this number to open the real screen and to cancel only this launch.
      return revision;
    },

    // Marks that the real screen is being opened. Returns false (and the caller should not open
    // it) when this launch is no longer the current one.
    startNavigation: (revision) => {
      if (snapshot.phase !== 'launching' || snapshot.revision !== revision) {
        return false;
      }

      // Same state, but with "navigation started" set to true.
      publish(createSnapshot(
        'launching',
        snapshot.destination,
        snapshot.symbol,
        true,
        revision,
      ));

      return true;
    },

    // Adds a change listener and returns a function that removes it.
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// The global object with two extra fields: the shared controller and its version.
type QuoteInfoLaunchControllerGlobal = typeof globalThis & {
  __rtx5QuoteInfoLaunchController?: QuoteInfoLaunchController;
  __rtx5QuoteInfoLaunchControllerVersion?: number;
};

// Version of this controller's design. Raising it makes a hot reload create a fresh controller.
const QUOTE_INFO_LAUNCH_CONTROLLER_VERSION = 2;

// Look for a controller left by an earlier load of this file.
const controllerGlobal = globalThis as QuoteInfoLaunchControllerGlobal;
const existingController = controllerGlobal.__rtx5QuoteInfoLaunchController;

/**
 * The one shared controller. Reuse the existing one only if it has the same version and has all
 * the needed functions; otherwise create a new one.
 */
export const quoteInfoLaunchController =
  existingController
    && controllerGlobal.__rtx5QuoteInfoLaunchControllerVersion === QUOTE_INFO_LAUNCH_CONTROLLER_VERSION
    && typeof existingController.prepare === 'function'
    && typeof existingController.markCovered === 'function'
    && typeof existingController.registerVisualApplier === 'function'
    ? existingController
    : createQuoteInfoLaunchController();

// Store it on the global object for the next reload.
controllerGlobal.__rtx5QuoteInfoLaunchController = quoteInfoLaunchController;
controllerGlobal.__rtx5QuoteInfoLaunchControllerVersion = QUOTE_INFO_LAUNCH_CONTROLLER_VERSION;

/**
 * Short helpers so other files do not need the controller object. Ends the launch for this screen
 * (used when the real screen loses focus).
 */
export function completeQuoteInfoLaunch(destination: QuoteInfoLaunchDestination) {
  return quoteInfoLaunchController.complete(destination);
}

/**
 * Hides the shell and ends the launch (only the given launch, when a revision is passed).
 */
export function hideQuoteInfoLaunch(revision?: number) {
  return quoteInfoLaunchController.hide(revision);
}

/**
 * Tells the controller the real screen has painted, so the shell can go.
 */
export function markQuoteInfoLaunchCovered(destination: QuoteInfoLaunchDestination) {
  return quoteInfoLaunchController.markCovered(destination);
}

/**
 * Stores the tapped symbol while the options sheet is open.
 */
export function prepareQuoteInfoLaunch(symbol: string) {
  quoteInfoLaunchController.prepare(symbol);
}

/**
 * Shows the shell for a screen and symbol; returns the launch revision.
 */
export function showQuoteInfoLaunch(
  destination: QuoteInfoLaunchDestination,
  symbol: string,
) {
  return quoteInfoLaunchController.show(destination, symbol);
}

// Shows the shell again (and marks navigation started) and returns its revision. Used when the
// user taps Back on the real screen.
/**
 * Back cover: re-reveal the retained shell ABOVE the stack in this press turn
 * so the native pop never exposes a laggy Quotes remount. Caller pops the route
 * after one visual frame, then hideQuoteInfoLaunch(revision).
 */
export function beginQuoteInfoBackCover(
  destination: QuoteInfoLaunchDestination,
  symbol: string,
) {
  const revision = quoteInfoLaunchController.show(destination, symbol);
  quoteInfoLaunchController.startNavigation(revision);
  return revision;
}

/**
 * Runs the given "open the real screen" action one painted frame after the shell appeared, but
 * only if this launch is still the current one. Returns a function that cancels it.
 */
export function scheduleQuoteInfoLaunchNavigation(
  revision: number,
  action: () => void,
) {
  // Open the real screen only if the launch was not replaced or cancelled in the meantime.
  const runIfCurrent = () => {
    if (quoteInfoLaunchController.startNavigation(revision)) {
      action();
    }
  };

  // Shell is already on the UI thread from show(). Push the real route after
  // one paint frame so open stays Brokers+/New-Order class.
  return scheduleAfterVisualFrame(runIfCurrent);
}

// Hides the Back cover after two painted frames, but only if no newer launch started. Returns a
// cancel function.
/** Drop the back-cover shell after Quotes has had a chance to paint under it. */
export function scheduleQuoteInfoBackCoverRemoval(revision: number) {
  const hideIfCurrent = () => {
    quoteInfoLaunchController.hide(revision);
  };

  return scheduleAfterVisualFrames(hideIfCurrent);
}
