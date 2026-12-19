// =============================================================================
// FILE: src/dev/uiPerformanceDiagnostics.ts
//
// WHAT THIS FILE DOES
//   A speed checker for developers. When it is switched on, it records:
//   - how fast the app reacts to a tap or another action (traceUiInteraction),
//   - how fast a new screen is drawn after a screen change ("navigation"),
//   - when the JavaScript thread is blocked for too long (a "stall"),
//   - long pauses in live data from the server (recordUiFeedGap).
//   Each measurement is called a "sample". The newest 80 samples are kept in
//   memory, and they are also saved on the phone so they survive a restart.
//
// ONLY IN DEVELOPMENT, AND ONLY WHEN SWITCHED ON
//   Recording and saving are guarded by DEV_ENABLED, which is true only in
//   development builds. In a release build they do nothing.
//   Recording ALSO needs the store switch "enabled" to be true. It starts false.
//
// CURRENT STATE (checked 2026-11-12)
//   Nothing in the app mounts useUiPerformanceDiagnosticsRuntime() or the panel
//   UiInteractionDiagnosticsOverlay, and nothing calls setEnabled(true).
//   So "enabled" stays false, and calls such as recordUiFeedGap() return at
//   once without recording anything. To use this tool again, something must
//   call setEnabled(true); mount the runtime hook as well to get the stall and
//   screen-change checks.
//
// SECTIONS
//   1  Settings and small timing helpers
//   2  The store (shared state, made with the "zustand" library)
//   3  Saving to and loading from the phone (AsyncStorage)
//   4  Recording samples: taps, screen changes and pauses in live data
//   5  The stall watchdog (finds a blocked JavaScript thread)
//   6  The React hook that starts everything
//
// RELATED FILES
//   uiPerformanceDiagnostics.helpers.ts    grading and text formatting
//   uiInteractionDiagnostics.ts            old file name that re-exports this file
//   src/ui/components/UiInteractionDiagnosticsOverlay.tsx   the on-screen panel
// =============================================================================

// AsyncStorage: simple key/value storage on the phone. It survives app restarts.
import AsyncStorage from '@react-native-async-storage/async-storage';

// AppState tells us whether the app is in front ('active') or in the background.
// NativeEventSubscription is the type of the handle we get back when we start
// listening; we call .remove() on it to stop listening.
import { AppState, type AppStateStatus, type NativeEventSubscription } from 'react-native';

// React hooks: useEffect runs code after a component appears or changes;
// useRef keeps a value between renders without causing a new render.
import { useEffect, useRef } from 'react';

// zustand: a small library for shared state (a "store") that any component
// can read.
import { create, type StoreApi, type UseBoundStore } from 'zustand';

// Pure helpers from the helpers file: building, grading and trimming samples.
import {
  buildUiFeedGapSample,
  buildUiThreadStallSample,
  resolveUiPerformanceSeverity,
  trimUiPerformanceSamples,
  type UiPerformanceSample,
  type UiPerformanceSampleKind,
} from './uiPerformanceDiagnostics.helpers';

// -----------------------------------------------------------------------------
// SECTION 1 - Settings and small timing helpers
// -----------------------------------------------------------------------------

// true only in a development build. (__DEV__ is set by React Native. The
// typeof check avoids a crash where __DEV__ does not exist, like Node tests.)
const DEV_ENABLED = typeof __DEV__ !== 'undefined' && __DEV__;

// Keep at most 80 samples (the newest ones).
const SAMPLE_LIMIT = 80;

// The name under which the samples are saved on the phone. The "v1" at the end
// lets a future version use a new name if the saved format changes.
const STORAGE_KEY = 'rtx5-ui-performance-diagnostics-v1';

// After a new sample, wait 2 seconds before saving. If more samples arrive in
// that time, the wait starts again, so a burst of samples is saved only once.
const STORAGE_FLUSH_DEBOUNCE_MS = 2_000;

// The stall watchdog's timer should tick every 500 ms.
const UI_STALL_WATCHDOG_INTERVAL_MS = 500;

// A tick that arrives 180 ms late (or later) is recorded as a stall.
const UI_STALL_RECORD_THRESHOLD_MS = 180;

// Gives the current time in milliseconds.
// performance.now() is a precise timer that counts from the app start. If it
// does not exist, Date.now() (the normal clock) is used instead.
const getNow = () =>
  typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now();

