// ============================================================================
// FILE: src/state/themeMode.ts
// WHAT THIS FILE DOES:
//   Implements the two-phase theme mode clock (`themeMode` for immediate first-
//   frame chrome vs. `retainedThemeMode` for pre-mounted retained tab scenes and
//   the Chart WebView), imperative visual appliers for zero-latency native surface
//   updates, post-paint task coalescing, and React hooks (`useThemeMode`,
//   `useIsDarkTheme`, `useDeferredThemeMode`, `useActiveOrDeferredThemeMode`).
//
// WHAT THIS DOES IN THE UI:
//   - When the user toggles Dark / Light mode in the navigation drawer, `themeMode`
//     and registered `ImmediateThemeVisualApplier` callbacks update the drawer,
//     status bar, and navigation chrome on the very first frame.
//   - Heavy retained tab trees and the Chart WebView subscribe to `retainedThemeMode`
//     (via `ThemeModeRenderPriorityContext` or `{ active: false }`), which updates
//     right after the first themed frame paints so the drawer toggle never stutters.
// ============================================================================

import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

// Import Zustand store factory.
import { create } from 'zustand';

// Import the `ThemeMode` union type ('dark' | 'light').
import type { ThemeMode } from './userPreferences/types';

// Import the visual-frame scheduler that runs callbacks after the next painted frame.
import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame';

// Shape of the Zustand store holding both the immediate and retained theme clocks.
type ThemeModeState = {
  // UI: Immediate theme clock read by the drawer, status bar, and active chrome.
  themeMode: ThemeMode;

  // UI: Post-paint settled theme clock read by retained tab scenes and background trees.
  retainedThemeMode: ThemeMode;

  // Updates `themeMode` synchronously for the first painted frame.
  setImmediateThemeMode: (mode: ThemeMode) => void;

  // Updates `retainedThemeMode` after the immediate frame has painted.
  setRetainedThemeMode: (mode: ThemeMode) => void;
};

// Callback signature for imperative native/surface visual appliers (e.g., system bars, native backgrounds).
type ImmediateThemeVisualApplier = (mode: ThemeMode) => void;

// Callback signature for non-visual work (e.g., persistence mirroring) deferred until after first paint.
type ThemeModePostPaintTask = () => void;

// Priority levels determining whether a subtree reads `themeMode` ('immediate') or `retainedThemeMode` ('retained').
export type ThemeModeRenderPriority = 'immediate' | 'retained';

/**
 * Retained screen trees use the settled theme clock so they cannot block the
 * drawer's first light/dark paint. Hidden pre-mounted trees stay subscribed to
 * that clock so native navigation can never reveal a stale palette.
 */
// UI: React Context allowing retained screen hosts to switch their entire subtree to the `retained` theme clock.
export const ThemeModeRenderPriorityContext =
  createContext<ThemeModeRenderPriority>('immediate');

// Registry of imperative visual applier callbacks invoked synchronously on theme change.
const immediateThemeVisualAppliers = new Set<ImmediateThemeVisualApplier>();

// Queue of post-paint tasks coalesced behind the first themed frame.
const themeModePostPaintTasks = new Set<ThemeModePostPaintTask>();

// Tracks the last mode applied to `immediateThemeVisualAppliers` to avoid redundant imperative calls.
let lastAppliedImmediateVisualMode: ThemeMode | null = null;

// Holds the target `ThemeMode` waiting to be committed to `retainedThemeMode` after first paint.
let pendingRetainedThemeMode: ThemeMode | null = null;

// Flag indicating whether a post-paint flush is currently scheduled with `scheduleAfterVisualFrame`.
let themeModePostPaintScheduled = false;

// Re-entrancy guard indicating whether `flushThemeModePostPaintWork` is actively executing.
let themeModePostPaintFlushing = false;

// UI: Global Zustand store holding the two-phase `themeMode` and `retainedThemeMode` clocks.
export const useThemeModeState = create<ThemeModeState>()((set) => ({
  // Default immediate theme mode at app launch is White (light).
  themeMode: 'light',

  // Default retained theme mode at app launch is White (light).
  retainedThemeMode: 'light',

  // Updates `themeMode` only when the mode actually changes to prevent redundant re-renders.
  setImmediateThemeMode: (mode) =>
    set((state) => (state.themeMode === mode ? state : { themeMode: mode })),

  // Updates `retainedThemeMode` only when the mode actually changes.
  setRetainedThemeMode: (mode) =>
    set((state) => (
      state.retainedThemeMode === mode
        ? state
        : { retainedThemeMode: mode }
    )),
}));

