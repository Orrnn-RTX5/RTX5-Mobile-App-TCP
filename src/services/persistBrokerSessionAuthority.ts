// =============================================================================
// FILE: persistBrokerSessionAuthority.ts
//
// WHAT IT DOES
// Saves the two parts of a login to secure storage AT THE SAME TIME:
// the tokens and the manifest. It waits until BOTH writes have finished -
// even when one of them fails.
//
// WHY WAIT FOR BOTH?
// If one write failed and the app started cleaning up at once, the other
// (slower) write could finish afterwards and put half a login back on the
// phone.
// =============================================================================

// Gives back the saved tokens when both writes worked; otherwise throws the
// first error.
/** Only session authority gates activation; rollback waits for both secure writers. */
export async function persistBrokerSessionAuthority<T>(tasks: {
  writeCredentials: () => Promise<T>;
  writeManifest: () => Promise<unknown>;
}): Promise<T> {
  // Start both writes. "allSettled" waits for both, whatever happens.
  // "Promise.resolve().then(...)" turns an error that is thrown immediately
  // into a normal failure, so the other write still runs.
  const results = await Promise.allSettled([
    Promise.resolve().then(tasks.writeCredentials),
    Promise.resolve().then(tasks.writeManifest),
  ]);
  // If either write failed, throw its error (tokens are checked first).
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
  }
  // Both worked: give back the tokens. (The extra check is only for TypeScript.)
  const credentials = results[0];
  if (credentials.status === 'rejected') throw credentials.reason;
  return credentials.value;
}
