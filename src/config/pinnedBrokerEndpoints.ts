// =============================================================================
// FILE: src/config/pinnedBrokerEndpoints.ts
//
// WHAT THIS FILE WAS FOR
//   In the cloud builds of the app, some brokers had fixed ("pinned") internet
//   addresses under *.orrnn.com. If a broker's entry in the broker list was
//   unusable (for example a raw IP address, or an insecure ws:// address),
//   the app replaced it with the pinned address.
//
// WHAT IT DOES NOW (Binary TCP builds)
//   Nothing. Every function here answers "no pinned address". This is on
//   purpose: in this build the broker list comes through the local bridge at
//   127.0.0.1:18404 (a small helper server that runs on the phone itself), and
//   those addresses must never be rewritten to *.orrnn.com.
//
// WHY THE FILE STILL EXISTS
//   Other files still call these functions, and this way they did not need to
//   change:
//   - src/api/broker.ts calls withPinnedBrokerEndpoints() when a broker entry
//     fails its checks. It gets null back, so that broker entry is simply
//     rejected (nothing is rewritten).
//   - src/features/auth/startupGuestBroker.ts calls getPinnedBrokerServiceRoot()
//     to find brokers that have a pinned address. It always gets null back,
//     so that search finds no broker.
// =============================================================================

// Pinned cloud fallback origins are disabled in Binary TCP builds so that
// directory entries resolved via the local 127.0.0.1:18404 bridge are never
// rewritten to *.orrnn.com.
// The table of pinned addresses (broker id -> address). It is EMPTY on purpose.
// Object.freeze(...) locks it, so no code can add entries while the app runs.
export const PINNED_BROKER_SERVICE_ROOTS: Readonly<Record<string, string>> = Object.freeze({});

// Would give the pinned address of a broker. In this build it always gives
// null, which means "no pinned address".
// The "_" at the start of _brokerId means "this input is not used, on purpose".
// "unknown" means "any kind of value is accepted".
export function getPinnedBrokerServiceRoot(_brokerId: unknown): string | null {
  return null;
}

// Would give a corrected copy of a broker entry that uses the pinned address.
// In this build it always gives null, which means "no corrected copy".
export function withPinnedBrokerEndpoints(
  _record: Readonly<Record<string, unknown>>,
): Record<string, unknown> | null {
  return null;
}