// Registers an imperative visual applier (such as status bar or native container styling) and returns an cleanup disposer.
export function registerImmediateThemeVisualApplier(applier: ImmediateThemeVisualApplier) {
  // Reset the deduplication cache so the newly registered applier receives the next apply call.
  lastAppliedImmediateVisualMode = null;

  // Add the applier to the active set.
  immediateThemeVisualAppliers.add(applier);

  // Return an unsubscribe function that removes the applier when the component unmounts.
  return () => {
    immediateThemeVisualAppliers.delete(applier);
  };
}

// UI: Synchronously invokes all registered `ImmediateThemeVisualApplier` callbacks for the given `mode`.
export function applyImmediateThemeVisuals(mode: ThemeMode) {
  // Skip if all registered appliers have already been updated to `mode`.
  if (lastAppliedImmediateVisualMode === mode) {
    return;
  }

  // Record `mode` as the most recently applied immediate visual mode.
  lastAppliedImmediateVisualMode = mode;

  // Invoke each registered applier inside a try/catch so one failing applier cannot break others.
  immediateThemeVisualAppliers.forEach((applier) => {
    try {
      applier(mode);
    } catch (error) {
      console.error('[ThemeMode] Failed to apply an immediate theme visual', error);
    }
  });
}

// Opt-in dev-only theme switch benchmark collector (disabled in production to
// avoid allocating `new Error().stack` and growing `benchEvents` across renders).
const THEME_BENCH_ENABLED = false;
const MAX_THEME_BENCH_EVENTS = 50;

// Diagnostic array recording slow subscriber render spans (>= 4ms) during theme switches.
let benchEvents: string[] = [];

// High-resolution timestamp of the previous benchmark checkpoint.
let benchLastTs = 0;

// Executes queued post-paint tasks and advances `retainedThemeMode` after the immediate frame has painted.
function flushThemeModePostPaintWork() {
  // Record start timestamp of the post-paint flush.
  const flushStart = globalThis.performance?.now?.() ?? Date.now();

  // Reset diagnostic benchmark events for the post-paint phase.
  benchEvents = [];
  benchLastTs = flushStart;

  // Clear the scheduled flag and mark the flush as actively running.
  themeModePostPaintScheduled = false;
  themeModePostPaintFlushing = true;

  // Snapshot and clear the current set of queued post-paint tasks.
  const postPaintTasks = Array.from(themeModePostPaintTasks);
  themeModePostPaintTasks.clear();

  // Execute each queued post-paint task (e.g., syncing persisted user preferences).
  postPaintTasks.forEach((task) => {
    try {
      task();
    } catch (error) {
      console.error('[ThemeMode] Failed to run post-paint theme work', error);
    }
  });

  // Record timestamp immediately after post-paint tasks finish.
  const afterTasks = globalThis.performance?.now?.() ?? Date.now();

  // Tasks may request a newer mode (including a rapid reversal). Resolve the
  // retained clock only after those tasks so an older captured mode can never
  // overwrite the latest immediate choice.
  const retainedMode = pendingRetainedThemeMode;
  pendingRetainedThemeMode = null;
  if (retainedMode !== null) {
    // Native retained surfaces repaint before React reconciles their trees.
    applyImmediateThemeVisuals(retainedMode);

    // UI: Advance `retainedThemeMode` so retained tab scenes and charts update to the new palette.
    useThemeModeState.getState().setRetainedThemeMode(retainedMode);
  }

  // Record timestamp after `retainedThemeMode` state transition completes.
  const flushEnd = globalThis.performance?.now?.() ?? Date.now();

  // Log post-paint timing breakdown on the next animation frame when dev bench is enabled.
  if (THEME_BENCH_ENABLED) {
    globalThis.requestAnimationFrame?.(() => {
      const rafAfterFlush = globalThis.performance?.now?.() ?? Date.now();
      console.log(
        `[THEME-BENCH] flushPostPaint mode=${retainedMode} tasksMs=${Math.round(afterTasks - flushStart)} retainedSetMs=${Math.round(flushEnd - afterTasks)} nextRafMs=${Math.round(rafAfterFlush - flushStart)} top=${benchEvents.join(' | ')}`,
      );
    });
  }

  // Clear the re-entrancy guard now that flushing has finished.
  themeModePostPaintFlushing = false;

  // If new tasks or another retained mode change arrived during the flush, schedule a follow-up flush.
  if (pendingRetainedThemeMode !== null || themeModePostPaintTasks.size > 0) {
    scheduleThemeModePostPaintFlush();
  }
}

