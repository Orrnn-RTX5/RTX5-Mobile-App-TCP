/*
 * ============================================================================
 * FILE: coalescedWriter.ts
 * ============================================================================
 * WHAT THIS FILE DOES
 *   It gives the app one small helper that saves many values in ONE go,
 *   instead of saving them one by one.
 *   ("Coalesce" simply means "join many small things into one".)
 *
 * WHY WE NEED IT
 *   Saving to the phone's storage is slow. Sometimes the app wants to save the
 *   same thing many times within a few milliseconds. Saving every single
 *   change would waste time and battery. This helper waits a tiny moment,
 *   keeps only the NEWEST value for each key, and then saves everything
 *   together as one batch.
 *
 * HOW IT WORKS (step by step)
 *   1. Someone calls enqueue(key, value). The value goes into a waiting list.
 *      If that key is already waiting, the old value is replaced by the new one.
 *   2. A short timer starts (16 ms by default, about one screen frame).
 *   3. When the timer ends, flush() takes everything out of the waiting list
 *      and hands it to the "write" function in a single call.
 *   4. Only one save runs at a time. Values that arrive during a save wait for
 *      the next round, which starts by itself when the current save ends.
 *   5. cancel() stops the helper and throws away values that are still waiting.
 *
 * WHERE IT IS USED
 *   src/domain/candles/state/persistedCandleCache.ts uses it to save chart
 *   candles (price bars) to disk without writing on every small update.
 *   Note: This is a pure logical persistence utility and does not directly
 *   render UI components.
 * ============================================================================
 */

/**
 * Batch nearby writes, retaining only the newest value for each key.
 *
 * In simple words: collect the writes that happen close together in time and
 * save them as one group. For each key only the latest value is saved.
 *
 * K is the type of the key (for example a text id).
 * V is the type of the value that is saved under that key.
 */
export function createCoalescedWriter<K,V>(
  // write: the function that really saves the data. It receives the whole batch
  // as a list of [key, value] pairs. Its Promise ends when the saving is done.
  write: (entries: ReadonlyArray<readonly [K,V]>) => Promise<void>,

  // onError: called when "write" fails, so the caller can log or handle the
  // problem. It receives the error and the batch that could not be saved.
  onError: (error: unknown, entries: ReadonlyArray<readonly [K,V]>) => void,

  // delayMs: how long to wait (in milliseconds) before saving. Default: 16 ms.
  delayMs = 16,
) {
  // The waiting list. A Map keeps one value per key, so setting the same key
  // again replaces the older value. This is how "only the newest value" works.
  const pending = new Map<K,V>();

  // The wait-timer that is running now, or null when no timer is running.
  let timer: ReturnType<typeof setTimeout> | null = null;

  // The save that is running right now, or null when nothing is being saved.
  let active: Promise<void> | null = null;

  // Becomes true after cancel() is called. From then on the helper does nothing.
  let cancelled = false;

  // ---- flush: save everything that is waiting, right now -------------------
  const flush = async (): Promise<void> => {
    // A timer may still be counting down. Stop it, because we are saving now.
    if (timer) { clearTimeout(timer); timer = null; }

    // The helper was cancelled, so do not save anything.
    if (cancelled) return;

    // Another save is still running. Wait for it to finish, then start again
    // from the top. This makes sure two saves never run at the same time.
    if (active) { await active; return flush(); }

    // Nothing is waiting, so there is nothing to save.
    if (!pending.size) return;

    // Copy the waiting values into a list, then empty the waiting list so new
    // values can start collecting for the next batch.
    const entries = [...pending.entries()]; pending.clear();

    // Start the save and remember it in "active".
    //  - Promise.resolve().then(...) runs "write" a tiny moment later. If
    //    "write" crashes, the crash becomes a failed Promise, not a thrown error.
    //  - .catch(...) sends any failure to onError, so "active" itself never fails.
    active = Promise.resolve().then(() => write(entries)).catch(error => onError(error,entries));

    // Wait here until the save is finished.
    try { await active; }

    // This part always runs, even when something went wrong:
    //  - mark that no save is running any more;
    //  - if new values arrived during the save, start a timer to save them too.
    finally { active = null; if (!cancelled && pending.size) schedule(); }
  };

  // ---- schedule: start the wait-timer, but only when it makes sense ---------
  const schedule = () => {
    // Start a timer only when all three are true: no timer is running, no save
    // is running, and the helper was not cancelled. When the timer ends it
    // calls flush(). The word "void" only says: we do not wait for the result.
    if (!timer && !active && !cancelled) timer = setTimeout(() => { void flush(); },delayMs);
  };

  // ---- what the caller gets back ------------------------------------------
  return {
    // enqueue: put a value into the waiting list (or replace the old value of
    // that key) and make sure a timer is running. After cancel() it does nothing.
    enqueue(key: K,value: V) { if (!cancelled) { pending.set(key,value); schedule(); } },

    // flush: save right now, without waiting for the timer to end.
    flush,

    // cancel: stop for good. Mark as cancelled, forget the waiting values and
    // stop the timer. A save that has already started is not interrupted.
    cancel() { cancelled = true; pending.clear(); if (timer) clearTimeout(timer); timer = null; },
  };
}