// Runs `callback` just before the next screen frame is drawn.
// requestAnimationFrame is the normal way to do that. If it does not exist,
// wait 16 ms instead (about one frame at 60 frames per second).
const runOnNextFrame = (callback: () => void) => {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(() => callback());
    return;
  }

  setTimeout(callback, 16);
};

// Runs `callback` when the app is idle (has no other work to do).
// requestIdleCallback does exactly that. If it does not exist, run it as soon
// as the current work is finished (setTimeout with 0 ms).
const runAfterInteractions = (callback: () => void) => {
  if (typeof globalThis.requestIdleCallback === 'function') {
    globalThis.requestIdleCallback(() => callback());
    return;
  }

  setTimeout(callback, 0);
};

// Makes a unique id like '1731400000000-k3j9xa': the current time in ms, a
// dash, and 6 random letters/digits. Math.random().toString(36) gives text
// like '0.k3j9xa2m', and slice(2, 8) cuts out the 6 characters after '0.'.
const createSampleId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// -----------------------------------------------------------------------------
// SECTION 2 - The store (shared state)
// -----------------------------------------------------------------------------

// What the store holds, and the actions it offers.
type UiPerformanceDiagnosticsState = {
  enabled: boolean; // is recording switched on? (starts as false)
  hasHydrated: boolean; // have the saved samples been loaded from the phone yet?
  samples: UiPerformanceSample[]; // the recorded samples, newest first
  clearSamples: () => void; // delete all samples
  recordSample: (sample: UiPerformanceSample) => void; // add one sample
  setEnabled: (enabled: boolean) => void; // switch recording on or off
  setHasHydrated: (hydrated: boolean) => void; // mark loading as finished
};

// The part of the state that is saved on the phone (data only, no functions).
type UiPerformancePersistencePayload = {
  enabled: boolean;
  samples: UiPerformanceSample[];
};

// Bookkeeping for saving and loading. These are plain variables of this file,
// not part of the store, because the screen never needs to show them.
// true once loading has started, so loading happens only once:
let persistenceHydrationStarted = false;

// The waiting timer of a delayed save (null when no save is waiting):
let persistenceFlushTimer: ReturnType<typeof setTimeout> | null = null;

// The save that is running right now (null when none is running):
let persistenceFlushInFlight: Promise<void> | null = null;

// Static zero-overhead stub used in production builds (`!DEV_ENABLED`) so
// release bundles never instantiate a Zustand store or touch AsyncStorage.
type UiPerformanceDiagnosticsStore = UseBoundStore<StoreApi<UiPerformanceDiagnosticsState>>;

const EMPTY_SAMPLES: UiPerformanceSample[] = [];
const NOOP = () => {};

const PROD_DIAGNOSTICS_STATE: UiPerformanceDiagnosticsState = {
  enabled: false,
  hasHydrated: true,
  samples: EMPTY_SAMPLES,
  clearSamples: NOOP,
  recordSample: NOOP,
  setEnabled: NOOP,
  setHasHydrated: NOOP,
};

function createProdDiagnosticsStub(): UiPerformanceDiagnosticsStore {
  const useStub = (<T = UiPerformanceDiagnosticsState>(
    selector?: (state: UiPerformanceDiagnosticsState) => T,
  ) => (selector ? selector(PROD_DIAGNOSTICS_STATE) : PROD_DIAGNOSTICS_STATE)) as UiPerformanceDiagnosticsStore;

  useStub.getState = () => PROD_DIAGNOSTICS_STATE;
  useStub.getInitialState = () => PROD_DIAGNOSTICS_STATE;
  useStub.setState = NOOP;
  useStub.subscribe = () => NOOP;
  return useStub;
}