// Schedules `flushThemeModePostPaintWork` to run after the current visual frame paints.
function scheduleThemeModePostPaintFlush() {
  // Do nothing if a flush is already scheduled or currently running.
  if (themeModePostPaintScheduled || themeModePostPaintFlushing) {
    return;
  }

  // Mark a post-paint flush as scheduled.
  themeModePostPaintScheduled = true;

  // Defer execution until after the browser/React Native visual frame commits.
  scheduleAfterVisualFrame(flushThemeModePostPaintWork);
}

/**
 * Queues preference mirroring and other non-visual work behind the drawer's
 * first themed frame. Calls made during a rapid light/dark sequence coalesce.
 */
export function scheduleAfterImmediateThemePaint(task: ThemeModePostPaintTask) {
  // Add the task to the deduplicated Set and ensure a post-paint flush is scheduled.
  themeModePostPaintTasks.add(task);
  scheduleThemeModePostPaintFlush();
}

// UI: Primary entry point for switching the app between Dark and Light mode.
export function setImmediateThemeMode(
  mode: ThemeMode,
  options?: { deferRetained?: boolean },
) {
  // Capture start time for first-frame latency benchmarking.
  const t0 = globalThis.performance?.now?.() ?? Date.now();

  // Read current theme state snapshot.
  const state = useThemeModeState.getState();

  // Check whether the immediate `themeMode` is actually changing.
  const changed = state.themeMode !== mode;
  if (changed) {
    // Reset benchmark collectors and synchronously update `themeMode` for immediate subscribers.
    benchEvents = [];
    benchLastTs = t0;
    state.setImmediateThemeMode(mode);
  }

  // Capture timestamp after React/Zustand immediate state update.
  const tAfterState = globalThis.performance?.now?.() ?? Date.now();

  // Imperatively update registered native/surface visuals (status bar, root background, etc.).
  applyImmediateThemeVisuals(mode);

  // Capture timestamp after imperative visual appliers complete.
  const tAfterVisuals = globalThis.performance?.now?.() ?? Date.now();
  if (THEME_BENCH_ENABLED && changed) {
    // Log first-frame theme switch latency metrics on the next animation frame.
    globalThis.requestAnimationFrame?.(() => {
      const tRaf1 = globalThis.performance?.now?.() ?? Date.now();
      console.log(
        `[THEME-BENCH] setImmediate mode=${mode} stateSetMs=${Math.round(tAfterState - t0)} visualsMs=${Math.round(tAfterVisuals - tAfterState)} firstRafMs=${Math.round(tRaf1 - t0)} top=${benchEvents.join(' | ')}`,
      );
    });
  }

  // When `deferRetained: false` is explicitly passed (e.g., cold boot hydration), update `retainedThemeMode` immediately.
  if (options?.deferRetained === false) {
    pendingRetainedThemeMode = null;
    useThemeModeState.getState().setRetainedThemeMode(mode);
    return;
  }

  // The drawer, status bar and navigation chrome use `themeMode` now. Large
  // retained scenes and the chart WebView settle just after that frame.
  pendingRetainedThemeMode =
    state.retainedThemeMode === mode ? null : mode;
  if (pendingRetainedThemeMode !== null) {
    scheduleThemeModePostPaintFlush();
  }
}

/**
 * When false, the hook uses the post-paint retained clock. This keeps hidden
 * visual shells current while their expensive work remains focus-gated.
 */
export type UseThemeModeOptions = {
  active?: boolean;
};

