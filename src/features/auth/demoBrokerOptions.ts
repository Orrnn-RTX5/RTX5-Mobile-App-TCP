// =============================================================================
// FILE: src/features/auth/demoBrokerOptions.ts
//
// WHAT THIS FILE DOES (in simple words):
// Converts the broker directory response into the list of selectable broker
// choices shown in the Demo Account form's "Origin broker" dropdown. Each entry
// carries a broker ID, display name, and (when reachable) its validated server
// connection record.
// =============================================================================

import type { BrokerDirectoryResult, ValidatedBrokerServer } from '../../api/broker';

export type DemoBrokerOption = Readonly<{ brokerId: string; name: string; server?: ValidatedBrokerServer }>;

/** Primary response names determine membership; validated endpoints determine availability. */
export function getDemoBrokerOptions(directory?: BrokerDirectoryResult): readonly DemoBrokerOption[] {
  return (directory?.reportedBrokers ?? []).map(identity => ({
    brokerId: identity.brokerId,
    name: identity.brokerName,
    server: directory?.primarySelectableServers?.find(server => server.broker_id === identity.brokerId),
  }));
}