// The store itself. In development builds, create(...) builds the real Zustand
// store; in production builds (`!DEV_ENABLED`), export the zero-overhead stub
// without allocating a Zustand store or scheduling AsyncStorage persistence.
export const useUiPerformanceDiagnostics: UiPerformanceDiagnosticsStore = DEV_ENABLED
  ? create<UiPerformanceDiagnosticsState>((set) => ({
      // Starting values.
      enabled: false,
      hasHydrated: false,
      samples: [],

      // Delete all samples, then save the empty list right away.
      clearSamples: () => {
        set({ samples: [] });
        scheduleUiPerformanceSnapshotPersist(true);
      },

      // Put the new sample at the FRONT of the list (newest first) and cut the
      // list to 80. Then save later (after 2 seconds), not right away.
      recordSample: (sample) => {
        set((state) => ({
          samples: trimUiPerformanceSamples([sample, ...state.samples], SAMPLE_LIMIT),
        }));

        scheduleUiPerformanceSnapshotPersist(false);
      },

      // Switch recording on or off, then save right away.
      setEnabled: (enabled) => {
        set({ enabled });
        scheduleUiPerformanceSnapshotPersist(true);
      },

      // Mark that loading the saved data is finished.
      setHasHydrated: (hydrated) => set({ hasHydrated: hydrated }),
    }))
  : createProdDiagnosticsStub();

// Old names, kept so that older code still works.
export const useUiInteractionDiagnostics = useUiPerformanceDiagnostics;

export type UiInteractionSample = UiPerformanceSample;

// The grade type ('ok' | 'warning' | 'slow'), taken from the sample type.
export type UiPerformanceSeverity = UiPerformanceSample['severity'];

// -----------------------------------------------------------------------------
// SECTION 3 - Saving to and loading from the phone
// -----------------------------------------------------------------------------

// Takes the part of the store that we save: the on/off switch and the samples.
function getUiPerformancePersistencePayload(): UiPerformancePersistencePayload {
  // getState() reads the store's current values from outside React.
  const state = useUiPerformanceDiagnostics.getState();

  return {
    enabled: state.enabled,
    samples: state.samples,
  };
}

// Saves the current data on the phone right now.
// "async" means this function can wait for slow work (here: the storage).
async function persistUiPerformanceSnapshotNow() {
  // Release build: never save anything.
  if (!DEV_ENABLED) {
    return;
  }

  // Collect what to save.
  const payload = getUiPerformancePersistencePayload();

  // Start the save. JSON.stringify turns the data into text, because
  // AsyncStorage can only store text.
  persistenceFlushInFlight = AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(payload))

    // If the save fails, only write a log line. Do not crash the app.
    .catch((error) => {
      console.log('[UI Perf] Failed to persist diagnostics snapshot', error);
    })

    // Success or failure: the save is no longer running.
    .finally(() => {
      persistenceFlushInFlight = null;
    });

  // Wait until the save has finished.
  await persistenceFlushInFlight;
}

/**
 * Plans a save.
 * - immediate = true:  save right now.
 * - immediate = false: save in 2 seconds. If another request comes in before
 *   that, the 2 seconds start again, so a burst of samples is saved only once
 *   (this is called "debouncing").
 */
function scheduleUiPerformanceSnapshotPersist(immediate: boolean) {
  // Release build: never save anything.
  if (!DEV_ENABLED) {
    return;
  }

  // Cancel a save that is still waiting. It is replaced below.
  if (persistenceFlushTimer) {
    clearTimeout(persistenceFlushTimer);
    persistenceFlushTimer = null;
  }

  // Save now. "void" means: start it, but do not wait for it to finish.
  if (immediate) {
    void persistUiPerformanceSnapshotNow();
    return;
  }

  // Save later: start the 2-second timer.
  persistenceFlushTimer = setTimeout(() => {
    // The timer has fired, so forget it...
    persistenceFlushTimer = null;

    // ...and save.
    void persistUiPerformanceSnapshotNow();
  }, STORAGE_FLUSH_DEBOUNCE_MS);
}

/**
 * Loads the saved data from the phone into the store ("hydration").
 * It runs only once per app start, and only in development builds.
 */
