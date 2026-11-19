// =============================================================================
// FILE: src/features/auth/startupGuestBroker.ts
//
// WHAT THIS FILE DOES (in simple words):
// Picks which broker server a guest (not-yet-logged-in) user should connect to
// automatically when the app starts up, so live Quotes and Charts work right
// away without forcing login first.
//
// HOW IT WORKS:
// - Checks servers in priority order: (1) preferred default brokers (`orrnn`,
//   `yo4x`, `trivanta-markets`), (2) brokers with pinned service endpoints, and
//   (3) any remaining directory servers.
// - Skips any broker IDs in `excludedBrokerIds` (for example, brokers whose
//   guest feed just failed) and verifies each candidate supports anonymous
//   public market data via `createPublicBrokerContext`.
// =============================================================================

import type { ValidatedBrokerServer } from '../../api/broker';
import { getPinnedBrokerServiceRoot } from '../../config/pinnedBrokerEndpoints';
import { createPublicBrokerContext } from '../../state/publicBrokerContext';

// Brokers checked first when auto-connecting a guest user on app launch.
const PREFERRED_STARTUP_GUEST_BROKER_IDS = ['orrnn', 'yo4x', 'trivanta-markets'] as const;

/** Use preferred verified guest feeds first, then directory order, skipping unsupported public feeds. */
export function resolveStartupGuestBroker(
  servers: readonly ValidatedBrokerServer[],
  excludedBrokerIds?: ReadonlySet<string>,
): ValidatedBrokerServer | null {
  const isExcluded = (brokerId: string) =>
    excludedBrokerIds?.has(brokerId.trim().toLowerCase()) ?? false;

  // Rank candidates in 3 tiers: preferred default brokers, pinned brokers, then remaining directory rows.
  const candidates = [
    ...PREFERRED_STARTUP_GUEST_BROKER_IDS.flatMap((preferredId) =>
      servers.filter((server) => server.broker_id.trim().toLowerCase() === preferredId),
    ),
    ...servers.filter((server) => Boolean(getPinnedBrokerServiceRoot(server.broker_id))),
    ...servers,
  ];

  // Deduplicate candidates and return the first non-excluded server that passes public-feed validation.
  const seen = new Set<string>();
  for (const server of candidates) {
    const key = `${server.broker_id}:${server.server_url ?? ''}`;
    if (seen.has(key) || isExcluded(server.broker_id)) continue;
    seen.add(key);
    try {
      createPublicBrokerContext(server);
      return server;
    } catch {
      // A selectable login server may not support anonymous market data.
    }
  }

  return null;
}
