/**
 * ============================================================================
 * FILE: src/utils/startupWorkQueue.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file implements a pausable, generation-guarded sequential work queue
 * (`createStartupWorkQueue`) and the eligibility check (`allowsStartupBackgroundWork`)
 * used to preload heavy JS route modules in the background after startup:
 *   - Runs at most ONE task per scheduled idle turn.
 *   - Immediately cancels pending turns if the user enters an auth flow or
 *     backgrounds the app (`canRun() === false`), and resumes from `nextIndex`
 *     when eligible again without repeating already-finished tasks.
 *
 * UI NOTE:
 * Indirectly keeps screen transitions fast while preventing background module
 * imports from competing with active UI interactions.
 * ============================================================================
 */

// Pure predicate returning `true` when the app is active/foreground, outside auth screens, and has a verified broker.
export const allowsStartupBackgroundWork = (
  appState: string | null,
  authScreen: string,
  hasVerifiedBroker: boolean,
): boolean => hasVerifiedBroker
  && (appState === null || appState === 'active')
  && (authScreen === 'guest' || authScreen === 'ready');

// Synchronous or asynchronous task function executed by the startup work queue.
type StartupWork = () => void | Promise<unknown>;

/** At most one module evaluation per idle turn; completed work survives pauses. */
export function createStartupWorkQueue({ tasks, canRun, schedule, onError }: {
  tasks: readonly StartupWork[];
  canRun: () => boolean;
  schedule: (work: () => void, index: number) => () => void;
  onError?: (error: unknown) => void;
}) {
  // Index of the next unfinished task in `tasks`.
  let nextIndex = 0;

  // Whether the queue consumer has activated the queue.
  let active = false;

  // Whether a task is currently executing asynchronously.
  let running = false;

  // Monotonically increasing counter used to invalidate stale scheduled callbacks.
  let generation = 0;

  // Cancel callback for the currently scheduled idle turn, if any.
  let cancelScheduled: (() => void) | null = null;

  // Increments `generation` and cancels any currently scheduled idle callback.
  const cancel = () => {
    generation += 1;
    cancelScheduled?.();
    cancelScheduled = null;
  };

  // Re-evaluates queue eligibility and schedules `tasks[nextIndex]` if active, allowed, and idle.
  const refresh = () => {
    if (!active || !canRun()) {
      cancel();
      return;
    }

    if (running || cancelScheduled || nextIndex >= tasks.length) return;
    const scheduledGeneration = ++generation;
    cancelScheduled = schedule(() => {
      // Ignore this callback if `cancel()` or a newer `refresh()` incremented `generation`.
      if (scheduledGeneration !== generation) return;
      cancelScheduled = null;
      if (!active || !canRun()) return;
      running = true;
      const run = async () => {
        try {
          await tasks[nextIndex]();
        } catch (error) {
          onError?.(error);
        } finally {
          // Advance to the next task and schedule the next turn if still eligible.
          nextIndex += 1;
          running = false;
          refresh();
        }
      };

      void run();
    }, nextIndex);
  };

  return {
    refresh,

    // Activates or pauses the queue and triggers `refresh()`.
    setActive(value: boolean) {
      active = value;
      refresh();
    },
  };
}