async function hydrateUiPerformanceDiagnosticsFromStorage() {
  // Stop early in a release build, or if loading has already started.
  if (!DEV_ENABLED || persistenceHydrationStarted) {
    // In a release build there is nothing to load, so mark loading as done.
    if (!DEV_ENABLED) {
      useUiPerformanceDiagnostics.getState().setHasHydrated(true);
    }

    return;
  }

  // Remember that loading has started, so a second call does nothing.
  persistenceHydrationStarted = true;

  // try / catch / finally: "try" runs the code; if it throws an error, "catch"
  // handles it; "finally" runs at the end in EVERY case (even after "return").
  try {
    // Read the saved text. It is null if nothing was saved yet.
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return;
    }

    // Turn the text back into data. Partial<...> means every field may be
    // missing, so each field is checked below before it is used.
    const parsed = JSON.parse(raw) as Partial<UiPerformancePersistencePayload> | null;

    // Not an object (for example the saved text was "null")? Then ignore it.
    if (!parsed || typeof parsed !== 'object') {
      return;
    }

    // Copy the saved values into the store, but only the ones that look right.
    useUiPerformanceDiagnostics.setState((state) => ({
      // Use the saved on/off switch only if it really is true or false.
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : state.enabled,

      // Use the saved samples only if they are a list. filter(Boolean) drops
      // empty entries (like null), and the list is cut to 80 again.
      samples: Array.isArray(parsed.samples)
        ? trimUiPerformanceSamples(parsed.samples.filter(Boolean) as UiPerformanceSample[], SAMPLE_LIMIT)
        : state.samples,
    }));
  } catch (error) {
    // Broken saved data, or a storage error: write a log line and carry on.
    console.log('[UI Perf] Failed to rehydrate persisted diagnostics', error);
  } finally {
    // In every case (loaded, nothing saved, or error), loading is now done.
    useUiPerformanceDiagnostics.getState().setHasHydrated(true);
  }
}

// -----------------------------------------------------------------------------
// SECTION 4 - Recording samples
// -----------------------------------------------------------------------------

// Should we record right now? Only in a development build AND when switched on.
const shouldCaptureUiDiagnostics = () =>
  DEV_ENABLED && useUiPerformanceDiagnostics.getState().enabled;

// Adds a sample to the store, but only when recording is on.
function recordUiPerformanceSample(sample: UiPerformanceSample) {
  if (!shouldCaptureUiDiagnostics()) {
    return;
  }

  useUiPerformanceDiagnostics.getState().recordSample(sample);
}

// The two sample kinds that measure a user action or a screen change.
// Extract<A, B> keeps only the parts of A that also appear in B.
type UiTraceKind = Extract<UiPerformanceSampleKind, 'interaction' | 'navigation'>;

// Optional settings for one measurement.
type UiTraceOptions = {
  context?: string; // extra info saved with the sample
  kind?: UiTraceKind; // 'interaction' (the default) or 'navigation'
};

/**
 * Finishes a measurement that started at `startedAtMs`:
 * 1. waits for the next screen frame and notes the time (nextFrameMs),
 * 2. then waits until the app is idle and notes the time again (settledMs),
 * 3. then records the sample together with its grade.
 * handlerMs is how long the action's own code ran.
 */
function finalizeUiTrace(
  label: string,
  startedAtMs: number,
  handlerFinishedAtMs: number,
  options: UiTraceOptions = {},
) {
  // No kind given? Then it is a user action ('interaction').
  const kind = options.kind ?? 'interaction';

  // Step 1: wait for the next frame.
  runOnNextFrame(() => {
    // Time from the start until this frame.
    const nextFrameMs = getNow() - startedAtMs;

    // Step 2: wait until the app is idle.
    runAfterInteractions(() => {
      // Time from the start until the app was idle.
      const settledMs = getNow() - startedAtMs;

      // How long the action's own code took.
      const handlerMs = handlerFinishedAtMs - startedAtMs;

      // Step 3: save the sample (this only keeps it if recording is on).
      recordUiPerformanceSample({
        id: createSampleId(),
        kind,
        label,
        startedAtMs,
        handlerMs,
        nextFrameMs,
        settledMs,
        context: options.context,

        // The real date and time now, like '2026-11-12T10:15:00.000Z'.
        recordedAtIso: new Date().toISOString(),

        // The grade, using the limits from the helpers file.
        severity: resolveUiPerformanceSeverity({
          kind,
          handlerMs,
          nextFrameMs,
          settledMs,
        }),
      });
    });
  });
}

/**
 * Runs `action` and measures how fast the app reacts to it.
 * Example (made up): traceUiInteraction('chart.buy.press', () => openTicket());
 * When recording is off, it simply runs the action and measures nothing.
 */
