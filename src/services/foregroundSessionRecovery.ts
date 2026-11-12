// =============================================================================
// FILE: foregroundSessionRecovery.ts
//
// WHAT IT DOES
// When the app comes back to the screen (foreground), or the network comes
// back, this helper:
//   1. checks with the server that the login is still valid,
//   2. restarts the live connections,
//   3. reloads the data.
// If the check fails (for example there is no internet), it keeps trying,
// waiting longer each time: 1 s, 2 s, 4 s, 8 s, 16 s, then every 30 s.
//
// OLD WORK IS IGNORED
// If the app goes to the background, the user logs out or switches account
// while a check is running, that check's result is thrown away.
//
// NOTE: a test checks the ORDER of the three steps inside "request":
// check first, then restart connections, then reload data.
// =============================================================================

// What the caller must provide:
type RecoveryOptions<Identity> = {
  // captureIdentity: who is logged in now (undefined = nobody).
  captureIdentity: () => Identity | undefined;
  // isCurrent: is this still the same login?
  isCurrent: (identity: Identity) => boolean;
  // isForeground: is the app on the screen?
  isForeground: () => boolean;
  // validate: check the login with the server; gives back a valid access
  // token, or nothing.
  validate: () => Promise<string | null | undefined>;
  // resume: restart the live connections.
  resume: () => void;
  // refresh: reload the data of this login.
  refresh: (identity: Identity) => Promise<unknown>;
  // onError: report a failure.
  onError: (error: unknown) => void;
  // schedule / cancel: timer functions (tests replace them with fakes).
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;
};

// Creates the recovery helper. It gives back three functions: request,
// suspend and dispose.
/** Retain recovery demand across offline failures; fence late work after logout/background. */
export function createForegroundSessionRecovery<Identity>(options: RecoveryOptions<Identity>) {
  // Use the normal timers, unless the caller gave its own.
  const schedule = options.schedule ?? ((callback: () => void, delay: number) =>
    setTimeout(callback, delay) as ReturnType<typeof setTimeout>);
  const cancel = options.cancel ?? clearTimeout;
  // The waiting retry timer, if there is one.
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A counter that goes up on every suspend. A running check that started
  // under an older number is ignored.
  let generation = 0;
  // The number of the check that is running now (undefined = none).
  let inFlight: number | undefined;
  // true = recovery is still needed.
  let pending = true;
  // true = the helper is switched off for good.
  let disposed = false;
  // How many checks failed in a row (used for the growing wait).
  let failures = 0;

  // Helper: cancel the waiting retry timer.
  const clearRetry = () => {
    if (timer !== undefined) cancel(timer);
    timer = undefined;
  };
  // SUSPEND (the app went to the background): ignore any running check, forget
  // the failures, cancel the retry, and mark recovery as needed again.
  const suspend = () => {
    generation += 1;
    pending = true;
    inFlight = undefined;
    failures = 0;
    clearRetry();
  };
  // REQUEST: start a check now, if one is needed.
  const request = () => {
    // Do nothing if: switched off, not needed, a check is already running, or
    // the app is not on the screen.
    if (disposed || !pending || inFlight !== undefined || !options.isForeground()) return;
    // Who is logged in? If nobody, do nothing.
    const identity = options.captureIdentity();
    if (!identity) return;
    // A check starts now, so cancel the waiting retry.
    clearRetry();
    // Remember this check's number and mark it as running.
    const attempt = generation;
    inFlight = attempt;
    // Helper: is this check still wanted? (not switched off, same number, app on
    // the screen, same login)
    const current = () => !disposed && generation === attempt
      && options.isForeground() && options.isCurrent(identity);
    // STEP 1: check the login with the server (only if still wanted).
    void Promise.resolve().then(() => current() ? options.validate() : undefined).then((token) => {
      // Not wanted any more: ignore the result.
      if (!current()) return;
      // No valid token: count it as a failure (jump to the catch part below).
      if (!token) throw new Error('Session validation did not return an access token');
      // STEP 2: the login is fine. Restart the live connections, mark recovery as
      // done and reset the failure count.
      options.resume();
      pending = false;
      failures = 0;
      // STEP 3: reload the data.
      return options.refresh(identity);
    // Something failed (the check or the reload):
    }).catch((error) => {
      // Not wanted any more: ignore it.
      if (!current()) return;
      // Report it.
      options.onError(error);
      // Still needed: try again later. The wait is 1 s, 2 s, 4 s, 8 s, 16 s,
      // then 30 s each time.
      if (pending) {
        const delay = Math.min(1_000 * 2 ** Math.min(failures++, 5), 30_000);
        timer = schedule(() => { timer = undefined; request(); }, delay);
      }
    // In every case: if this check is still marked as running, unmark it.
    }).finally(() => {
      if (inFlight === attempt) inFlight = undefined;
    });
  };

  // The three functions the caller uses. dispose = switch off for good.
  return {
    request,
    suspend,
    dispose: () => { disposed = true; suspend(); },
  };
}