/**
 * App-wide immediate theme by default. A retained-priority provider moves an
 * entire pre-mounted scene tree to the post-paint theme clock.
 *
 * Hidden retained hosts may pass `{ active: false }` to use the retained clock
 * even outside a retained-priority provider. A visual palette is never frozen:
 * native route handoffs can expose a pre-mounted tree before focus props update.
 */
// UI: Hook returning the current `'dark' | 'light'` theme mode for styling components.
export function useThemeMode(options?: UseThemeModeOptions): ThemeMode {
  // Read whether this component is inside a `'retained'` priority subtree.
  const renderPriority = useContext(ThemeModeRenderPriorityContext);

  // Use the post-paint retained clock if inside a retained provider or explicitly marked inactive.
  const useRetainedThemeClock =
    renderPriority === 'retained' || options?.active === false;

  // Subscribe to either `retainedThemeMode` or `themeMode` in the Zustand store.
  const mode = useThemeModeState(
    useCallback(
      (state) => useRetainedThemeClock
        ? state.retainedThemeMode
        : state.themeMode,
      [useRetainedThemeClock],
    ),
  );

  // Measure render step duration only when opt-in dev benchmark is enabled.
  if (THEME_BENCH_ENABLED) {
    const now = globalThis.performance?.now?.() ?? Date.now();
    const delta = benchLastTs ? Math.round(now - benchLastTs) : 0;
    benchLastTs = now;
    if (delta >= 4 && benchEvents.length < MAX_THEME_BENCH_EVENTS) {
      const caller = ((new Error().stack ?? '').split('\n').slice(1, 4).map((l) => l.trim().split(' ')[1] ?? '').join('<-'));
      benchEvents.push(`${useRetainedThemeClock ? 'R' : 'I'}:${caller}+${delta}ms`);
    }
  }

  return mode;
}

// UI: Convenience boolean hook returning `true` when the resolved theme mode is `'dark'`.
export function useIsDarkTheme(options?: UseThemeModeOptions): boolean {
  return useThemeMode(options) === 'dark';
}

// UI: Hook that trails theme changes by `delayMs` after `retainedThemeMode` settles, used by low-priority background work.
export function useDeferredThemeMode(delayMs = 750): ThemeMode {
  // Initialize local state from the current immediate theme mode.
  const [themeMode, setThemeMode] = useState(() => useThemeModeState.getState().themeMode);

  // Hold a ref to the active trailing timeout so rapid toggles can cancel and restart it.
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Helper to cancel any in-flight trailing timer.
    const clearPendingTimer = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    // Subscribe to `useThemeModeState` transitions.
    const unsubscribe = useThemeModeState.subscribe((state, previousState) => {
      // Ignore unrelated store notifications where neither clock changed.
      if (
        state.themeMode === previousState.themeMode
        && state.retainedThemeMode === previousState.retainedThemeMode
      ) {
        return;
      }

      // Reset any existing timer whenever either clock changes.
      clearPendingTimer();

      // Wait until `retainedThemeMode` has caught up with `themeMode` before starting the delay timer.
      if (state.retainedThemeMode !== state.themeMode) {
        return;
      }

      // Schedule the deferred theme state update after `delayMs`.
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setThemeMode(state.themeMode);
      }, delayMs);
    });

    // Clean up pending timer and store subscription on unmount or `delayMs` change.
    return () => {
      clearPendingTimer();
      unsubscribe();
    };
  }, [delayMs]);

  return themeMode;
}

// UI: Returns the live/retained theme immediately when `active` is true, or falls back to `useDeferredThemeMode` when inactive.
export function useActiveOrDeferredThemeMode(
  active: boolean,
  delayMs = 240,
): ThemeMode {
  // Check the surrounding subtree's render priority ('immediate' vs. 'retained').
  const renderPriority = useContext(ThemeModeRenderPriorityContext);

  // Track the trailing deferred theme mode for when `active` is false.
  const deferredMode = useDeferredThemeMode(delayMs);

  // Select the active clock when `active` is true, or `deferredMode` when `active` is false.
  const activeMode = useThemeModeState(
    useCallback(
      (state) => {
        if (!active) {
          return deferredMode;
        }

        return renderPriority === 'retained'
          ? state.retainedThemeMode
          : state.themeMode;
      },
      [active, deferredMode, renderPriority],
    ),
  );

  return active ? activeMode : deferredMode;
}
