// =============================================================================
// FILE: src/services/persistBrokerSessionAuthority.ts
//
// WHAT THIS FILE DOES:
//   Atomically persists the two SecureStore authority records of a broker
//   session (`writeCredentials` and `writeManifest`) in parallel using
//   `Promise.allSettled`.
//
//   WHY IT WAITS FOR BOTH EVEN ON FAILURE:
//     If `writeCredentials` failed and rollback immediately erased SecureStore
//     while `writeManifest` was still in flight, `writeManifest` could finish
//     after rollback and leave an orphaned manifest on disk. Waiting for both
//     writers to settle guarantees clean rollback ordering.
// =============================================================================

/** Only session authority gates activation; rollback waits for both secure writers. */
export async function persistBrokerSessionAuthority<T>(tasks: {
  writeCredentials: () => Promise<T>;
  writeManifest: () => Promise<unknown>;
}): Promise<T> {
  // Wrap each writer in `Promise.resolve().then(...)` so synchronous throws become rejections, and await both via `allSettled`.
  const results = await Promise.allSettled([
    Promise.resolve().then(tasks.writeCredentials),
    Promise.resolve().then(tasks.writeManifest),
  ]);

  // If either writer rejected, throw the first rejection reason after both writers have settled.
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
  }

  // Extract and return the resolved value of `writeCredentials` (`results[0]`).
  const credentials = results[0];
  if (credentials.status === 'rejected') throw credentials.reason;

  return credentials.value;
}