export function traceUiInteraction(
  label: string,
  action: () => void,
  options: UiTraceOptions = {},
) {
  // Release build or recording off: just run the action with zero overhead.
  if (!DEV_ENABLED || !shouldCaptureUiDiagnostics()) {
    action();
    return;
  }

  // Note the start time.
  const startedAtMs = getNow();

  // Will hold the time when the action finished.
  let handlerFinishedAtMs = startedAtMs;

  // try / finally: the "finally" part runs even when the action throws an
  // error, so the measurement is always finished. The error itself still goes
  // on to whoever called this function.
  try {
    action();
  } finally {
    handlerFinishedAtMs = getNow();
    finalizeUiTrace(label, startedAtMs, handlerFinishedAtMs, options);
  }
}

/**
 * Records a long pause between two live data messages.
 * - label:   which feed it was, for example 'quotes.ws.gap'
 * - gapMs:   how long the pause was, in milliseconds
 * - context: optional extra info, for example '3 active symbol(s)'
 * Called by QuotesWebSocketService.ts and ChartScreen.native.tsx.
 */
export function recordUiFeedGap(label: string, gapMs: number, context?: string) {
  // Release build or recording off: zero-overhead no-op.
  if (!DEV_ENABLED || !shouldCaptureUiDiagnostics()) {
    return;
  }

  recordUiPerformanceSample(
    buildUiFeedGapSample({
      id: createSampleId(),
      label,
      gapMs,
      context,

      // The pause started gapMs ago.
      startedAtMs: getNow() - gapMs,
      recordedAtIso: new Date().toISOString(),
    }),
  );
}

// -----------------------------------------------------------------------------
// SECTION 5 - The stall watchdog
//
// How it finds a blocked JavaScript thread:
//   JavaScript runs one thing at a time. While some code runs for a long time,
//   timers cannot fire on time. The watchdog starts a timer that should fire
//   every 500 ms. Each time it fires, it checks how LATE it is:
//       late = (time since the last tick) - 500
//   If it is 180 ms late or more, the thread was blocked for about that long,
//   and a 'stall' sample is recorded.
// -----------------------------------------------------------------------------

// How many parts of the app asked for the watchdog. It runs while this is
// above 0. Counting lets several users share one timer.
let uiStallWatchdogConsumers = 0;

// The repeating timer (null while the watchdog is stopped).
let uiStallWatchdogTimer: ReturnType<typeof setInterval> | null = null;

// The watchdog's listener for "the app moved to the background or front".
let uiStallAppStateSubscription: NativeEventSubscription | null = null;

// When the timer last ticked (or when the app state last changed).
let uiStallLastTickAtMs = 0;

// The latest app state: initialized lazily inside startUiStallWatchdog (DEV only).
let uiStallAppState: AppStateStatus = 'active';

// A second listener (see SECTION 6) that saves the samples when the app
// leaves the front.
let uiPerformancePersistenceAppStateSubscription: NativeEventSubscription | null = null;

// Starts the watchdog. If it already runs, it just counts one more user.
function startUiStallWatchdog() {
  // Release build: never run.
  if (!DEV_ENABLED) {
    return;
  }

  // One more user.
  uiStallWatchdogConsumers += 1;

  // Already running? Then nothing else to do.
  if (uiStallWatchdogTimer) {
    return;
  }

  // First start: note the time and the app state.
  uiStallLastTickAtMs = getNow();
  uiStallAppState = AppState.currentState;

  // When the app goes to the background and comes back, timers pause. That
  // pause is not a stall, so on every app-state change we reset the time.
  uiStallAppStateSubscription = AppState.addEventListener('change', (nextState) => {
    uiStallAppState = nextState;
    uiStallLastTickAtMs = getNow();
  });

  // The repeating check, every 500 ms.
  uiStallWatchdogTimer = setInterval(() => {
    const now = getNow();

    // How late this tick is (see the explanation at the top of this section).
    const driftMs = now - uiStallLastTickAtMs - UI_STALL_WATCHDOG_INTERVAL_MS;
    uiStallLastTickAtMs = now;

    // Ignore ticks while the app is not in front (timers can be paused then).
    if (uiStallAppState !== 'active') {
      return;
    }

    // Small delays are normal. Only 180 ms or more counts as a stall.
    if (driftMs < UI_STALL_RECORD_THRESHOLD_MS) {
      return;
    }

    // Record the stall (it is only kept if recording is switched on).
    recordUiPerformanceSample(
      buildUiThreadStallSample({
        id: createSampleId(),
        startedAtMs: now - driftMs, // about when the block started
        blockedMs: driftMs,
        context: `watchdog drift over ${UI_STALL_WATCHDOG_INTERVAL_MS}ms cadence`,
        recordedAtIso: new Date().toISOString(),
      }),
    );
  }, UI_STALL_WATCHDOG_INTERVAL_MS);
}

