// =============================================================================
// FILE: src/features/auth/loginBrokerPresentation.ts
//
// WHAT THIS FILE DOES (in simple words):
// Resolves the exact broker ID, broker display name, server name, and logo URL
// to show on the Login screen for a selected public broker. Both the real Login
// modal (`GuestFlowHost`) and the pre-built `LoginAccountLaunchCover` call this
// shared helper so their visuals always match 100%.
//
// HOW IT WORKS:
// - Caches normalized directory rows in a `WeakMap` keyed by `directory.entries`
//   so repeated broker taps do not re-sort or re-parse the broker list.
// =============================================================================

import type { BrokerDirectoryResult } from '../../api/broker';
import type { PublicBrokerContext } from '../../state/publicBrokerContext';
import { buildBrokerDirectoryRows } from '../settings/BrokersScreen/brokerDirectoryRows';

export type LoginBrokerPresentation = Readonly<{
  brokerId: string;
  brokerName: string;
  serverName: string;
  logoUrl: string | undefined;
}>;

// The rows change only with the directory itself, while the dialog asks for
// them on every broker selection and the copy on every touched broker.
const rowsByDirectoryEntries = new WeakMap<object, ReturnType<typeof buildBrokerDirectoryRows>>();

function directoryRows(directory: BrokerDirectoryResult | undefined) {
  const entries = directory?.entries;
  if (!entries) return buildBrokerDirectoryRows(entries);
  let rows = rowsByDirectoryEntries.get(entries);
  if (!rows) {
    rows = buildBrokerDirectoryRows(entries);
    rowsByDirectoryEntries.set(entries, rows);
  }

  return rows;
}

/**
 * The broker identity the Login page shows for a selected public broker.
 *
 * The authentication dialog and its pre-built launch copy both take these
 * values from here, so the copy is the dialog's first frame by construction.
 */
export function resolveLoginBrokerPresentation(
  directory: BrokerDirectoryResult | undefined,
  context: Pick<PublicBrokerContext, 'brokerId' | 'name' | 'apiBase'> | null | undefined,
): LoginBrokerPresentation {
  const selectedRecord = directory?.selectableServers.find(row => row.broker_id === context?.brokerId && row.market_api_url === context?.apiBase)
    ?? directory?.selectableServers.find(row => row.broker_id === context?.brokerId);
  const selectedRow = directoryRows(directory).find(row => row.brokerId === selectedRecord?.broker_id && row.serverUrl === selectedRecord?.server_url);

  return {
    brokerId: context?.brokerId ?? '',
    brokerName: context?.name ?? '',
    serverName: selectedRow?.server || context?.name || '',
    logoUrl: selectedRow?.logoUrl,
  };
}
