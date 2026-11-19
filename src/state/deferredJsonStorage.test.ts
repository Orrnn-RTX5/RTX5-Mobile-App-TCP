// ============================================================================
// FILE: src/state/deferredJsonStorage.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `createDeferredJsonStorage` in `src/state/deferredJsonStorage.ts`.
//   Verifies that:
//     1. A rapid burst of `setItem` calls coalesces in memory without calling
//        `JSON.stringify` on the tap path, and serializes only once after the
//        scheduled frame fires.
//     2. `flush()` writes immediately, and `removeItem` acts as an ordering
//        barrier so earlier queued writes cannot resurrect removed data.
//     3. Corrupt JSON on disk is scrubbed and reported to `onError` without
//        blocking subsequent persistence writes.
//     4. Transient storage read errors preserve existing disk data, and late
//        hydration reads never overwrite newer in-memory writes.
//     5. Slow in-flight native writes coalesce all intermediate queued updates
//        into a single trailing write of the latest snapshot.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Import the deferred JSON storage adapter factory under test.
import { createDeferredJsonStorage } from './deferredJsonStorage';

// Creates an isolated in-memory backing store, error collector, and manual frame scheduler for each test.
function fixture() {
  // Simulated key-value disk map.
  const disk = new Map<string, string>();

  // Log of every serialized string written via `backing.setItem`.
  const writes: string[] = [];

  // Collected storage/parse errors passed to `onError`.
  const errors: unknown[] = [];

  // Pending scheduled post-frame callbacks.
  const frames = new Set<() => void>();

  // Mock `StateStorage` implementation backed by `disk`.
  const backing = {
    getItem: async (name: string) => disk.get(name) ?? null,
    setItem: async (name: string, value: string) => { disk.set(name, value); writes.push(value); },
    removeItem: async (name: string) => { disk.delete(name); },
  };

  // Helper to instantiate `createDeferredJsonStorage` bound to this fixture's `backing`, `errors`, and `frames`.
  const create = <T,>() => createDeferredJsonStorage<T>(backing, error => errors.push(error), action => {
    frames.add(action);
    return () => { frames.delete(action); };
  });

  return { disk, writes, errors, frames, backing, create };
}

// Test 1: 20 rapid updates coalesce into zero synchronous serializations and 1 post-paint write.
test('a burst of journal updates serializes only the latest snapshot after paint', async () => {
  const f = fixture();
  const { storage, flush } = f.create<{ entries: string[]; toJSON?: () => unknown }>();
  let serializations = 0;

  // Issue 20 rapid `setItem` calls with a custom `toJSON` spy that counts `JSON.stringify` invocations.
  for (let count = 1; count <= 20; count++) {
    storage.setItem('journal', { state: {
      entries: Array.from({ length: count }, (_, i) => String(i)),
      toJSON() { serializations++; return { entries: this.entries }; },
    }, version: 0 });
  }

  // No JSON serialization or disk write may happen synchronously during the burst.
  assert.equal(serializations, 0, 'touch handlers must not serialize the complete journal');
  assert.equal(f.writes.length, 0);

  // Exactly one frame callback is scheduled.
  assert.equal(f.frames.size, 1);

  // Reading `getItem` while a write is pending returns the latest in-memory snapshot directly without JSON parsing.
  assert.equal((await storage.getItem('journal'))?.state.entries.length, 20);
  assert.equal(serializations, 0, 'reading pending state must not go through JSON');

  // Trigger the scheduled post-paint callback and await the write queue.
  [...f.frames][0]();
  await flush();
  assert.equal(f.frames.size, 0);

  // Only the final 20-entry snapshot was serialized and written once.
  assert.equal(serializations, 1);
  assert.equal(f.writes.length, 1);
  assert.equal(JSON.parse(f.writes[0]).state.entries.length, 20);
});

// Test 2: `flush()` writes immediately and `removeItem` prevents old data from reappearing.
test('background flush writes immediately and queued removal cannot resurrect old entries', async () => {
  const f = fixture();
  const { storage, flush } = f.create<{ entries: string[] }>();

  // Queue an initial write, flush it, and immediately enqueue a removal.
  storage.setItem('journal', { state: { entries: ['old'] }, version: 0 });
  const firstFlush = flush();
  const removal = storage.removeItem('journal');
  await Promise.all([firstFlush, removal]);

  // Key is removed from disk after `removeItem` completes.
  assert.equal(f.disk.has('journal'), false);

  // Subsequent write after removal persists `'new'` cleanly.
  storage.setItem('journal', { state: { entries: ['new'] }, version: 0 });
  await flush();
  assert.deepEqual(JSON.parse(f.disk.get('journal')!).state.entries, ['new']);
  assert.equal(f.frames.size, 0);
});