// Stops the watchdog when its last user is gone.
function stopUiStallWatchdog() {
  // Release build: it never ran, so there is nothing to stop.
  if (!DEV_ENABLED) {
    return;
  }

  // One user less. Math.max(0, ...) makes sure the count never goes below 0.
  uiStallWatchdogConsumers = Math.max(0, uiStallWatchdogConsumers - 1);

  // Other users still need it? Keep it running.
  if (uiStallWatchdogConsumers > 0) {
    return;
  }

  // Nobody needs it any more: stop the timer...
  if (uiStallWatchdogTimer) {
    clearInterval(uiStallWatchdogTimer);
    uiStallWatchdogTimer = null;
  }

  // ...and stop listening to app-state changes. ("?." skips this if there is
  // no listener.)
  uiStallAppStateSubscription?.remove();
  uiStallAppStateSubscription = null;
}

// -----------------------------------------------------------------------------
// SECTION 6 - The React hook that starts everything
// -----------------------------------------------------------------------------

/**
 * A React hook that switches the diagnostics machinery on for the whole app.
 * Call it once, near the root of the app, and pass the current screen path
 * (for example '/chart'). It:
 *  - loads the saved samples, starts the stall watchdog, and saves the
 *    samples whenever the app leaves the front (development builds only);
 *  - measures every screen change (each time `pathname` changes).
 * Note: nothing calls this hook today (checked 2026-11-12).
 */
export function useUiPerformanceDiagnosticsRuntime(pathname: string) {
  // Release build: skip hooks, effects, and navigation trace scheduling entirely.
  // (`DEV_ENABLED` is a bundle-time constant, so this branch never changes per render.)
  if (!DEV_ENABLED) {
    return;
  }

  // Remembers the previous path between renders (null before the first run).
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const previousPathRef = useRef<string | null>(null);

  // Effect 1: runs once, when the component that uses this hook first appears.
  // (The empty list [] at the end means "run only once".)
  // eslint-disable-next-line react-hooks/rules-of-hooks
  useEffect(() => {
    // Release build: do nothing.
    if (!DEV_ENABLED) {
      return;
    }

    // Load the saved samples. It runs in the background; we do not wait for it.
    void hydrateUiPerformanceDiagnosticsFromStorage();

    // Start the stall watchdog.
    startUiStallWatchdog();

    // Save the samples right away whenever the app leaves the front (for
    // example the user switches to another app). This listener is made only
    // once and never removed; it lives as long as the app.
    if (!uiPerformancePersistenceAppStateSubscription) {
      uiPerformancePersistenceAppStateSubscription = AppState.addEventListener('change', (nextState) => {
        if (nextState !== 'active') {
          scheduleUiPerformanceSnapshotPersist(true);
        }
      });
    }

    // The "clean-up" function: React runs it when the component goes away.
    // It tells the watchdog that there is one user less.
    return () => stopUiStallWatchdog();
  }, []);

  // Effect 2: runs every time `pathname` changes (a screen change).
  // eslint-disable-next-line react-hooks/rules-of-hooks
  useEffect(() => {
    const previousPath = previousPathRef.current;

    // The very first run: only remember the path. No screen change happened yet.
    if (!previousPath) {
      previousPathRef.current = pathname;
      return;
    }

    // Same path as before: nothing to measure.
    if (previousPath === pathname) {
      return;
    }

    // Measure how fast the new screen settles, starting now. This effect runs
    // after React has already rendered the new screen, so the "handler" time
    // is 0 (start time and handler end time are the same moment).
    // (In a release build this still runs, but the final record step does
    // nothing, because recording is off.)
    const startedAtMs = getNow();
    finalizeUiTrace(`route ${previousPath} -> ${pathname}`, startedAtMs, startedAtMs, {
      kind: 'navigation',
      context: pathname,
    });

    // Remember the new path for the next change.
    previousPathRef.current = pathname;
  }, [pathname]);
}
