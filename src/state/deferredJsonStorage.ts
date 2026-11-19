// ============================================================================
// FILE: src/state/deferredJsonStorage.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Wraps a raw `StateStorage` backend (such as `AsyncStorage`) in a deferred,
//   coalescing Zustand `PersistStorage<State>` adapter:
//     1. `setItem(name, snapshot)` records the latest in-memory `StorageValue<State>`
//        immediately (incrementing a per-key revision counter) and schedules
//        `flush()` via `scheduleAfterVisualFrame` so `JSON.stringify` never
//        blocks touch handlers or animations on the critical UI thread turn.
//     2. `flush()` drains pending updates onto a serialized Promise `queue`.
//        If a slow native write for `name` is already queued and waiting to
//        start, `queued.snapshot` is replaced in-place so intermediate states
//        are neither retained nor serialized.
//     3. `getItem(name)` returns the newest in-memory value immediately if
//        `setItem` or `removeItem` has already been called for `name`, and
//        guards async hydration with `revisions` so a slow or corrupt disk read
//        can never overwrite newer runtime state.
//     4. `removeItem(name)` increments `revisions`, clears `pending` and
//        `queuedWrites` (acting as an ordering barrier), and queues
//        `backing.removeItem(name)`.
// ============================================================================

// Zustand persistence middleware storage types.
import type { PersistStorage, StateStorage, StorageValue } from 'zustand/middleware';

// Post-paint scheduler that defers work until after the current visual frame commits.
import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame';

/** Coalesce immutable snapshots before serializing them outside the tap turn. */
export function createDeferredJsonStorage<State>(
  // Underlying string-based storage engine (e.g., `AsyncStorage`).
  backing: StateStorage,

  // Error callback invoked when a read, JSON parse, or write fails.
  onError: (error: unknown) => void,

  // Frame scheduler used to defer `flush()` outside synchronous tap turns.
  schedule: (action: () => void) => () => void = scheduleAfterVisualFrame,
) {
  // Snapshots modified in the current frame waiting for `flush()` to enqueue them.
  const pending = new Map<string, StorageValue<State>>();

  // Monotonic per-key revision counter incremented on every `setItem` and `removeItem`.
  const revisions = new Map<string, number>();

  // Latest in-memory state (`StorageValue<State>`) or `null` (when removed) per key.
  const latest = new Map<string, StorageValue<State> | null>();

  // Mutable holder for the next not-yet-started write per key on the async `queue`.
  const queuedWrites = new Map<string, { snapshot: StorageValue<State> }>();

  // Cleanup function for the currently scheduled post-frame callback, if any.
  let cancelScheduled: (() => void) | null = null;

  // Serialized Promise chain ordering all backing `setItem` and `removeItem` operations.
  let queue: Promise<void> = Promise.resolve();

  // Appends an async `action` to `queue` and forwards any rejection to `onError`.
  const enqueue = (action: () => void | Promise<void>) => {
    queue = queue.then(action).catch(onError);
    return queue;
  };

  // Drains `pending` snapshots into the serialized write `queue` and returns the queue Promise.
  const flush = (): Promise<void> => {
    // Cancel any pending frame callback since we are flushing now.
    cancelScheduled?.();
    cancelScheduled = null;

    // Snapshot and clear the `pending` map.
    const batch = Array.from(pending);
    pending.clear();
    if (batch.length === 0) return queue;
    for (const [name, snapshot] of batch) {
      const queued = queuedWrites.get(name);
      if (queued) {
        // A slow native write must not retain/serialize every intermediate
        // immutable state. Replace the next write before it starts.
        queued.snapshot = snapshot;
        continue;
      }

      // Create a mutable cell for `name` so subsequent flushes before this task starts can update `write.snapshot`.
      const write = { snapshot };
      queuedWrites.set(name, write);
      enqueue(async () => {
        // Once this task begins executing, remove `write` from `queuedWrites` so later updates queue a new task.
        if (queuedWrites.get(name) === write) queuedWrites.delete(name);

        // Serialize only the latest snapshot held in `write.snapshot` and persist it to `backing`.
        await backing.setItem(name, JSON.stringify(write.snapshot));
      });
    }

    return queue;
  };

  // Zustand-compatible `PersistStorage<State>` object.
  const storage: PersistStorage<State> = {
    // Reads and parses the persisted snapshot for `name`, or returns the newer in-memory value if already mutated.
    getItem: async name => {
      // Hydration cannot overwrite newer edits or resurrect a removed key.
      if (latest.has(name)) return latest.get(name)!;

      // Capture the revision before awaiting `queue` and `backing.getItem`.
      const revision = revisions.get(name) ?? 0;
      const superseded = () => (revisions.get(name) ?? 0) !== revision;
      await queue;
      if (superseded()) return latest.get(name) ?? null;
      let raw: string | null;
      try {
        raw = await backing.getItem(name);
      } catch (error) {
        onError(error);

        // An unavailable storage service does not mean its data is corrupt.
        return superseded() ? latest.get(name) ?? null : null;
      }

      if (superseded()) return latest.get(name) ?? null;
      try {
        return raw == null ? null : JSON.parse(raw) as StorageValue<State>;
      } catch (error) {
        // Corrupt JSON on disk: report the error and scrub the unreadable key unless superseded by a newer write.
        onError(error);
        await enqueue(async () => {
          if (!superseded()) await backing.removeItem(name);
        });

        return superseded() ? latest.get(name) ?? null : null;
      }
    },

    // Records `snapshot` in memory and schedules a post-paint `flush()`.
    setItem: (name, snapshot) => {
      revisions.set(name, (revisions.get(name) ?? 0) + 1);
      latest.set(name, snapshot);
      pending.set(name, snapshot);
      if (!cancelScheduled) cancelScheduled = schedule(() => { void flush(); });
    },

    // Marks `name` as removed in memory, clears pending/coalesced writes for `name`, and enqueues `backing.removeItem`.
    removeItem: name => {
      revisions.set(name, (revisions.get(name) ?? 0) + 1);
      latest.set(name, null);
      pending.delete(name);

      // Removal is an ordering barrier: a subsequent set must be queued
      // after this removal rather than coalescing into a preceding write.
      queuedWrites.delete(name);
      if (pending.size === 0) {
        cancelScheduled?.();
        cancelScheduled = null;
      }

      // Finish any older native write before removing the key.
      return enqueue(async () => { await backing.removeItem(name); });
    },
  };

  return { storage, flush };
}