// Test 3: Corrupt disk JSON is deleted on read, and temporary write failures do not break later writes.
test('corrupt data and rejected writes are recoverable without poisoning later persistence', async () => {
  const f = fixture();

  // Seed malformed JSON into `disk`.
  f.disk.set('journal', '{broken');
  const { storage, flush } = f.create<{ entries: string[] }>();

  // `getItem` returns `null`, removes the corrupt key from disk, and reports the parse error.
  assert.equal(await storage.getItem('journal'), null);
  assert.equal(f.disk.has('journal'), false);
  assert.equal(f.errors.length, 1);

  // Simulate a transient `setItem` failure.
  const originalWrite = f.backing.setItem;
  f.backing.setItem = async () => { throw new Error('disk temporarily unavailable'); };
  storage.setItem('journal', { state: { entries: ['first'] }, version: 0 });
  await flush();
  assert.equal(f.errors.length, 2);

  // Restore `setItem` and verify the next write succeeds.
  f.backing.setItem = originalWrite;
  storage.setItem('journal', { state: { entries: ['first', 'second'] }, version: 0 });
  await flush();
  assert.deepEqual(JSON.parse(f.disk.get('journal')!).state.entries, ['first', 'second']);
});

// Test 4: A failed `backing.getItem` does not delete valid disk data, and a slow read cannot overwrite newer writes.
test('temporary read failures preserve disk data, and late hydration cannot delete fresh writes', async () => {
  const f = fixture();
  const stored = JSON.stringify({ state: { entries: ['persisted'] }, version: 0 });
  f.disk.set('journal', stored);
  const originalRead = f.backing.getItem;

  // Simulate a temporary storage read error.
  f.backing.getItem = async () => { throw new Error('storage temporarily unavailable'); };
  const { storage, flush } = f.create<{ entries: string[] }>();

  // `getItem` returns `null` on read error, but preserves `stored` on disk.
  assert.equal(await storage.getItem('journal'), null);
  assert.equal(f.disk.get('journal'), stored);

  // Start a slow read, then write `'newer'` before the slow read resolves with corrupt data.
  let finishRead!: (value: string) => void;
  f.backing.getItem = () => new Promise(resolve => { finishRead = resolve; });
  const reading = storage.getItem('journal');
  await Promise.resolve();
  storage.setItem('journal', { state: { entries: ['newer'] }, version: 0 });
  await flush();
  finishRead('{old corrupt data');

  // The superseded read returns the newer in-memory state and never deletes the fresh disk write.
  assert.deepEqual((await reading)?.state.entries, ['newer']);
  assert.deepEqual(JSON.parse(f.disk.get('journal')!).state.entries, ['newer']);
  f.backing.getItem = originalRead;
});

// Test 5: When a native write is blocked in flight, 100 queued flushes coalesce into just 1 trailing serialization.
test('slow storage keeps only the newest queued snapshot instead of retaining every render', async () => {
  const f = fixture();
  let release!: () => void;
  let serializations = 0;
  const originalWrite = f.backing.setItem;
  let writesStarted = 0;

  // Block the first `setItem` call until `release()` is invoked.
  f.backing.setItem = async (name, value) => {
    if (++writesStarted === 1) await new Promise<void>(resolve => { release = resolve; });
    await originalWrite(name, value);
  };

  const { storage, flush } = f.create<{ count: number; toJSON: () => unknown }>();
  const update = (count: number) => storage.setItem('journal', {
    state: { count, toJSON() { serializations++; return { count }; } }, version: 0,
  });

  // Start write #0 and let it block inside `backing.setItem`.
  update(0);
  const initial = flush();
  await Promise.resolve();

  // Queue 100 updates while write #0 is still in flight.
  const pending: Promise<void>[] = [];
  for (let count = 1; count <= 100; count++) { update(count); pending.push(flush()); }
  assert.equal(serializations, 1, 'queued snapshots must not serialize while the older native write is blocked');

  // Release write #0 and wait for the queue to drain.
  release();
  await Promise.all([initial, ...pending]);

  // Only write #0 and write #100 were serialized and written.
  assert.equal(serializations, 2, 'only the in-flight and newest queued snapshots should be serialized');
  assert.equal(f.writes.length, 2);
  assert.equal(JSON.parse(f.disk.get('journal')!).state.count, 100);
});

// Test 6: `removeItem` acts as a barrier between earlier queued writes and subsequent writes.
test('coalescing respects removal barriers and preserves writes after a removal', async () => {
  const f = fixture();
  let release!: () => void;
  const originalWrite = f.backing.setItem;
  let writesStarted = 0;
  const operations: string[] = [];

  // Block the first write and record the exact sequence of `write:<count>` and `remove` calls.
  f.backing.setItem = async (name, value) => {
    if (++writesStarted === 1) await new Promise<void>(resolve => { release = resolve; });
    operations.push(`write:${JSON.parse(value).state.count}`);
    await originalWrite(name, value);
  };

  f.backing.removeItem = async name => { operations.push('remove'); f.disk.delete(name); };
  const { storage, flush } = f.create<{ count: number }>();

  // Start write:0 (blocked), queue write:1, queue removeItem, then queue write:2.
  storage.setItem('journal', { state: { count: 0 }, version: 0 });
  const initial = flush();
  await Promise.resolve();
  storage.setItem('journal', { state: { count: 1 }, version: 0 });
  const before = flush();
  const removal = storage.removeItem('journal');
  storage.setItem('journal', { state: { count: 2 }, version: 0 });
  const after = flush();
  release();
  await Promise.all([initial, before, removal, after]);

  // Verify `write:2` did not coalesce into `write:1` before `remove`.
  assert.deepEqual(operations, ['write:0', 'write:1', 'remove', 'write:2']);
  assert.equal(JSON.parse(f.disk.get('journal')!).state.count, 2);
});
