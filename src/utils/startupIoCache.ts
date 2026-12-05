// =============================================================================
// FILE: src/utils/startupIoCache.ts
//
// WHAT THIS FILE DOES:
//   Pure zero-dependency in-memory handoff cache between `startupIoPrewarm.ts`
//   (invoked in `entry-classic.js` before `qualified-entry`) and the runtime
//   consumers (`src/state/userPreferences/store.ts` and `src/api/broker.ts`).
//
//   Deliberately has ZERO React Native / Expo / AsyncStorage imports so pure
//   Node unit tests (`tcpBrokerSwitch.test.ts`, `otaSessionPersistence.test.ts`,
//   `store.test.ts`) can import `broker.ts` and `store.ts` cleanly.
// =============================================================================

export const USER_PREFERENCES_STORAGE_KEY = 'rtx5-user-preferences-v2';

export interface PrewarmedTcpBridgeStatus {
  brokerId: string;
  targetTcp: string;
  fetchedAtMs: number;
}

const STARTUP_BRIDGE_STATUS_CACHE_TTL_MS = 4000;

let prefetchedUserPrefsPromise: Promise<string | null> | null = null;
let prefetchedBridgeStatusPromise: Promise<PrewarmedTcpBridgeStatus | null> | null = null;
let prefetchedBridgeStatusValue: PrewarmedTcpBridgeStatus | null = null;
let prefetchedBridgeStatusInvalidated = false;

export function setPrefetchedUserPreferencesPromise(promise: Promise<string | null> | null): void {
  prefetchedUserPrefsPromise = promise;
}

/**
 * One-shot consumer for the pre-warmed `rtx5-user-preferences-v2` AsyncStorage read.
 * Returns `null` if no pre-warmed promise is pending (e.g. unit tests or reload).
 */
export function consumePrefetchedUserPreferencesRaw(): Promise<string | null> | null {
  const pending = prefetchedUserPrefsPromise;
  prefetchedUserPrefsPromise = null;
  return pending;
}

export function isPrewarmedTcpBridgeStatusInvalidated(): boolean {
  return prefetchedBridgeStatusInvalidated;
}

export function setPrewarmedTcpBridgeStatusPromise(
  promise: Promise<PrewarmedTcpBridgeStatus | null> | null,
): void {
  if (prefetchedBridgeStatusInvalidated) {
    return;
  }
  prefetchedBridgeStatusPromise = promise;
}

export function setPrewarmedTcpBridgeStatusValue(snapshot: PrewarmedTcpBridgeStatus): void {
  if (prefetchedBridgeStatusInvalidated) {
    return;
  }
  prefetchedBridgeStatusValue = snapshot;
}

/**
 * Returns the fresh pre-warmed loopback Go bridge status (if still valid within TTL
 * and not invalidated by a broker switch), or `null` so callers fall back to a live read.
 */
export async function readPrewarmedTcpBridgeStatus(): Promise<PrewarmedTcpBridgeStatus | null> {
  if (prefetchedBridgeStatusInvalidated) {
    return null;
  }
  if (
    prefetchedBridgeStatusValue &&
    Date.now() - prefetchedBridgeStatusValue.fetchedAtMs <= STARTUP_BRIDGE_STATUS_CACHE_TTL_MS
  ) {
    return prefetchedBridgeStatusValue;
  }
  const pending = prefetchedBridgeStatusPromise;
  if (!pending) {
    return null;
  }
  const resolved = await pending;
  if (
    !resolved ||
    prefetchedBridgeStatusInvalidated ||
    Date.now() - resolved.fetchedAtMs > STARTUP_BRIDGE_STATUS_CACHE_TTL_MS
  ) {
    return null;
  }
  return resolved;
}

/**
 * Invalidates any cached startup bridge status immediately whenever a broker
 * switch or session change occurs.
 */
export function invalidatePrewarmedTcpBridgeStatus(): void {
  prefetchedBridgeStatusInvalidated = true;
  prefetchedBridgeStatusValue = null;
  prefetchedBridgeStatusPromise = null;
}

/** Test-only reset helper. */
export function __resetStartupIoCacheForTests(): void {
  prefetchedUserPrefsPromise = null;
  prefetchedBridgeStatusPromise = null;
  prefetchedBridgeStatusValue = null;
  prefetchedBridgeStatusInvalidated = false;
}
